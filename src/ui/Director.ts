import { el, corners, setText } from './dom';
import { bi } from './fonts';

export interface DirectorSettings {
  wormholeHue: number;
  warpSpeed: number;
  shipSpeed: number;
  cameraDistance: number;
  fxIntensity: number;
  nebulaDensity: number;
  renderScale: number;
}

export const DEFAULT_SETTINGS: DirectorSettings = {
  wormholeHue: 0.56,
  warpSpeed: 1,
  shipSpeed: 1,
  cameraDistance: 1,
  fxIntensity: 1,
  nebulaDensity: 0.22,
  renderScale: 1,
};

const STORAGE_KEY = 'project-wormhole.director.v1';

export function loadSettings(): DirectorSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const saved = JSON.parse(raw) as Partial<DirectorSettings> & { v?: number };
      // v2: space defaults to black; older saves keep everything but the nebula setting
      if ((saved.v ?? 1) < 3) delete saved.nebulaDensity;
      return { ...DEFAULT_SETTINGS, ...saved };
    }
  } catch {
    /* storage unavailable */
  }
  return { ...DEFAULT_SETTINGS };
}

function saveSettings(s: DirectorSettings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...s, v: 3 }));
  } catch {
    /* ignore */
  }
}

interface SliderDef {
  key: keyof DirectorSettings;
  label: string;
  zh: string;
  min: number;
  max: number;
  step: number;
  format: (v: number) => string;
  hue?: boolean;
}

const SLIDERS: SliderDef[] = [
  { key: 'wormholeHue', label: 'WORMHOLE COLOUR', zh: '虫洞颜色', min: 0, max: 1, step: 0.005, format: (v) => `${Math.round(v * 360)}°`, hue: true },
  { key: 'warpSpeed', label: 'WARP SPEED', zh: '跃迁节奏', min: 0.5, max: 2, step: 0.05, format: (v) => `${v.toFixed(2)}×` },
  { key: 'shipSpeed', label: 'SHIP SPEED', zh: '飞船速度', min: 0.5, max: 3, step: 0.05, format: (v) => `${v.toFixed(2)}×` },
  { key: 'cameraDistance', label: 'CAMERA DISTANCE', zh: '镜头距离', min: 0.6, max: 2.4, step: 0.05, format: (v) => `${v.toFixed(2)}×` },
  { key: 'fxIntensity', label: 'FX INTENSITY', zh: '特效强度', min: 0, max: 2, step: 0.05, format: (v) => `${Math.round(v * 100)}%` },
  { key: 'nebulaDensity', label: 'NEBULA DENSITY', zh: '星云密度', min: 0, max: 2, step: 0.05, format: (v) => `${Math.round(v * 100)}%` },
  { key: 'renderScale', label: 'RENDER SCALE', zh: '渲染精度', min: 0.5, max: 1.25, step: 0.05, format: (v) => `${Math.round(v * 100)}%` },
];

const PRESETS: [string, number][] = [
  ['#5fd2ff', 0.56],
  ['#9a6bff', 0.72],
  ['#ff6a3d', 0.04],
  ['#3dffa8', 0.42],
  ['#ffd24a', 0.13],
  ['#ff4fb8', 0.88],
];

/** Director mode: live art-direction controls for the whole experience. */
export class Director {
  readonly root: HTMLElement;
  readonly settings: DirectorSettings;
  onChange: (s: DirectorSettings, key: keyof DirectorSettings) => void = () => undefined;
  onAction: (a: 'demo' | 'warp' | 'reset' | 'defaults') => void = () => undefined;
  private readonly inputs = new Map<keyof DirectorSettings, { input: HTMLInputElement; value: HTMLElement; def: SliderDef }>();

  constructor(parent: HTMLElement, settings: DirectorSettings) {
    this.settings = settings;
    this.root = el('div', { class: 'panel director' }, [
      ...corners(),
      el('h3', { html: bi('导演模式', 'DIRECTOR MODE') }),
      el('div', { class: 'hint' }, ['实时调整画面，立即生效并自动保存 · Live art direction']),
    ]);
    for (const def of SLIDERS) {
      const value = el('span', { class: 'value' });
      const input = el('input', {
        type: 'range',
        min: String(def.min),
        max: String(def.max),
        step: String(def.step),
        class: def.hue ? 'hue' : '',
      });
      input.value = String(settings[def.key]);
      input.addEventListener('input', () => {
        this.settings[def.key] = Number(input.value);
        this.refresh(def.key);
        saveSettings(this.settings);
        this.onChange(this.settings, def.key);
      });
      const block = el('div', { class: 'ctrl' }, [el('div', { class: 'ctrl-head' }, [el('span', { class: 'label', html: bi(def.zh, def.label) }), value]), input]);
      if (def.hue) {
        const sw = el('div', { class: 'swatches' });
        for (const [color, hue] of PRESETS) {
          const s = el('div', { class: 'swatch', style: `background:${color}`, title: color });
          s.addEventListener('click', () => this.set('wormholeHue', hue));
          sw.append(s);
        }
        block.append(sw);
      }
      this.root.append(block);
      this.inputs.set(def.key, { input, value, def });
      this.refresh(def.key);
    }
    const mk = (label: string, action: 'demo' | 'warp' | 'reset' | 'defaults', primary = false) => {
      const b = el('button', { class: primary ? 'btn primary' : 'btn', html: label });
      b.addEventListener('click', () => this.onAction(action));
      return b;
    };
    this.root.append(
      el('div', { class: 'actions' }, [mk(bi('自动演示', 'AUTO DEMO'), 'demo', true), mk(bi('启动跃迁', 'ENGAGE WARP'), 'warp'), mk(bi('重置场景', 'RESET'), 'reset'), mk(bi('恢复默认', 'DEFAULTS'), 'defaults')]),
    );
    // Keep keyboard focus away from sliders so flight keys keep working.
    this.root.addEventListener('pointerup', () => (document.activeElement as HTMLElement | null)?.blur());
    parent.append(this.root);
  }

  set(key: keyof DirectorSettings, v: number): void {
    this.settings[key] = v;
    const entry = this.inputs.get(key);
    if (entry) entry.input.value = String(v);
    this.refresh(key);
    saveSettings(this.settings);
    this.onChange(this.settings, key);
  }

  resetDefaults(defaults: DirectorSettings): void {
    for (const k of Object.keys(defaults) as (keyof DirectorSettings)[]) this.set(k, defaults[k]);
  }

  private refresh(key: keyof DirectorSettings): void {
    const entry = this.inputs.get(key);
    if (!entry) return;
    const v = this.settings[key];
    setText(entry.value, entry.def.format(v));
    const pct = ((v - entry.def.min) / (entry.def.max - entry.def.min)) * 100;
    entry.input.style.setProperty('--p', `${pct}%`);
  }

  get isOpen(): boolean {
    return this.root.classList.contains('open');
  }

  toggle(force?: boolean): boolean {
    const open = force ?? !this.isOpen;
    this.root.classList.toggle('open', open);
    return open;
  }
}
