import { add, clamp, len, scale, type Vec2 } from './math.ts';

const ZERO: Readonly<Vec2> = { x: 0, y: 0 };
const DEFAULT_STIFFNESS = 260;
const DEFAULT_DAMPING = 22;

/** Unit-mass spring. Stiffness and damping are nonnegative; dt is in seconds. */
export class Spring1D {
  value: number;
  target: number;
  velocity = 0;
  stiffness: number;
  damping: number;

  constructor(value = 0, stiffness = DEFAULT_STIFFNESS, damping = DEFAULT_DAMPING) {
    this.value = value;
    this.target = value;
    this.stiffness = stiffness;
    this.damping = damping;
  }

  update(dt: number, target = this.target): number {
    this.target = target;
    if (!(dt > 0) || !Number.isFinite(dt)) return this.value;

    const k = Math.max(0, this.stiffness);
    const drag = Math.max(0, this.damping) / 2;
    const discriminant = k - drag * drag;
    let cosine: number;
    let sine: number;

    // Solve the damped oscillator for a constant target over this step.
    if (discriminant > 0) {
      const frequency = Math.sqrt(discriminant);
      const decay = Math.exp(-drag * dt);
      cosine = decay * Math.cos(frequency * dt);
      sine = decay * Math.sin(frequency * dt) / frequency;
    } else if (discriminant < 0) {
      const frequency = Math.sqrt(-discriminant);
      const slowDecay = Math.exp(-k / (drag + frequency) * dt);
      const fastDelta = Math.expm1(-2 * frequency * dt);
      cosine = slowDecay * (1 + fastDelta / 2);
      sine = -slowDecay * fastDelta / (2 * frequency);
    } else {
      cosine = Math.exp(-drag * dt);
      sine = dt * cosine;
    }

    const displacement = this.value - target;
    this.value = target + (cosine + drag * sine) * displacement + sine * this.velocity;
    this.velocity = (cosine - drag * sine) * this.velocity - k * sine * displacement;
    return this.value;
  }

  snap(value = this.target): void {
    this.value = value;
    this.target = value;
    this.velocity = 0;
  }

  impulse(velocity: number): void {
    this.velocity += velocity;
  }
}

export class Spring2D {
  readonly x: Spring1D;
  readonly y: Spring1D;

  constructor(value: Vec2 = ZERO, stiffness = DEFAULT_STIFFNESS, damping = DEFAULT_DAMPING) {
    this.x = new Spring1D(value.x, stiffness, damping);
    this.y = new Spring1D(value.y, stiffness, damping);
  }

  get value(): Vec2 {
    return { x: this.x.value, y: this.y.value };
  }

  set value(value: Vec2) {
    this.x.value = value.x;
    this.y.value = value.y;
  }

  get velocity(): Vec2 {
    return { x: this.x.velocity, y: this.y.velocity };
  }

  get target(): Vec2 {
    return { x: this.x.target, y: this.y.target };
  }

  set target(target: Vec2) {
    this.x.target = target.x;
    this.y.target = target.y;
  }

  update(dt: number, target?: Vec2): Vec2 {
    return { x: this.x.update(dt, target?.x), y: this.y.update(dt, target?.y) };
  }

  snap(value?: Vec2): void {
    this.x.snap(value?.x);
    this.y.snap(value?.y);
  }

  impulse(velocity: Vec2): void {
    this.x.impulse(velocity.x);
    this.y.impulse(velocity.y);
  }
}

export interface CameraRigOptions {
  shakeScale: number;
  reducedMotion: boolean;
}

export interface CameraSample {
  offset: Vec2;
  rotation: number;
  zoom: number;
}

const TRAUMA_DECAY = 1.8;
const MAX_KICK = 22;
const MAX_ZOOM_PUNCH = 0.14;

/** Effects are additive offsets from the caller's base camera, with roll in radians. */
export class CameraRig {
  shakeScale: number;
  reducedMotion: boolean;
  private traumaAmount = 0;
  private phase = 0;
  private readonly kickSpring = new Spring2D(ZERO, 360, 24);
  private readonly zoomSpring = new Spring1D(0, 400, 40);

  constructor({ shakeScale = 1, reducedMotion = false }: Partial<CameraRigOptions> = {}) {
    this.shakeScale = shakeScale;
    this.reducedMotion = reducedMotion;
  }

  get trauma(): number {
    return this.traumaAmount;
  }

  addTrauma(amount: number): void {
    this.traumaAmount = Math.max(this.traumaAmount, clamp(amount, 0, 1));
  }

  kick(direction: Vec2, strength = len(direction)): void {
    const length = len(direction);
    if (length === 0 || !(strength > 0)) return;
    const push = scale(direction, clamp(strength, 0, MAX_KICK) / length);
    const offset = add(this.kickSpring.value, push);
    const magnitude = len(offset);
    this.kickSpring.value = magnitude > MAX_KICK ? scale(offset, MAX_KICK / magnitude) : offset;
  }

  // amount is relative to the resting zoom of 1.
  zoomPunch(amount: number): void {
    const punch = clamp(amount, 0, MAX_ZOOM_PUNCH);
    if (punch <= this.zoomSpring.value) return;
    this.zoomSpring.snap(punch);
    this.zoomSpring.target = 0;
  }

  sample(): CameraSample {
    const strength = this.reducedMotion ? 0 : clamp(this.shakeScale, 0, 1);
    if (strength === 0) return { offset: { ...ZERO }, rotation: 0, zoom: 1 };

    const shake = this.traumaAmount ** 2;
    const kick = this.kickSpring.value;
    const zoom = 1 + this.zoomSpring.value * strength;
    if (shake === 0) return { offset: scale(kick, strength), rotation: 0, zoom };

    return {
      offset: {
        x: (kick.x + 9 * shake * Math.sin(37 * this.phase)) * strength,
        y: (kick.y + 7 * shake * Math.sin(53 * this.phase + 1)) * strength,
      },
      rotation: 0.035 * shake * Math.sin(29 * this.phase + 2) * strength,
      zoom,
    };
  }

  update(realDt: number): CameraSample {
    if (!(realDt > 0) || !Number.isFinite(realDt)) return this.sample();
    this.phase = (this.phase + realDt) % (2 * Math.PI);
    this.traumaAmount = Math.max(0, this.traumaAmount - TRAUMA_DECAY * realDt);
    this.kickSpring.update(realDt);
    this.zoomSpring.update(realDt);
    if (len(this.kickSpring.value) < 1e-4 && len(this.kickSpring.velocity) < 1e-3) this.kickSpring.snap();
    if (Math.abs(this.zoomSpring.value) < 1e-6 && Math.abs(this.zoomSpring.velocity) < 1e-5) this.zoomSpring.snap();
    return this.sample();
  }
}

export class HitStopController {
  private remaining = 0;

  get active(): boolean {
    return this.remaining > 0;
  }

  get timeScale(): 0 | 1 {
    return this.active ? 0 : 1;
  }

  trigger(seconds: number): void {
    if (Number.isFinite(seconds)) this.remaining = Math.max(this.remaining, seconds);
  }

  // Advance on the real-time clock and return the part of the frame available to simulation.
  update(realDt: number): number {
    if (!(realDt > 0) || !Number.isFinite(realDt)) return 0;
    const stopped = Math.min(realDt, this.remaining);
    this.remaining -= stopped;
    if (this.remaining <= Number.EPSILON) this.remaining = 0;
    return realDt - stopped;
  }
}
