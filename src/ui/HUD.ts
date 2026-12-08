import { el, corners, setText, setWidth, fmt, setHtml } from './dom';
import { bi } from './fonts';
import { PHASE_ORDER, PHASE_LABELS, Phase } from '../sequence/PhaseTimeline';

export interface HudData {
  fps: number;
  speed: number;
  inWarp: boolean;
  enginePower: number;
  energy: number;
  warpStatus: string;
  warpCharge: number;
  warpHot: boolean;
  coords: { x: number; y: number; z: number };
  distance: number;
  sector: string;
  universe: string;
  phase: Phase | null;
  freePhase: Phase;
  journey: number;
  cinematic: boolean;
  target: { x: number; y: number; visible: boolean; onScreen: boolean; angle: number; size: number } | null;
  boosting: boolean;
}

export const DRIVE_TIERS: [string, string][] = [
  ['喷气', 'JET'],
  ['超音速', 'SUPERSONIC'],
  ['超级推进', 'OVERDRIVE'],
  ['曲率驱动', 'WARP DRIVE'],
];

/** The cockpit HUD overlay (DOM). */
export class HUD {
  readonly root: HTMLElement;
  readonly topBar: HTMLElement;
  readonly btnDemo: HTMLButtonElement;
  readonly btnDirector: HTMLButtonElement;
  readonly btnMute: HTMLButtonElement;
  readonly btnMap: HTMLButtonElement;
  readonly btnHud: HTMLButtonElement;
  readonly volume: HTMLInputElement;

  private readonly fps: HTMLElement;
  private readonly speedNum: HTMLElement;
  private readonly speedUnit: HTMLElement;
  private readonly engineVal: HTMLElement;
  private readonly engineBar: HTMLElement;
  private readonly energyVal: HTMLElement;
  private readonly energyBar: HTMLElement;
  private readonly energyBarWrap: HTMLElement;
  private readonly warpVal: HTMLElement;
  private readonly warpBar: HTMLElement;
  private readonly warpStatus: HTMLElement;
  private readonly cx: HTMLElement;
  private readonly cy: HTMLElement;
  private readonly cz: HTMLElement;
  private readonly dist: HTMLElement;
  private readonly sector: HTMLElement;
  private readonly universe: HTMLElement;
  private readonly phaseDots: HTMLElement[] = [];
  private readonly phaseName: HTMLElement;
  private readonly phaseDesc: HTMLElement;
  private readonly journey: HTMLElement;
  private readonly alert: HTMLElement;
  private readonly prompt: HTMLElement;
  private readonly countdown: HTMLElement;
  private readonly titleCard: HTMLElement;
  private readonly tcLetter: HTMLElement;
  private readonly tcZh: HTMLElement;
  private readonly tcTitle: HTMLElement;
  private readonly tcSub: HTMLElement;
  private readonly toastEl: HTMLElement;
  private readonly target: HTMLElement;
  private readonly targetBox: HTMLElement;
  private readonly targetTag: HTMLElement;
  private readonly targetArrow: HTMLElement;
  private readonly damage: HTMLElement;
  private readonly hints: HTMLElement;
  private readonly driveChips: HTMLElement[] = [];
  private readonly driveName: HTMLElement;
  private driveShown = -1;
  private titleTimer = 0;
  private toastTimer = 0;
  private alertTimer = 0;

