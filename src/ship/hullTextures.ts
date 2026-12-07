import * as THREE from 'three';
import { rng } from '../utils/math';

/**
 * Procedural hull panel textures, painted on a canvas once at startup:
 * albedo with panel tone variation + panel lines, and a matching roughness map.
 */
export function createHullTextures(seed = 42): { albedo: THREE.CanvasTexture; roughness: THREE.CanvasTexture } {
  const size = 1024;
  const r = rng(seed);
  const a = document.createElement('canvas');
  const g = document.createElement('canvas');
  a.width = a.height = g.width = g.height = size;
  const ca = a.getContext('2d')!;
  const cg = g.getContext('2d')!;

  ca.fillStyle = '#c8ced6';
  ca.fillRect(0, 0, size, size);
  cg.fillStyle = '#5a5a5a';
  cg.fillRect(0, 0, size, size);

  // Recursive panel subdivision for a believable plating layout.
  const panels: [number, number, number, number][] = [];
  const split = (x: number, y: number, w: number, h: number, depth: number) => {
    if (depth > 4 || (depth > 1 && r() < 0.18) || w < 40 || h < 40) {
      panels.push([x, y, w, h]);
      return;
    }
    if (w > h ? r() < 0.75 : r() < 0.25) {
      const s = w * (0.3 + r() * 0.4);
      split(x, y, s, h, depth + 1);
      split(x + s, y, w - s, h, depth + 1);
    } else {
      const s = h * (0.3 + r() * 0.4);
      split(x, y, w, s, depth + 1);
      split(x, y + s, w, h - s, depth + 1);
    }
  };
  for (let y = 0; y < size; y += 256) for (let x = 0; x < size; x += 256) split(x, y, 256, 256, 0);

  for (const [x, y, w, h] of panels) {
    const tone = 188 + Math.floor((r() - 0.5) * 34);
    const tint = r() < 0.08 ? [70, 78, 92] : [tone, tone + 4, tone + 10];
    ca.fillStyle = `rgb(${tint[0]},${tint[1]},${tint[2]})`;
    ca.fillRect(x + 1, y + 1, w - 2, h - 2);
    const rough = 70 + Math.floor(r() * 70);
    cg.fillStyle = `rgb(${rough},${rough},${rough})`;
    cg.fillRect(x + 1, y + 1, w - 2, h - 2);

    // Panel lines
    ca.strokeStyle = 'rgba(25,30,38,0.85)';
    ca.lineWidth = 2;
    ca.strokeRect(x + 1, y + 1, w - 2, h - 2);
    cg.strokeStyle = 'rgb(200,200,200)';
    cg.lineWidth = 2;
    cg.strokeRect(x + 1, y + 1, w - 2, h - 2);

    // Rivets / fasteners
    if (r() < 0.5) {
      ca.fillStyle = 'rgba(40,45,55,0.7)';
      const n = Math.floor(w / 18);
      for (let i = 1; i < n; i++) {
        ca.fillRect(x + i * 18, y + 5, 2, 2);
        ca.fillRect(x + i * 18, y + h - 7, 2, 2);
      }
    }
    // Small hatches and warning stripes
    if (r() < 0.06 && w > 60 && h > 40) {
      ca.fillStyle = '#d98b2b';
      for (let i = 0; i < w - 10; i += 14) {
        ca.beginPath();
        ca.moveTo(x + 5 + i, y + h - 6);
        ca.lineTo(x + 12 + i, y + h - 6);
        ca.lineTo(x + 9 + i, y + h - 14);
        ca.lineTo(x + 2 + i, y + h - 14);
        ca.fill();
      }
    }
  }
  // Grime / scorch toward the rear (v near 0 = rear of lathe)
  const grad = ca.createLinearGradient(0, size, 0, size * 0.7);
  grad.addColorStop(0, 'rgba(30,28,26,0.55)');
  grad.addColorStop(1, 'rgba(30,28,26,0)');
  ca.fillStyle = grad;
  ca.fillRect(0, size * 0.7, size, size * 0.3);

  const albedo = new THREE.CanvasTexture(a);
  albedo.colorSpace = THREE.SRGBColorSpace;
  albedo.wrapS = albedo.wrapT = THREE.RepeatWrapping;
  albedo.anisotropy = 8;
  const roughness = new THREE.CanvasTexture(g);
  roughness.wrapS = roughness.wrapT = THREE.RepeatWrapping;
  roughness.anisotropy = 8;
  return { albedo, roughness };
}
