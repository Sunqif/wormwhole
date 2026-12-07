import * as THREE from 'three';
import { NOISE_GLSL } from '../shaders/noise';
import { rng, randomOnSphere } from '../utils/math';

/**
 * Warp-charge effects attached to the ship: energy motes spiralling inward
 * into the hull and a flickering fresnel field bubble.
 */
export class ChargeField {
  readonly group = new THREE.Group();
  private readonly pointsMat: THREE.ShaderMaterial;
  private readonly pointsGeo = new THREE.BufferGeometry();
  private readonly shieldMat: THREE.ShaderMaterial;
  private readonly shieldGeo = new THREE.SphereGeometry(1, 64, 32);
  private readonly shield: THREE.Mesh;

  constructor(count = 1200) {
    const r = rng(77);
    const dir = new Float32Array(count * 3);
    const params = new Float32Array(count * 3);
    const v = new THREE.Vector3();
    for (let i = 0; i < count; i++) {
      randomOnSphere(r, v);
      dir.set([v.x, v.y * 0.6, v.z], i * 3);
      params.set([r(), 0.4 + r() * 0.8, r()], i * 3);
    }
    this.pointsGeo.setAttribute('position', new THREE.BufferAttribute(dir, 3));
    this.pointsGeo.setAttribute('aParams', new THREE.BufferAttribute(params, 3));
    this.pointsMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uCharge: { value: 0 },
        uPixelRatio: { value: 1 },
        uColor: { value: new THREE.Color(0.4, 1.2, 3.0) },
      },
      vertexShader: /* glsl */ `
        attribute vec3 aParams;
        uniform float uTime, uCharge, uPixelRatio;
        varying float vA;
        void main() {
          float speed = aParams.y * (0.6 + uCharge * 1.4);
          float t = fract(aParams.x + uTime * speed * 0.35);
          float radius = mix(46.0, 1.0, t * t) ;
          float ang = t * 6.0 * (aParams.z - 0.5) * 2.0;
          vec3 d = normalize(position);
          float c = cos(ang), s = sin(ang);
          d = vec3(d.x * c - d.z * s, d.y, d.x * s + d.z * c);
          vec3 p = d * radius;
          p.z *= 1.4;
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mv;
          vA = smoothstep(0.0, 0.2, t) * smoothstep(1.0, 0.85, t) * uCharge;
          gl_PointSize = (1.5 + aParams.z * 2.5) * uPixelRatio * (40.0 / max(-mv.z, 1.0)) * (0.5 + t);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor;
        varying float vA;
        void main() {
          vec2 p = gl_PointCoord * 2.0 - 1.0;
          float d = dot(p, p);
          if (d > 1.0 || vA <= 0.001) discard;
          gl_FragColor = vec4(uColor * exp(-d * 4.0) * vA * 0.6, 1.0);
        }
      `,
    });
    const points = new THREE.Points(this.pointsGeo, this.pointsMat);
    points.frustumCulled = false;
    this.group.add(points);

    this.shieldMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.FrontSide,
      uniforms: {
        uTime: { value: 0 },
        uCharge: { value: 0 },
        uColor: { value: new THREE.Color(0.3, 0.9, 2.2) },
      },
      vertexShader: /* glsl */ `
        varying vec3 vN;
        varying vec3 vV;
        varying vec3 vP;
        void main() {
          vP = position;
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vN = normalize(mat3(modelMatrix) * normal);
          vV = normalize(cameraPosition - wp.xyz);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime, uCharge;
        uniform vec3 uColor;
        varying vec3 vN;
        varying vec3 vV;
        varying vec3 vP;
        ${NOISE_GLSL}
        void main() {
          float f = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 3.0);
          // hexagonal-ish cell lines
          vec3 q = vP * 9.0;
          float cells = abs(fract(q.x + q.y * 0.5) - 0.5) + abs(fract(q.z - q.y * 0.5) - 0.5);
          float lines = smoothstep(0.08, 0.0, abs(cells - 0.5));
          float n = snoise(vP * 3.0 + vec3(0.0, uTime * 1.5, 0.0)) * 0.5 + 0.5;
          float a = (f * 0.35 + lines * 0.0 * n) * uCharge * (0.85 + 0.15 * sin(uTime * 23.0));
          gl_FragColor = vec4(uColor * a, 1.0);
        }
      `,
    });
    this.shield = new THREE.Mesh(this.shieldGeo, this.shieldMat);
    this.shield.scale.set(9.5, 4.5, 10.5);
    this.group.add(this.shield);
  }

  update(time: number, charge: number, pixelRatio: number): void {
    this.group.visible = charge > 0.001;
    this.pointsMat.uniforms.uTime.value = time;
    this.pointsMat.uniforms.uCharge.value = charge;
    this.pointsMat.uniforms.uPixelRatio.value = pixelRatio;
    this.shieldMat.uniforms.uTime.value = time;
    this.shieldMat.uniforms.uCharge.value = Math.pow(charge, 1.5);
  }

  setColor(c: THREE.Color): void {
    this.pointsMat.uniforms.uColor.value.copy(c).multiplyScalar(2.5);
    this.shieldMat.uniforms.uColor.value.copy(c).multiplyScalar(1.8);
  }

  dispose(): void {
    this.pointsGeo.dispose();
    this.pointsMat.dispose();
    this.shieldGeo.dispose();
    this.shieldMat.dispose();
  }
}