  constructor(parent: HTMLElement) {
    this.root = el('div', { class: 'hud' });

    // ---- brand + phase track
    this.sector = el('div', { class: 'brand-sub' });
    this.universe = el('div', { class: 'brand-sub' });
    const track = el('div', { class: 'phase-track' });
    for (const p of PHASE_ORDER) {
      const d = el('div', { class: 'phase-dot', title: `${PHASE_LABELS[p].zh} · ${PHASE_LABELS[p].title}` }, [PHASE_LABELS[p].letter]);
      this.phaseDots.push(d);
      track.append(d);
    }
    this.phaseName = el('div', { class: 'phase-name' });
    this.phaseDesc = el('div', { class: 'phase-desc' });
    this.journey = el('i');
    const brand = el('div', { class: 'panel hud-brand' }, [
      ...corners(),
      el('div', { class: 'brand-title', html: 'PROJECT <span>WORMHOLE</span>' }),
      el('div', { class: 'brand-zh' }, ['虫洞计划']),
      this.universe,
      this.sector,
      track,
      this.phaseName,
      this.phaseDesc,
      el('div', { class: 'journey' }, [this.journey]),
    ]);

    // ---- top-right controls
    this.btnDemo = el('button', { class: 'btn primary', title: '播放完整跃迁演示 Play the full cinematic jump (T)', html: bi('自动演示', 'AUTO DEMO') });
    this.btnDirector = el('button', { class: 'btn', title: '导演模式 Director mode (Tab)', html: bi('导演', 'DIRECTOR') });
    this.btnMute = el('button', { class: 'btn', title: '静音 Mute (V)', html: bi('声音', 'SOUND') });
    this.btnMap = el('button', { class: 'btn', title: '星图 System map (M)', html: bi('星图', 'MAP') });
    this.btnHud = el('button', { class: 'btn', title: '显示/隐藏界面 Toggle HUD (H)', html: bi('界面', 'HUD') });
    this.volume = el('input', { type: 'range', min: '0', max: '1', step: '0.01', value: '0.7', title: 'Volume' });
    this.fps = el('div', { class: 'fps' });
    this.topBar = el('div', { class: 'hud-top' }, [
      this.fps,
      this.btnDemo,
      this.btnDirector,
      this.btnMap,
      el('div', { class: 'volume' }, [this.btnMute, this.volume]),
      this.btnHud,
    ]);

    // ---- left instruments
    this.speedNum = el('div', { class: 'speed-num' }, ['0']);
    this.speedUnit = el('div', { class: 'speed-unit' }, ['KM/S']);
    this.engineVal = el('span', { class: 'value' });
    this.engineBar = el('i');
    this.energyVal = el('span', { class: 'value' });
    this.energyBar = el('i');
    this.energyBarWrap = el('div', { class: 'bar segmented' }, [this.energyBar]);
    this.warpVal = el('span', { class: 'value' });
    this.warpBar = el('i');
    this.warpStatus = el('div', { class: 'warp-status' });
    const meter = (label: string, val: HTMLElement, bar: HTMLElement | HTMLElement[], seg = false) =>
      el('div', { class: 'meter' }, [
        el('div', { class: 'meter-head' }, [el('span', { class: 'label', html: label }), val]),
        Array.isArray(bar) ? bar[0] : el('div', { class: seg ? 'bar segmented' : 'bar' }, [bar]),
      ]);
    const chips = el('div', { class: 'drive-chips' });
    DRIVE_TIERS.forEach(([zh, en], i) => {
      const c = el('div', { class: 'drive-chip', title: `${zh} · ${en} (${i + 1})`, html: `<b>${i + 1}</b><span>${zh}</span>` });
      this.driveChips.push(c);
      chips.append(c);
    });
    this.driveName = el('span', { class: 'value drive-name' });
    const left = el('div', { class: 'panel hud-side hud-left' }, [
      ...corners(),
      el('div', { class: 'label', html: bi('速度', 'SPEED') }),
      el('div', { class: 'speed-row' }, [this.speedNum, this.speedUnit]),
      el('div', { class: 'meter-head' }, [el('span', { class: 'label', html: bi('推进档位', 'DRIVE') }), this.driveName]),
      chips,
      meter(bi('引擎功率', 'ENGINE'), this.engineVal, this.engineBar, true),
      meter(bi('能量', 'ENERGY'), this.energyVal, [this.energyBarWrap]),
      el('div', { class: 'divider' }),
      el('div', { class: 'meter-head' }, [el('span', { class: 'label', html: bi('曲速引擎', 'WARP DRIVE') }), this.warpVal]),
      el('div', { class: 'bar' }, [this.warpBar]),
      el('div', { style: 'margin-top:8px' }, [this.warpStatus]),
    ]);

    // ---- right instruments
    this.cx = el('span', { class: 'value' });
    this.cy = el('span', { class: 'value' });
    this.cz = el('span', { class: 'value' });
    this.dist = el('div', { class: 'big-dist' });
    const right = el('div', { class: 'panel hud-side hud-right' }, [
      ...corners(),
      el('div', { class: 'label', html: bi('虫洞距离', 'DISTANCE') }),
      this.dist,
      el('div', { class: 'divider' }),
      el('div', { class: 'label', html: bi('坐标', 'COORDINATES') }),
      el('div', { class: 'kv' }, [
        el('span', { class: 'label' }, ['X']), this.cx,
        el('span', { class: 'label' }, ['Y']), this.cy,
        el('span', { class: 'label' }, ['Z']), this.cz,
      ]),
    ]);

    // ---- reticle
    const reticle = el('div', {
      class: 'reticle',
      html: `<svg viewBox="-32 -32 64 64" fill="none" stroke="currentColor">
        <g stroke="rgba(160,230,255,0.85)" stroke-width="1">
          <circle r="14" stroke-dasharray="4 6"/>
          <path d="M-30 0 H-20 M20 0 H30 M0 -30 V-20 M0 20 V30"/>
          <circle r="1.5" fill="rgba(160,230,255,0.9)"/>
        </g></svg>`,
    });

    // ---- target marker
    this.targetBox = el('div', { class: 'box' });
    this.targetTag = el('div', { class: 'tag' });
    this.targetArrow = el('div', { class: 'arrow' });
    this.target = el('div', { class: 'target' }, [this.targetBox, this.targetTag, this.targetArrow]);

    // ---- centre messages
    this.alert = el('div', { class: 'alert' });
    this.prompt = el('div', { class: 'prompt', html: '<span class="zh">按 <kbd>SPACE</kbd> 启动曲速引擎</span><span class="en">ENGAGE WARP DRIVE</span>' });
    const center = el('div', { class: 'center-msg' }, [this.alert, this.prompt]);
    this.countdown = el('div', { class: 'countdown' });
    this.tcLetter = el('div', { class: 'tc-letter' });
    this.tcZh = el('div', { class: 'tc-zh' });
    this.tcTitle = el('div', { class: 'tc-title' });
    this.tcSub = el('div', { class: 'tc-sub' });
    this.titleCard = el('div', { class: 'title-card' }, [this.tcLetter, this.tcZh, this.tcTitle, this.tcSub]);
    this.toastEl = el('div', { class: 'toast' });
    this.damage = el('div', { class: 'damage' });

    this.hints = el('div', {
      class: 'hud-hints',
      html: [
        '<span><kbd>W A S D</kbd><span class="zh">推进 / 平移</span></span>',
        '<span><kbd>MOUSE</kbd><span class="zh">转向 · 右键环视</span></span>',
        '<span><kbd>1-4</kbd><span class="zh">推进档位</span></span>',
        '<span><kbd>LMB</kbd><span class="zh">开火</span></span>',
        '<span><kbd>5-0 F</kbd><span class="zh">武器</span></span>',
        '<span><kbd>L</kbd><span class="zh">探照灯</span></span>',
        '<span><kbd>G</kbd><span class="zh">模式</span></span>',
        '<span><kbd>SHIFT</kbd><span class="zh">加速</span></span>',
        '<span><kbd>M</kbd><span class="zh">星图</span></span>',
        '<span><kbd>SPACE</kbd><span class="zh">跃迁</span></span>',
        '<span><kbd>TAB</kbd><span class="zh">导演</span></span>',
        '<span><kbd>ESC</kbd><span class="zh">暂停</span></span>',
        '<span><kbd>R</kbd><span class="zh">重置</span></span>',
      ].join(''),
    });

    this.root.append(this.damage, reticle, this.target, brand, this.topBar, left, right, center, this.countdown, this.titleCard, this.toastEl, this.hints);
    parent.append(this.root);
  }

