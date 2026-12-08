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
  /** 0..1 continuous outward flow of the compressed sky (space streaming past). */
  flow: number;
  /** Phase of the flow (cycles; advances with time and speed). */
  flowTime: number;
  /** Vortex: rotation of space (radians per flow cycle) as it streams outward. */
  twist: number;
  /** 0..1 strength of the spacetime ripples travelling outward from the vanishing point. */
  ripple: number;
  /** 0..1 spectral (rainbow) dispersion along the smear. */
  spectral: number;
  /** 0..1 warp bubble: a curved, reflective shell of bent space ahead of the ship. */
  bubble: number;
  /** Centre of the warp bubble's sphere (world). */
  bubblePos: THREE.Vector3;
  /** Radius of the warp bubble's sphere. */
  bubbleRadius: number;
  /** Strength of the expanding-space wake behind the ship (warp drive). */
  wake: number;
  /** Where the wake starts (just behind the tail). */
  wakePos: THREE.Vector3;
  wakeLength: number;
  /** 0..1 strength of the Alcubierre bubble around the ship (warp drive tier). */
  drive: number;
  /** Bubble centre (world) and [half-length along the flight axis, radius]. */
  drivePos: THREE.Vector3;
  driveSize: THREE.Vector2;
  /** point-mass lens (a weapon's singularity): xyz position, w strength 0..1 */
  singularity: THREE.Vector4;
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
  uniform float uRadius, uStrength, uSwirl, uTear, uThroat, uShock, uDispersion, uTime, uEnabled, uBeta, uSmear, uFlow, uFlowTime, uTwist, uRipple, uSpectral, uBubble, uBubbleR;
  uniform vec3 uBubblePos;
  uniform float uWake, uWakeL;
  uniform vec3 uWakePos;
  uniform float uDrive;
  uniform vec3 uDrivePos;
  uniform vec2 uDriveSize;
  uniform vec4 uSing;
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

  // Visible-light spectrum along the smear: the head of a streak is blue-white, its tail runs to red.
  vec3 spectrum(float f) {
    return vec3(smoothstep(0.15, 0.85, f) * 0.9 + 0.1, 1.0 - abs(f - 0.5) * 1.3, 1.0 - smoothstep(0.15, 0.85, f) * 0.9);
  }

  // The sky in flight: compressed by the aberration, flowing, twisting and rippling.
  //
  // The aberration in half-angle form: tan(thetaRest/2) = tan(thetaObs/2) / k, k = sqrt((1-b)/(1+b)).
  // A sky that only sits compressed looks frozen. Moving through it, every star actually slides
  // outward from the vanishing point, accelerating as it passes; we get that continuous motion
  // with two layers whose k grows geometrically over each flow cycle (a seamless zoom through
  // space), cross-faded so the wrap never shows. Each layer also turns a little as it streams
  // out (a vortex), and is motion-blurred along its own flow with a spectral spread, so stars
  // stretch into rainbow-fringed streaks that come out of the light ahead.
  vec3 fetchFlow(vec3 d, bool lite) {
    float co = dot(d, uVelDir);
    vec3 perp = d - uVelDir * co;
    float pl = length(perp);
    vec3 pn = pl > 1e-5 ? perp / pl : vec3(0.0);
    float t = pl / max(1.0 + co, 1e-4);
    // spacetime ripples: rings of refraction running outward with the flow
    if (uRipple > 0.001) {
      float lt = log(max(t, 1e-4));
      float ring = sin(lt * 7.0 - uFlowTime * 6.2832 * 1.5 + snoise(vec3(pn.xy * 2.0, uFlowTime * 0.3)) * 0.8);
      t *= 1.0 + uRipple * 0.085 * ring * smoothstep(0.02, 0.22, t);
    }
    float k0 = sqrt((1.0 - uBeta) / (1.0 + uBeta));
    vec3 axB = cross(uVelDir, pn);
    vec3 acc = vec3(0.0);
    vec3 wsum = vec3(1e-4);
    for (int L = 0; L < 2; L++) {
      float ph = fract(uFlowTime + float(L) * 0.5);
      float lw = sin(3.14159 * ph);
      float kL = k0 * exp(uFlow * 0.6 * (ph - 0.5));
      float ang = uTwist * (ph - 0.5);
      vec3 pr = pn * cos(ang) + axB * sin(ang);
      for (int i = 0; i < 7; i++) {
        if (lite && i > 0) break;
        float f = float(i) / 6.0;
        float k = kL * exp(-uSmear * 0.5 * f);
        float th = 2.0 * atan(t, k);
        vec3 s = uVelDir * cos(th) + pr * sin(th);
        vec3 w = lw * (1.0 - f * 0.7) * mix(vec3(1.0), spectrum(f), uSpectral);
        acc += fetchBg(s) * w;
        wsum += w;
      }
    }
    return acc / wsum;
  }

  // Space bent around the nose: at these speeds space piles up against the front of the ship
  // and streams back along it, a streamlined sheath of compressed space hugging the nose and
  // forward hull (a paraboloid around the flight axis, apex just ahead of the nose tip, running
  // back uBubbleR units). It has no surface of its own: light crossing it is bent, most where
  // it is seen edge-on along the hull's outline, with ripples running from the tip back along
  // it; the light it gathers runs back along its streamlines as fine filaments and glints on
  // its curve. Returns the light it adds; bends d in place and leaves the dispersion in gDisp*.
  float gDisp;
  vec3 gDispR;
  vec3 gDispB;
  vec3 warpBubble(inout vec3 d) {
    gDisp = 0.0;
    vec3 w = -uVelDir;
    const float F = 0.38;  // how tightly the sheath hugs the nose
    const float A0 = 0.6;  // rounding of its tip
    float L = uBubbleR;
    vec3 o = uCamPos - uBubblePos;
    // bounding sphere of the sheath
    vec3 oc = o + w * (L * 0.45);
    float rB = L * 0.6 + sqrt(4.0 * F * (L + A0)) + 1.5;
    float bb = dot(oc, d);
    float h = bb * bb - (dot(oc, oc) - rB * rB);
    if (h < 0.0) return vec3(0.0);
    float sh = sqrt(h);
    float tn = max(-bb - sh, 0.0);
    float tf = -bb + sh;
    if (tf <= tn) return vec3(0.0);
    // march through it: a line of sight grazing the sheath crosses the most of it, so its
    // streamlined outline appears by itself from any viewpoint
    const int N = 28;
    float dt = (tf - tn) / float(N);
    float dens = 0.0;
    vec3 accN = vec3(0.0);
    float accA = 0.0;
    for (int i = 0; i < N; i++) {
      vec3 P = o + d * (tn + (float(i) + 0.5) * dt);
      float a = dot(P, w);
      if (a < -A0 || a > L) continue;
      vec3 rp = P - w * a;
      float rho = length(rp);
      float R = sqrt(4.0 * F * (a + A0));
      float x = (rho - R) / (0.28 + 0.05 * max(a, 0.0));
      float f = exp(-x * x * 2.0) * smoothstep(-A0, 0.3, a) * (1.0 - smoothstep(0.45 * L, L, a)) * dt;
      dens += f;
      accN += rp / max(rho, 1e-4) * f;
      accA += a * f;
    }
    if (dens < 1e-4) return vec3(0.0);
    vec3 rn = normalize(accN + vec3(1e-6));
    float a = accA / dens;
    float shell = 1.0 - exp(-dens * 1.1);
    float edge = shell * shell;
    vec3 camUp = normalize((uCamWorld * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
    vec3 camRight = normalize((uCamWorld * vec4(1.0, 0.0, 0.0, 0.0)).xyz);
    vec3 b1 = normalize(cross(w, camUp) + vec3(1e-5));
    vec3 b2 = cross(w, b1);
    float phi = atan(dot(rn, b2), dot(rn, b1));
    float nA = snoise(vec3(phi * 1.3, a * 0.3 - uFlowTime * 2.2, 3.1));
    // ripples running from the tip back along the hull
    float wave = sin(a * 1.8 - uFlowTime * 12.0 + nA * 1.2);
    float amt = uBubble;
    // light is pushed out around the sheath, as space streams around the nose
    vec3 off = rn * (0.09 * shell + 0.02 * wave * shell) * amt;
    vec3 dIn = d;
    d = normalize(dIn + off);
    gDisp = amt * shell;
    gDispR = normalize(dIn + off * 0.65);
    gDispB = normalize(dIn + off * 1.45);
    // the streaming light ahead, thrown back off the curve of the sheath
    vec3 refl = min(fetchBg(aberrateDir(normalize(-rn * 0.35 + uVelDir), uBeta)) * 1.5, vec3(2.5));
    // light racing back along it in dashes
    float dash = pow(0.5 + 0.5 * sin(a * 1.3 - uFlowTime * 15.0 + phi * 3.0 + nA), 3.0);
    // glint on its upper-left flank
    float sa = sin(uFlowTime * 0.15) * 0.3;
    vec3 h1 = normalize(camUp * cos(0.7 + sa) - camRight * sin(0.7 + sa));
    float glint = pow(max(dot(rn, h1), 0.0), 3.0);
    // light piling up against the tip
    float tip = exp(-(a + A0) * 0.7);
    vec3 cool = vec3(0.8, 0.9, 1.0);
    vec3 add = edge * (cool * (0.14 + 0.45 * dash + 0.5 * tip) + refl * (0.45 + 0.9 * glint)) + shell * (refl * 0.08 + cool * 0.03);
    return add * amt;
  }

  // Warp-drive wake: behind the ship space is expanding (the Alcubierre metric stretches space
  // aft as it squeezes it ahead). A widening cone of stretched space trails the tail; crests of
  // the expansion run back from the hull, spacing out as they go, so the sky seen through the
  // wake is pushed outward from the flight axis in moving rings. Bends d in place.
  vec3 warpWake(inout vec3 d) {
    vec3 w = -uVelDir;
    float L = uWakeL;
    vec3 o = uCamPos - uWakePos;
    float Rm = 2.5 + L * 0.3;
    vec3 oc = o - w * (L * 0.5);
    float rB = sqrt(L * L * 0.25 + Rm * Rm);
    float bb = dot(oc, d);
    float h = bb * bb - (dot(oc, oc) - rB * rB);
    if (h < 0.0) return vec3(0.0);
    float sh = sqrt(h);
    float tn = max(-bb - sh, 0.0);
    float tf = -bb + sh;
    if (tf <= tn) return vec3(0.0);
    const int N = 24;
    float dt = (tf - tn) / float(N);
    vec3 acc = vec3(0.0);
    float glow = 0.0;
    for (int i = 0; i < N; i++) {
      vec3 P = o + d * (tn + (float(i) + 0.5) * dt);
      float a = dot(P, w);
      if (a < 0.0 || a > L) continue;
      vec3 rp = P - w * a;
      float rho = length(rp);
      float R = 2.5 + a * 0.3;
      float inside = exp(-rho * rho / (R * R) * 2.2);
      float fade = smoothstep(0.0, 4.0, a) * (1.0 - smoothstep(0.5 * L, L, a));
      // crests spacing out as they recede: the space between them is being stretched
      float ph = log(1.0 + a * 0.18) * 2.2 - uFlowTime * 2.4;
      float crest = pow(0.5 + 0.5 * cos(6.2831853 * ph), 5.0);
      float f = inside * fade * dt;
      acc += rp / max(rho, 1e-3) * f * (0.35 + crest);
      glow += f * crest * smoothstep(0.2, 0.9, rho / R);
    }
    float k = uWake / Rm;
    d = normalize(d + acc * k * 0.05);
    // stretched space: the light coming through it is red-shifted
    return vec3(1.0, 0.62, 0.42) * glow * k * 0.025;
  }

  // ray segment [t0, t1] inside the scaled ellipsoid |S| < R (S0, Sd: the ray in scaled space)
  vec2 ellSeg(vec3 S0, vec3 Sd, float R) {
    float A = dot(Sd, Sd);
    float B = dot(S0, Sd);
    float C = dot(S0, S0) - R * R;
    float h = B * B - A * C;
    if (h <= 0.0) return vec2(1.0, -1.0);
    h = sqrt(h);
    return vec2((-B - h) / A, (-B + h) / A);
  }

  void driveSample(vec3 P, vec3 v, float Lz, float Rr, float t, inout vec3 push, inout float blue, inout float red, inout float ring, inout vec3 ringN, inout float rim) {
    float x = dot(P, v);
    vec3 rp = P - v * x;
    float rho = length(rp);
    float r = length(vec2(x / Lz, rho / Rr));
    float q = (r - 1.0) / 0.085;
    float wall = exp(-q * q);
    float c = x / (Lz * max(r, 1e-3));
    float theta = c * wall;
    // ahead the crests run inward and crowd together; behind they run out and spread apart
    // rings round the flight axis: crowding in toward the nose ahead, opening out behind
    float ph = c > 0.0 ? sqrt(1.0 - c) * 11.0 + uFlowTime * 1.3 : (1.0 + c) * (1.0 + c) * 4.5 - uFlowTime * 0.9;
    float sn = 0.5 + 0.5 * sin(ph * 6.2831853);
    float rip = 0.78 + 0.22 * sn * sn * sn;
    vec3 nrm = normalize(v * (x / (Lz * Lz)) + rp / (Rr * Rr) + vec3(1e-6));
    push -= nrm * theta * rip * t;
    blue += max(theta, 0.0) * rip * t;
    red += max(-theta, 0.0) * rip * t;
    rim += wall * t;
    float s2 = clamp(1.0 - c * c, 0.0, 1.0);
    float e = s2 * s2 * s2 * s2 * wall;
    ring += e * t;
    ringN += rp / max(rho, 1e-3) * e * t;
  }

  // The warp bubble itself, after the Alcubierre metric. The ship rides in a flat pocket of space
  // whose wall is an ellipsoid (half-length uDriveSize.x along the flight axis, radius .y), big
  // enough that the chase camera rides inside it too. The expansion of space is
  // theta = v (x / r) df/dr: it lives on the wall, is negative ahead of the ship (space
  // contracts), positive behind (space expands) and zero beside it. Light seen through the wall
  // ahead is drawn in toward the axis, with bright crests converging on the ship and crowding
  // together, blue-shifted; behind it is pushed out, crests streaming away and spreading apart,
  // red-shifted. The exotic energy that holds the bubble open sits in a ring around its equator,
  // seen as a violet shimmer; where the sight line grazes the wall it lights up as a thin rim.
  vec3 warpDrive(inout vec3 d) {
    vec3 v = uVelDir;
    vec3 o = uCamPos - uDrivePos;
    float Lz = uDriveSize.x;
    float Rr = uDriveSize.y;
    // scaled space: the wall is the unit sphere
    float ox = dot(o, v);
    float dx = dot(d, v);
    vec3 S0 = v * (ox / Lz) + (o - v * ox) / Rr;
    vec3 Sd = v * (dx / Lz) + (d - v * dx) / Rr;
    vec2 outer = ellSeg(S0, Sd, 1.26);
    if (outer.y <= max(outer.x, 0.0)) return vec3(0.0);
    vec2 inner = ellSeg(S0, Sd, 0.74);
    vec3 push = vec3(0.0);
    float blue = 0.0;
    float red = 0.0;
    float ring = 0.0;
    float rim = 0.0;
    vec3 ringN = vec3(0.0);
    // the wall is crossed in up to two pieces: [outer.x, inner.x] and [inner.y, outer.y]
    vec2 segA = inner.y > inner.x ? vec2(outer.x, inner.x) : outer;
    vec2 segB = inner.y > inner.x ? vec2(inner.y, outer.y) : vec2(0.0);
    const int N = 18;
    for (int s = 0; s < 2; s++) {
      vec2 sg = s == 0 ? segA : segB;
      sg.x = max(sg.x, 0.0);
      if (sg.y <= sg.x) continue;
      float dt = (sg.y - sg.x) / float(N);
      for (int i = 0; i < N; i++) {
        vec3 P = o + d * (sg.x + (float(i) + 0.5) * dt);
        driveSample(P, v, Lz, Rr, dt, push, blue, red, ring, ringN, rim);
      }
    }
    float k = uDrive / Rr;
    vec3 dIn = d;
    // the exotic ring bends light too, outward from the axis, with a shimmer running round it
    float sw = 0.7 + 0.3 * sin(uFlowTime * 5.0 + dot(ringN, vec3(3.1, 1.7, 2.3)));
    vec3 off = (push * 0.32 + ringN * 0.08 * sw) * k;
    d = normalize(dIn + off);
    float dz = clamp(length(off) * 14.0, 0.0, 1.0) * uDrive;
    if (dz > gDisp) {
      gDisp = dz;
      gDispR = normalize(dIn + off * 0.55);
      gDispB = normalize(dIn + off * 1.6);
    }
    // a thin bright rim where the sight line runs along the wall
    float rm = rim * k;
    rm = rm * rm * rm;
    float fb = blue / max(blue + red, 1e-4);
    vec3 rimCol = mix(vec3(1.2, 0.5, 0.28), vec3(0.4, 0.75, 1.4), fb);
    vec3 col = vec3(0.35, 0.68, 1.35) * blue * 0.025 + vec3(1.25, 0.5, 0.22) * red * 0.02 + vec3(0.75, 0.42, 1.3) * ring * 0.005 * sw;
    return col * k * Rr + rimCol * min(rm * 0.1, 0.3) * uDrive;
  }

  // A small artificial black hole (the singularity weapon): light passing it is bent round toward
  // the mass by alpha = thetaE^2 / theta, drawing an Einstein ring of the sky behind it.
  void singLens(inout vec3 d) {
    vec3 toP = uSing.xyz - uCamPos;
    float dist = length(toP);
    if (dist < 1.0) return;
    vec3 n = toP / dist;
    float c = dot(d, n);
    if (c <= 0.0) return;
    vec3 perp = n - d * c;
    float s = length(perp);
    float theta = asin(clamp(s, 0.0, 1.0));
    float thetaE = uSing.w * 30.0 / dist;
    if (theta > thetaE * 14.0) return;
    float alpha = thetaE * thetaE / max(theta, thetaE * 0.35);
    vec3 toward = s > 1e-6 ? perp / s : vec3(0.0);
    d = normalize(d + toward * min(alpha, 1.2));
  }

  void main() {
    vec4 vp = uInvProj * vec4(vUv * 2.0 - 1.0, 1.0, 1.0);
    vec3 d = normalize((uCamWorld * vec4(normalize(vp.xyz / vp.w), 0.0)).xyz);

    // Relativistic aberration: moving at a large fraction of c, light from the whole sky is
    // compressed toward the direction of travel, so space ahead appears squeezed together and
    // the stars stream backward as speed builds (and spring back out as the ship slows).
    // For the observed direction d we look up the rest-frame direction it came from.
    // space bent around the ship by the drive: the sheath ahead of the nose, the wake behind
    vec3 shell = vec3(0.0);
    gDisp = 0.0;
    vec3 d0 = d;
    if (uBeta > 0.001 && uBubble > 0.001) shell = warpBubble(d);
    if (uWake > 0.001) shell += warpWake(d);
    if (uDrive > 0.001) shell += warpDrive(d);
    if (uSing.w > 0.001) singLens(d);
    bool bent = dot(d, d0) < 0.9999999;

    vec3 tint = vec3(1.0);
    bool aberrate = uBeta > 0.001;
    vec3 dObs = d;
    if (aberrate) {
      float co = dot(d, uVelDir);
      d = aberrateDir(d, uBeta);
      // Doppler: a faint blue shift and brightening ahead, red and dimmer toward the edges
      float D = sqrt(1.0 - uBeta * uBeta) / (1.0 - uBeta * co);
      float k = clamp(uBeta * 1.6, 0.0, 1.0);
      // relativistic beaming: streaming at light speed, the light ahead is concentrated into a
      // bright core the stars pour out of (strongest while space is flowing)
      float bright = mix(clamp(mix(1.0, D, 0.35), 0.7, 1.35), clamp(pow(D, 2.4), 0.45, 3.2), clamp(uFlow, 0.0, 1.0));
      tint = mix(vec3(1.0), mix(vec3(1.05, 0.82, 0.7), vec3(0.85, 0.95, 1.15), smoothstep(0.8, 1.6, D)) * bright, k);
    }
    if (uEnabled < 0.5) {
      vec3 base = aberrate ? fetchFlow(dObs, false) : bent ? fetchBg(dObs) : texture2D(tBg, vUv).rgb;
      if (aberrate && gDisp > 0.001) {
        // colour fringes of the bent light (only the difference, so brightness is kept)
        vec3 c0 = fetchFlow(dObs, true);
        vec3 fr = vec3(fetchFlow(gDispR, true).r - c0.r, 0.0, fetchFlow(gDispB, true).b - c0.b);
        base = max(base + fr * 0.35 * min(gDisp, 1.0), 0.0);
      }
      gl_FragColor = vec4(base * tint + shell, 1.0);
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
      // unbent rays read the screen directly (no cube-map blend at the frame edges)
      col = (!aberrate && !bent && lensAmt < 1e-6 && abs(drag) < 1e-6) ? texture2D(tBg, vUv).rgb : fetchBg(normalize(s));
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

    gl_FragColor = vec4(col * tint + shell, 1.0);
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
      flow: 0,
      flowTime: 0,
      twist: 0,
      ripple: 0,
      spectral: 0,
      bubble: 0,
      bubblePos: new THREE.Vector3(),
      bubbleRadius: 17,
      wake: 0,
      wakePos: new THREE.Vector3(),
      wakeLength: 60,
      drive: 0,
      drivePos: new THREE.Vector3(),
      driveSize: new THREE.Vector2(13, 8),
      singularity: new THREE.Vector4(),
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
        uFlow: { value: 0 },
        uFlowTime: { value: 0 },
        uTwist: { value: 0 },
        uRipple: { value: 0 },
        uSpectral: { value: 0 },
        uBubble: { value: 0 },
        uBubbleR: { value: 17 },
        uBubblePos: { value: new THREE.Vector3() },
        uWake: { value: 0 },
        uWakeL: { value: 60 },
        uWakePos: { value: new THREE.Vector3() },
        uDrive: { value: 0 },
        uDrivePos: { value: new THREE.Vector3() },
        uDriveSize: { value: new THREE.Vector2(13, 8) },
        uSing: { value: new THREE.Vector4() },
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
    u.uFlow.value = Math.min(1.5, Math.max(0, p.flow));
    // keep the phase small for float precision; the shader only needs it modulo a few cycles
    u.uFlowTime.value = p.flowTime % 400;
    u.uTwist.value = p.twist;
    u.uRipple.value = Math.min(1, Math.max(0, p.ripple));
    u.uSpectral.value = Math.min(1, Math.max(0, p.spectral));
    u.uBubble.value = Math.min(1.5, Math.max(0, p.bubble));
    u.uBubbleR.value = p.bubbleRadius;
    u.uBubblePos.value.copy(p.bubblePos);
    u.uWake.value = Math.min(1.5, Math.max(0, p.wake));
    u.uWakeL.value = p.wakeLength;
    u.uWakePos.value.copy(p.wakePos);
    u.uDrive.value = Math.min(1.5, Math.max(0, p.drive));
    u.uDrivePos.value.copy(p.drivePos);
    u.uDriveSize.value.copy(p.driveSize);
    u.uSing.value.copy(p.singularity);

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
