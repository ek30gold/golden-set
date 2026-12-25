/** Every sound is synthesised, so there is nothing to download or license. */
class Sound {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private sfx!: GainNode;
  private musicBus!: GainNode;
  private crowdGain!: GainNode;
  private noise!: AudioBuffer;
  private soundOn = true;
  private musicOn = true;
  private musicWanted = false;
  private nextBar = 0;
  private bar = 0;
  private timer = 0;

  /** Browsers only allow audio after a touch; call this from one. */
  unlock(): void {
    if (this.ctx) {
      if (this.ctx.state !== 'running') void this.ctx.resume().catch(() => undefined);
      return;
    }
    const Ctx = window.AudioContext;
    if (!Ctx) return;
    const c = (this.ctx = new Ctx());
    this.master = c.createGain();
    const comp = c.createDynamicsCompressor();
    comp.threshold.value = -14;
    this.master.connect(comp).connect(c.destination);
    this.sfx = c.createGain();
    this.sfx.connect(this.master);
    this.musicBus = c.createGain();
    this.musicBus.gain.value = 0;
    this.musicBus.connect(this.master);
    this.noise = c.createBuffer(1, c.sampleRate * 2, c.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;

    // Crowd bed: filtered noise that swells with the play.
    const src = c.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    const bp = c.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 620;
    bp.Q.value = 0.5;
    this.crowdGain = c.createGain();
    this.crowdGain.gain.value = 0;
    src.connect(bp).connect(this.crowdGain).connect(this.sfx);
    src.start();
    this.apply();
    this.timer = window.setInterval(() => this.schedule(), 200);
  }

  configure(sound: boolean, music: boolean): void {
    this.soundOn = sound;
    this.musicOn = music;
    this.apply();
  }

  suspend(): void {
    void this.ctx?.suspend().catch(() => undefined);
  }

  private apply(): void {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.sfx.gain.setTargetAtTime(this.soundOn ? 1 : 0, t, 0.03);
    this.musicBus.gain.setTargetAtTime(this.musicOn && this.musicWanted ? 0.24 : 0, t, 0.5);
  }

  private get live(): AudioContext | null {
    return this.ctx && this.soundOn && this.ctx.state === 'running' ? this.ctx : null;
  }

  private burst(freq: number, q: number, gain: number, len: number, type: BiquadFilterType = 'bandpass', at = 0): void {
    const c = this.live;
    if (!c) return;
    const t = c.currentTime + at;
    const s = c.createBufferSource();
    s.buffer = this.noise;
    const f = c.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    const g = c.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + len);
    s.connect(f).connect(g).connect(this.sfx);
    s.start(t, Math.random());
    s.stop(t + len + 0.02);
  }

