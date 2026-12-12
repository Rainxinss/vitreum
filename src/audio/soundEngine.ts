import * as Tone from 'tone';
import { WORLD_W, type AudioEvent, type IAudio, type VisualPhase } from '../sim/types.ts';

// Minimum spacing in frames on the same 60 Hz clock as the capture sidecar.
const spacing = {
  scribe: 5, cut: 3, rotate: 6, weld: 9, shatter: 7, water: 20, steam: 16,
  laser: 9, prism: 13, amber_freeze: 30, explosion: 10, sentinel_fire: 6,
  boss_hit: 12, win: 90, ui_click: 3, ui_hover: 7,
};

export type SoundType = keyof typeof spacing;
const cue: Record<Exclude<AudioEvent['type'], 'loops'>, SoundType | null> = {
  levelStart: null, cutDone: 'cut', cutInvalid: 'scribe', scratch: 'scribe',
  rotate: 'rotate', solder: 'weld', placeInvalid: 'scribe', shatter: 'shatter',
  shock: 'explosion', undo: 'ui_click', reset: 'ui_click', quench: 'steam',
  iceMelt: 'water', splash: 'water', sentinelCharge: 'laser', sentinelFire: 'sentinel_fire',
  sentinelDeath: 'shatter', beamHit: 'laser', lensFocus: 'prism', lockHit: 'cut',
  lockBreak: 'shatter', armorClink: 'rotate', bombSpawn: 'rotate', amberEnter: 'amber_freeze',
  explosionStart: 'explosion', explosionCapture: 'amber_freeze', explosionRelease: 'explosion',
  dud: 'steam', safeBreak: 'shatter', chaliceProgress: 'water', chaliceAwake: 'prism',
  bossTelegraph: 'laser', bossFire: 'sentinel_fire', bossHit: 'boss_hit', bossPhase: 'boss_hit',
  bossCrack: 'cut', bossDeath: 'shatter', win: 'win', fail: 'boss_hit',
};
export interface SoundEvent {
  type: SoundType;
  pitch?: number;
  gain?: number;
  pan?: number;
  meta?: Record<string, unknown>;
}
export type RecordedAudioEvent = Required<SoundEvent> & { frame: number };

const clamp = (v: number, min = 0, max = 1, fallback = 0) =>
  Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : fallback;

// The original Python renderer knows twelve voices. Keep the source tag for re-scoring.
const substitutes: Partial<Record<SoundType, [SoundType, number, number]>> = {
  steam: ['water', 1.7, 0.58],
  sentinel_fire: ['laser', 0.54, 1.1],
  ui_click: ['cut', 1.28, 0.15],
  ui_hover: ['rotate', 1.46, 0.18],
};

function offlineVoice(event: RecordedAudioEvent): RecordedAudioEvent {
  const replacement = substitutes[event.type];
  if (!replacement) return event;
  const [type, ratio, scale] = replacement;
  return {
    ...event, type, pitch: clamp(event.pitch * ratio, 0.01, 4), gain: event.gain * scale,
    meta: { ...event.meta, sourceType: event.type },
  };
}

const chords = [
  [38, 45, 53, 60, 64], [34, 41, 53, 57, 62], [41, 48, 52, 57, 60],
  [36, 43, 52, 55, 62], [31, 43, 50, 58, 65], [33, 45, 52, 56, 62],
];

function mixer(context: Tone.BaseContext) {
  const ctx = context.rawContext as AudioContext;
  const master = ctx.createGain();
  const sfx = ctx.createGain();
  const music = ctx.createGain();
  const amber = ctx.createBiquadFilter();
  amber.type = 'lowpass';
  amber.Q.value = -3;
  amber.connect(music);
  const compressor = ctx.createDynamicsCompressor();
  compressor.threshold.value = -10;
  compressor.knee.value = 8;
  compressor.ratio.value = 12;
  compressor.attack.value = 0.002;
  compressor.release.value = 0.22;
  const ceiling = ctx.createWaveShaper();
  ceiling.curve = Float32Array.from({ length: 2049 }, (_, i) => 0.84 * Math.tanh((i - 1024) / 860));
  sfx.connect(master);
  music.connect(master);
  master.connect(compressor).connect(ceiling).connect(ctx.destination);

  // Parallel return: transients stay dry while Tone renders the impulse response.
  const hall = new Tone.Reverb({ context, decay: 2.35, preDelay: 0.024, wet: 1 });
  const send = ctx.createGain();
  send.gain.value = 0.28;
  sfx.connect(send);
  music.connect(send);
  Tone.connect(send, hall);
  hall.connect(master);
  const noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
  const samples = noise.getChannelData(0);
  for (let i = 0; i < samples.length; i++) samples[i] = 2 * Math.random() - 1;
  const pipe = ctx.createPeriodicWave([0, 0, 0, 0, 0], [0, 1, 0.39, 0.15, 0.065]);
  return { ctx, master, sfx, music, amber, hall, noise, pipe };
}
type Mixer = ReturnType<typeof mixer>;

