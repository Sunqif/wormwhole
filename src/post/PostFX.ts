import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { LensedScenePass } from './LensedScenePass';

const FinalShader = {
  name: 'CinematicFinal',
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uResolution: { value: new THREE.Vector2(1, 1) },
    uTime: { value: 0 },
    uAberration: { value: 0.0007 },
    uRadialBlur: { value: 0 },
    uBlurCenter: { value: new THREE.Vector2(0.5, 0.5) },
    uVignette: { value: 0.9 },
    uGrain: { value: 0.035 },
    uFlash: { value: 0 },
    uFlashColor: { value: new THREE.Color(1, 1, 1) },
    uFade: { value: 0 },
    uLetterbox: { value: 0 },
    uWarpTint: { value: 0 },
    uTintColor: { value: new THREE.Color(0.4, 0.7, 1) },
    uExposure: { value: 1 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform vec2 uResolution, uBlurCenter;
    uniform float uTime, uAberration, uRadialBlur, uVignette, uGrain, uFlash, uFade, uLetterbox, uWarpTint, uExposure;
    uniform vec3 uFlashColor, uTintColor;
    varying vec2 vUv;

    float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }

    vec3 sampleCA(vec2 uv, float amt) {
      vec2 dir = uv - 0.5;
      float r = texture2D(tDiffuse, uv + dir * amt).r;
      float g = texture2D(tDiffuse, uv).g;
      float b = texture2D(tDiffuse, uv - dir * amt).b;
      return vec3(r, g, b);
    }

    void main() {
      vec2 uv = vUv;
      float dist = length(uv - 0.5);
      float ca = uAberration * (0.4 + dist * 2.0);
      vec3 col = sampleCA(uv, ca);

      // Radial zoom blur (warp speed): accumulate samples toward the blur centre.
      if (uRadialBlur > 0.001) {
        vec2 toC = uBlurCenter - uv;
        vec3 acc = col;
        float wsum = 1.0;
        for (int i = 1; i < 14; i++) {
          float f = float(i) / 14.0;
          float w = 1.0 - f;
          acc += sampleCA(uv + toC * f * uRadialBlur * 0.35, ca) * w;
          wsum += w;
        }
        col = acc / wsum;
      }

      col *= uExposure;
      // Warp tint pushes the image toward the wormhole's energy colour.
      col = mix(col, col * uTintColor * 1.6 + uTintColor * 0.02, uWarpTint * 0.35);

      // Subtle filmic grade: cool shadows, warm highlights.
      float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col += vec3(-0.004, 0.0, 0.008) * (1.0 - smoothstep(0.0, 0.3, l));

      // Vignette
      float vig = smoothstep(0.95, 0.25, dist * uVignette * 1.15);
      col *= mix(0.55, 1.0, vig);

      // Flash (HDR so it survives tone mapping as pure white) and fade to black
      col += uFlashColor * uFlash * 6.0;
      col *= 1.0 - uFade;

      // Grain
      float n = hash(uv * uResolution + fract(uTime * 13.7) * 100.0) - 0.5;
      col += n * uGrain * (0.25 + l * 0.4);

      // Letterbox bars for cinematic sequences
      float bar = uLetterbox * 0.11;
      if (uv.y < bar || uv.y > 1.0 - bar) col *= 0.0;

      gl_FragColor = vec4(max(col, 0.0), 1.0);
    }
  `,
};

/** Post-processing chain: lensed scene → bloom → cinematic finishing → tone map/sRGB. */
export class PostFX {
  readonly composer: EffectComposer;
  readonly scenePass: LensedScenePass;
  readonly bloom: UnrealBloomPass;
  readonly final: ShaderPass;
  private readonly output: OutputPass;
  private readonly target: THREE.WebGLRenderTarget;

  constructor(renderer: THREE.WebGLRenderer, bg: THREE.Scene, fg: THREE.Scene, camera: THREE.PerspectiveCamera) {
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    this.target = new THREE.WebGLRenderTarget(size.x, size.y, {
      type: THREE.HalfFloatType,
      samples: 4,
    });
    this.composer = new EffectComposer(renderer, this.target);
    this.scenePass = new LensedScenePass(bg, fg, camera);
    this.bloom = new UnrealBloomPass(new THREE.Vector2(size.x, size.y), 0.6, 0.45, 1.0);
    this.final = new ShaderPass(FinalShader);
    this.output = new OutputPass();
    this.composer.addPass(this.scenePass);
    this.composer.addPass(this.bloom);
    this.composer.addPass(this.final);
    this.composer.addPass(this.output);
  }

  get uniforms(): typeof FinalShader.uniforms {
    return this.final.uniforms as typeof FinalShader.uniforms;
  }

  setSize(w: number, h: number, pixelRatio: number): void {
    this.composer.setPixelRatio(pixelRatio);
    this.composer.setSize(w, h);
    this.uniforms.uResolution.value.set(w * pixelRatio, h * pixelRatio);
  }

  render(dt: number): void {
    this.composer.render(dt);
  }

  dispose(): void {
    this.scenePass.dispose();
    this.bloom.dispose();
    this.final.dispose();
    this.output.dispose();
    this.composer.dispose();
    this.target.dispose();
  }
}
