import { el, setHtml, setWidth } from './dom';
import { bi } from './fonts';

const CONTROLS = [
  ['W / S', '推进 · 制动', 'Thrust · Brake'],
  ['A / D', '侧向平移', 'Strafe'],
  ['MOUSE', '转向（点击锁定）', 'Steer'],
  ['RMB drag', '自由视角', 'Free look'],
  ['SHIFT', '加速', 'Boost'],
  ['1 – 4', '推进档位', 'Drive tier'],
  ['M', '星图', 'System map'],
  ['Q / E', '翻滚', 'Roll'],
  ['SPACE', '启动跃迁', 'Engage warp'],
  ['ESC', '暂停', 'Pause'],
  ['R', '重置场景', 'Reset'],
  ['T', '自动演示', 'Auto demo'],
  ['TAB', '导演模式', 'Director'],
  ['V / H', '静音 · 界面', 'Mute · HUD'],
];

function controlsGrid(): HTMLElement {
  return el(
    'div',
    { class: 'controls-grid' },
    CONTROLS.map(([k, zh, en]) => el('div', { html: `<kbd>${k}</kbd>${bi(zh, en)}` })),
  );
}

/** Title screen with loading progress and the two entry modes. */
export class StartScreen {
  readonly root: HTMLElement;
  readonly btnFree: HTMLButtonElement;
  readonly btnDemo: HTMLButtonElement;
  private readonly status: HTMLElement;
  private readonly bar: HTMLElement;
  private readonly buttons: HTMLElement;

  constructor(parent: HTMLElement) {
    this.btnFree = el('button', { class: 'btn big', html: bi('自由飞行', 'FREE FLIGHT') });
    this.btnDemo = el('button', { class: 'btn big primary', html: bi('自动演示', 'AUTO DEMO') });
    this.status = el('div');
    this.bar = el('i');
    this.buttons = el('div', { class: 'menu-buttons', style: 'visibility:hidden' }, [this.btnFree, this.btnDemo]);
    this.root = el('div', { class: 'overlay' }, [
      el('div', { class: 'overlay-inner' }, [
        el('div', { class: 'kicker', html: bi('爱因斯坦–罗森桥 · 跃迁模拟', 'EINSTEIN–ROSEN TRANSIT SIMULATOR') }),
        el('div', { class: 'mega' }, ['WORMHOLE']),
        el('div', { class: 'mega-zh' }, ['虫洞']),
        el('div', { class: 'tagline', html: bi('寻找异常 · 撕开时空 · 抵达彼岸', 'Find the anomaly. Tear open spacetime. Arrive somewhere new.') }),
        this.buttons,
        controlsGrid(),
        el('div', { class: 'loading' }, [this.status, el('div', { class: 'bar' }, [this.bar])]),
        el('div', { class: 'footnote' }, ['建议全屏（F11）并打开声音 · Best experienced fullscreen with sound on · Chrome / Edge · WebGL 2']),
      ]),
    ]);
    parent.append(this.root);
  }

  setProgress(p: number, text: string): void {
    setWidth(this.bar, p * 100);
    setHtml(this.status, text);
  }

  ready(): void {
    this.buttons.style.visibility = 'visible';
    this.setProgress(1, bi('系统就绪', 'SYSTEMS ONLINE'));
  }

  error(msg: string): void {
    this.root.querySelector('.overlay-inner')?.append(el('div', { class: 'webgl-error' }, [msg]));
  }

  hide(): void {
    this.root.classList.add('hide');
  }
}

export class PauseScreen {
  readonly root: HTMLElement;
  readonly btnResume: HTMLButtonElement;
  readonly btnDemo: HTMLButtonElement;
  readonly btnReset: HTMLButtonElement;
  readonly btnDirector: HTMLButtonElement;

  constructor(parent: HTMLElement) {
    this.btnResume = el('button', { class: 'btn big primary', html: bi('继续', 'RESUME') });
    this.btnDemo = el('button', { class: 'btn big', html: bi('自动演示', 'AUTO DEMO') });
    this.btnReset = el('button', { class: 'btn big', html: bi('重置', 'RESET') });
    this.btnDirector = el('button', { class: 'btn big', html: bi('导演模式', 'DIRECTOR') });
    this.root = el('div', { class: 'overlay hide' }, [
      el('div', { class: 'overlay-inner' }, [
        el('div', { class: 'kicker', html: bi('模拟已暂停', 'SIMULATION HALTED') }),
        el('div', { class: 'mega', style: 'font-size:56px' }, ['PAUSED']),
        el('div', { class: 'mega-zh' }, ['暂停']),
        el('div', { class: 'menu-buttons' }, [this.btnResume, this.btnDemo, this.btnReset, this.btnDirector]),
        controlsGrid(),
      ]),
    ]);
    parent.append(this.root);
  }

  show(on: boolean): void {
    this.root.classList.toggle('hide', !on);
  }
}