// A voice owns one spatial position and a finite set of self-terminating partials.
class Voice {
  private out: StereoPannerNode;
  private count = 0;
  readonly mix: Mixer;
  readonly start: number;
  readonly pitch: number;
  readonly done: () => void;

  constructor(mix: Mixer, bus: AudioNode, start: number, pan: number, pitch = 1, done = () => {}) {
    this.mix = mix;
    this.start = start;
    this.pitch = pitch;
    this.done = done;
    this.out = mix.ctx.createStereoPanner();
    this.out.pan.value = pan;
    this.out.connect(bus);
  }

  private shape(source: AudioScheduledSourceNode, signal: AudioNode, at: number, amplitude: number,
                attack: number, decay: number, hold = 0) {
    const env = this.mix.ctx.createGain();
    const end = at + attack + hold + decay;
    env.gain.setValueAtTime(0, at);
    env.gain.linearRampToValueAtTime(amplitude, at + attack);
    env.gain.setValueAtTime(amplitude, at + attack + hold);
    env.gain.exponentialRampToValueAtTime(amplitude * 0.001, end);
    env.gain.linearRampToValueAtTime(0, end + 0.005);
    signal.connect(env).connect(this.out);
    this.count++;
    source.onended = () => {
      source.disconnect();
      signal.disconnect();
      env.disconnect();
      if (--this.count === 0) {
        this.out.disconnect();
        this.done();
      }
    };
    source.start(at);
    source.stop(end + 0.006);
  }

  tone(hz: number, amplitude: number, decay: number, options: {
    delay?: number; attack?: number; to?: number; glide?: number;
    fm?: number; ratio?: number; pipe?: boolean; hold?: number;
  } = {}) {
    const { ctx, pipe } = this.mix;
    const at = this.start + (options.delay ?? 0);
    const f = hz * this.pitch;
    if (f > ctx.sampleRate * 0.46) return;
    const oscillator = ctx.createOscillator();
    if (options.pipe) oscillator.setPeriodicWave(pipe);
    oscillator.frequency.setValueAtTime(f, at);
    if (options.to) {
      oscillator.frequency.exponentialRampToValueAtTime(
        Math.min(options.to * this.pitch, ctx.sampleRate * 0.46), at + (options.glide ?? 0.09));
    }
    if (options.fm) {
      const modulator = ctx.createOscillator();
      modulator.frequency.value = Math.min(f * (options.ratio ?? 2.013), ctx.sampleRate * 0.46);
      const depth = ctx.createGain();
      depth.gain.setValueAtTime(f * options.fm, at);
      depth.gain.exponentialRampToValueAtTime(0.001, at + Math.min(0.5, decay));
      modulator.connect(depth).connect(oscillator.frequency);
      modulator.start(at);
      modulator.stop(at + Math.min(0.51, decay + 0.01));
    }
    this.shape(oscillator, oscillator, at, amplitude, options.attack ?? 0.002, decay, options.hold);
  }

  air(hz: number, to: number, amplitude: number, duration: number, attack = 0.002, q = 0.7) {
    const { ctx, noise } = this.mix;
    const source = ctx.createBufferSource();
    source.buffer = noise;
    source.loop = true;
    source.playbackRate.value = 0.89 + Math.random() * 0.22;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.value = q;
    filter.frequency.setValueAtTime(hz, this.start);
    filter.frequency.exponentialRampToValueAtTime(to, this.start + duration * 0.65);
    source.connect(filter);
    this.shape(source, filter, this.start, amplitude, attack, duration);
  }

