import * as THREE from 'three';
import { NOISE_GLSL } from '../shaders/noise';
import { rng } from '../utils/math';

const TUNNEL_LENGTH = 16000;

/**
 * The Einstein–Rosen bridge interior: a long, curving, multi-layer tube with
 * flowing energy shaders, thousands of light streaks distributed through its
 * volume and a blazing exit at the far end. Built in local space starting at
 * the origin and heading toward −Z; the group is placed at the wormhole when
 * the transit begins so the flight path is continuous.
 */
export class Tunnel {
  readonly scene = new THREE.Scene();
  readonly group = new THREE.Group();
  readonly curve: THREE.CatmullRomCurve3;
  readonly length = TUNNEL_LENGTH;
  private readonly innerMat: THREE.ShaderMaterial;
  private readonly outerMat: THREE.ShaderMaterial;
  private readonly streakMat: THREE.ShaderMaterial;
  private readonly exitMat: THREE.ShaderMaterial;
  private readonly disposables: { dispose(): void }[] = [];
  private readonly exitMesh: THREE.Mesh;
  private readonly colorA = new THREE.Color();
  private readonly colorB = new THREE.Color();

  constructor() {
    const r = rng(31337);
    const pts: THREE.Vector3[] = [];
    const segments = 18;
    for (let i = 0; i <= segments; i++) {
      const z = -(i / segments) * TUNNEL_LENGTH;
      const k = Math.min(1, i / 3) * Math.min(1, (segments - i) / 3); // straight at both ends
      pts.push(new THREE.Vector3((r() - 0.5) * 900 * k, (r() - 0.5) * 700 * k, z));
    }
    // Extend a little before the start so the ship can enter smoothly
    pts.unshift(new THREE.Vector3(0, 0, 400));
    this.curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal');

    const common = () => ({
      uTime: { value: 0 },
      uColorA: { value: this.colorA },
      uColorB: { value: this.colorB },
      uLength: { value: TUNNEL_LENGTH },
      uIntensity: { value: 1 },
      uCamPos: { value: new THREE.Vector3() },
    });

    const tubeVert = /* glsl */ `
      varying vec2 vUv;
      varying vec3 vWorld;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorld = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `;

    // Inner tube: flowing filaments + spacetime grid + travelling pulse rings
    this.innerMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: common(),
      vertexShader: tubeVert,
      fragmentShader: /* glsl */ `
        uniform float uTime, uLength, uIntensity;
        uniform vec3 uColorA, uColorB, uCamPos;
        varying vec2 vUv;
        varying vec3 vWorld;
        ${NOISE_GLSL}
        void main() {
          float s = vUv.x * uLength;
          float ang = vUv.y * 6.28318;
          vec2 cs = vec2(cos(ang), sin(ang));
          float flow = s * 0.0035 + uTime * 1.2;
          float n1 = fbm3(vec3(cs * 1.6, flow * 0.8));
          float n2 = snoise(vec3(cs * 3.5 + n1, s * 0.01 + uTime * 3.0));
          float filaments = pow(1.0 - abs(n2), 10.0);
          float bands = pow(max(0.0, sin(ang * 6.0 + s * 0.004 + n1 * 3.0 + uTime * 0.6)), 24.0);
          float gridA = smoothstep(0.96, 1.0, abs(sin(ang * 12.0)));
          float gridB = smoothstep(0.985, 1.0, abs(sin(s * 0.025 + uTime * 9.0)));
          float pulse = pow(max(0.0, sin(s * 0.0022 - uTime * 2.4)), 40.0);
          float dist = length(vWorld - uCamPos);
          float near = smoothstep(4500.0, 300.0, dist);
          vec3 col = mix(uColorA, uColorB, clamp(n1 + 0.5, 0.0, 1.0));
          float base = 0.012 + 0.05 * smoothstep(0.0, 0.8, n1);
          float e = base * 0.6 + filaments * 0.16 + bands * 0.05 + (gridA + gridB) * 0.0 + pulse * 0.1;
          col = mix(vec3(0.75, 0.82, 0.95), col, 0.45);
          vec3 c = col * e + vec3(0.9, 0.95, 1.0) * filaments * filaments * 0.06;
          gl_FragColor = vec4(c * near * uIntensity, 1.0);
        }
      `,
    });
    const innerGeo = new THREE.TubeGeometry(this.curve, 1400, 70, 64, false);
    this.disposables.push(innerGeo, this.innerMat);
    this.group.add(new THREE.Mesh(innerGeo, this.innerMat));

    // Outer tube: slower, nebulous, gives a second parallax layer
    this.outerMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: common(),
      vertexShader: tubeVert,
      fragmentShader: /* glsl */ `
        uniform float uTime, uLength, uIntensity;
        uniform vec3 uColorA, uColorB, uCamPos;
        varying vec2 vUv;
        varying vec3 vWorld;
        ${NOISE_GLSL}
        void main() {
          float s = vUv.x * uLength;
          float ang = vUv.y * 6.28318;
          vec2 cs = vec2(cos(ang), sin(ang));
          float n = fbm5(vec3(cs * 1.2, s * 0.0012 + uTime * 0.25));
          float wisps = smoothstep(0.0, 0.7, n);
          float dist = length(vWorld - uCamPos);
          float near = smoothstep(6000.0, 500.0, dist);
          vec3 col = mix(uColorB, uColorA, wisps) * (0.006 + wisps * 0.06);
          gl_FragColor = vec4(col * near * uIntensity, 1.0);
        }
      `,
    });
    const outerGeo = new THREE.TubeGeometry(this.curve, 500, 190, 48, false);
    this.disposables.push(outerGeo, this.outerMat);
    this.group.add(new THREE.Mesh(outerGeo, this.outerMat));

    // Light streaks: instanced camera-facing ribbons aligned with the tunnel tangent
    const count = 4200;
    const base = new THREE.PlaneGeometry(1, 1);
    base.translate(0, 0.5, 0);
    const sg = new THREE.InstancedBufferGeometry();
    sg.index = base.index;
    sg.setAttribute('position', base.getAttribute('position'));
    const aPos = new Float32Array(count * 3);
    const aDir = new Float32Array(count * 3);
    const aData = new Float32Array(count * 3);
    const frames = this.curve.computeFrenetFrames(600, false);
    const p = new THREE.Vector3();
    for (let i = 0; i < count; i++) {
      const u = r();
      const fi = Math.min(599, Math.floor(u * 600));
      this.curve.getPointAt(u, p);
      const t = frames.tangents[fi];
      const nrm = frames.normals[fi];
      const bin = frames.binormals[fi];
      const ang = r() * Math.PI * 2;
      const rad = 6 + Math.pow(r(), 0.6) * 160;
      p.addScaledVector(nrm, Math.cos(ang) * rad).addScaledVector(bin, Math.sin(ang) * rad);
      aPos.set([p.x, p.y, p.z], i * 3);
      aDir.set([t.x, t.y, t.z], i * 3);
      aData.set([20 + r() * 160, r(), rad], i * 3);
    }
    sg.setAttribute('aPos', new THREE.InstancedBufferAttribute(aPos, 3));
    sg.setAttribute('aDir', new THREE.InstancedBufferAttribute(aDir, 3));
    sg.setAttribute('aData', new THREE.InstancedBufferAttribute(aData, 3));
    sg.instanceCount = count;
    this.streakMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: { ...common(), uStretch: { value: 1 } },
      vertexShader: /* glsl */ `
        attribute vec3 aPos;
        attribute vec3 aDir;
        attribute vec3 aData;
        uniform float uStretch, uTime;
        varying float vA;
        varying float vX;
        varying float vY;
        varying float vK;
        void main() {
          vec3 head = (modelMatrix * vec4(aPos, 1.0)).xyz;
          vec3 dir = normalize(mat3(modelMatrix) * aDir);
          vec3 tail = head + dir * aData.x * uStretch;
          vec4 hv = viewMatrix * vec4(head, 1.0);
          vec4 tv = viewMatrix * vec4(tail, 1.0);
          vec2 d = tv.xy / max(-tv.z, 0.5) - hv.xy / max(-hv.z, 0.5);
          vec2 sd = length(d) > 1e-6 ? normalize(d) : vec2(0.0, 1.0);
          vec2 side = vec2(-sd.y, sd.x);
          vec4 p = mix(hv, tv, position.y);
          p.xy += side * position.x * (0.4 + aData.y * 0.9) * max(1.0, -p.z * 0.004);
          gl_Position = projectionMatrix * p;
          float dist = -hv.z;
          vA = smoothstep(5000.0, 800.0, dist) * smoothstep(-5.0, 40.0, dist);
          vA *= 0.5 + 0.5 * sin(uTime * (2.0 + aData.y * 5.0) + aData.y * 40.0);
          vX = position.x;
          vY = position.y;
          vK = aData.y;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uColorA, uColorB;
        uniform float uIntensity;
        varying float vA;
        varying float vX;
        varying float vY;
        varying float vK;
        void main() {
          float edge = 1.0 - abs(vX) * 2.0;
          float along = sin(vY * 3.14159);
          vec3 c = mix(vec3(0.92, 0.96, 1.0), uColorA, 0.25 + 0.15 * step(0.75, vK));
          gl_FragColor = vec4(c * edge * along * vA * 1.1 * uIntensity, 1.0);
        }
      `,
    });
    const streaks = new THREE.Mesh(sg, this.streakMat);
    streaks.frustumCulled = false;
    this.disposables.push(sg, this.streakMat);
    base.dispose();
    this.group.add(streaks);

    // Exit glow: a blazing disc at the end of the bridge
    const exitGeo = new THREE.PlaneGeometry(2, 2);
    this.exitMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: { ...common(), uSize: { value: 900 }, uOpen: { value: 0 } },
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
        uniform vec3 uColorA;
        uniform float uOpen, uTime;
        varying vec2 vUv;
        void main() {
          vec2 p = vUv * 2.0 - 1.0;
          float r = length(p);
          float a = atan(p.y, p.x);
          float rays = pow(abs(sin(a * 12.0 + uTime)), 30.0) * 0.4 * exp(-r * 2.5);
          float g = exp(-r * 6.0) * 1.6 + exp(-r * 2.0) * 0.25 + rays * 0.7;
          vec3 c = mix(uColorA, vec3(1.0), exp(-r * 5.0));
          gl_FragColor = vec4(c * g * uOpen * smoothstep(1.0, 0.6, r), 1.0);
        }
      `,
    });
    this.exitMesh = new THREE.Mesh(exitGeo, this.exitMat);
    this.exitMesh.position.copy(this.curve.getPointAt(1));
    this.exitMesh.frustumCulled = false;
    this.disposables.push(exitGeo, this.exitMat);
    this.group.add(this.exitMesh);

    this.scene.add(this.group);
    this.scene.background = new THREE.Color(0x000000);
    this.setHue(0.56);
  }

  setHue(h: number): void {
    this.colorA.setHSL(h, 0.85, 0.55);
    this.colorB.setHSL((h + 0.2) % 1, 0.9, 0.5);
  }

  /** Place the tunnel entrance at `position`, heading along `forward`. */
  place(position: THREE.Vector3, forward: THREE.Vector3): void {
    this.group.position.copy(position);
    this.group.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, -1), forward.clone().normalize());
    this.group.updateMatrixWorld(true);
  }

  /** World-space point and tangent at curve parameter u (0..1). */
  sample(u: number, outPos: THREE.Vector3, outTangent: THREE.Vector3): void {
    const uu = Math.min(1, Math.max(0, u));
    this.curve.getPointAt(uu, outPos).applyMatrix4(this.group.matrixWorld);
    this.curve.getTangentAt(uu, outTangent).transformDirection(this.group.matrixWorld);
  }

  update(time: number, camPos: THREE.Vector3, stretch: number, exitOpen: number, intensity: number): void {
    for (const m of [this.innerMat, this.outerMat, this.streakMat, this.exitMat]) {
      m.uniforms.uTime.value = time;
      m.uniforms.uCamPos.value.copy(camPos);
      m.uniforms.uIntensity.value = intensity;
    }
    this.streakMat.uniforms.uStretch.value = stretch;
    this.exitMat.uniforms.uOpen.value = exitOpen;
  }

  dispose(): void {
    for (const d of this.disposables) d.dispose();
  }
}
