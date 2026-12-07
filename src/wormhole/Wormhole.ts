import * as THREE from 'three';
import { NOISE_GLSL } from '../shaders/noise';
import { rng } from '../utils/math';

/**
 * The wormhole's physical structure (everything except the lensing itself,
 * which is done in screen space by LensedScenePass):
 *  - event-horizon shell with a swirling fresnel rim
 *  - several tilted, counter-rotating energy rings
 *  - an inclined accretion disc of plasma
 *  - GPU-animated infalling particle streams and polar jets
 *  - an expanding shockwave used when the throat is torn open
 */
export class Wormhole {
  readonly group = new THREE.Group();
  /** Throat radius in world units (animated). */
  radius = 80;
  /** 0 = barely perceptible anomaly, 1 = fully revealed. */
  reveal = 0;
  /** 0 = dormant, 1 = fully opened for transit. */
  openness = 0;
  /** 0..1 progression of the opening shockwave (−1 = inactive). */
  shock = -1;
  /** Spacetime tearing intensity 0..1. */
  tear = 0;

  readonly colorA = new THREE.Color();
  readonly colorB = new THREE.Color();
  readonly light: THREE.PointLight;

  private readonly scaled = new THREE.Group();
  private readonly orient = new THREE.Group();
  private readonly mats: THREE.ShaderMaterial[] = [];
  private readonly geos: THREE.BufferGeometry[] = [];
  private readonly rings: { mesh: THREE.Mesh; speed: number; axis: THREE.Vector3 }[] = [];
  private readonly shell: THREE.Mesh;
  private readonly disc: THREE.Mesh;
  private readonly particles: THREE.Points;
  private readonly shockMesh: THREE.Mesh;
  private readonly jets: THREE.Mesh[] = [];
  private readonly tmpQ = new THREE.Quaternion();