  glass(hz: number, amplitude: number, decay: number, delay = 0, attack = 0.002) {
    this.tone(hz, amplitude, decay, { delay, attack, fm: 0.39 });
    this.tone(hz * 2.126, amplitude * 0.42, decay * 0.62, { delay, attack });
    this.tone(hz * 3.516, amplitude * 0.19, decay * 0.34, { delay, attack });
  }

  scatter(count: number, span: number, level: number, bubbles = false) {
    for (let i = 0; i < count; i++) {
      const delay = span * Math.random() ** 1.5;
      const hz = (bubbles ? 370 : 1480) * (1 + Math.random() * 2.5);
      this.tone(hz, level * (1 - delay / span * 0.8), 0.11 + Math.random() * 0.24,
        { delay, to: hz * (bubbles ? 1.49 : 0.997), glide: 0.039 });
    }
  }
}

function synthesize(v: Voice, type: SoundType) {
  switch (type) {
    case 'scribe':
      v.air(3900, 8200, 0.095, 0.29, 0.026, 1.4);
      v.tone(2490, 0.023, 0.26, { attack: 0.02, to: 2900, glide: 0.21, fm: 0.059, ratio: 0.037 });
      v.scatter(3, 0.16, 0.012);
      break;
    case 'cut':
      v.air(7300, 1350, 0.28, 0.085);
      v.glass(1100, 0.21, 1.14);
      v.tone(290, 0.15, 0.14, { to: 163 });
      v.scatter(4, 0.09, 0.04);
      break;
    case 'rotate':
      v.air(350, 2360, 0.105, 0.56, 0.045);
      v.glass(674, 0.063, 0.78, 0, 0.029);
      v.tone(1340, 0.042, 0.61, { attack: 0.025, to: 1310, glide: 0.34 });
      v.scatter(4, 0.31, 0.021);
      break;
    case 'weld':
      v.air(4200, 740, 0.127, 1.25, 0.034);
      [294, 440, 587, 740, 880, 1319].forEach((hz, i) =>
        v.tone(hz * 0.89, 0.084, 1.38, { delay: i * 0.066, attack: 0.047, to: hz, fm: 0.32 }));
      v.scatter(5, 0.4, 0.016);
      break;
    case 'shatter':
      v.air(6100, 900, 0.37, 0.38);
      v.tone(208, 0.26, 0.68, { to: 68, fm: 0.7 });
      v.glass(483, 0.14, 0.76);
      v.scatter(19, 0.97, 0.083);
      break;
    case 'water':
      v.air(700, 260, 0.3, 1.52, 0.08);
      v.air(4200, 7200, 0.064, 1.35, 0.048);
      v.scatter(13, 0.9, 0.038, true);
      break;
    case 'steam':
      v.air(850, 4600, 0.19, 1.58, 0.074);
      v.air(7800, 3200, 0.11, 1.15, 0.135, 2.3);
      v.tone(1300, 0.018, 0.94, { attack: 0.08, to: 2230, glide: 0.56, fm: 0.6 });
      break;
    case 'laser':
      v.air(7400, 5200, 0.046, 0.58, 0.033);
      [554, 1109, 1663].forEach((hz, i) =>
        v.tone(hz * 0.76, 0.081, 1.12, { delay: i * 0.043, to: hz, fm: 1.19, attack: 0.036 }));
      break;
    case 'prism':
      v.air(3300, 7900, 0.04, 0.85, 0.09);
      [440, 660, 880, 1320, 1763].forEach((hz, i) => v.glass(hz, 0.057, 1.74, i * 0.074, 0.033));
      break;
    case 'amber_freeze':
      v.air(1700, 160, 0.235, 1.8, 0.1);
      v.tone(172, 0.36, 2.57, { to: 36, glide: 0.65, attack: 0.019, pipe: true });
      for (let i = 0; i < 5; i++) v.glass(831, 0.11 * 0.6 ** i, 1.24, i * 0.31);
      break;
    case 'explosion':
      v.tone(151, 0.46, 1.91, { to: 41, glide: 0.125, fm: 1.3 });
      v.air(230, 69, 0.91, 1.86, 0.009);
      v.air(3200, 420, 0.36, 0.47);
      v.scatter(8, 0.55, 0.04);
      break;
    case 'sentinel_fire':
      v.air(2700, 320, 0.19, 0.41);
      v.tone(940, 0.14, 0.51, { to: 169, glide: 0.18, fm: 1.85, ratio: 1.47 });
      v.glass(233, 0.12, 0.69, 0.028);
      break;
    case 'boss_hit':
      v.air(5400, 820, 0.29, 0.115);
      [98, 196, 233, 294, 393, 585, 589, 1040].forEach((hz, i) =>
        v.tone(hz, 0.21 / (1 + i * 0.47), 3.1 - i * 0.27, { fm: 0.81, ratio: 1.61 }));
      v.scatter(9, 0.35, 0.048);
      break;
    case 'win':
      v.air(1200, 5100, 0.071, 1.78, 0.19);
      [73.42, 146.83, 220, 294, 370, 440].forEach((hz, i) =>
        v.tone(hz, 0.066, 2.35, { pipe: true, delay: i * 0.063, attack: 0.18, hold: 1.54 }));
      [587, 740, 880, 1175, 1760].forEach((hz, i) => v.glass(hz, 0.084, 3.34, i * 0.17));
      break;
    case 'ui_click':
      v.air(5100, 950, 0.076, 0.049);
      v.glass(988, 0.065, 0.28);
      v.tone(294, 0.049, 0.12);
      break;
    case 'ui_hover':
      v.air(2400, 5300, 0.031, 0.22, 0.018);
      v.glass(740, 0.031, 0.37, 0, 0.015);
      break;
  }
}

