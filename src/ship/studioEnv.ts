import * as THREE from 'three';

/**
 * A soft "studio" for the ship's reflections only: a cool gradient dome (dark floor, gentle
 * horizon, dim sky) plus two long, soft strip lights. Polished metal needs something bright to
 * reflect to read as metal, but hard, intense light boxes turn flat panels into white sheets.
 * Render it once into a PMREM and dispose it.
 */
export function createStudioScene(): { scene: THREE.Scene; dispose: () => void } {
  const scene = new THREE.Scene();
  const domeGeo = new THREE.SphereGeometry(10, 48, 24);
  const domeMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    vertexShader: /* glsl */ `varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        float y = vDir.y;
        vec3 floorC = vec3(0.025, 0.028, 0.035);
        vec3 horizon = vec3(0.4, 0.43, 0.48);
        vec3 sky = vec3(0.16, 0.19, 0.25);
        vec3 c = y < 0.0 ? mix(horizon, floorC, smoothstep(0.0, 0.35, -y)) : mix(horizon, sky, smoothstep(0.0, 0.6, y));
        gl_FragColor = vec4(c, 1.0);
      }
    `,
  });
  scene.add(new THREE.Mesh(domeGeo, domeMat));
  const stripGeo = new THREE.PlaneGeometry(14, 1.2);
  const stripMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.6, 1.62, 1.7), side: THREE.DoubleSide });
  for (const [y, z, rx] of [
    [6, -3, Math.PI / 2 + 0.4],
    [4, 5, Math.PI / 2 - 0.6],
  ] as const) {
    const m = new THREE.Mesh(stripGeo, stripMat);
    m.position.set(0, y, z);
    m.rotation.x = rx;
    scene.add(m);
  }
  return {
    scene,
    dispose: () => {
      domeGeo.dispose();
      domeMat.dispose();
      stripGeo.dispose();
      stripMat.dispose();
    },
  };
}
