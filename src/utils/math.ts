import * as THREE from 'three';

export const clamp = (v: number, a: number, b: number): number => Math.min(b, Math.max(a, v));
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const invLerp = (a: number, b: number, v: number): number => clamp((v - a) / (b - a), 0, 1);
export const smoothstep = (a: number, b: number, v: number): number => {
  const t = invLerp(a, b, v);
  return t * t * (3 - 2 * t);
};
export const easeInOutCubic = (t: number): number =>
  t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
export const easeOutCubic = (t: number): number => 1 - Math.pow(1 - clamp(t, 0, 1), 3);
export const easeInCubic = (t: number): number => {
  const c = clamp(t, 0, 1);
  return c * c * c;
};
export const easeInExpo = (t: number): number => (t <= 0 ? 0 : Math.pow(2, 10 * clamp(t, 0, 1) - 10));

/** Frame-rate independent exponential damping factor. */
export const damp = (lambda: number, dt: number): number => 1 - Math.exp(-lambda * dt);

/** Deterministic PRNG (mulberry32) so procedural content is identical every run. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function randomOnSphere(r: () => number, out = new THREE.Vector3()): THREE.Vector3 {
  const u = r() * 2 - 1;
  const th = r() * Math.PI * 2;
  const s = Math.sqrt(1 - u * u);
  return out.set(s * Math.cos(th), u, s * Math.sin(th));
}

/** Smooth 1D value noise for camera shake etc. */
export function noise1(x: number, seed = 0): number {
  const i = Math.floor(x);
  const f = x - i;
  const h = (n: number) => {
    const s = Math.sin((n + seed * 57.13) * 127.1) * 43758.5453;
    return (s - Math.floor(s)) * 2 - 1;
  };
  const u = f * f * (3 - 2 * f);
  return h(i) * (1 - u) + h(i + 1) * u;
}

/** Recursively dispose geometries, materials and textures in an object tree. */
export function disposeObject(root: THREE.Object3D): void {
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.geometry) mesh.geometry.dispose();
    const mat = mesh.material as THREE.Material | THREE.Material[] | undefined;
    if (mat) {
      const mats = Array.isArray(mat) ? mat : [mat];
      for (const m of mats) disposeMaterial(m);
    }
  });
}

/** Dispose a material and the textures assigned to its standard map slots. Shader uniforms are owned by their creators. */
export function disposeMaterial(m: THREE.Material): void {
  for (const key of Object.keys(m)) {
    const value = (m as unknown as Record<string, unknown>)[key];
    if (value instanceof THREE.Texture && !value.userData.shared) value.dispose();
  }
  m.dispose();
}