  private tone(from: number, to: number, gain: number, len: number, type: OscillatorType = 'sine', at = 0): void {
    const c = this.live;
    if (!c) return;
    const t = c.currentTime + at;
    const o = c.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(from, t);
    o.frequency.exponentialRampToValueAtTime(to, t + len);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + len);
    o.connect(g).connect(this.sfx);
    o.start(t);
    o.stop(t + len + 0.02);
  }

  /** The pock of strings on felt. Cleaner timing rings truer. */
  hit(power: number, clean: number, near: boolean): void {
    const v = near ? 1 : 0.5;
    this.tone(330 + power * 170, 130, 0.55 * v * (0.6 + power * 0.5), 0.085);
    this.burst(1500 + power * 1300, 1.1, 0.75 * v * (0.5 + power * 0.6), 0.055);
    if (clean > 0.9) this.tone(1180, 860, 0.13 * v, 0.2, 'triangle');
    else if (clean < 0.5) this.burst(480, 1.6, 0.4 * v, 0.1);
  }
  heat(): void {
    this.tone(90, 42, 0.8, 0.4);
    this.burst(2600, 0.6, 0.5, 0.3, 'highpass');
  }
  bounce(impact: number): void {
    const v = Math.min(1, impact / 8);
    this.tone(210, 95, 0.3 * v, 0.07);
    this.burst(760, 0.9, 0.24 * v, 0.045);
  }
  net(): void {
    this.burst(330, 0.7, 0.6, 0.2);
    this.tone(120, 70, 0.3, 0.16);
  }
  swish(): void {
    this.burst(1900, 0.8, 0.11, 0.13);
  }
  ui(): void {
    this.tone(720, 940, 0.11, 0.07, 'triangle');
  }
  chime(n = 0): void {
    [659, 880, 1109].forEach((f, i) => this.tone(f * 2 ** (n / 12), f * 2 ** (n / 12), 0.12, 0.3, 'triangle', i * 0.07));
  }
  fanfare(won: boolean): void {
    const notes = won ? [523, 659, 784, 1047, 1319] : [392, 349, 311];
    notes.forEach((f, i) => this.tone(f, f, 0.17, won ? 0.5 : 0.6, 'triangle', i * (won ? 0.11 : 0.2)));
  }
  /** Applause: many tiny claps under a swell of voices. */
  applause(level: number): void {
    const c = this.live;
    if (!c) return;
    const t = c.currentTime;
    const g = this.crowdGain.gain;
    g.cancelScheduledValues(t);
    g.setTargetAtTime(0.02 + level * 0.15, t, 0.12);
    g.setTargetAtTime(0.012, t + 0.5 + level * 1.3, 0.7);
    const n = Math.round(12 + level * 58);
    for (let i = 0; i < n; i++) {
      this.burst(1000 + Math.random() * 1500, 1.7, 0.03 + Math.random() * 0.07 * level, 0.03, 'bandpass', 0.08 + Math.random() ** 1.5 * (0.8 + level * 1.7));
    }
  }
  hush(): void {
    if (this.ctx) this.crowdGain.gain.setTargetAtTime(0.004, this.ctx.currentTime, 0.4);
  }

  music(on: boolean): void {
    this.musicWanted = on;
    this.apply();
  }

  /** A slow four-chord loop for the menus: soft keys over a round bass. */
  private schedule(): void {
    const c = this.ctx;
    if (!c || c.state !== 'running' || !this.musicWanted || !this.musicOn) return;
    if (this.nextBar < c.currentTime) this.nextBar = c.currentTime + 0.05;
    const beat = 60 / 84;
    while (this.nextBar < c.currentTime + 0.6) {
      const chords = [
        [146.8, 220, 277.2, 329.6, 440],
        [123.5, 220, 293.7, 370, 440],
        [98, 196, 246.9, 293.7, 370],
        [110, 220, 246.9, 277.2, 370],
      ];
      const ch = chords[this.bar % 4]!;
      const t0 = this.nextBar;
      const voice = (f: number, t: number, len: number, g: number, type: OscillatorType) => {
        const o = c.createOscillator();
        o.type = type;
        o.frequency.value = f;
        const lp = c.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(1700, t);
        lp.frequency.exponentialRampToValueAtTime(420, t + len);
        const e = c.createGain();
        e.gain.setValueAtTime(0.0001, t);
        e.gain.exponentialRampToValueAtTime(g, t + 0.02);
        e.gain.exponentialRampToValueAtTime(0.0001, t + len);
        o.connect(lp).connect(e).connect(this.musicBus);
        o.start(t);
        o.stop(t + len + 0.05);
      };
      voice(ch[0]! / 2, t0, beat * 1.8, 0.5, 'sine');
      voice(ch[0]! / 2, t0 + beat * 2.5, beat * 1.2, 0.38, 'sine');
      for (const f of ch.slice(1)) {
        voice(f, t0, beat * 2.2, 0.12, 'triangle');
        voice(f, t0 + beat * 1.5, beat * 1.4, 0.07, 'triangle');
      }
      const lead = [4, 2, 3, 1, 4, 3];
      lead.forEach((n, i) => {
        if ((i + this.bar) % 3 !== 1) voice(ch[n]! * 2, t0 + beat * (0.5 + i * 0.6), beat, 0.055, 'sine');
      });
      this.bar++;
      this.nextBar += beat * 4;
    }
  }

  dispose(): void {
    clearInterval(this.timer);
  }
}

export const sound = new Sound();