function pcmWave(samples: number, audio?: Tone.ToneAudioBuffer): ArrayBuffer {
  const bytes = new ArrayBuffer(44 + samples * 4);
  const view = new DataView(bytes);
  const tag = (offset: number, text: string) =>
    new Uint8Array(bytes, offset, 4).set(new TextEncoder().encode(text));
  tag(0, 'RIFF');
  view.setUint32(4, bytes.byteLength - 8, true);
  tag(8, 'WAVE');
  tag(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 2, true);
  view.setUint32(24, 48000, true);
  view.setUint32(28, 192000, true);
  view.setUint16(32, 4, true);
  view.setUint16(34, 16, true);
  tag(36, 'data');
  view.setUint32(40, samples * 4, true);
  if (audio) {
    for (let channel = 0; channel < 2; channel++) {
      const data = audio.getChannelData(channel);
      for (let i = 0; i < samples; i++) {
        view.setInt16(44 + 4 * i + channel * 2, clamp(data[i], -1, 1) * 32767, true);
      }
    }
  }
  return bytes;
}

export class SoundEngine implements IAudio {
  private mix?: Mixer;
  private events: RecordedAudioEvent[] = [];
  private last = new Map<SoundType, number>();
  private voices = 0;
  private master = 0.85;
  private sfx = 0.9;
  private music = 0.72;
  private muted = false;
  private paused = false;
  private menu = false;
  private phase: VisualPhase = 'final';
  private dilation = 1;
  private capture = false;
  private nextBar = 0;
  private bar = 0;
  private timer?: ReturnType<typeof setInterval>;
  private epoch = performance.now();

  constructor(capture = false) {
    this.capture = capture;
    if (capture || typeof document === 'undefined') return;
    document.addEventListener('pointerdown', this.unlock, true);
    document.addEventListener('keydown', this.unlock, true);
    document.addEventListener('visibilitychange', this.visibility);
  }

  unlock = async (): Promise<void> => {
    if (this.capture || typeof window === 'undefined' || !window.AudioContext || document.hidden) return;
    try {
      const ctx = Tone.getContext().rawContext as AudioContext;
      if (ctx.state !== 'running') await Tone.start();
      if (this.capture || document.hidden || ctx.state !== 'running' || this.mix) return;
      this.mix = mixer(Tone.getContext());
      this.updateMix(true);
      this.schedule();
      this.timer = setInterval(this.schedule, 500);
    } catch {
      // Autoplay denial or unavailable Web Audio: the next gesture can retry.
    }
  };

