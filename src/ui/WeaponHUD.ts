import { el, setText, setWidth, fmt } from './dom';
import type { LockInfo, WeaponDef, WeaponStatus } from '../combat/WeaponSystem';

/**
 * Weapons readout (bottom centre), the target lock brackets and the hit marker at the aim point.
 */
export class WeaponHUD {
  readonly root: HTMLElement;
  private readonly slots: { box: HTMLElement; bar: HTMLElement; text: HTMLElement }[] = [];
  private readonly lockEl: HTMLElement;
  private readonly lockTag: HTMLElement;
  private readonly lockHp: HTMLElement;
  private readonly lockHpWrap: HTMLElement;
  private readonly hitEl: HTMLElement;
  private readonly killEl: HTMLElement;
  private selected = -1;

  constructor(parent: HTMLElement, weapons: WeaponDef[]) {
    const bar = el('div', { class: 'weapons' });
    weapons.forEach((w) => {
      const barI = el('i');
      const text = el('span', { class: 'w-val' });
      const box = el('div', { class: 'w-slot' }, [
        el('span', { class: 'w-key' }, [w.key]),
        el('span', { class: 'w-name' }, [el('b', {}, [w.zh]), el('small', {}, [w.en])]),
        text,
        el('div', { class: 'w-bar' }, [barI]),
      ]);
      bar.append(box);
      this.slots.push({ box, bar: barI, text });
    });
    bar.append(el('div', { class: 'w-help', html: '<kbd>LMB</kbd>开火 <kbd>F</kbd>切换 <kbd>G</kbd>模式/召回' }));
    this.lockTag = el('div', { class: 'lock-tag' });
    this.lockHp = el('i');
    this.lockHpWrap = el('div', { class: 'lock-hp' }, [this.lockHp]);
    this.lockEl = el('div', { class: 'lock' }, [el('i', { class: 'lk tl' }), el('i', { class: 'lk tr' }), el('i', { class: 'lk bl' }), el('i', { class: 'lk br' }), this.lockTag, this.lockHpWrap]);
    this.hitEl = el('div', { class: 'hitmark' }, [el('i'), el('i'), el('i'), el('i')]);
    this.killEl = el('div', { class: 'killmark', html: '击毁 <small>DESTROYED</small>' });
    this.root = el('div', { class: 'weapon-hud' }, [this.lockEl, this.hitEl, this.killEl, bar]);
    parent.append(this.root);
  }

  update(on: boolean, selected: number, status: WeaponStatus[], lock: LockInfo | null, aimX: number, aimY: number, hit: number, kill: number): void {
    this.root.classList.toggle('off', !on);
    if (!on) return;
    if (selected !== this.selected) {
      this.selected = selected;
      this.slots.forEach((s, i) => s.box.classList.toggle('active', i === selected));
    }
    status.forEach((st, i) => {
      const s = this.slots[i];
      setWidth(s.bar, st.level * 100);
      setText(s.text, st.text);
      s.box.classList.toggle('warn', st.warn);
      s.box.classList.toggle('dim', !st.ready);
    });
    if (lock) {
      this.lockEl.style.opacity = '1';
      const sz = Math.min(220, lock.size);
      this.lockEl.style.transform = `translate(${lock.x.toFixed(1)}px, ${lock.y.toFixed(1)}px)`;
      this.lockEl.style.width = this.lockEl.style.height = `${sz}px`;
      this.lockEl.style.marginLeft = this.lockEl.style.marginTop = `${-sz / 2}px`;
      this.lockEl.classList.toggle('planet', lock.kind === 'planet');
      setText(this.lockTag, `${lock.name} · ${fmt(lock.distance, 0)} KM`);
      this.lockHpWrap.style.display = lock.kind === 'rock' ? 'block' : 'none';
      setWidth(this.lockHp, lock.health * 100);
    } else {
      this.lockEl.style.opacity = '0';
    }
    const t = `translate(${aimX.toFixed(1)}px, ${aimY.toFixed(1)}px)`;
    this.hitEl.style.transform = t;
    this.hitEl.style.opacity = String(Math.min(1, hit * 1.4));
    this.hitEl.classList.toggle('kill', kill > 0.01);
    this.killEl.style.transform = `translate(${aimX.toFixed(1)}px, ${(aimY - 34).toFixed(1)}px) translateX(-50%)`;
    this.killEl.style.opacity = String(Math.min(1, kill * 2));
  }
}