  /** Drive tier (0..3) and whether it is locked out (sequence running / no energy). */
  setDrive(tier: number, locked = false): void {
    const key = tier + (locked ? 10 : 0);
    if (key === this.driveShown) return;
    this.driveShown = key;
    this.driveChips.forEach((c, i) => {
      c.classList.toggle('active', i === tier);
      c.classList.toggle('past', i < tier);
      c.classList.toggle('locked', locked);
    });
    const [zh, en] = DRIVE_TIERS[tier];
    setHtml(this.driveName, bi(zh, en));
    this.driveName.dataset.tier = String(tier);
  }

  setAccent(hex: string, rgb: [number, number, number], hex2: string): void {
    const s = document.documentElement.style;
    s.setProperty('--accent', hex);
    s.setProperty('--accent-rgb', rgb.join(', '));
    s.setProperty('--accent2', hex2);
  }

  setVisible(v: boolean): void {
    this.root.classList.toggle('hidden', !v);
    this.btnHud.classList.toggle('active', v);
  }

  setMuted(m: boolean): void {
    setHtml(this.btnMute, m ? bi('静音', 'MUTED') : bi('声音', 'SOUND'));
    this.btnMute.classList.toggle('active', m);
  }

  setDemoActive(on: boolean): void {
    this.btnDemo.classList.toggle('active', on);
    setHtml(this.btnDemo, on ? bi('停止演示', 'STOP DEMO') : bi('自动演示', 'AUTO DEMO'));
  }

  setDirectorOpen(on: boolean): void {
    this.btnDirector.classList.toggle('active', on);
  }

  /** `text` may carry internal bilingual markup (see `bi`). */
  showAlert(text: string, seconds = 3.5, kind: 'warn' | 'info' = 'warn'): void {
    setHtml(this.alert, text);
    this.alert.classList.add('show');
    this.alert.classList.toggle('info', kind === 'info');
    this.alertTimer = seconds;
  }

  showPrompt(on: boolean): void {
    this.prompt.classList.toggle('show', on);
  }

