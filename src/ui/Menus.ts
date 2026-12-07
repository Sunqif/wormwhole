import { el, setText, setWidth } from './dom';

const CONTROLS = [
  ['W / S', 'Thrust · Brake'],
  ['A / D', 'Strafe'],
  ['MOUSE', 'Steer (click to lock)'],
  ['RMB drag', 'Free look'],
  ['SHIFT', 'Boost'],
  ['Q / E', 'Roll'],
  ['SPACE', 'Engage warp'],
  ['ESC', 'Pause'],
  ['R', 'Reset scene'],
  ['T', 'Auto demo'],
  ['TAB', 'Director mode'],
  ['M / H', 'Mute · HUD'],
];

function controlsGrid(): HTMLElement {
  return el(
    'div',
    { class: 'controls-grid' },
    CONTROLS.map(([k, d]) => el('div', {}, [el('kbd', {}, [k]), d])),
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
    this.btnFree = el('button', { class: 'btn big' }, ['FREE FLIGHT']);
    this.btnDemo = el('button', { class: 'btn big primary' }, ['AUTO DEMO']);
    this.status = el('div');
    this.bar = el('i');
    this.buttons = el('div', { class: 'menu-buttons', style: 'visibility:hidden' }, [this.btnFree, this.btnDemo]);
    this.root = el('div', { class: 'overlay' }, [
      el('div', { class: 'overlay-inner' }, [
        el('div', { class: 'kicker' }, ['EINSTEIN–ROSEN TRANSIT SIMULATOR']),
        el('div', { class: 'mega' }, ['WORMHOLE']),
        el('div', { class: 'tagline' }, ['Find the anomaly. Tear open spacetime. Arrive somewhere new.']),
        this.buttons,
        controlsGrid(),
        el('div', { class: 'loading' }, [this.status, el('div', { class: 'bar' }, [this.bar])]),
        el('div', { class: 'footnote' }, ['Best experienced fullscreen (F11) with sound on · Chrome / Edge · WebGL 2']),
      ]),
    ]);
    parent.append(this.root);
  }

  setProgress(p: number, text: string): void {
    setWidth(this.bar, p * 100);
    setText(this.status, text);
  }

  ready(): void {
    this.buttons.style.visibility = 'visible';
    this.setProgress(1, 'SYSTEMS ONLINE');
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
    this.btnResume = el('button', { class: 'btn big primary' }, ['RESUME']);
    this.btnDemo = el('button', { class: 'btn big' }, ['AUTO DEMO']);
    this.btnReset = el('button', { class: 'btn big' }, ['RESET']);
    this.btnDirector = el('button', { class: 'btn big' }, ['DIRECTOR']);
    this.root = el('div', { class: 'overlay hide' }, [
      el('div', { class: 'overlay-inner' }, [
        el('div', { class: 'kicker' }, ['SIMULATION HALTED']),
        el('div', { class: 'mega', style: 'font-size:56px' }, ['PAUSED']),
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