  private visibility = () => {
    const ctx = this.mix?.ctx;
    if (!ctx) return;
    if (document.hidden || this.capture) void ctx.suspend().catch(() => {});
    else void ctx.resume().catch(() => {});
  };

  private schedule = () => {
    const m = this.mix;
    if (!m || m.ctx.state !== 'running' || this.capture || document.hidden) return;
    const now = m.ctx.currentTime;
    if (this.nextBar > now + 1.2) return;
    const at = Math.max(now + 0.035, this.nextBar);
    const chord = chords[this.bar % chords.length];
    const reverse = Math.floor(this.bar / chords.length) % 2 === 1;
    chord.forEach((note, i) => {
      const hz = 440 * 2 ** ((note - 69) / 12);
      const voice = new Voice(m, m.amber, at, [0, -0.27, 0.54, -0.61, 0.23][i]);
      voice.tone(hz, 0.028, 3.8, { pipe: true, attack: 2.4, hold: 3.75 });
      voice.tone(hz * 1.0023, 0.009, 3.9, { attack: 2.51, hold: 3.45 });
      if (i >= 2) {
        const delay = 0.46 + (reverse ? 4 - i : i - 2) * 1.51 + Math.random() * 0.31;
        voice.glass(hz * 2, 0.052, 3.65, delay, 0.014);
      }
    });
    this.nextBar = at + 6;
    this.bar++;
  };

  private updateMix(immediate = false) {
    const m = this.mix;
    if (!m) return;
    const now = m.ctx.currentTime;
    const adjust = (param: AudioParam, value: number, tau: number) => {
      param.cancelScheduledValues(now);
      if (immediate) param.setValueAtTime(value, now);
      else param.setTargetAtTime(value, now, tau);
    };
    adjust(m.master.gain, this.muted || this.capture ? 0 : this.master ** 2, 0.009);
    adjust(m.sfx.gain, this.sfx ** 2, 0.018);
    const bed = this.phase === 'greybox' ? 0.38 : 1;
    adjust(m.music.gain, this.music ** 2 * bed * (this.paused || this.menu ? 0.27 : 1), 0.19);
    adjust(m.amber.frequency, 310 * 53 ** this.dilation, 0.082);
  }

  setMasterVolume(v: number) { this.master = clamp(v); this.updateMix(); }
  setMusicVolume(v: number) { this.music = clamp(v); this.updateMix(); }
  setSfxVolume(v: number) { this.sfx = clamp(v); this.updateMix(); }
  setMuted(b: boolean) { this.muted = b; this.updateMix(); }
  setPaused(b: boolean) { this.paused = b; this.updateMix(); }
  setMenuMode(b: boolean) { this.menu = b; this.updateMix(); }
  setVisualPhase(phase: VisualPhase) { this.phase = phase; this.updateMix(); }
  async init() {
    if (typeof navigator !== 'undefined' && navigator.userActivation?.isActive) await this.unlock();
  }
  setAmberDilation(factor: number) {
    const value = clamp(factor, 0, 1, 1);
    if (value === this.dilation) return;
    this.dilation = value;
    this.updateMix();
  }
  setCaptureMode(b: boolean) {
    if (b && !this.capture) this.clearRecordedAudioEvents();
    this.capture = b;
    this.updateMix();
    this.visibility();
  }

  play(event: SoundType | SoundEvent, options: Omit<SoundEvent, 'type'> = {}, frame?: number) {
    const at = frame ?? Math.floor((performance.now() - this.epoch) * 0.06);
    return this.recordEvent(at, typeof event === 'string' ? { type: event, ...options } : event);
  }