  tickCountdown(n: number): void {
    setText(this.countdown, String(n));
    this.countdown.classList.remove('tick');
    void this.countdown.offsetWidth; // restart animation
    this.countdown.classList.add('tick');
  }

  showTitle(letter: string, title: string, sub: string, seconds = 4, zh = '', zhSub = ''): void {
    setText(this.tcLetter, letter);
    setText(this.tcZh, zh);
    setText(this.tcTitle, title);
    setHtml(this.tcSub, zhSub ? bi(zhSub, sub) : sub);
    this.titleCard.classList.add('show');
    this.titleTimer = seconds;
  }

  toast(text: string, seconds = 2.2): void {
    setHtml(this.toastEl, text);
    this.toastEl.classList.add('show');
    this.toastTimer = seconds;
  }

  hit(): void {
    this.damage.classList.add('hit');
    setTimeout(() => this.damage.classList.remove('hit'), 180);
  }

  update(dt: number, d: HudData): void {
    // timers
    if (this.titleTimer > 0 && (this.titleTimer -= dt) <= 0) this.titleCard.classList.remove('show');
    if (this.toastTimer > 0 && (this.toastTimer -= dt) <= 0) this.toastEl.classList.remove('show');
    if (this.alertTimer > 0 && (this.alertTimer -= dt) <= 0) this.alert.classList.remove('show');

    this.root.classList.toggle('cinematic', d.cinematic);
    this.fps.innerHTML = `FPS <b>${Math.round(d.fps)}</b>`;

    if (d.inWarp) {
      setText(this.speedNum, fmt(d.speed / 300, 1));
      setText(this.speedUnit, '× c');
    } else {
      setText(this.speedNum, fmt(d.speed, 0));
      setText(this.speedUnit, d.boosting ? 'KM/S · BOOST' : 'KM/S');
    }
    const ep = Math.min(150, d.enginePower * 100);
    setText(this.engineVal, `${Math.round(ep)}%`);
    setWidth(this.engineBar, ep / 1.5);
    setText(this.energyVal, `${Math.round(d.energy)}%`);
    setWidth(this.energyBar, d.energy);
    this.energyBarWrap.classList.toggle('warn', d.energy < 25);
    setText(this.warpVal, `${Math.round(d.warpCharge * 100)}%`);
    setWidth(this.warpBar, d.warpCharge * 100);
    setHtml(this.warpStatus, d.warpStatus);
    this.warpStatus.classList.toggle('hot', d.warpHot);

    setText(this.cx, fmt(d.coords.x, 1));
    setText(this.cy, fmt(d.coords.y, 1));
    setText(this.cz, fmt(d.coords.z, 1));
    if (d.inWarp) setHtml(this.dist, `— — —<small><span class="zh">穿越中</span></small>`);
    else setHtml(this.dist, `${fmt(d.distance, 0)}<small>KM</small>`);
    setText(this.sector, d.sector);
    setHtml(this.universe, d.universe);

    // phase track
    const current = d.phase ?? d.freePhase;
    const ci = PHASE_ORDER.indexOf(current);
    this.phaseDots.forEach((dot, i) => {
      dot.classList.toggle('active', i === ci);
      dot.classList.toggle('done', i < ci);
    });
    const pl = PHASE_LABELS[current];
    setHtml(this.phaseName, `${pl.letter} · ${bi(pl.zh, pl.title)}`);
    setText(this.phaseDesc, d.phase ? pl.zhSub : current === Phase.Cruise ? '自由飞行 · 手动操控' : '自由飞行 · 异常进入传感范围');
    setWidth(this.journey, d.journey * 100);

    // wormhole target marker
    const t = d.target;
    if (!t || !t.visible || d.inWarp) {
      this.target.style.opacity = '0';
    } else {
      this.target.style.opacity = d.cinematic ? '0.35' : '1';
      this.target.style.transform = `translate(${t.x.toFixed(1)}px, ${t.y.toFixed(1)}px)`;
      if (t.onScreen) {
        const s = Math.max(28, Math.min(260, t.size));
        this.targetBox.style.display = 'block';
        this.targetBox.style.width = `${s}px`;
        this.targetBox.style.height = `${s}px`;
        this.targetTag.style.display = 'block';
        this.targetTag.style.top = `${s / 2 + 8}px`;
        setText(this.targetTag, `虫洞 WORMHOLE · ${fmt(d.distance, 0)} KM`);
        this.targetArrow.style.display = 'none';
      } else {
        this.targetBox.style.display = 'none';
        this.targetTag.style.display = 'none';
        this.targetArrow.style.display = 'block';
        this.targetArrow.style.transform = `translate(-50%, -50%) rotate(${t.angle}rad)`;
      }
    }
  }
}