  constructor() {
    this.group.name = 'Wormhole';
    this.group.add(this.orient);
    this.orient.add(this.scaled);
    this.setHue(0.56);

    const common = () => ({
      uTime: { value: 0 },
      uColorA: { value: this.colorA },
      uColorB: { value: this.colorB },
      uReveal: { value: 0 },
      uOpen: { value: 0 },
    });

    // ---------- Horizon shell (unit sphere, scaled by radius) ----------
    const shellMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: { ...common(), uTear: { value: 0 } },
      vertexShader: /* glsl */ `
        varying vec3 vN; varying vec3 vV; varying vec3 vP;
        void main() {
          vP = position;
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vN = normalize(mat3(modelMatrix) * normal);
          vV = normalize(cameraPosition - wp.xyz);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime, uReveal, uOpen, uTear;
        uniform vec3 uColorA, uColorB;
        varying vec3 vN; varying vec3 vV; varying vec3 vP;
        ${NOISE_GLSL}
        void main() {
          float ndv = abs(dot(normalize(vN), normalize(vV)));
          float rim = pow(1.0 - ndv, 5.0);
          float inner = pow(1.0 - ndv, 1.6);
          vec3 p = vP;
          float ang = atan(p.y, p.x);
          float sw = snoise(vec3(ang * 3.0 + uTime * 0.7, p.z * 2.0 - uTime * 0.4, uTime * 0.2));
          float filaments = pow(abs(sw), 0.4);
          vec3 col = mix(vec3(0.85, 0.92, 1.0), uColorA, 0.35 + 0.2 * filaments);
          float i = rim * (0.3 + 0.5 * uOpen) + inner * 0.015 * (1.0 + sw) * uReveal;
          i += rim * uTear * 0.9 * (0.5 + 0.5 * sw);
          gl_FragColor = vec4(col * i * (0.25 + 0.75 * uReveal), 1.0);
        }
      `,
    });
    const shellGeo = new THREE.SphereGeometry(1.02, 96, 64);
    this.shell = new THREE.Mesh(shellGeo, shellMat);
    this.scaled.add(this.shell);
    this.mats.push(shellMat);
    this.geos.push(shellGeo);

    // ---------- Energy rings ----------
    const ringMat = (seed: number, flow: number) =>
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        uniforms: { ...common(), uSeed: { value: seed }, uFlow: { value: flow } },
        vertexShader: /* glsl */ `
          varying vec2 vUv; varying vec3 vN; varying vec3 vV;
          void main() {
            vUv = uv;
            vec4 wp = modelMatrix * vec4(position, 1.0);
            vN = normalize(mat3(modelMatrix) * normal);
            vV = normalize(cameraPosition - wp.xyz);
            gl_Position = projectionMatrix * viewMatrix * wp;
          }
        `,
        fragmentShader: /* glsl */ `
          uniform float uTime, uReveal, uOpen, uSeed, uFlow;
          uniform vec3 uColorA, uColorB;
          varying vec2 vUv; varying vec3 vN; varying vec3 vV;
          ${NOISE_GLSL}
          void main() {
            float u = vUv.x;
            float flow = u * 40.0 - uTime * uFlow;
            float dashes = smoothstep(0.55, 1.0, sin(flow) * 0.5 + 0.5 + snoise(vec3(u * 12.0, uSeed, uTime * 0.5)) * 0.3);
            float core = pow(abs(dot(normalize(vN), normalize(vV))), 0.8);
            float glow = core * (0.35 + dashes * 1.6);
            vec3 col = mix(vec3(0.85, 0.92, 1.0), uColorA, 0.35) * (1.0 + dashes * 0.6);
            gl_FragColor = vec4(col * glow * uReveal * (0.08 + uOpen * 0.22), 1.0);
          }
        `,
      });
    const ringDefs: [number, number, THREE.Euler, number, number][] = [
      [1.3, 0.004, new THREE.Euler(0, 0, 0), 0.12, 3],
      [1.55, 0.003, new THREE.Euler(0.42, 0.25, 0), -0.08, -4],
      [1.9, 0.0025, new THREE.Euler(-0.55, 0.7, 0.4), 0.05, 3],
    ];
    ringDefs.forEach(([r, tube, euler, speed, flow], i) => {
      const g = new THREE.TorusGeometry(r, tube * 2.5, 12, 256);
      const m = ringMat(i * 3.7, flow);
      const mesh = new THREE.Mesh(g, m);
      mesh.rotation.copy(euler);
      this.scaled.add(mesh);
      this.mats.push(m);
      this.geos.push(g);
      this.rings.push({ mesh, speed, axis: new THREE.Vector3(0, 0, 1) });
    });

    // ---------- Accretion disc ----------
    const discGeo = new THREE.RingGeometry(1.18, 4.2, 256, 24);
    const discMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: { ...common() },
      vertexShader: /* glsl */ `
        varying vec2 vP;
        void main() {
          vP = position.xy;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime, uReveal, uOpen;
        uniform vec3 uColorA, uColorB;
        varying vec2 vP;
        ${NOISE_GLSL}
        void main() {
          float r = length(vP);
          float a = atan(vP.y, vP.x);
          float t = (r - 1.18) / (4.2 - 1.18);
          // differential rotation: inner plasma orbits faster
          float omega = 1.6 / pow(r, 1.5);
          float spiralA = a + uTime * omega + log(r) * 2.4;
          float n = fbm3(vec3(cos(spiralA) * r * 1.6, sin(spiralA) * r * 1.6, uTime * 0.1));
          float streaks = snoise(vec3(spiralA * 5.0, r * 7.0, uTime * 0.3)) * 0.5 + 0.5;
          float dens = smoothstep(0.0, 0.05, t) * pow(1.0 - t, 1.8) * (0.45 + 0.9 * n + 0.6 * streaks);
          vec3 hot = vec3(1.0, 0.95, 0.9);
          vec3 col = mix(mix(hot, mix(hot, uColorA, 0.4), smoothstep(0.0, 0.25, t)), mix(vec3(0.6, 0.65, 0.75), uColorB, 0.25), smoothstep(0.3, 1.0, t));
          float inner = exp(-t * 14.0) * 3.0;
          gl_FragColor = vec4(col * (dens * 0.12 + inner * 0.08) * uReveal * (0.4 + uOpen * 0.5), 1.0);
        }
      `,
    });
    this.disc = new THREE.Mesh(discGeo, discMat);
    this.disc.rotation.set(-1.15, 0.25, 0);
    this.scaled.add(this.disc);
    this.mats.push(discMat);
    this.geos.push(discGeo);

    // ---------- Infalling particles ----------
    const count = 6000;
    const r = rng(2024);
    const seed = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) seed.set([r(), r(), r(), r()], i * 4);
    const pg = new THREE.BufferGeometry();
    pg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
    pg.setAttribute('aSeed', new THREE.BufferAttribute(seed, 4));
    const pm = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: { ...common(), uPixelRatio: { value: 1 }, uScale: { value: 1 }, uDiscTilt: { value: new THREE.Matrix4() } },
      vertexShader: /* glsl */ `
        attribute vec4 aSeed;
        uniform float uTime, uOpen, uPixelRatio, uScale;
        uniform mat4 uDiscTilt;
        varying float vA;
        varying float vHot;
        void main() {
          float life = fract(aSeed.x + uTime * (0.05 + aSeed.y * 0.06) * (1.0 + uOpen * 1.5));
          float r = mix(5.5, 1.05, pow(life, 0.7));
          float ang = aSeed.z * 6.2831 + life * (6.0 + aSeed.w * 6.0) + uTime * 0.2;
          float stream = step(0.82, aSeed.w);
          vec3 p;
          if (stream > 0.5) {
            // polar inflow streams spiralling down the axis
            float h = mix(6.0, 0.2, life);
            float rr = mix(0.25, 1.0, life) * (0.6 + aSeed.y * 0.6);
            p = vec3(cos(ang) * rr, sin(ang) * rr, (aSeed.y > 0.5 ? h : -h));
          } else {
            float thick = (aSeed.y - 0.5) * 0.35 * (r - 1.0);
            p = vec3(cos(ang) * r, sin(ang) * r, thick);
            p = (uDiscTilt * vec4(p, 1.0)).xyz;
          }
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mv;
          vA = smoothstep(0.0, 0.15, life) * smoothstep(1.0, 0.9, life) * smoothstep(8.0, 60.0, -mv.z);
          vHot = life;
          gl_PointSize = min((1.0 + aSeed.w * 2.0) * uPixelRatio * uScale * 260.0 / max(-mv.z, 1.0), 24.0 * uPixelRatio);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uColorA, uColorB;
        uniform float uReveal, uOpen;
        varying float vA;
        varying float vHot;
        void main() {
          vec2 p = gl_PointCoord * 2.0 - 1.0;
          float d = dot(p, p);
          if (d > 1.0) discard;
          vec3 c = mix(uColorB, mix(uColorA, vec3(1.0), 0.5), vHot);
          gl_FragColor = vec4(mix(c, vec3(0.9, 0.95, 1.0), 0.5) * exp(-d * 4.0) * vA * uReveal * (0.2 + uOpen * 0.4) * 0.5, 1.0);
        }
      `,
    });
    this.particles = new THREE.Points(pg, pm);
    this.particles.frustumCulled = false;
    this.scaled.add(this.particles);
    this.mats.push(pm);
    this.geos.push(pg);
    pm.uniforms.uDiscTilt.value.makeRotationFromEuler(this.disc.rotation);

    // ---------- Polar jets ----------
    const jetGeo = new THREE.CylinderGeometry(0.05, 0.45, 1, 32, 16, true);
    jetGeo.translate(0, 0.5, 0);
    const jetMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: { ...common() },
      vertexShader: /* glsl */ `
        varying vec2 vUv; varying vec3 vN; varying vec3 vV;
        void main() {
          vUv = uv;
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vN = normalize(mat3(modelMatrix) * normal);
          vV = normalize(cameraPosition - wp.xyz);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime, uReveal, uOpen;
        uniform vec3 uColorA, uColorB;
        varying vec2 vUv; varying vec3 vN; varying vec3 vV;
        ${NOISE_GLSL}
        void main() {
          float along = vUv.y;
          float f = pow(abs(dot(normalize(vN), normalize(vV))), 1.5);
          float n = snoise(vec3(vUv.x * 8.0, along * 6.0 - uTime * 3.0, 0.0)) * 0.5 + 0.5;
          float i = f * pow(1.0 - along, 3.0) * (0.4 + n) * uReveal * (0.05 + uOpen * 0.6);
          gl_FragColor = vec4(mix(uColorA, uColorB, along) * i * 1.2, 1.0);
        }
      `,
    });
    for (const s of [1, -1]) {
      const jet = new THREE.Mesh(jetGeo, jetMat);
      jet.scale.set(1, 7, 1);
      jet.position.set(0, 0, 0);
      jet.quaternion.setFromAxisAngle(new THREE.Vector3(1, 0, 0), s > 0 ? 0 : Math.PI);
      // align the jets with the disc normal
      const discQ = new THREE.Quaternion().setFromEuler(this.disc.rotation);
      const toNormal = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1));
      jet.quaternion.premultiply(toNormal).premultiply(discQ);
      jet.visible = false;
      this.scaled.add(jet);
      this.jets.push(jet);
    }
    this.mats.push(jetMat);
    this.geos.push(jetGeo);

    // ---------- Opening shockwave (camera-facing ring) ----------
    const shockGeo = new THREE.PlaneGeometry(2, 2);
    const shockMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: { ...common(), uShock: { value: -1 }, uSize: { value: 1 } },
      vertexShader: /* glsl */ `
        uniform float uSize;
        varying vec2 vUv;
        void main() {
          vUv = uv;
          vec4 mv = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
          mv.xy += position.xy * uSize;
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uShock, uTime;
        uniform vec3 uColorA, uColorB;
        varying vec2 vUv;
        ${NOISE_GLSL}
        void main() {
          if (uShock < 0.0) discard;
          vec2 p = vUv * 2.0 - 1.0;
          float r = length(p);
          float a = atan(p.y, p.x);
          float front = uShock;
          float n = snoise(vec3(a * 4.0, uTime * 2.0, 0.0)) * 0.03;
          float ring = exp(-pow((r - front + n) * 28.0, 2.0));
          float wake = smoothstep(front, front - 0.3, r) * smoothstep(0.0, front, r) * 0.035;
          float fade = 1.0 - smoothstep(0.55, 1.0, uShock);
          vec3 col = mix(vec3(1.0), uColorA, smoothstep(0.0, 0.5, uShock) * 0.4) * 0.7;
          gl_FragColor = vec4(col * (ring + wake) * fade, 1.0);
        }
      `,
    });
    this.shockMesh = new THREE.Mesh(shockGeo, shockMat);
    this.shockMesh.frustumCulled = false;
    this.group.add(this.shockMesh);
    this.mats.push(shockMat);
    this.geos.push(shockGeo);

    this.light = new THREE.PointLight(0x66ccff, 0, 4000, 1.2);
    this.group.add(this.light);
  }

  setHue(h: number): void {
    this.colorA.setHSL(h, 0.85, 0.6);
    this.colorB.setHSL((h + 0.18) % 1, 0.9, 0.55);
    if (this.light) this.light.color.copy(this.colorA);
  }

  /** Orient the structure so its main ring faces the given direction (world). */
  setAxis(dir: THREE.Vector3): void {
    this.orient.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir.clone().normalize());
  }

  update(dt: number, time: number, pixelRatio: number): void {
    this.scaled.scale.setScalar(this.radius);
    for (const m of this.mats) {
      m.uniforms.uTime.value = time;
      m.uniforms.uReveal.value = this.reveal;
      m.uniforms.uOpen.value = this.openness;
    }
    (this.shell.material as THREE.ShaderMaterial).uniforms.uTear.value = this.tear;
    const pm = this.particles.material as THREE.ShaderMaterial;
    pm.uniforms.uPixelRatio.value = pixelRatio;
    pm.uniforms.uScale.value = Math.sqrt(this.radius / 80);
    for (const ring of this.rings) {
      this.tmpQ.setFromAxisAngle(ring.axis, ring.speed * dt * (1 + this.openness * 4 + this.tear * 6));
      ring.mesh.quaternion.multiply(this.tmpQ);
    }
    this.disc.rotation.z += dt * 0.05;
    const sm = this.shockMesh.material as THREE.ShaderMaterial;
    sm.uniforms.uShock.value = this.shock;
    sm.uniforms.uSize.value = this.radius * 9;
    this.light.intensity = (this.reveal * 1.5 + this.openness * 3) * 2600 * (1 + this.tear * 0.5);
    this.light.distance = this.radius * 40;
  }

  dispose(): void {
    for (const g of this.geos) g.dispose();
    for (const m of this.mats) m.dispose();
    this.light.dispose();
  }
}
