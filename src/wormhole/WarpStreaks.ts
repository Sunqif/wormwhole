import * as THREE from 'three';
import { rng } from '../utils/math';

/**
 * Light-speed star streaks. Thousands of stars are laid out in a deep
 * cylinder around the camera's view axis (in camera space) and rush past
 * the viewer; each one is drawn as a thin line from its current position
 * back along the direction it came from, with the length set by the speed
 * (motion blur). At low warp they are short dashes; as warp builds they
 * stretch into long converging streaks, and they settle back into drifting
 * stars as the ship drops out of warp.
 *
 * Depth cues: streak width and brightness follow perspective (a star that
 * passes close is thick and bright, a distant one is a hairline), stars have
 * individual colour temperatures, and a sparse set of very close stars whips
 * past the camera for strong parallax.
 */
export class WarpStreaks {
  readonly mesh: THREE.Mesh;
  private readonly geometry: THREE.InstancedBufferGeometry;
  private readonly material: THREE.ShaderMaterial;
  private travel = 0;
  private readonly depth = 5600;

  constructor(count = 7000) {
    const r = rng(4242);
    const base = new THREE.PlaneGeometry(1, 1);
    base.translate(0, 0.5, 0); // x in [-0.5, 0.5] across, y in [0, 1] head -> tail
    this.geometry = new THREE.InstancedBufferGeometry();
    this.geometry.index = base.index;
    this.geometry.setAttribute('position', base.getAttribute('position'));
    const data = new Float32Array(count * 4);
    const extra = new Float32Array(count * 2);
    for (let i = 0; i < count; i++) {
      // radius: a wide, uniform-in-area volume (stars spread evenly across the sky, as in real
      // flight through a star field) plus an inner population for the converging core
      const inner = r() < 0.15;
      const rad = inner ? 0.03 + r() * 0.17 : 0.06 + Math.sqrt(r()) * 0.94;
      // angle, radius, depth phase, brightness
      data.set([r() * Math.PI * 2, rad, r(), Math.pow(r(), 3.0)], i * 4);
      // colour temperature (0 warm .. 1 hot blue), density key
      extra.set([Math.pow(r(), 0.7), r()], i * 2);
    }
    this.geometry.setAttribute('aData', new THREE.InstancedBufferAttribute(data, 4));
    this.geometry.setAttribute('aExtra', new THREE.InstancedBufferAttribute(extra, 2));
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
        uRadius: { value: 2400 },
        uTwist: { value: 0 },
        uIntensity: { value: 0 },
        uDensity: { value: 1 },
        uClear: { value: 0 },
        uClearAt: { value: new THREE.Vector3(0, 0, 0.3) },
        uPixelRatio: { value: 1 },
        uResolution: { value: new THREE.Vector2(1, 1) },
        uHead: { value: new THREE.Color(0.92, 0.95, 1.0) },
        uTail: { value: new THREE.Color(0.35, 0.45, 1.0) },
      },
      vertexShader: /* glsl */ `
        attribute vec4 aData;
        attribute vec2 aExtra;
        uniform float uTravel, uDepth, uLen, uRadius, uTwist, uPixelRatio, uDensity, uClear;
        uniform vec3 uClearAt;
        uniform vec2 uResolution;
        varying float vY;
        varying float vX;
        varying float vA;
        varying float vB;
        varying float vT;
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
          // perspective thickness: a star passing close is a thick bright bar, a far one a hairline
          float pr = 260.0 / max(length(vec2(rad, zHead)), 1.0);
          float persp = clamp(pr, 0.35, 3.2);
          float widthPx = (0.7 + aData.w * 1.1) * persp * uPixelRatio * mix(1.0, 0.45, position.y);
          p.xy += side * (position.x * max(widthPx, 0.8) * 2.0) / uResolution * p.w;
          gl_Position = p;
          vY = position.y;
          vX = position.x;
          // fade in from the far end, fade out as the star passes the camera; thin by density
          float far = smoothstep(-uDepth, -uDepth * 0.2, zHead);
          float keep = step(aExtra.y, uDensity);
          // a streak shorter than a few pixels is just a dot: let it fade, so that dropping out of
          // warp the streaks shrink and dissolve into the real star field instead of a spray of dots
          float pxLen = rad * (1.0 / max(-zHead, 1.0) - 1.0 / max(-zTail, 1.0)) * projectionMatrix[1][1] * uResolution.y;
          float streak = smoothstep(1.5, 7.0, pxLen);
          vA = far * far * (1.0 - smoothstep(-30.0, -3.0, zHead)) * keep * streak;
          // streaks give way inside the patch of bent space just ahead of the ship, so the
          // distortion is seen in the streaming sky behind it rather than covered by straight lines
          vec2 cq = (hc.xy / max(hc.w, 1e-3) - uClearAt.xy) * vec2(uResolution.x / uResolution.y, 1.0);
          vA *= 1.0 - uClear * (1.0 - smoothstep(0.45, 1.0, length(cq) / max(uClearAt.z, 1e-3)));
          // distant stars are faint (inverse-square-ish), so the vanishing point stays a deep, clean void
          vB = (0.2 + aData.w * 1.2) * (0.06 + 0.94 * smoothstep(0.03, 0.5, pr)) * mix(0.85, 1.3, clamp(pr / 3.2, 0.0, 1.0));
          vT = aExtra.x;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uHead, uTail;
        uniform float uIntensity;
        varying float vY;
        varying float vX;
        varying float vA;
        varying float vB;
        varying float vT;
        void main() {
          float across = 1.0 - smoothstep(0.1, 0.5, abs(vX));
          float along = pow(1.0 - vY, 2.4);
          // individual star colour (warm .. white .. blue), the tail shifting toward the drive colour
          vec3 warm = vec3(1.0, 0.78, 0.58);
          vec3 hot = vec3(0.7, 0.82, 1.0);
          vec3 star = vT < 0.5 ? mix(warm, vec3(1.0, 0.97, 0.94), vT * 2.0) : mix(vec3(1.0, 0.97, 0.94), hot, vT * 2.0 - 1.0);
          vec3 c = mix(star * uHead, uTail, smoothstep(0.1, 1.0, vY) * 0.7);
          // a hot point at the head of each streak
          float head = exp(-vY * 30.0) * 0.8;
          gl_FragColor = vec4(c * across * (along + head) * vA * vB * uIntensity, 1.0);
        }
      `,
    });
    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
    // positions are generated directly in camera space (projectionMatrix only)
  }

  /**
   * @param warp      0..1 visibility (0 hides the effect)
   * @param speed     apparent star speed (units/s, camera space)
   * @param exposure  motion-blur time: streak length = speed * exposure
   * @param density   0..1 fraction of stars drawn
   */
  update(dt: number, warp: number, speed: number, exposure: number, twist: number, density: number, width: number, height: number, pixelRatio: number): void {
    this.travel = (this.travel + speed * dt) % this.depth;
    const u = this.material.uniforms;
    u.uTravel.value = this.travel;
    u.uLen.value = Math.max(0.5, speed * exposure);
    u.uTwist.value = twist;
    u.uIntensity.value = warp;
    u.uDensity.value = density;
    u.uPixelRatio.value = pixelRatio;
    u.uResolution.value.set(width * 0.5, height * 0.5);
    this.mesh.visible = warp > 0.002;
  }

  /** Thin the streaks (0..1) inside a screen disc (NDC centre, NDC radius): the distortion patch ahead. */
  setClear(v: number, x = 0, y = 0, radius = 0.3): void {
    this.material.uniforms.uClear.value = v;
    this.material.uniforms.uClearAt.value.set(x, y, radius);
  }

  setColor(c: THREE.Color): void {
    this.material.uniforms.uTail.value.copy(c).lerp(new THREE.Color(1, 1, 1), 0.35);
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}