  onAudio(event: AudioEvent) {
    const { frame } = event;
    if (event.type === 'loops') {
      this.setAmberDilation(1 - 0.92 * clamp(event.amber));
      // Loop snapshots arrive every six ticks. Space the tails so they overlap gently.
      const layer = (type: SoundType, amount: number, scale: number, interval: number) => {
        if (amount > 0.01 && frame - (this.last.get(type) ?? -Infinity) >= interval) {
          this.recordEvent(frame, { type, gain: scale * clamp(amount), meta: { loop: true } });
        }
      };
      layer('water', event.water, 0.4, 36);
      layer('steam', event.flame, 0.2, 48);
      layer('laser', event.beam, 0.17, 36);
      layer('prism', event.gold, 0.22, 60);
      layer('scribe', event.scratch, 0.6, 9);
      return;
    }
    const type = cue[event.type];
    if (type) this.recordEvent(frame, {
      type, pitch: event.pitch * (event.slow ? 0.7 : 1), gain: event.gain,
      pan: (2 * event.x / WORLD_W - 1) * 0.85, meta: { cue: event.type, slow: event.slow },
    });
  }

  async renderOffline(events: AudioEvent[], frames: number): Promise<ArrayBuffer> {
    const samples = Math.max(0, Math.floor(frames)) * 800;
    if (!samples || typeof OfflineAudioContext === 'undefined') return pcmWave(samples);
    const offline = new Tone.OfflineContext(2, frames / 60, 48000);
    const bus = mixer(offline);
    const log = new SoundEngine(true);
    try {
      for (const event of events) log.onAudio(event);
      await bus.hall.ready;
      bus.master.gain.value = this.master ** 2;
      bus.sfx.gain.value = this.sfx ** 2;
      for (const e of log.events) {
        if (!e.gain || e.frame >= frames) continue;
        const volume = bus.ctx.createGain();
        volume.gain.value = e.gain;
        volume.connect(bus.sfx);
        synthesize(new Voice(bus, volume, e.frame / 60, e.pan, e.pitch), e.type);
      }
      return pcmWave(samples, await offline.render());
    } finally {
      log.dispose();
      bus.hall.dispose();
      offline.dispose();
    }
  }

  recordEvent(frame: number, event: SoundEvent | SoundType) {
    const input = typeof event === 'string' ? { type: event } : event;
    const type = input.type;
    if (!Object.hasOwn(spacing, type) || !Number.isFinite(frame)) return;
    frame = Math.max(0, Math.floor(frame));
    const elapsed = frame - (this.last.get(type) ?? -Infinity);
    if (elapsed >= 0 && elapsed < spacing[type]) return;
    this.last.set(type, frame);
    // Jitter follows the shot clock, not wall time, for repeatable offline mixes.
    const seed = Math.imul(frame + 1, 0x9e3779b1) ^ Math.imul(this.events.length + 1, 0x85ebca6b);
    const jitter = (seed / 0x80000000) * (type === 'win' ? 0.003 : 0.026);
    const recorded = {
      frame, type, pitch: clamp((input.pitch ?? 1) * (input.pitch == null || input.meta?.cue ? 1 + jitter : 1), 0.01, 4, 1),
      gain: clamp(input.gain ?? 1, 0, 4, 1), pan: clamp(input.pan ?? 0, -1, 1),
      meta: { ...input.meta },
    };
    this.events.push(recorded);
    const m = this.mix;
    if (!m || this.capture || this.muted || !recorded.gain || m.ctx.state !== 'running' ||
        document.hidden || this.voices >= (type === 'win' ? 20 : 19)) return recorded;
    const volume = m.ctx.createGain();
    volume.gain.value = recorded.gain;
    volume.connect(m.sfx);
    this.voices++;
    const voice = new Voice(m, volume, m.ctx.currentTime + 0.005, recorded.pan, recorded.pitch, () => {
      volume.disconnect();
      this.voices--;
    });
    synthesize(voice, type);
    return recorded;
  }

  getRecordedAudioEvents(offline = this.capture): RecordedAudioEvent[] {
    const copy = this.events.map(e => ({ ...e, meta: { ...e.meta } }));
    return offline ? copy.map(offlineVoice) : copy;
  }

  clearRecordedAudioEvents() {
    this.events.length = 0;
    this.last.clear();
    this.epoch = performance.now();
  }

  dispose() {
    if (typeof document !== 'undefined') {
      document.removeEventListener('pointerdown', this.unlock, true);
      document.removeEventListener('keydown', this.unlock, true);
      document.removeEventListener('visibilitychange', this.visibility);
    }
    clearInterval(this.timer);
    this.mix?.master.disconnect();
    this.mix?.hall.dispose();
    this.mix = undefined;
  }
}
