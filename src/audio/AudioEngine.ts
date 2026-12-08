/**
 * Fully procedural sound design with the Web Audio API — no audio files.
 *
 *  ambient   : sub drone + filtered brown noise with slow movement
 *  engine    : detuned saw/square through a throttle-driven low-pass + hiss
 *  charge    : rising, accelerating tremolo whine
 *  open      : rupture boom, sub drop, crackles, long reverb tail
 *  tunnel    : swept band-pass wind + pulsing drone
 *  arrival   : impact + shimmering major chord bloom
 */
export class AudioEngine {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private sfxBus!: GainNode;
  private reverb!: ConvolverNode;
  private reverbSend!: GainNode;
  private noiseBuf!: AudioBuffer;
  private brownBuf!: AudioBuffer;
  private volume = 0.7;
  private muted = false;

  private ambientGain!: GainNode;
  private engineGain!: GainNode;
  private engineFilter!: BiquadFilterNode;
  private engineOsc: OscillatorNode[] = [];
  private hissGain!: GainNode;
  private hissFilter!: BiquadFilterNode;
  /** Warp-drive hum: a deep, slowly beating drone (the curvature field), no exhaust roar. */
  private warpGain!: GainNode;
  private warpOsc: OscillatorNode[] = [];
  private warpFilter!: BiquadFilterNode;

  private chargeNodes: { osc: OscillatorNode; osc2: OscillatorNode; lfo: OscillatorNode; gain: GainNode; lfoGain: GainNode } | null = null;
  private tunnelNodes: { src: AudioBufferSourceNode; filter: BiquadFilterNode; gain: GainNode; drone: OscillatorNode; droneGain: GainNode; lfo: OscillatorNode; pulse: OscillatorNode } | null = null;

  get ready(): boolean {
    return !!this.ctx;
  }

  get isMuted(): boolean {
    return this.muted;
  }

  get level(): number {
    return this.volume;
  }

  /** Must be called from a user gesture. Safe to call more than once. */
  async init(): Promise<void> {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') await this.ctx.resume();
      return;
    }
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    const ctx = new AC();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : this.volume;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.knee.value = 8;
    comp.ratio.value = 4;
    comp.attack.value = 0.005;
    comp.release.value = 0.25;
    this.master.connect(comp).connect(ctx.destination);

    this.sfxBus = ctx.createGain();
    this.sfxBus.connect(this.master);
    this.reverb = ctx.createConvolver();
    this.reverb.buffer = this.makeImpulse(4.5, 2.2);
    this.reverbSend = ctx.createGain();
    this.reverbSend.gain.value = 0.55;
    this.reverbSend.connect(this.reverb).connect(this.master);

