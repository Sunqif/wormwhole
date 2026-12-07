import * as THREE from 'three';
import { rng } from '../utils/math';

/**
 * Space dust: tiny particles in a box wrapped around the camera that stretch
 * into streaks along the ship's velocity — the strongest cue for speed.
 */
export class SpaceDust {
  readonly mesh: THREE.Mesh;
  readonly material: THREE.ShaderMaterial;
  private readonly geometry: THREE.InstancedBufferGeometry;

  constructor(count = 1100, box = 600, seed = 7) {
    const r = rng(seed);
    const base = new THREE.PlaneGeometry(1, 1);
    base.translate(0, 0.5, 0);
    this.geometry = new THREE.InstancedBufferGeometry();
    this.geometry.index = base.index;
    this.geometry.setAttribute('position', base.getAttribute('position'));
    const offsets = new Float32Array(count * 3);
    const rand = new Float32Array(count * 2);
    for (let i = 0; i < count; i++) {
      offsets.set([(r() - 0.5) * box, (r() - 0.5) * box, (r() - 0.5) * box], i * 3);
      rand.set([r(), r()], i * 2);
    }
    this.geometry.setAttribute('aOffset', new THREE.InstancedBufferAttribute(offsets, 3));
    this.geometry.setAttribute('aRand', new THREE.InstancedBufferAttribute(rand, 2));
    this.geometry.instanceCount = count;

    this.material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uCam: { value: new THREE.Vector3() },
        uVel: { value: new THREE.Vector3() },
        uBox: { value: box },
        uStretch: { value: 0.06 },
        uColor: { value: new THREE.Color(0.65, 0.8, 1.0) },
        uIntensity: { value: 1 },
      },
      vertexShader: /* glsl */ `
        attribute vec3 aOffset;
        attribute vec2 aRand;
        uniform vec3 uCam, uVel;
        uniform float uBox, uStretch;
        varying float vAlpha;
        varying float vX;
        void main() {
          vec3 rel = mod(aOffset - uCam + 0.5 * uBox, uBox) - 0.5 * uBox;
          vec3 head = uCam + rel;
          float speed = length(uVel);
          vec3 tail = head - uVel * uStretch * (0.6 + aRand.x * 0.8) - normalize(uVel + vec3(1e-4)) * 0.4;
          vec4 hv = viewMatrix * vec4(head, 1.0);
          vec4 tv = viewMatrix * vec4(tail, 1.0);
          vec2 d = tv.xy / max(-tv.z, 0.1) - hv.xy / max(-hv.z, 0.1);
          vec2 dir = length(d) > 1e-5 ? normalize(d) : vec2(0.0, 1.0);
          vec2 side = vec2(-dir.y, dir.x);
          vec4 p = mix(hv, tv, position.y);
          float w = (0.05 + aRand.y * 0.08) * max(1.0, -hv.z * 0.015);
          p.xy += side * position.x * w;
          gl_Position = projectionMatrix * p;
          float dist = length(rel);
          vAlpha = smoothstep(uBox * 0.5, uBox * 0.25, dist) * smoothstep(2.0, 12.0, dist);
          vAlpha *= 0.55 * (0.25 + aRand.x * 0.75) * (1.0 - position.y * 0.85) * clamp(speed / 380.0 - 0.08, 0.0, 1.4);
          vX = position.x;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor;
        uniform float uIntensity;
        varying float vAlpha;
        varying float vX;
        void main() {
          float edge = 1.0 - abs(vX) * 2.0;
          gl_FragColor = vec4(uColor * vAlpha * edge * uIntensity, 1.0);
        }
      `,
    });
    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.mesh.frustumCulled = false;
    base.dispose();
  }

  update(camPos: THREE.Vector3, velocity: THREE.Vector3): void {
    this.material.uniforms.uCam.value.copy(camPos);
    this.material.uniforms.uVel.value.copy(velocity);
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}
