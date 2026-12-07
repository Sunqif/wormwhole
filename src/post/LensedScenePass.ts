import * as THREE from 'three';
import { Pass, FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import { NOISE_GLSL } from '../shaders/noise';

export interface LensParams {
  enabled: boolean;
  position: THREE.Vector3;
  radius: number;
  /** Einstein radius as a multiple of the throat's angular radius. */
  strength: number;
  /** Frame-dragging twist (radians at the rim). */
  swirl: number;
  /** Spacetime tearing 0..1. */
  tear: number;
  /** Throat transparency to the other universe 0..1. */
  throat: number;
  /** Shockwave ripple progress (−1 inactive). */
  shock: number;
  /** Chromatic dispersion of the lens. */
  dispersion: number;
  colorA: THREE.Color;
  colorB: THREE.Color;
  /** Ship speed as a fraction of light speed (0 = off): relativistic aberration of the sky. */
  beta: number;
  /** 0..1 radial smear of the background along the aberration flow (nebulae stretch into streaks). */
  smear: number;
  /** World-space direction of travel for the aberration. */
  velDir: THREE.Vector3;
}

const LENS_FRAG = /* glsl */ `
  uniform sampler2D tBg;
  uniform samplerCube tHere;
  uniform samplerCube tThere;
  uniform mat4 uInvProj;
  uniform mat4 uCamWorld;
  uniform mat4 uView;
  uniform mat4 uProj;
  uniform vec3 uCamPos;
  uniform vec3 uWorm;
  uniform float uRadius, uStrength, uSwirl, uTear, uThroat, uShock, uDispersion, uTime, uEnabled, uBeta, uSmear;
  uniform vec3 uVelDir;
  uniform vec3 uColorA, uColorB;
  varying vec2 vUv;
  ${NOISE_GLSL}

  vec3 rotateAround(vec3 v, vec3 axis, float ang) {
    float c = cos(ang), s = sin(ang);
    return v * c + cross(axis, v) * s + axis * dot(axis, v) * (1.0 - c);
  }

  // Fetch the (unlensed) background in direction s: screen texture when on-screen, cube map otherwise.
  vec3 fetchBg(vec3 s) {
    vec3 vd = (uView * vec4(s, 0.0)).xyz;
    vec3 cube = textureLod(tHere, s, 0.0).rgb;
    if (vd.z >= -1e-4) return cube;
    vec4 clip = uProj * vec4(vd, 1.0);
    vec2 uv = clip.xy / clip.w * 0.5 + 0.5;
    vec2 edge = min(uv, 1.0 - uv);
    float w = smoothstep(0.0, 0.12, min(edge.x, edge.y));
    if (w <= 0.0) return cube;
    return mix(cube, texture2D(tBg, uv).rgb, w);
  }

  // Rest-frame direction of the light seen along observed direction d at speed beta.
  vec3 aberrateDir(vec3 d, float beta) {
    float co = dot(d, uVelDir);
    float cr = (co - beta) / (1.0 - beta * co);
    vec3 perp = d - uVelDir * co;
    float pl = length(perp);
    perp = pl > 1e-5 ? perp / pl : vec3(0.0);
    return normalize(uVelDir * cr + perp * sqrt(max(0.0, 1.0 - cr * cr)));
  }

  // Background seen through the aberration, smeared along the flow: integrating over a range of
  // speeds stretches every nebula and star radially, away from the direction of travel.
  vec3 fetchWarped(vec3 d) {
    if (uSmear < 0.001) return fetchBg(aberrateDir(d, uBeta));
    vec3 acc = vec3(0.0);
    float wsum = 0.0;
    for (int i = 0; i < 10; i++) {
      float f = float(i) / 9.0;
      float w = 1.0 - f * 0.75;
      acc += fetchBg(aberrateDir(d, uBeta * (1.0 - uSmear * 0.55 * f))) * w;
      wsum += w;
    }
    return acc / wsum;
  }

  void main() {
    vec4 vp = uInvProj * vec4(vUv * 2.0 - 1.0, 1.0, 1.0);
    vec3 d = normalize((uCamWorld * vec4(normalize(vp.xyz / vp.w), 0.0)).xyz);

    // Relativistic aberration: moving at a large fraction of c, light from the whole sky is
    // compressed toward the direction of travel, so space ahead appears squeezed together and
    // the stars stream backward as speed builds (and spring back out as the ship slows).
    // For the observed direction d we look up the rest-frame direction it came from.
    vec3 tint = vec3(1.0);
    bool aberrate = uBeta > 0.001;
    vec3 dObs = d;
    if (aberrate) {
      float co = dot(d, uVelDir);
      d = aberrateDir(d, uBeta);
      // Doppler: a faint blue shift and brightening ahead, red and dimmer toward the edges
      float D = sqrt(1.0 - uBeta * uBeta) / (1.0 - uBeta * co);
      float k = clamp(uBeta * 1.6, 0.0, 1.0);
      tint = mix(vec3(1.0), mix(vec3(1.05, 0.82, 0.7), vec3(0.85, 0.95, 1.15), smoothstep(0.8, 1.6, D)) * clamp(mix(1.0, D, 0.35), 0.7, 1.35), k);
    }
    if (uEnabled < 0.5) {
      vec3 base = aberrate ? fetchWarped(dObs) : texture2D(tBg, vUv).rgb;
      gl_FragColor = vec4(base * tint, 1.0);
      return;
    }

    vec3 toW = uWorm - uCamPos;
    float D = length(toW);
    vec3 c = toW / D;
    float cosT = clamp(dot(d, c), -1.0, 1.0);
    float theta = acos(cosT);
    float alpha = asin(clamp(uRadius / max(D, 1e-3), 0.0, 1.0));
    vec3 e = d - c * cosT;
    float el = length(e);
    e = el > 1e-6 ? e / el : vec3(0.0, 1.0, 0.0);

    // polar angle around the wormhole centre (for tear patterns)
    vec3 camUp = normalize((uCamWorld * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
    vec3 refA = normalize(cross(c, camUp) + vec3(1e-5));
    vec3 refB = cross(refA, c);
    float psi = atan(dot(e, refB), dot(e, refA));

    // Tearing: the rim of the throat becomes jagged and unstable.
    float jag = 0.0;
    if (uTear > 0.001) jag = snoise(vec3(psi * 3.0, uTime * 1.7, 1.3)) * 0.6 + snoise(vec3(psi * 9.0, uTime * 3.1, 4.2)) * 0.4;
    float alphaEff = alpha * (1.0 + uTear * 0.18 * jag);

    // Shockwave ripple travelling outward
    float thetaR = theta;
    if (uShock >= 0.0) {
      float front = alpha * (1.0 + uShock * 9.0);
      float x = (theta - front) / max(alpha * 0.6, 1e-4);
      thetaR += sin(x * 6.2831) * exp(-x * x * 2.0) * alpha * 0.35 * (1.0 - uShock);
    }

    vec3 col;
    float t = thetaR / max(alphaEff, 1e-5);
    if (t < 1.0) {
      // ---- Inside the throat: the other universe, wrapped onto a sphere ----
      float phi = 3.14159 * pow(t, 1.8) * 0.98;
      float sw = uSwirl * 2.0 * (1.0 - t);
      vec3 s = rotateAround(c * cos(phi) + e * sin(phi), c, sw + uTime * 0.05 * uThroat);
      vec3 there = textureLod(tThere, s, 0.0).rgb;
      float edgeGlow = exp(-(1.0 - t) * 22.0);
      vec3 dark = vec3(0.0);
      col = mix(dark, there * (1.0 + 0.6 * edgeGlow), uThroat);
      col += vec3(0.85, 0.92, 1.0) * edgeGlow * (0.3 + 0.25 * uTear) * (0.4 + uThroat);
      // inner haze for the dormant state
      col += vec3(0.5, 0.55, 0.65) * 0.03 * (1.0 - uThroat) * (1.0 - t);
    } else {
      // ---- Outside: point-mass lens  beta = theta - thetaE^2 / theta ----
      float thetaE = alpha * uStrength;
      float fall = exp(-pow(thetaR / max(thetaE * 5.0, 1e-4), 2.0));
      float drag = uSwirl * exp(-(thetaR - alpha) / max(alpha * 1.4, 1e-4));
      float lensAmt = thetaE * thetaE / max(thetaR, 1e-5) * fall;
      float beta = thetaR - lensAmt;
      vec3 s = rotateAround(c * cos(beta) + e * sin(beta), c, drag);
      col = fetchBg(normalize(s));
      // chromatic dispersion only where the bending is significant
      if (uDispersion > 0.0 && lensAmt > 1e-4) {
        float k = uDispersion * 0.006;
        float bR = thetaR - lensAmt * (1.0 - k);
        float bB = thetaR - lensAmt * (1.0 + k);
        col.r = fetchBg(normalize(rotateAround(c * cos(bR) + e * sin(bR), c, drag))).r;
        col.b = fetchBg(normalize(rotateAround(c * cos(bB) + e * sin(bB), c, drag))).b;
      }
      // photon ring hugging the throat
      float pr = exp(-(t - 1.0) * 26.0);
      col += vec3(0.9, 0.95, 1.0) * pr * (0.22 + 0.2 * uTear) * (0.3 + 0.7 * uThroat);
      // Einstein-ring magnification glow
      float er = exp(-pow((thetaR - thetaE) / max(alpha * 0.08, 1e-4), 2.0));
      col *= 1.0 + er * 0.6;
    }

    // Energy cracks radiating from the rim when space is torn
    if (uTear > 0.001) {
      float rr = thetaR / max(alpha, 1e-5);
      float crack = 1.0 - abs(snoise(vec3(psi * 7.0, rr * 1.2 - uTime * 2.5, uTime * 0.6)));
      crack = pow(crack, 18.0) * exp(-max(rr - 1.0, 0.0) * 2.6) * step(0.9, rr);
      float crack2 = pow(1.0 - abs(snoise(vec3(psi * 17.0, rr * 2.4 + uTime, 7.7))), 30.0) * exp(-max(rr - 1.0, 0.0) * 4.0);
      col += vec3(0.9, 0.95, 1.0) * (crack * 0.3 + crack2 * 0.12) * uTear;
    }

    gl_FragColor = vec4(col * tint, 1.0);
  }
`;

/**
 * Scene pass that renders the far universe to an off-screen HDR target,
 * bends it through a physically-inspired wormhole lens (Einstein ring,
 * mirrored images, frame dragging, a throat that reveals the other universe),
 * then composites near geometry (ship, wormhole structure, asteroids) on top.
 */
export class LensedScenePass extends Pass {
  bgScene: THREE.Scene;
  fgScene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  readonly params: LensParams;
  private readonly bgTarget: THREE.WebGLRenderTarget;
  private readonly quad: FullScreenQuad;
  private readonly material: THREE.ShaderMaterial;
  private time = 0;
  private readonly dummyCube: THREE.CubeTexture;

  constructor(bgScene: THREE.Scene, fgScene: THREE.Scene, camera: THREE.PerspectiveCamera) {
    super();
    this.bgScene = bgScene;
    this.fgScene = fgScene;
    this.camera = camera;
    this.needsSwap = false;
    this.bgTarget = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: true });
    this.dummyCube = new THREE.CubeTexture();
    this.params = {
      enabled: true,
      position: new THREE.Vector3(),
      radius: 80,
      strength: 1.5,
      swirl: 0,
      tear: 0,
      throat: 1,
      shock: -1,
      dispersion: 1,
      colorA: new THREE.Color(0.4, 0.8, 1),
      colorB: new THREE.Color(0.6, 0.3, 1),
      beta: 0,
      smear: 0,
      velDir: new THREE.Vector3(0, 0, -1),
    };
    this.material = new THREE.ShaderMaterial({
      depthTest: false,
      depthWrite: false,
      uniforms: {
        tBg: { value: this.bgTarget.texture },
        tHere: { value: this.dummyCube },
        tThere: { value: this.dummyCube },
        uInvProj: { value: new THREE.Matrix4() },
        uCamWorld: { value: new THREE.Matrix4() },
        uView: { value: new THREE.Matrix4() },
        uProj: { value: new THREE.Matrix4() },
        uCamPos: { value: new THREE.Vector3() },
        uWorm: { value: new THREE.Vector3() },
        uRadius: { value: 80 },
        uStrength: { value: 1.5 },
        uSwirl: { value: 0 },
        uTear: { value: 0 },
        uThroat: { value: 1 },
        uShock: { value: -1 },
        uDispersion: { value: 1 },
        uTime: { value: 0 },
        uEnabled: { value: 1 },
        uBeta: { value: 0 },
        uSmear: { value: 0 },
        uVelDir: { value: new THREE.Vector3(0, 0, -1) },
        uColorA: { value: this.params.colorA },
        uColorB: { value: this.params.colorB },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
      `,
      fragmentShader: LENS_FRAG,
    });
    this.quad = new FullScreenQuad(this.material);
  }

  setCubeMaps(here: THREE.Texture, there: THREE.Texture): void {
    this.material.uniforms.tHere.value = here;
    this.material.uniforms.tThere.value = there;
  }

  setTime(t: number): void {
    this.time = t;
  }

  override setSize(width: number, height: number): void {
    this.bgTarget.setSize(width, height);
  }

  override render(renderer: THREE.WebGLRenderer, _writeBuffer: THREE.WebGLRenderTarget, readBuffer: THREE.WebGLRenderTarget): void {
    const cam = this.camera;
    const oldAutoClear = renderer.autoClear;
    renderer.autoClear = false;

    // 1) far universe -> HDR target
    renderer.setRenderTarget(this.bgTarget);
    renderer.clear(true, true, false);
    renderer.render(this.bgScene, cam);

    // 2) lens composite -> read buffer (or screen)
    const u = this.material.uniforms;
    const p = this.params;
    u.uInvProj.value.copy(cam.projectionMatrixInverse);
    u.uCamWorld.value.copy(cam.matrixWorld);
    u.uView.value.copy(cam.matrixWorldInverse);
    u.uProj.value.copy(cam.projectionMatrix);
    u.uCamPos.value.setFromMatrixPosition(cam.matrixWorld);
    u.uWorm.value.copy(p.position);
    u.uRadius.value = p.radius;
    u.uStrength.value = p.strength;
    u.uSwirl.value = p.swirl;
    u.uTear.value = p.tear;
    u.uThroat.value = p.throat;
    u.uShock.value = p.shock;
    u.uDispersion.value = p.dispersion;
    u.uTime.value = this.time;
    u.uEnabled.value = p.enabled ? 1 : 0;
    u.uBeta.value = Math.min(0.9, Math.max(0, p.beta));
    u.uSmear.value = Math.min(1, Math.max(0, p.smear));
    u.uVelDir.value.copy(p.velDir).normalize();

    renderer.setRenderTarget(this.renderToScreen ? null : readBuffer);
    renderer.clear(true, true, false);
    this.quad.render(renderer);

    // 3) near geometry on top (own depth)
    renderer.clearDepth();
    renderer.render(this.fgScene, cam);

    renderer.autoClear = oldAutoClear;
  }

  override dispose(): void {
    this.bgTarget.dispose();
    this.material.dispose();
    this.quad.dispose();
    this.dummyCube.dispose();
  }
}