    this.noiseBuf = this.makeNoise(2, false);
    this.brownBuf = this.makeNoise(4, true);
    this.startAmbient();
    this.startEngine();
    if (ctx.state === 'suspended') await ctx.resume();
  }

  private makeNoise(seconds: number, brown: boolean): AudioBuffer {
    const ctx = this.ctx!;
    const buf = ctx.createBuffer(2, Math.floor(ctx.sampleRate * seconds), ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      let last = 0;
      for (let i = 0; i < d.length; i++) {
        const w = Math.random() * 2 - 1;
        if (brown) {
          last = (last + 0.02 * w) / 1.02;
          d[i] = last * 3.5;
        } else d[i] = w;
      }
    }
    return buf;
  }

  private makeImpulse(seconds: number, decay: number): AudioBuffer {
    const ctx = this.ctx!;
    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
    }
    return buf;
  }

  private noiseSource(buf: AudioBuffer, loop = true): AudioBufferSourceNode {
    const s = this.ctx!.createBufferSource();
    s.buffer = buf;
    s.loop = loop;
    return s;
  }

  // ---------------------------------------------------------------- ambient
  private startAmbient(): void {
    const ctx = this.ctx!;
    this.ambientGain = ctx.createGain();
    this.ambientGain.gain.value = 0.0;
    this.ambientGain.gain.setTargetAtTime(0.22, ctx.currentTime, 2);
    this.ambientGain.connect(this.master);
    this.ambientGain.connect(this.reverbSend);

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 180;
    lp.Q.value = 0.7;
    lp.connect(this.ambientGain);
    for (const [f, g] of [[36.7, 0.5], [55.1, 0.35], [73.2, 0.12]] as const) {
      const o = ctx.createOscillator();
      o.type = 'sine';
      o.frequency.value = f;
      const og = ctx.createGain();
      og.gain.value = g;
      o.connect(og).connect(lp);
      o.start();
    }
    const brown = this.noiseSource(this.brownBuf);
    const bf = ctx.createBiquadFilter();
    bf.type = 'lowpass';
    bf.frequency.value = 320;
    const bg = ctx.createGain();
    bg.gain.value = 0.55;
    brown.connect(bf).connect(bg).connect(this.ambientGain);
    brown.start();
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.05;
    const lfoG = ctx.createGain();
    lfoG.gain.value = 140;
    lfo.connect(lfoG).connect(bf.frequency);
    lfo.start();
  }

  // ----------------------------------------------------------------- engine
  private startEngine(): void {
    const ctx = this.ctx!;
    this.engineGain = ctx.createGain();
    this.engineGain.gain.value = 0;
    this.engineGain.connect(this.master);
    this.engineFilter = ctx.createBiquadFilter();
    this.engineFilter.type = 'lowpass';
    this.engineFilter.frequency.value = 220;
    this.engineFilter.Q.value = 3;
    this.engineFilter.connect(this.engineGain);
    const defs: [OscillatorType, number, number][] = [
      ['sawtooth', 48, 0.35],
      ['sawtooth', 48.6, 0.3],
      ['square', 96.3, 0.12],
    ];
    for (const [type, f, g] of defs) {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.value = f;
      const og = ctx.createGain();
      og.gain.value = g;
      o.connect(og).connect(this.engineFilter);
      o.start();
      this.engineOsc.push(o);
    }
    const hiss = this.noiseSource(this.noiseBuf);
    this.hissFilter = ctx.createBiquadFilter();
    this.hissFilter.type = 'bandpass';
    this.hissFilter.frequency.value = 900;
    this.hissFilter.Q.value = 0.6;
    this.hissGain = ctx.createGain();
    this.hissGain.gain.value = 0;
    hiss.connect(this.hissFilter).connect(this.hissGain).connect(this.master);
    hiss.start();

    this.warpGain = ctx.createGain();
    this.warpGain.gain.value = 0;
    this.warpGain.connect(this.master);
    this.warpGain.connect(this.reverbSend);
    this.warpFilter = ctx.createBiquadFilter();
    this.warpFilter.type = 'lowpass';
    this.warpFilter.frequency.value = 260;
    this.warpFilter.connect(this.warpGain);
    for (const [type, f, g] of [['sine', 36, 0.6], ['sine', 36.7, 0.5], ['triangle', 72.2, 0.18], ['sine', 216, 0.05]] as [OscillatorType, number, number][]) {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.value = f;
      const og = ctx.createGain();
      og.gain.value = g;
      o.connect(og).connect(this.warpFilter);
      o.start();
      this.warpOsc.push(o);
    }
  }

  /**
   * throttle 0..1.5, speed in world units/s, warp 0..1, drive tier 0..3 (continuous):
   * the jet roars; from supersonic on the exhaust is silent; the warp drive hums.
   */
  setEngine(throttle: number, speed: number, warp: number, drive = 0): void {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const thr = Math.min(1.5, Math.max(0, throttle));
    const roar = 1 - Math.min(1, Math.max(0, (drive - 0.25) / 0.6));
    const hum = Math.min(1, Math.max(0, (drive - 2.2) / 0.7));
    this.warpGain.gain.setTargetAtTime(hum * 0.22, t, 0.4);
    this.warpFilter.frequency.setTargetAtTime(180 + hum * 260 + Math.min(speed, 6000) * 0.03, t, 0.5);
    this.engineGain.gain.setTargetAtTime((0.1 + thr * 0.16) * roar + warp * 0.08, t, 0.15);
    this.engineFilter.frequency.setTargetAtTime(160 + thr * 520 + Math.min(speed, 1500) * 0.4 + warp * 600, t, 0.2);
    const pitch = 1 + thr * 0.35 + warp * 0.5;
    this.engineOsc[0].frequency.setTargetAtTime(48 * pitch, t, 0.3);
    this.engineOsc[1].frequency.setTargetAtTime(48.6 * pitch, t, 0.3);
    this.engineOsc[2].frequency.setTargetAtTime(96.3 * pitch, t, 0.3);
    this.hissGain.gain.setTargetAtTime((0.015 + thr * 0.05 + Math.min(speed, 1500) / 1500 * 0.05) * roar, t, 0.2);
    this.hissFilter.frequency.setTargetAtTime(700 + thr * 900 + warp * 2000, t, 0.2);
  }

  // ----------------------------------------------------------------- charge
  startCharge(): void {
    if (!this.ctx || this.chargeNodes) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.value = 70;
    const osc2 = ctx.createOscillator();
    osc2.type = 'sine';
    osc2.frequency.value = 280;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 900;
    filter.Q.value = 6;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    gain.gain.setTargetAtTime(0.16, t, 0.6);
    const trem = ctx.createGain();
    trem.gain.value = 0.6;
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 3;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 0.4;
    lfo.connect(lfoGain).connect(trem.gain);
    osc.connect(filter);
    osc2.connect(filter);
    filter.connect(trem).connect(gain);
    gain.connect(this.sfxBus);
    gain.connect(this.reverbSend);
    osc.start();
    osc2.start();
    lfo.start();
    this.chargeNodes = { osc, osc2, lfo, gain, lfoGain };
  }

  setCharge(level: number): void {
    if (!this.ctx || !this.chargeNodes) return;
    const t = this.ctx.currentTime;
    const c = this.chargeNodes;
    c.osc.frequency.setTargetAtTime(70 + level * level * 520, t, 0.1);
    c.osc2.frequency.setTargetAtTime(280 + level * 1500, t, 0.1);
    c.lfo.frequency.setTargetAtTime(3 + level * 22, t, 0.1);
    c.gain.gain.setTargetAtTime(0.1 + level * 0.18, t, 0.1);
  }

  stopCharge(fade = 0.25): void {
    if (!this.ctx || !this.chargeNodes) return;
    const c = this.chargeNodes;
    const t = this.ctx.currentTime;
    c.gain.gain.cancelScheduledValues(t);
    c.gain.gain.setTargetAtTime(0, t, fade / 3);
    const stopAt = t + fade * 2 + 0.1;
    c.osc.stop(stopAt);
    c.osc2.stop(stopAt);
    c.lfo.stop(stopAt);
    this.chargeNodes = null;
  }

  // -------------------------------------------------------------- one-shots
  beep(freq = 880, dur = 0.12, gainValue = 0.12): void {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    o.type = 'sine';
    o.frequency.value = freq;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gainValue, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g);
    g.connect(this.sfxBus);
    g.connect(this.reverbSend);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  uiClick(): void {
    this.beep(1760, 0.05, 0.04);
  }

  alert(): void {
    if (!this.ctx) return;
    this.beep(660, 0.14, 0.08);
    setTimeout(() => this.beep(990, 0.18, 0.08), 160);
  }

  countdown(n: number): void {
    this.beep(n <= 1 ? 1320 : 880, 0.22, 0.14);
  }

  private boom(t: number, opts: { from: number; to: number; dur: number; gain: number; noise: number; reverb: number }): void {
    const ctx = this.ctx!;
    // sub drop
    const o = ctx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(opts.from, t);
    o.frequency.exponentialRampToValueAtTime(opts.to, t + opts.dur * 0.7);
    const og = ctx.createGain();
    og.gain.setValueAtTime(0, t);
    og.gain.linearRampToValueAtTime(opts.gain, t + 0.02);
    og.gain.exponentialRampToValueAtTime(0.0001, t + opts.dur);
    o.connect(og).connect(this.sfxBus);
    o.start(t);
    o.stop(t + opts.dur + 0.1);
    // noise blast with closing low-pass
    const n = this.noiseSource(this.noiseBuf, false);
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.setValueAtTime(5000, t);
    f.frequency.exponentialRampToValueAtTime(90, t + opts.dur * 0.8);
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0, t);
    ng.gain.linearRampToValueAtTime(opts.noise, t + 0.01);
    ng.gain.exponentialRampToValueAtTime(0.0001, t + opts.dur);
    n.connect(f).connect(ng);
    ng.connect(this.sfxBus);
    const send = ctx.createGain();
    send.gain.value = opts.reverb;
    ng.connect(send).connect(this.reverbSend);
    og.connect(send);
    n.start(t);
    n.stop(t + Math.min(opts.dur, 1.95));
  }

  /** Space tearing open: rupture boom, crackling arcs, sub drop. */
  wormholeOpen(): void {
    if (!this.ctx) return;
    const t = this.ctx.currentTime + 0.05;
    this.stopCharge(0.1);
    this.boom(t, { from: 140, to: 22, dur: 4.5, gain: 0.85, noise: 0.6, reverb: 0.9 });
    // electrical crackles
    for (let i = 0; i < 26; i++) {
      const ct = t + 0.15 + Math.random() * 2.4;
      const ctx = this.ctx;
      const n = this.noiseSource(this.noiseBuf, false);
      const f = ctx.createBiquadFilter();
      f.type = 'bandpass';
      f.frequency.value = 1500 + Math.random() * 5000;
      f.Q.value = 4;
      const g = ctx.createGain();
      const len = 0.02 + Math.random() * 0.07;
      g.gain.setValueAtTime(0, ct);
      g.gain.linearRampToValueAtTime(0.12 + Math.random() * 0.12, ct + 0.003);
      g.gain.exponentialRampToValueAtTime(0.0001, ct + len);
      n.connect(f).connect(g);
      g.connect(this.sfxBus);
      g.connect(this.reverbSend);
      n.start(ct, Math.random());
      n.stop(ct + len + 0.02);
    }
  }

  /** Rising whoosh into the white-out. */
  swell(duration = 0.6): void {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const n = this.noiseSource(this.noiseBuf, false);
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.Q.value = 1.4;
    f.frequency.setValueAtTime(300, t);
    f.frequency.exponentialRampToValueAtTime(6000, t + duration);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.5, t + duration);
    g.gain.exponentialRampToValueAtTime(0.0001, t + duration + 0.35);
    n.connect(f).connect(g);
    g.connect(this.sfxBus);
    g.connect(this.reverbSend);
    n.start(t);
    n.stop(t + duration + 0.4);
  }

  /** Drive tier change: a soft whoosh up or down; 'morph' adds the airframe's servo clunks. */
  driveShift(up: boolean, morph = false): void {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const n = this.noiseSource(this.noiseBuf, false);
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.Q.value = 2;
    f.frequency.setValueAtTime(up ? 400 : 2400, t);
    f.frequency.exponentialRampToValueAtTime(up ? 2400 : 300, t + 0.5);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.18, t + 0.12);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.6);
    n.connect(f).connect(g).connect(this.sfxBus);
    n.start(t);
    n.stop(t + 0.65);
    if (morph) {
      for (let i = 0; i < 3; i++) {
        const o = ctx.createOscillator();
        o.type = 'square';
        o.frequency.value = 70 + i * 25;
        const og = ctx.createGain();
        const t0 = t + 0.08 + i * 0.16;
        og.gain.setValueAtTime(0.0001, t0);
        og.gain.exponentialRampToValueAtTime(0.09, t0 + 0.01);
        og.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.09);
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.value = 500;
        o.connect(lp).connect(og).connect(this.sfxBus);
        o.start(t0);
        o.stop(t0 + 0.1);
      }
    }
  }

  // ----------------------------------------------------------------- tunnel
  startTunnel(): void {
    if (!this.ctx || this.tunnelNodes) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const src = this.noiseSource(this.noiseBuf);
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 600;
    filter.Q.value = 2.2;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    gain.gain.setTargetAtTime(0.5, t, 0.3);
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.35;
    const lfoG = ctx.createGain();
    lfoG.gain.value = 450;
    lfo.connect(lfoG).connect(filter.frequency);
    src.connect(filter).connect(gain);
    gain.connect(this.sfxBus);
    gain.connect(this.reverbSend);
    const drone = ctx.createOscillator();
    drone.type = 'sawtooth';
    drone.frequency.value = 41;
    const dl = ctx.createBiquadFilter();
    dl.type = 'lowpass';
    dl.frequency.value = 260;
    const droneGain = ctx.createGain();
    droneGain.gain.value = 0;
    droneGain.gain.setTargetAtTime(0.22, t, 0.5);
    const pulse = ctx.createOscillator();
    pulse.frequency.value = 6;
    const pulseG = ctx.createGain();
    pulseG.gain.value = 0.08;
    pulse.connect(pulseG).connect(droneGain.gain);
    drone.connect(dl).connect(droneGain).connect(this.sfxBus);
    src.start();
    lfo.start();
    drone.start();
    pulse.start();
    this.tunnelNodes = { src, filter, gain, drone, droneGain, lfo, pulse };
  }

  setTunnel(intensity: number, speed01: number): void {
    if (!this.ctx || !this.tunnelNodes) return;
    const t = this.ctx.currentTime;
    this.tunnelNodes.gain.gain.setTargetAtTime(0.25 + intensity * 0.35, t, 0.2);
    this.tunnelNodes.lfo.frequency.setTargetAtTime(0.3 + speed01 * 1.4, t, 0.3);
    this.tunnelNodes.drone.frequency.setTargetAtTime(38 + speed01 * 16, t, 0.3);
  }

  stopTunnel(): void {
    if (!this.ctx || !this.tunnelNodes) return;
    const n = this.tunnelNodes;
    const t = this.ctx.currentTime;
    n.gain.gain.cancelScheduledValues(t);
    n.gain.gain.setTargetAtTime(0, t, 0.15);
    n.droneGain.gain.cancelScheduledValues(t);
    n.droneGain.gain.setTargetAtTime(0, t, 0.15);
    const stopAt = t + 1;
    n.src.stop(stopAt);
    n.lfo.stop(stopAt);
    n.drone.stop(stopAt);
    n.pulse.stop(stopAt);
    this.tunnelNodes = null;
  }

  /** Bursting into the new universe: impact + bright chord bloom. */
  arrival(): void {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t = ctx.currentTime + 0.02;
    this.stopTunnel();
    this.boom(t, { from: 180, to: 30, dur: 3.2, gain: 0.9, noise: 0.45, reverb: 1.0 });
    const notes = [220, 277.18, 329.63, 440, 554.37, 659.25, 880];
    notes.forEach((f, i) => {
      const o = ctx.createOscillator();
      o.type = i % 2 ? 'triangle' : 'sine';
      o.frequency.value = f;
      o.detune.value = (Math.random() - 0.5) * 12;
      const g = ctx.createGain();
      const start = t + 0.15 + i * 0.07;
      g.gain.setValueAtTime(0, start);
      g.gain.linearRampToValueAtTime(0.045, start + 1.2);
      g.gain.exponentialRampToValueAtTime(0.0001, start + 7);
      o.connect(g);
      g.connect(this.sfxBus);
      g.connect(this.reverbSend);
      o.start(start);
      o.stop(start + 7.2);
    });
  }

  impact(strength = 1): void {
    if (!this.ctx) return;
    this.boom(this.ctx.currentTime, { from: 90, to: 35, dur: 0.6, gain: 0.5 * strength, noise: 0.35 * strength, reverb: 0.3 });
  }

  // ---------------------------------------------------------------- weapons

  private beamNodes: { o1: OscillatorNode; o2: OscillatorNode; n: AudioBufferSourceNode; f: BiquadFilterNode; g: GainNode } | null = null;
  private railNodes: { o: OscillatorNode; o2: OscillatorNode; g: GainNode } | null = null;
  private lastShot = 0;

  /** A short percussive layer: filtered noise snap plus a pitched body. */
  private snap(opts: { freq: number; to: number; dur: number; gain: number; noise: number; cutoff: number; reverb?: number; type?: OscillatorType }): void {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    o.type = opts.type ?? 'triangle';
    o.frequency.setValueAtTime(opts.freq, t);
    o.frequency.exponentialRampToValueAtTime(opts.to, t + opts.dur);
    const og = ctx.createGain();
    og.gain.setValueAtTime(opts.gain, t);
    og.gain.exponentialRampToValueAtTime(0.0001, t + opts.dur);
    o.connect(og).connect(this.sfxBus);
    o.start(t);
    o.stop(t + opts.dur + 0.02);
    const n = this.noiseSource(this.noiseBuf, false);
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.setValueAtTime(opts.cutoff, t);
    f.frequency.exponentialRampToValueAtTime(Math.max(60, opts.cutoff * 0.1), t + opts.dur);
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(opts.noise, t);
    ng.gain.exponentialRampToValueAtTime(0.0001, t + opts.dur * 0.8);
    n.connect(f).connect(ng).connect(this.sfxBus);
    if (opts.reverb) {
      const send = ctx.createGain();
      send.gain.value = opts.reverb;
      ng.connect(send).connect(this.reverbSend);
    }
    n.start(t, Math.random() * 1.5);
    n.stop(t + opts.dur);
  }

  weaponCannon(): void {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    if (now - this.lastShot < 0.035) return;
    this.lastShot = now;
    this.snap({ freq: 180 + Math.random() * 30, to: 55, dur: 0.11, gain: 0.32, noise: 0.22, cutoff: 3800, reverb: 0.06 });
  }

  weaponHit(dist: number): void {
    this.snap({ freq: 900 + Math.random() * 600, to: 300, dur: 0.06, gain: 0.05 * dist, noise: 0.12 * dist, cutoff: 6000 });
  }

  weaponDrone(dist: number): void {
    this.snap({ freq: 1600, to: 500, dur: 0.07, gain: 0.05 * (0.4 + dist), noise: 0.02, cutoff: 3000, type: 'square' });
  }

  weaponDroneLaunch(): void {
    if (!this.ctx) return;
    this.swell(0.5);
    [0, 0.12, 0.24, 0.36].forEach((d, i) => setTimeout(() => this.snap({ freq: 400 + i * 80, to: 900 + i * 100, dur: 0.18, gain: 0.08, noise: 0.06, cutoff: 2500, type: 'sawtooth' }), d * 1000));
  }

  weaponTorpedo(): void {
    if (!this.ctx) return;
    this.snap({ freq: 90, to: 40, dur: 0.25, gain: 0.3, noise: 0.15, cutoff: 900 });
    // ignition whoosh a moment later
    setTimeout(() => {
      if (!this.ctx) return;
      const ctx = this.ctx;
      const t = ctx.currentTime;
      const n = this.noiseSource(this.noiseBuf, false);
      const f = ctx.createBiquadFilter();
      f.type = 'bandpass';
      f.Q.value = 1.2;
      f.frequency.setValueAtTime(400, t);
      f.frequency.exponentialRampToValueAtTime(2600, t + 0.6);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.3, t + 0.05);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.9);
      n.connect(f).connect(g).connect(this.sfxBus);
      const send = ctx.createGain();
      send.gain.value = 0.25;
      g.connect(send).connect(this.reverbSend);
      n.start(t);
      n.stop(t + 0.95);
    }, 280);
  }

  weaponSplit(): void {
    this.snap({ freq: 2200, to: 600, dur: 0.12, gain: 0.08, noise: 0.18, cutoff: 7000, reverb: 0.2 });
  }

  /** `size` ~0.3 (pebble) .. 1.5 (big blast), `dist` 0..1 closeness. */
  weaponExplosion(size: number, dist: number): void {
    if (!this.ctx) return;
    const k = Math.max(0.12, dist);
    this.boom(this.ctx.currentTime, { from: 70 + 50 / size, to: 24, dur: 0.6 + size * 1.0, gain: 0.55 * size * k, noise: 0.45 * size * k, reverb: 0.35 + size * 0.2 });
    // crackle on top for close ones
    if (dist > 0.3) this.snap({ freq: 3000, to: 800, dur: 0.15, gain: 0.04, noise: 0.25 * k, cutoff: 9000 });
  }

  weaponBeamCharge(level: number): void {
    if (!this.ctx || level < 0.05 || Math.random() > 0.3) return;
    this.beep(400 + level * 900, 0.05, 0.03 * level);
  }

  /** Lance beam hum on/off (level 0 stops it). */
  weaponBeam(level: number): void {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    if (level > 0 && !this.beamNodes) {
      const o1 = ctx.createOscillator();
      o1.type = 'sawtooth';
      o1.frequency.value = 74;
      const o2 = ctx.createOscillator();
      o2.type = 'square';
      o2.frequency.value = 148.6;
      const n = this.noiseSource(this.noiseBuf, true);
      const f = ctx.createBiquadFilter();
      f.type = 'bandpass';
      f.frequency.value = 900;
      f.Q.value = 0.7;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.16, t + 0.06);
      const og = ctx.createGain();
      og.gain.value = 0.5;
      o1.connect(og);
      o2.connect(og);
      og.connect(f);
      n.connect(f);
      f.connect(g).connect(this.sfxBus);
      o1.start(t);
      o2.start(t);
      n.start(t);
      this.beamNodes = { o1, o2, n, f, g };
      this.snap({ freq: 300, to: 1400, dur: 0.18, gain: 0.12, noise: 0.2, cutoff: 6000, reverb: 0.2, type: 'sawtooth' });
    } else if (level > 0 && this.beamNodes) {
      this.beamNodes.f.frequency.setTargetAtTime(800 + Math.random() * 400, t, 0.03);
    } else if (level <= 0 && this.beamNodes) {
      const b = this.beamNodes;
      this.beamNodes = null;
      b.g.gain.cancelScheduledValues(t);
      b.g.gain.setTargetAtTime(0, t, 0.04);
      b.o1.stop(t + 0.3);
      b.o2.stop(t + 0.3);
      b.n.stop(t + 0.3);
    }
  }

  /** Railgun capacitor whine (0 stops it). */
  weaponRailCharge(level: number): void {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    if (level > 0) {
      if (!this.railNodes) {
        const o = ctx.createOscillator();
        o.type = 'sine';
        const o2 = ctx.createOscillator();
        o2.type = 'sawtooth';
        const g = ctx.createGain();
        g.gain.value = 0;
        const g2 = ctx.createGain();
        g2.gain.value = 0.15;
        o.connect(g);
        o2.connect(g2).connect(g);
        g.connect(this.sfxBus);
        o.start(t);
        o2.start(t);
        this.railNodes = { o, o2, g };
      }
      const r = this.railNodes;
      r.o.frequency.setTargetAtTime(300 + level * 2600, t, 0.03);
      r.o2.frequency.setTargetAtTime(60 + level * 180, t, 0.03);
      r.g.gain.setTargetAtTime(0.03 + level * 0.09, t, 0.03);
    } else if (this.railNodes) {
      const r = this.railNodes;
      this.railNodes = null;
      r.g.gain.cancelScheduledValues(t);
      r.g.gain.setTargetAtTime(0, t, 0.02);
      r.o.stop(t + 0.2);
      r.o2.stop(t + 0.2);
    }
  }

  weaponRail(power: number): void {
    if (!this.ctx) return;
    // a hard electric crack, a supersonic tear and a long sub thump
    this.snap({ freq: 5000, to: 200, dur: 0.18, gain: 0.25 * power, noise: 0.6 * power, cutoff: 12000, reverb: 0.4, type: 'sawtooth' });
    this.boom(this.ctx.currentTime, { from: 120, to: 26, dur: 1.4, gain: 0.7 * power, noise: 0.25 * power, reverb: 0.6 });
  }

  weaponSingularityLaunch(): void {
    this.snap({ freq: 60, to: 240, dur: 0.5, gain: 0.25, noise: 0.05, cutoff: 600, reverb: 0.4, type: 'sine' });
  }

  weaponSingularity(): void {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    // a deep, falling, sucking drone over the well's life
    const o = ctx.createOscillator();
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(110, t);
    o.frequency.exponentialRampToValueAtTime(28, t + 5.2);
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.setValueAtTime(1200, t);
    f.frequency.exponentialRampToValueAtTime(120, t + 5.2);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.35, t + 0.3);
    g.gain.setValueAtTime(0.35, t + 4.8);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 5.6);
    o.connect(f).connect(g).connect(this.sfxBus);
    const send = ctx.createGain();
    send.gain.value = 0.4;
    g.connect(send).connect(this.reverbSend);
    o.start(t);
    o.stop(t + 5.7);
    this.boom(t, { from: 80, to: 20, dur: 1.2, gain: 0.5, noise: 0.2, reverb: 0.5 });
  }

  // ---------------------------------------------------------------- control
  setVolume(v: number): void {
    this.volume = Math.max(0, Math.min(1, v));
    if (this.ctx && !this.muted) this.master.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.05);
  }

  setMuted(m: boolean): void {
    this.muted = m;
    if (this.ctx) this.master.gain.setTargetAtTime(m ? 0 : this.volume, this.ctx.currentTime, 0.05);
  }

  toggleMute(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  /** Stop all transient layers (used on reset). */
  resetLayers(): void {
    this.stopCharge(0.05);
    this.stopTunnel();
  }

  async suspend(): Promise<void> {
    if (this.ctx && this.ctx.state === 'running') await this.ctx.suspend();
  }

  async resume(): Promise<void> {
    if (this.ctx && this.ctx.state === 'suspended') await this.ctx.resume();
  }

  dispose(): void {
    this.ctx?.close();
    this.ctx = null;
  }
}
