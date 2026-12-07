import { el, corners, setText, setWidth, fmt } from './dom';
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

/** The cockpit HUD overlay (DOM). */
export class HUD {
  readonly root: HTMLElement;
  readonly topBar: HTMLElement;
  readonly btnDemo: HTMLButtonElement;
  readonly btnDirector: HTMLButtonElement;
  readonly btnMute: HTMLButtonElement;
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
  private readonly tcTitle: HTMLElement;
  private readonly tcSub: HTMLElement;
  private readonly toastEl: HTMLElement;
  private readonly target: HTMLElement;
  private readonly targetBox: HTMLElement;
  private readonly targetTag: HTMLElement;
  private readonly targetArrow: HTMLElement;
  private readonly damage: HTMLElement;
  private readonly hints: HTMLElement;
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
      const d = el('div', { class: 'phase-dot', title: PHASE_LABELS[p].title }, [PHASE_LABELS[p].letter]);
      this.phaseDots.push(d);
      track.append(d);
    }
    this.phaseName = el('div', { class: 'phase-name' });
    this.phaseDesc = el('div', { class: 'phase-desc' });
    this.journey = el('i');
    const brand = el('div', { class: 'panel hud-brand' }, [
      ...corners(),
      el('div', { class: 'brand-title', html: 'PROJECT <span>WORMHOLE</span>' }),
      this.universe,
      this.sector,
      track,
      this.phaseName,
      this.phaseDesc,
      el('div', { class: 'journey' }, [this.journey]),
    ]);

    // ---- top-right controls
    this.btnDemo = el('button', { class: 'btn primary', title: 'Play the full cinematic jump (T)' }, ['AUTO DEMO']);
    this.btnDirector = el('button', { class: 'btn', title: 'Director mode (Tab)' }, ['DIRECTOR']);
    this.btnMute = el('button', { class: 'btn', title: 'Mute (M)' }, ['SOUND ON']);
    this.btnHud = el('button', { class: 'btn', title: 'Toggle HUD (H)' }, ['HUD']);
    this.volume = el('input', { type: 'range', min: '0', max: '1', step: '0.01', value: '0.7', title: 'Volume' });
    this.fps = el('div', { class: 'fps' });
    this.topBar = el('div', { class: 'hud-top' }, [
      this.fps,
      this.btnDemo,
      this.btnDirector,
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
        el('div', { class: 'meter-head' }, [el('span', { class: 'label' }, [label]), val]),
        Array.isArray(bar) ? bar[0] : el('div', { class: seg ? 'bar segmented' : 'bar' }, [bar]),
      ]);
    const left = el('div', { class: 'panel hud-side hud-left' }, [
      ...corners(),
      el('div', { class: 'label' }, ['SPEED']),
      el('div', { class: 'speed-row' }, [this.speedNum, this.speedUnit]),
      meter('ENGINE POWER', this.engineVal, this.engineBar, true),
      meter('ENERGY', this.energyVal, [this.energyBarWrap]),
      el('div', { class: 'divider' }),
      el('div', { class: 'meter-head' }, [el('span', { class: 'label' }, ['WARP DRIVE']), this.warpVal]),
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
      el('div', { class: 'label' }, ['DISTANCE · WORMHOLE']),
      this.dist,
      el('div', { class: 'divider' }),
      el('div', { class: 'label' }, ['COORDINATES']),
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
    this.prompt = el('div', { class: 'prompt', html: 'PRESS <kbd>SPACE</kbd> TO ENGAGE WARP DRIVE' });
    const center = el('div', { class: 'center-msg' }, [this.alert, this.prompt]);
    this.countdown = el('div', { class: 'countdown' });
    this.tcLetter = el('div', { class: 'tc-letter' });
    this.tcTitle = el('div', { class: 'tc-title' });
    this.tcSub = el('div', { class: 'tc-sub' });
    this.titleCard = el('div', { class: 'title-card' }, [this.tcLetter, this.tcTitle, this.tcSub]);
    this.toastEl = el('div', { class: 'toast' });
    this.damage = el('div', { class: 'damage' });

    this.hints = el('div', {
      class: 'hud-hints',
      html: [
        '<span><kbd>W A S D</kbd>Thrust / Strafe</span>',
        '<span><kbd>MOUSE</kbd>Steer · RMB look</span>',
        '<span><kbd>SHIFT</kbd>Boost</span>',
        '<span><kbd>SPACE</kbd>Warp</span>',
        '<span><kbd>TAB</kbd>Director</span>',
        '<span><kbd>ESC</kbd>Pause</span>',
        '<span><kbd>R</kbd>Reset</span>',
      ].join(''),
    });

    this.root.append(this.damage, reticle, this.target, brand, this.topBar, left, right, center, this.countdown, this.titleCard, this.toastEl, this.hints);
    parent.append(this.root);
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
    setText(this.btnMute, m ? 'MUTED' : 'SOUND ON');
    this.btnMute.classList.toggle('active', m);
  }

  setDemoActive(on: boolean): void {
    this.btnDemo.classList.toggle('active', on);
    setText(this.btnDemo, on ? 'STOP DEMO' : 'AUTO DEMO');
  }

  setDirectorOpen(on: boolean): void {
    this.btnDirector.classList.toggle('active', on);
  }

  showAlert(text: string, seconds = 3.5, kind: 'warn' | 'info' = 'warn'): void {
    setText(this.alert, text);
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

  showTitle(letter: string, title: string, sub: string, seconds = 4): void {
    setText(this.tcLetter, letter);
    setText(this.tcTitle, title);
    setText(this.tcSub, sub);
    this.titleCard.classList.add('show');
    this.titleTimer = seconds;
  }

  toast(text: string, seconds = 2.2): void {
    setText(this.toastEl, text);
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
    setText(this.warpStatus, d.warpStatus);
    this.warpStatus.classList.toggle('hot', d.warpHot);

    setText(this.cx, fmt(d.coords.x, 1));
    setText(this.cy, fmt(d.coords.y, 1));
    setText(this.cz, fmt(d.coords.z, 1));
    if (d.inWarp) this.dist.innerHTML = `— — —<small>IN TRANSIT</small>`;
    else this.dist.innerHTML = `${fmt(d.distance, 0)}<small>KM</small>`;
    setText(this.sector, d.sector);
    setText(this.universe, d.universe);

    // phase track
    const current = d.phase ?? d.freePhase;
    const ci = PHASE_ORDER.indexOf(current);
    this.phaseDots.forEach((dot, i) => {
      dot.classList.toggle('active', i === ci);
      dot.classList.toggle('done', i < ci);
    });
    setText(this.phaseName, `${PHASE_LABELS[current].letter} · ${PHASE_LABELS[current].title}`);
    setText(this.phaseDesc, d.phase ? PHASE_LABELS[current].subtitle : current === Phase.Cruise ? 'Free flight · manual control' : 'Free flight · anomaly in sensor range');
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
        setText(this.targetTag, `WORMHOLE · ${fmt(d.distance, 0)} KM`);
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
