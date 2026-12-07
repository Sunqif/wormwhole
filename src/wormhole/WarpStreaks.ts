import * as THREE from 'three';
import { rng } from '../utils/math';

/**
 * Light-speed star streaks. Thousands of stars are laid out in a deep
 * cylinder around the camera's view axis (in camera space) and rush past
 * the viewer; each one is drawn as a thin line from its current position
 * back along the direction it came from, with the length set by the speed
 * (motion blur). At low warp they are short points; as warp builds they
 * stretch into the long converging streaks of a jump to light speed, and
 * collapse back to points when the ship drops out of warp.
 */
export class WarpStreaks {
  readonly mesh: THREE.Mesh;
  private readonly geometry: THREE.InstancedBufferGeometry;
  private readonly material: THREE.ShaderMaterial;
  private travel = 0;
  private readonly depth = 5200;

  constructor(count = 4200) {
    const r = rng(4242);
    const base = new THREE.PlaneGeometry(1, 1);
    base.translate(0, 0.5, 0); // x in [-0.5, 0.5] across, y in [0, 1] head -> tail
    this.geometry = new THREE.InstancedBufferGeometry();
    this.geometry.index = base.index;
    this.geometry.setAttribute('position', base.getAttribute('position'));
    const data = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) {
      // angle, radius (biased outward so the vanishing point stays clear), depth phase, brightness
      data.set([r() * Math.PI * 2, 0.14 + Math.pow(r(), 0.5) * 0.86, r(), Math.pow(r(), 3.0)], i * 4);
    }
    this.geometry.setAttribute('aData', new THREE.InstancedBufferAttribute(data, 4));
    this.geometry.instanceCount = count;
    base.dispose();

    this.material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTravel: { value: 0 },
        uDepth: { value: this.depth },
        uLen: { value: 0 },
        uRadius: { value: 380 },
        uTwist: { value: 0 },
        uIntensity: { value: 0 },
        uPixelRatio: { value: 1 },
        uResolution: { value: new THREE.Vector2(1, 1) },
        uHead: { value: new THREE.Color(0.85, 0.92, 1.0) },
        uTail: { value: new THREE.Color(0.35, 0.45, 1.0) },
      },
      vertexShader: /* glsl */ `
        attribute vec4 aData;
        uniform float uTravel, uDepth, uLen, uRadius, uTwist, uPixelRatio;
        uniform vec2 uResolution;
        varying float vY;
        varying float vX;
        varying float vA;
        varying float vB;
        void main() {
          float zHead = -(uDepth - mod(aData.z * uDepth + uTravel, uDepth)) - 2.0;
          float zTail = zHead - uLen * (0.6 + aData.w * 0.8);
          float rad = aData.y * uRadius;
          // space curvature: streak paths spiral slightly as they approach
          float aH = aData.x + uTwist * (zHead / uDepth);
          float aT = aData.x + uTwist * (zTail / uDepth);
          vec4 hc = projectionMatrix * vec4(cos(aH) * rad, sin(aH) * rad, zHead, 1.0);
          vec4 tc = projectionMatrix * vec4(cos(aT) * rad, sin(aT) * rad, zTail, 1.0);
          // streaks radiate from the vanishing point: their screen direction is radial,
          // taken from the (always well-behaved) far end of the streak
          vec2 tn = tc.xy / tc.w * uResolution;
          vec2 dir = normalize(tn + vec2(1e-3, 0.0));
          vec2 side = vec2(-dir.y, dir.x);
          vec4 p = mix(hc, tc, position.y);
          float widthPx = (1.0 + aData.w * 1.8) * uPixelRatio * mix(1.0, 0.5, position.y);
          p.xy += side * (position.x * widthPx * 2.0) / uResolution * p.w;
          gl_Position = p;
          vY = position.y;
          vX = position.x;
          // fade in from the far end, fade out as the star passes the camera
          float far = smoothstep(-uDepth, -uDepth * 0.15, zHead);
          vA = far * far * (1.0 - smoothstep(-40.0, -4.0, zHead));
          vB = 0.25 + aData.w * 1.4;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uHead, uTail;
        uniform float uIntensity;
        varying float vY;
        varying float vX;
        varying float vA;
        varying float vB;
        void main() {
          float across = 1.0 - smoothstep(0.15, 0.5, abs(vX));
          float along = pow(1.0 - vY, 2.6);
          // blue-shifted head, cooler fading tail
          vec3 c = mix(uHead, uTail, vY);
          gl_FragColor = vec4(c * across * along * vA * vB * uIntensity, 1.0);
        }
      `,
    });
    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
    // positions are generated directly in camera space (projectionMatrix only)
  }

  /**
   * @param warp      0..1 warp factor (0 hides the effect)
   * @param speed     apparent star speed (units/s, camera space)
   * @param exposure  motion-blur time: streak length = speed * exposure
   */
  update(dt: number, warp: number, speed: number, exposure: number, twist: number, width: number, height: number, pixelRatio: number): void {
    this.travel = (this.travel + speed * dt) % this.depth;
    const u = this.material.uniforms;
    u.uTravel.value = this.travel;
    u.uLen.value = Math.max(0.5, speed * exposure);
    u.uTwist.value = twist;
    u.uIntensity.value = warp;
    u.uPixelRatio.value = pixelRatio;
    u.uResolution.value.set(width * 0.5, height * 0.5);
    this.mesh.visible = warp > 0.002;
  }

  setColor(c: THREE.Color): void {
    this.material.uniforms.uTail.value.copy(c).lerp(new THREE.Color(1, 1, 1), 0.25);
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}
