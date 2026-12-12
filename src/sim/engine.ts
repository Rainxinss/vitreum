import { z } from 'zod';
import { clamp, createRng, generateVoronoiSplinters, rayIntersectRect, rectOverlap } from './math.ts';
import { compileDemoCommands, getLevelById } from './levels.ts';
import {
  AMBER_TIME_SCALE, CELL, CellFlag, FEEL, FIXED_DT, FLUID_LIFE, FLUID_MAX_SPEED, FLUID_RADIUS,
  FLUID_REST, GOLD_TICKS_PER_DAMAGE, GRAVITY, GRID_H, GRID_W, LIGHT_CHALICE_TICKS, Mat, MAX_CUT,
  MAX_FLUID, MIN_CUT, PLAY, ROTATE_COOLDOWN, SHOCK_IMPULSE, SHOCK_RADIUS, UNDO_DEPTH,
  WORLD_H, WORLD_W, mulberry32,
  type AudioEvent, type BeamKind, type BeamSegment, type Bomb, type CellRect, type Chalice,
  type DemoAction, type DemoCommand, type Dir, type Entity, type EntitySpec, type ExplosionKind,
  type ExplosionState, type FluidParticle, type GridState, type InputCommand, type LevelDef, type LevelId,
  type PxRect, type Rot, type SeamState, type ShardState, type SimState, type Spout,
  type StateSummary, type Vec2, type VfxEvent, type VfxType, type VisualPhase,
} from './types.ts';

export { FEEL, FIXED_DT, mulberry32 };

const DX = [1, 0, -1, 0];
const DY = [0, 1, 0, -1];
const CENTER = { x: WORLD_W / 2, y: WORLD_H / 2 };
const EPS = 1e-9;
const index = (cx: number, cy: number) => cy * GRID_W + cx;
const cellAt = (p: Vec2) => index(Math.floor(p.x / CELL), Math.floor(p.y / CELL));
const inPlay = (x: number, y: number) => x >= PLAY.cx0 && y >= PLAY.cy0 && x <= PLAY.cx1 && y <= PLAY.cy1;
const px = ({ cx, cy, cw, ch }: CellRect): PxRect => ({ x: cx * CELL, y: cy * CELL, w: cw * CELL, h: ch * CELL });
const cells = ([cx, cy, cw, ch]: number[]): CellRect => ({ cx, cy, cw, ch });
const box = (e: Entity): PxRect => ({ x: e.x - e.w / 2, y: e.y - e.h / 2, w: e.w, h: e.h });
const inside = (p: Vec2, r: PxRect) => p.x >= r.x && p.x < r.x + r.w && p.y >= r.y && p.y < r.y + r.h;
const contains = (a: PxRect, b: PxRect) =>
  b.x >= a.x && b.y >= a.y && b.x + b.w <= a.x + a.w && b.y + b.h <= a.y + a.h;
const distanceToBox = (p: Vec2, r: PxRect) =>
  Math.hypot(p.x - clamp(p.x, r.x, r.x + r.w), p.y - clamp(p.y, r.y, r.y + r.h));
const byId = (a: { id: number }, b: { id: number }) => a.id - b.id;
const solid = (m: number) => (m >= Mat.Obsidian && m <= Mat.Lava) || m === Mat.Ice;
const opaque = (m: number) => solid(m) && m !== Mat.Emerald;
const localRate = (s: SimState, p: Vec2) => s.grid.mat[cellAt(p)] === Mat.Amber ? AMBER_TIME_SCALE : 1;
const lifeOf = (m: number) => m === Mat.Flame ? 4 : m === Mat.Lava ? 8 : m === Mat.Ice ? 30 : 0;

function uncuttable(grid: GridState, i: number) {
  const m = grid.mat[i];
  return !!(grid.flags[i] & CellFlag.Locked) || m === Mat.Obsidian || m === Mat.Ice || m === Mat.Flame || m === Mat.Lava;
}

function makeGrid(size: number): GridState {
  return { mat: new Uint8Array(size), grain: new Uint8Array(size), hp: new Uint8Array(size), flags: new Uint8Array(size) };
}

function setMat(grid: GridState, i: number, mat: Mat) {
  grid.mat[i] = mat;
  grid.hp[i] = lifeOf(mat);
}

function eachCell(r: CellRect, fn: (world: number, local: number, cx: number, cy: number) => void) {
  for (let y = 0; y < r.ch; y++) for (let x = 0; x < r.cw; x++) {
    fn(index(r.cx + x, r.cy + y), y * r.cw + x, r.cx + x, r.cy + y);
  }
}

function readRect(value: unknown, fallback: PxRect): PxRect {
  if (Array.isArray(value)) {
    const [x, y, w, h] = value;
    return { x, y, w, h };
  }
  return value ? { ...value as PxRect } : fallback;
}

function makeEntity(spec: EntitySpec, id: number): Entity {
  const { x, y, kind } = spec;
  const mega = !!spec.mega;
  const radius = Number(spec.radius ?? (mega ? 16 : 12));
  const size = kind === 'sentinel' ? 44 : kind === 'bomb' ? radius * 2 : CELL;
  const w = spec.w ?? size, h = spec.h ?? size;
  const bounds = { x: x - w / 2, y: y - h / 2, w, h };
  const barrier = kind === 'lock' || kind === 'safe' || kind === 'sentinel' || kind === 'bossShield';
  const armor = kind === 'safe' ? 3 : kind === 'bossCrown' ? 6 : 1;
  const hp = kind === 'lock' || kind === 'safe' || kind === 'bossShield' ? 3
    : kind === 'bossCrown' || kind === 'bossHeart' ? 6 : 1;
  const base = {
    id, x, y, w, h, dir: spec.dir ?? (kind === 'spout' ? 1 : 0) as Dir,
    anchored: spec.anchored ?? (kind.startsWith('boss') || ['oculus', 'dispenser', 'safe', 'chalice', 'lock', 'drain'].includes(kind)),
    solid: Boolean(spec.solid ?? barrier),
    blocksBeam: Boolean(spec.blocksBeam ?? (barrier || ['bossHeart', 'bossCrown', 'bomb', 'chalice'].includes(kind))),
    hp: Number(spec.hp ?? hp), armor: Number(spec.armor ?? armor), heat: 0, clock: Number(spec.clock ?? 0), alive: true,
  };
  switch (kind) {
    case 'spout': return { ...base, kind, interval: Number(spec.interval ?? 2), speed: Number(spec.speed ?? 300),
      maxAlive: Number(spec.maxAlive ?? 400), aliveCount: 0 };
    case 'drain': case 'safe': return { ...base, kind };
    case 'chalice': {
      const need = spec.need === 'light' ? 'light' : 'water';
      return { ...base, kind, need, bowl: readRect(spec.bowl, bounds), fill: 0,
        target: Number(spec.target ?? (need === 'light' ? LIGHT_CHALICE_TICKS : 40)), awake: false };
    }
    case 'sentinel': return { ...base, kind, period: Number(spec.period ?? 72), pulse: Number(spec.pulse ?? 20),
      offset: Number(spec.offset ?? 30), firing: false, hitThisPulse: false };
    case 'lock': return { ...base, kind, weak: readRect(spec.weak, bounds) };
    case 'oculus': return { ...base, kind, active: spec.active !== false };
    case 'dispenser': {
      const p = spec.spawn;
      const spawn = Array.isArray(p) ? { x: p[0], y: p[1] } : p ? { ...p as Vec2 } : { x, y: y + CELL };
      return { ...base, kind, period: Number(spec.period ?? 600), first: Number(spec.first ?? 30), mega, spawn };
    }
    case 'bomb': return { ...base, kind, vx: Number(spec.vx ?? 0), vy: Number(spec.vy ?? 0),
      radius, mega, defused: !!spec.defused, inAmber: false };
    case 'wheel': return { ...base, kind, spin: 0, target: Number(spec.target ?? 40) };
    default: return { ...base, kind, weak: spec.weak ? readRect(spec.weak, bounds) : null };
  }
}

function initialState(level: LevelDef, seed: number): SimState {
  const grid = makeGrid(GRID_W * GRID_H);
  for (let i = 0; i < grid.mat.length; i++) {
    if (!inPlay(i % GRID_W, Math.floor(i / GRID_W))) grid.mat[i] = Mat.Obsidian;
  }
  for (const f of level.fills) eachCell(cells(f.rect), (i, _, x, y) => {
    if (!inPlay(x, y)) return;
    setMat(grid, i, f.mat);
    grid.flags[i] = f.locked ? CellFlag.Locked : 0;
  });
  for (const r of level.locks) eachCell(cells(r), i => { grid.flags[i] |= CellFlag.Locked; });
  let nextId = 1;
  const entities = level.entities.map(e => makeEntity(e, nextId++));
  const seams = level.panes.map((r): SeamState => ({ id: nextId++, kind: 'pane', rect: cells(r), rot: 0, frame: 0 }));
  return {
    version: 1, tick: 0, simStep: 0, seed, rng: seed, levelId: level.id, status: 'playing', winFrame: -1,
    grid, entities, nextId, fluids: [], beams: [], explosions: [], held: null, cut: null, cursor: { ...CENTER },
    seams, cutsUsed: 0, cutBudget: level.cutBudget, undosUsed: 0, hitstop: 0,
    boss: level.win.type === 'crown' ? { phase: 1, phaseStep: 0, stagger: 0, crack: 0, telegraph: 0, bombsThrown: 0 } : null,
    vfx: [], audio: [],
  };
}

export function getStateHash(s: Readonly<SimState>): string {
  let h = 0x811c9dc5;
  for (const field of [s.grid.mat, s.grid.grain, s.grid.hp, s.grid.flags]) {
    for (let i = 0; i < field.length; i++) h = Math.imul(h ^ field[i], 0x01000193);
  }
  const text = JSON.stringify([s.entities, s.fluids, s.explosions, s.held, s.boss, s.seams,
    s.levelId, s.nextId, s.cutsUsed, s.status, s.rng, s.simStep]);
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(16).padStart(8, '0');
}

const frame = z.number().int().nonnegative();
const inputSchema = z.discriminatedUnion('type', [
  z.object({ frame, type: z.enum(['cursor', 'cutBegin', 'cutEnd']), x: z.number(), y: z.number() }),
  z.object({ frame, type: z.enum(['place', 'shatter', 'undo', 'reset', 'cutCancel']) }),
  z.object({ frame, type: z.literal('rotate'), dir: z.union([z.literal(-1), z.literal(1)]) }),
  z.object({ frame, type: z.literal('loadLevel'), level: z.number().int().min(1).max(7) }),
]);
const byFrame = (a: InputCommand, b: InputCommand) => a.frame - b.frame;

export function compileDemo(actions: readonly DemoAction[]): InputCommand[] {
  for (const a of actions) {
    if (!Number.isSafeInteger(a.at) || a.at < 0 || ('dur' in a && (!Number.isSafeInteger(a.dur) || a.dur < 0))) {
      throw new RangeError('Invalid demo timing');
    }
  }
  return compileDemoCommands(actions);
}

/** Commands keep their order, including actions deferred by hit-stop or rotation cooldown. */
export class DemoRunner {
  private commands: InputCommand[];
  private next = 0;

  constructor(source: LevelDef | readonly DemoCommand[] = []) {
    const commands = 'demo' in source ? source.demoCommands ?? compileDemo(source.demo) : source;
    this.commands = commands.map(c => ({ ...c })).sort(byFrame);
  }

  enqueue(commands: readonly InputCommand[]) {
    this.commands = this.commands.slice(this.next).concat(commands).sort(byFrame);
    this.next = 0;
  }

  get done() { return this.next >= this.commands.length; }

  run(tick: number, apply: (cmd: InputCommand) => boolean) {
    while (!this.done && this.commands[this.next].frame <= tick) {
      if (!apply(this.commands[this.next])) break;
      this.next++;
    }
  }
}

function outline(cw: number, ch: number) {
  const x = cw * CELL, y = ch * CELL;
  return [{ x: 0, y: 0 }, { x, y: 0 }, { x, y }, { x: 0, y }];
}

function translate(p: Vec2, x: number, y: number) {
  p.x += x;
  p.y += y;
}

function transformEntity(e: Entity, point: (p: Vec2) => void, rect: (r: PxRect) => void) {
  point(e);
  if (e.kind === 'dispenser') point(e.spawn);
  if (e.kind === 'chalice') rect(e.bowl);
  if ('weak' in e && e.weak) rect(e.weak);
}

function shiftEntity(e: Entity, dx: number, dy: number) {
  const shift = (p: Vec2) => translate(p, dx, dy);
  transformEntity(e, shift, shift);
}

function rotateShard(h: ShardState, dir: 1 | -1) {
  const { cw, ch, grid } = h;
  const next = makeGrid(cw * ch);
  for (let i = 0; i < cw * ch; i++) {
    const x = i % cw, y = Math.floor(i / cw);
    const j = dir === 1 ? x * ch + ch - 1 - y : (cw - 1 - x) * ch + y;
    const m = grid.mat[i];
    next.mat[j] = m === Mat.MirrorSlash ? Mat.MirrorBack : m === Mat.MirrorBack ? Mat.MirrorSlash : m;
    next.grain[j] = (grid.grain[i] + dir) & 3;
    next.hp[j] = grid.hp[i];
    next.flags[j] = grid.flags[i];
  }
  function point(p: Vec2) {
    const { x, y } = p;
    p.x = dir === 1 ? ch * CELL - y : y;
    p.y = dir === 1 ? x : cw * CELL - x;
  }
  function rect(r: PxRect) {
    point(r);
    if (dir === 1) r.x -= r.h;
    else r.y -= r.w;
    [r.w, r.h] = [r.h, r.w];
  }
  function velocity(p: FluidParticle | Bomb) {
    [p.vx, p.vy] = [-dir * p.vy, dir * p.vx];
  }
  for (const e of h.entities) {
    transformEntity(e, point, rect);
    [e.w, e.h] = [e.h, e.w];
    e.dir = ((e.dir + dir) & 3) as Dir;
    if (e.kind === 'bomb') velocity(e);
  }
  for (const p of h.fluids) { point(p); velocity(p); }
  h.explosions.forEach(point);
  h.cw = ch;
  h.ch = cw;
  h.grid = next;
  h.rot = ((h.rot + dir) & 3) as Rot;
  h.poly = outline(ch, cw);
}

function dragRect(a: Vec2, b: Vec2): CellRect {
  const x = Math.floor(a.x / CELL), y = Math.floor(a.y / CELL);
  const dx = clamp(Math.floor(b.x / CELL) - x, 1 - MAX_CUT, MAX_CUT - 1);
  const dy = clamp(Math.floor(b.y / CELL) - y, 1 - MAX_CUT, MAX_CUT - 1);
  return { cx: x + Math.min(0, dx), cy: y + Math.min(0, dy), cw: Math.abs(dx) + 1, ch: Math.abs(dy) + 1 };
}

function mergeMaterial(target: number, incoming: number): Mat | null {
  if (incoming === Mat.Clear) return target as Mat;
  if (target === Mat.Clear) return incoming as Mat;
  if (incoming === Mat.Crystal && target === Mat.Crystal) return Mat.CrystalDouble;
  if (incoming === Mat.Amber && target === Mat.Amber) return Mat.Amber;
  return null;
}

function validate(s: SimState, r: CellRect, pane: ShardState | null) {
  const invalidCells: number[] = [];
  const reject = !pane && (s.cutsUsed >= s.cutBudget || r.cw < MIN_CUT || r.ch < MIN_CUT);
  if (![r.cx, r.cy, r.cw, r.ch].every(Number.isSafeInteger)
    || r.cw < 1 || r.ch < 1 || r.cw > MAX_CUT || r.ch > MAX_CUT) return { valid: false, invalidCells };
  const bounds = px(r);
  const blocked: PxRect[] = [];
  for (const e of s.entities) {
    if (!e.alive) continue;
    const b = box(e);
    if (!rectOverlap(bounds, b)) continue;
    if (e.anchored || (!pane && !contains(bounds, b))) blocked.push(b);
    else if (pane) {
      for (const other of pane.entities) {
        const moved = box(other);
        translate(moved, bounds.x, bounds.y);
        const overlap = rectOverlap(b, moved);
        if (overlap) blocked.push(overlap);
      }
    }
  }
  eachCell(r, (i, j, x, y) => {
    if (reject || !inPlay(x, y) || uncuttable(s.grid, i)
      || (pane && mergeMaterial(s.grid.mat[i], pane.grid.mat[j]) === null)
      || blocked.some(b => rectOverlap(b, { x: x * CELL, y: y * CELL, w: CELL, h: CELL }))) {
      invalidCells.push(pane ? j : i);
    }
  });
  return { valid: invalidCells.length === 0, invalidCells };
}

function updatePreview(s: SimState) {
  const h = s.held;
  if (h) {
    h.pos = { ...s.cursor };
    h.snap.cx = clamp(Math.round(h.pos.x / CELL - h.cw / 2), PLAY.cx0, PLAY.cx1 + 1 - h.cw);
    h.snap.cy = clamp(Math.round(h.pos.y / CELL - h.ch / 2), PLAY.cy0, PLAY.cy1 + 1 - h.ch);
    const result = validate(s, { ...h.snap, cw: h.cw, ch: h.ch }, h);
    h.canPlace = result.valid;
    h.invalidCells = result.invalidCells;
  } else if (s.cut) {
    const rect = dragRect(s.cut.anchor, s.cursor);
    s.cut = { anchor: s.cut.anchor, rect, ...validate(s, rect, null) };
  }
}

export function shatterSplinters(event: Extract<VfxEvent, { type: 'shatter' }>) {
  return generateVoronoiSplinters(event.rect.w, event.rect.h, { x: 0, y: 0 }, event.shardCount, createRng(event.seed));
}

type EventBody = { [K in VfxType]: Omit<Extract<VfxEvent, { type: K }>, 'frame' | 'seed'> }[VfxType];
type Events = {
  vfx: VfxEvent;
  audio: AudioEvent;
  win: Extract<VfxEvent, { type: 'win' }>;
  fail: Extract<VfxEvent, { type: 'fail' }>;
};
type Listeners = { [K in keyof Events]: ((event: Events[K]) => void)[] };
type Snapshot = { state: SimState; caughtMegas: Set<number> };
export interface EngineOptions { autoDemo?: boolean; seed?: number }

const BIN_SIZE = FLUID_REST * 2;
const BIN_W = Math.ceil(WORLD_W / BIN_SIZE) + 2;
const BIN_H = Math.ceil(WORLD_H / BIN_SIZE) + 2;
const binOf = (p: Vec2) => (Math.floor(p.y / BIN_SIZE) + 1) * BIN_W + Math.floor(p.x / BIN_SIZE) + 1;
function limitSpeed(p: FluidParticle) {
  const v2 = p.vx * p.vx + p.vy * p.vy;
  if (v2 <= FLUID_MAX_SPEED * FLUID_MAX_SPEED) return;
  const k = FLUID_MAX_SPEED / Math.sqrt(v2);
  p.vx *= k;
  p.vy *= k;
}

function impulse(p: FluidParticle, center: Vec2, radius: number, speed: number) {
  const dx = p.x - center.x, dy = p.y - center.y;
  const dist = Math.hypot(dx, dy);
  if (dist >= radius) return;
  const k = speed * (1 - dist / radius) / (dist || 1);
  p.vx += (dist ? dx : 1) * k;
  p.vy += dy * k;
  limitSpeed(p);
}

// Project the shortest overlap, including particles pushed against a wall by another particle.
function repel(p: FluidParticle, x: number, y: number, w: number, h: number) {
  const dx = p.x - (x + w / 2), dy = p.y - (y + h / 2);
  const ox = w / 2 + FLUID_RADIUS - Math.abs(dx), oy = h / 2 + FLUID_RADIUS - Math.abs(dy);
  if (ox <= 0 || oy <= 0) return 0;
  if (ox < oy) {
    const speed = p.vx;
    p.x += dx < 0 ? -ox : ox;
    if (dx * speed <= 0) p.vx = -speed * 0.1;
    return Math.abs(speed);
  }
  const speed = p.vy;
  p.y += dy < 0 ? -oy : oy;
  if (dy * speed <= 0) p.vy = -speed * 0.1;
  return Math.abs(speed);
}

const CUE_GAIN: Partial<Record<VfxType, number>> = {
  beamHit: 0.15, chaliceProgress: 0.22, armorClink: 0.45, shock: 0.35, cutInvalid: 0.45, placeInvalid: 0.45,
};

export class VitreumEngine {
  state!: SimState;
  level!: LevelDef;
  readonly recordedAudioEvents: AudioEvent[] = [];
  private recording: InputCommand[] = [];
  private demo = new DemoRunner();
  private listeners: Listeners = { vfx: [], audio: [], win: [], fail: [] };
  private history: { world: Snapshot; checkpoint: Snapshot | null }[] = [];
  private checkpoint: Snapshot | null = null;
  private caughtMegas = new Set<number>();
  private retryFrame = -1;
  private warming = false;
  private scratch = 0;
  private lastSound: Partial<Record<VfxType, number>> = {};
  private quenchCount = 0;
  private rotateNote = 0;
  private heads = new Int16Array(BIN_W * BIN_H);
  private links = new Int16Array(MAX_FLUID);
  private touchingFire = new Int16Array(MAX_FLUID);
  private beforeX = new Float64Array(MAX_FLUID);
  private beforeY = new Float64Array(MAX_FLUID);
  private predictedX = new Float64Array(MAX_FLUID);
  private predictedY = new Float64Array(MAX_FLUID);
  private solids: PxRect[] = [];

  constructor(level: LevelDef | LevelId = 1, opts: EngineOptions = {}) {
    this.loadLevel(level, opts);
  }

  loadLevel(def: LevelDef | LevelId, opts: EngineOptions = {}) {
    const level = typeof def === 'number' ? getLevelById(def) : def;
    this.level = level;
    this.state = initialState(level, opts.seed ?? level.seed);
    this.demo = new DemoRunner(opts.autoDemo ? level : []);
    this.history = [];
    this.caughtMegas.clear();
    this.recording = [];
    this.recordedAudioEvents.length = 0;
    this.lastSound = {};
    this.quenchCount = this.rotateNote = this.scratch = 0;
    this.retryFrame = -1;
    this.warming = true;
    for (let i = 0; i < level.warmupTicks; i++) this.physics();
    this.warming = false;
    this.checkpoint = this.state.boss ? this.snapshot() : null;
    this.emit({ type: 'levelStart', level: level.id });
    return this.state;
  }

  get heldShard() { return this.state.held; }
  get kintsugiSeams() { return this.state.seams.filter(e => e.kind === 'solder' || e.kind === 'merge'); }
  get stars() {
    const s = this.state;
    return s.status !== 'won' ? 0 : s.cutsUsed > this.level.par ? 1 : s.undosUsed ? 2 : 3;
  }
  getState(): Readonly<SimState> { return this.state; }
  getStateHash() { return getStateHash(this.state); }
  getRecording() { return this.recording.map(c => ({ ...c })); }
  getRecordedAudioEvents() { return this.recordedAudioEvents.map(e => ({ ...e })); }
  getSummary(phase: VisualPhase = 'final'): StateSummary {
    const s = this.state;
    const cup = s.entities.find(e => e.kind === 'chalice');
    return {
      tick: s.tick, simStep: s.simStep, levelId: s.levelId, phase, status: s.status, winFrame: s.winFrame,
      cutsUsed: s.cutsUsed, cutBudget: s.cutBudget, holding: !!s.held, fluidCount: s.fluids.length,
      chaliceFill01: cup ? cup.fill / cup.target : 0, bossPhase: s.boss?.phase ?? 0,
      bossCrack: s.boss?.crack ?? 0, hash: this.getStateHash(),
    };
  }

  on<K extends keyof Events>(type: K, cb: (event: Events[K]) => void) {
    const callbacks: ((event: Events[K]) => void)[] = this.listeners[type];
    callbacks.push(cb);
    return () => {
      const i = callbacks.indexOf(cb);
      if (i >= 0) callbacks.splice(i, 1);
    };
  }

  private audio(event: AudioEvent) {
    const s = this.state;
    if (s.audio[0]?.frame !== s.tick) s.audio = [];
    s.audio.push(event);
  }

  private emit(body: EventBody, x?: number, slow = false) {
    const s = this.state;
    if (s.vfx[0]?.frame !== s.tick) s.vfx = [];
    // Cosmetic seeds never consume the next droplet's random sample, including on undo.
    const rng = s.seed ^ Math.imul(s.tick + 1, 0x9e3779b1) ^ Math.imul(s.vfx.length + 1, 0x632be5ab);
    const seed = Math.floor(mulberry32({ rng }) * 0x100000000);
    const event: VfxEvent = { ...body, frame: s.tick, seed };
    if (this.warming) return event;
    const { type } = body;
    s.vfx.push(event);
    s.hitstop = Math.max(s.hitstop, FEEL[type]?.hitstop ?? 0);
    const elapsed = s.tick - (this.lastSound[type] ?? -Infinity);
    if ((type === 'splash' && elapsed < 5) || (type === 'beamHit' && elapsed < 4)
      || (type === 'quench' && this.quenchCount++ % 4 !== 0)) return event;
    const pan = x ?? ('x' in body ? body.x : 'rect' in body ? body.rect.x + body.rect.w / 2
      : 'cx' in body ? (body.cx + 0.5) * CELL : CENTER.x);
    let pitch = 0;
    if (type === 'rotate') {
      this.rotateNote = elapsed >= 48 ? 0 : (this.rotateNote + 1) % 4;
      pitch = [0, 2, 5, 7][this.rotateNote];
    }
    if (type === 'solder') pitch = [0, 2, 5, 7, 10][(this.kintsugiSeams.length - 1) % 5];
    const gain = body.type === 'splash' ? clamp(body.speed / FLUID_MAX_SPEED, 0.1, 1) : CUE_GAIN[type] ?? 1;
    this.audio({ frame: s.tick, type, x: clamp(pan, 0, WORLD_W), gain, pitch, slow });
    this.lastSound[type] = s.tick;
    return event;
  }

  private mixLoops() {
    const s = this.state;
    let moving = 0, flame = 0, beam = 0, gold = 0, amber = 0;
    for (const p of s.fluids) {
      if (p.vx * p.vx + p.vy * p.vy < 100) continue;
      moving++;
      if (localRate(s, p) < 1) amber++;
    }
    for (const e of s.entities) if (e.alive && e.kind === 'bomb' && e.inAmber) amber++;
    for (const e of s.explosions) if (localRate(s, e) < 1) amber++;
    for (const m of s.grid.mat) if (m === Mat.Flame || m === Mat.Lava) flame++;
    for (const b of s.beams) {
      if (b.kind === 'gold') gold = 1;
      else if (b.kind !== 'ruby') beam += Math.hypot(b.a.x - b.b.x, b.a.y - b.b.y);
    }
    this.audio({ type: 'loops', frame: s.tick, water: Math.min(1, moving / 300), flame: Math.min(1, flame / 60),
      beam: Math.min(1, beam / WORLD_W), gold, amber: Math.min(1, amber / 4), scratch: this.scratch });
  }

  compileDemo(actions: readonly DemoAction[]) { return compileDemo(actions); }
  isDemoDone() { return this.demo.done; }
  runDemoScript(cmds: readonly InputCommand[], opts: { base?: 'now' | 'level' } = {}) {
    const base = opts.base === 'level' ? 0 : this.state.tick;
    const parsed = z.array(inputSchema).parse(cmds) as InputCommand[];
    this.demo.enqueue(parsed.map(cmd => ({ ...cmd, frame: cmd.frame + base })));
  }
  queueCommand(cmd: InputCommand) { this.demo.enqueue([{ ...cmd }]); }

  setCursor(x: number, y: number) {
    const s = this.state;
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    if (s.cut) {
      this.scratch = Math.min(1, Math.hypot(x - s.cursor.x, y - s.cursor.y) / 12);
      if (this.scratch > 0 && s.tick % 3 === 0) {
        this.audio({ frame: s.tick, type: 'scratch', x: clamp(x, 0, WORLD_W), gain: this.scratch, pitch: 0, slow: false });
      }
    }
    s.cursor = { x, y };
    updatePreview(s);
  }

  private apply(cmd: InputCommand) {
    const s = this.state;
    if (s.hitstop > 0) return false;
    if (cmd.type === 'rotate' && s.held?.rotDir && s.tick - s.held.rotFrame < ROTATE_COOLDOWN) return false;
    this.recording.push({ ...cmd, frame: s.tick });
    if (cmd.type === 'reset' || cmd.type === 'loadLevel') {
      if (cmd.type === 'loadLevel') this.loadLevel(cmd.level);
      else {
        this.loadLevel(this.level, { seed: s.seed });
        this.emit({ type: 'reset' });
      }
      return false;
    }
    if (cmd.type === 'undo') { this.undo(); return true; }
    if ('x' in cmd) this.setCursor(cmd.x, cmd.y);
    if (s.status !== 'playing' || s.winFrame >= 0) return true;
    switch (cmd.type) {
      case 'cutBegin':
        if (!s.held) {
          const anchor = { ...s.cursor }, rect = dragRect(anchor, anchor);
          s.cut = { anchor, rect, ...validate(s, rect, null) };
        }
        break;
      case 'cutEnd': if (s.cut) this.cut(s.cut.rect); break;
      case 'cutCancel': s.cut = null; break;
      case 'rotate': this.rotateHeldShard(cmd.dir); break;
      case 'place': this.weldHeldShard(); break;
      case 'shatter': this.shatterHeldShard(); break;
    }
    return true;
  }

  step(commands: readonly InputCommand[] = []) {
    if (commands.length) this.demo.enqueue(commands);
    const before = this.state;
    if (before.vfx[0]?.frame !== before.tick) before.vfx = [];
    if (before.audio[0]?.frame !== before.tick) before.audio = [];
    this.scratch = 0;
    this.demo.run(before.tick, c => this.apply(c));
    const s = this.state;
    if (s.hitstop > 0) s.hitstop--;
    else if (s.status === 'failed') {
      if (this.checkpoint && s.tick >= this.retryFrame) {
        this.restore(structuredClone(this.checkpoint));
        this.history = [];
        this.emit({ type: 'reset' });
      }
    } else if (s.status === 'playing' && !s.vfx.some(e => e.type === 'undo')) {
      this.physics();
      updatePreview(s);
    }
    if (s.winFrame >= 0 && s.tick + 1 >= s.winFrame + 60) s.status = 'won';
    if (s.tick % 6 === 0) this.mixLoops();
    s.tick++;
    for (const event of s.audio) this.recordedAudioEvents.push({ ...event });
    for (const event of s.vfx) {
      for (const cb of this.listeners.vfx) cb(event);
      if (event.type === 'win') for (const cb of this.listeners.win) cb(event);
      if (event.type === 'fail') for (const cb of this.listeners.fail) cb(event);
    }
    for (const event of s.audio) for (const cb of this.listeners.audio) cb(event);
    return s;
  }

  stepFrame(n = 1) {
    if (!Number.isSafeInteger(n) || n < 0) throw new RangeError('Expected a non-negative frame count');
    for (let i = 0; i < n; i++) this.step();
    return this.state.tick;
  }

  private physics() {
    const s = this.state;
    this.updateEntities();
    this.updateFluids();
    this.traceBeams();
    this.updateExplosions();
    this.resolveGoals();
    s.simStep++;
  }

  private snapshot(): Snapshot {
    return structuredClone({ state: this.state, caughtMegas: this.caughtMegas });
  }

  private restore(snapshot: Snapshot) {
    const { tick, undosUsed } = this.state;
    Object.assign(this.state, snapshot.state, { tick, undosUsed, vfx: [], audio: [] });
    this.caughtMegas = snapshot.caughtMegas;
    this.retryFrame = -1;
  }

  undo() {
    const saved = this.history.pop();
    if (!saved) return false;
    this.restore(saved.world);
    this.checkpoint = saved.checkpoint;
    this.state.undosUsed++;
    this.emit({ type: 'undo' });
    return true;
  }

  cut(rect: CellRect): boolean;
  cut(cx: number, cy: number, cw: number, ch: number): boolean;
  cut(input: CellRect | number, cy = 0, cw = 0, ch = 0): boolean {
    const s = this.state;
    const r = typeof input === 'number' ? { cx: input, cy, cw, ch } : { ...input };
    const rect = px(r);
    s.cut = null;
    if (s.held || s.status !== 'playing' || s.winFrame >= 0 || !validate(s, r, null).valid) {
      this.emit({ type: 'cutInvalid', rect });
      return false;
    }
    // One undo unit runs from lift through solder/shatter, including the intervening live world.
    this.history.push({ world: this.snapshot(), checkpoint: this.checkpoint });
    if (this.history.length > UNDO_DEPTH) this.history.shift();
    const h: ShardState = {
      id: s.nextId++, origin: r, cw: r.cw, ch: r.ch, rot: 0, grid: makeGrid(r.cw * r.ch),
      entities: [], fluids: [], explosions: [], pos: { ...s.cursor }, snap: { cx: r.cx, cy: r.cy },
      canPlace: true, invalidCells: [], poly: outline(r.cw, r.ch), cutFrame: s.tick, rotFrame: s.tick, rotDir: 0,
    };
    eachCell(r, (i, j) => {
      h.grid.mat[j] = s.grid.mat[i];
      h.grid.hp[j] = s.grid.hp[i];
      h.grid.grain[j] = s.grid.grain[i];
      h.grid.flags[j] = s.grid.flags[i];
      s.grid.mat[i] = Mat.Clear;
      s.grid.hp[i] = s.grid.grain[i] = s.grid.flags[i] = 0;
    });
    s.entities = s.entities.filter(e => {
      if (!e.alive || !inside(e, rect)) return true;
      shiftEntity(e, -rect.x, -rect.y);
      if (e.kind === 'bomb') e.defused = true;
      h.entities.push(e);
      return false;
    });
    s.fluids = s.fluids.filter(p => {
      if (!inside(p, rect)) return true;
      translate(p, -rect.x, -rect.y);
      h.fluids.push(p);
      return false;
    });
    s.held = h;
    s.cutsUsed++;
    s.beams = s.beams.filter(b => !h.entities.some(e => e.id === b.sourceId));
    s.seams = s.seams.filter(e => e.kind !== 'pane' || !contains(rect, px(e.rect)));
    s.seams.push({ id: s.nextId++, kind: 'scar', rect: r, rot: 0, frame: s.tick });
    this.emit({ type: 'cutDone', rect, shardId: h.id });
    s.explosions = s.explosions.filter(e => {
      if (!inside(e, rect)) return true;
      e.captured = true;
      if (e.kind === 'mega') this.caughtMegas.add(e.id);
      e.perfect = e.age <= e.duration / 4;
      this.emit({ type: 'explosionCapture', id: e.id, shardId: h.id, perfect: e.perfect }, e.x);
      translate(e, -rect.x, -rect.y);
      h.explosions.push(e);
      return false;
    });
    updatePreview(s);
    return true;
  }

  rotateHeldShard(deltaSteps: number) {
    const s = this.state, h = s.held;
    if (!h || !Number.isSafeInteger(deltaSteps) || deltaSteps % 4 === 0) return false;
    const dir = deltaSteps > 0 ? 1 : -1;
    for (let n = 0; n < Math.abs(deltaSteps % 4); n++) rotateShard(h, dir);
    h.rotFrame = s.tick;
    h.rotDir = dir;
    updatePreview(s);
    this.emit({ type: 'rotate', shardId: h.id, dir }, s.cursor.x);
    return true;
  }

  weldHeldShard(gridX?: number, gridY?: number) {
    const s = this.state, h = s.held;
    if (!h) return false;
    const r = { cx: gridX ?? h.snap.cx, cy: gridY ?? h.snap.cy, cw: h.cw, ch: h.ch };
    const rect = px(r);
    if (!validate(s, r, h).valid) {
      this.emit({ type: 'placeInvalid', rect });
      return false;
    }
    let merged = false;
    eachCell(r, (i, j) => {
      const m = mergeMaterial(s.grid.mat[i], h.grid.mat[j])!;
      if (s.grid.mat[i] === Mat.Crystal && m === Mat.CrystalDouble) merged = true;
      if (h.grid.mat[j] !== Mat.Clear) {
        s.grid.mat[i] = m;
        s.grid.hp[i] = h.grid.hp[j];
      }
      s.grid.grain[i] = h.grid.grain[j];
      s.grid.flags[i] |= h.grid.flags[j];
    });
    for (const e of h.entities) shiftEntity(e, rect.x, rect.y);
    for (const p of h.fluids) translate(p, rect.x, rect.y);
    for (const e of h.explosions) {
      translate(e, rect.x, rect.y);
      e.captured = false;
    }
    s.entities.push(...h.entities);
    s.entities.sort(byId);
    s.explosions.push(...h.explosions);
    s.explosions.sort(byId);
    s.fluids.push(...h.fluids);
    s.fluids.sort(byId);
    s.held = null;
    this.ejectWater();
    const seamId = s.nextId++;
    s.seams.push({ id: seamId, kind: merged ? 'merge' : 'solder', rect: r, rot: h.rot, frame: s.tick });
    this.emit({ type: 'solder', rect, seamId, merged });
    return true;
  }

  shatterHeldShard() {
    const s = this.state, h = s.held;
    if (!h) return [];
    const w = h.cw * CELL, height = h.ch * CELL;
    const rect = { x: h.pos.x - w / 2, y: h.pos.y - height / 2, w, h: height };
    const counts = new Uint8Array(Mat.MirrorBack + 1);
    let mainMat: Mat = Mat.Clear;
    for (const m of h.grid.mat) {
      counts[m]++;
      if (counts[m] > counts[mainMat]) mainMat = m as Mat;
    }
    const event = this.emit({ type: 'shatter', rect, rot: h.rot, mainMat, shardCount: 32 });
    this.emit({ type: 'shock', ...h.pos, radius: SHOCK_RADIUS });
    for (const p of s.fluids) impulse(p, h.pos, SHOCK_RADIUS, SHOCK_IMPULSE);
    for (const p of h.fluids) {
      translate(p, rect.x, rect.y);
      const a = Math.atan2(p.y - h.pos.y, p.x - h.pos.x);
      const speed = 180 + 140 * mulberry32(s);
      p.vx = Math.cos(a) * speed;
      p.vy = Math.sin(a) * speed;
      s.fluids.push(p);
    }
    s.fluids.sort(byId);
    s.held = null;
    this.ejectWater();
    for (const e of h.entities) {
      const x = rect.x + e.x, y = rect.y + e.y;
      if (e.kind === 'bomb') this.emit({ type: 'dud', x, y });
      if (e.kind === 'sentinel') this.emit({ type: 'sentinelDeath', id: e.id, x, y });
    }
    for (const e of h.explosions) {
      this.caughtMegas.delete(e.id);
      const kind = e.maxDamage === 6 ? 'megaReleased' : 'released';
      this.explode(kind, rect.x + e.x, rect.y + e.y);
    }
    return event.type === 'shatter' ? shatterSplinters(event) : [];
  }

  private water(x: number, y: number, vx: number, vy: number, source = 0) {
    const s = this.state;
    if (s.fluids.length + (s.held?.fluids.length ?? 0) >= MAX_FLUID) return false;
    s.fluids.push({ id: s.nextId++, kind: 'water', x, y, vx, vy, life: FLUID_LIFE, source });
    return true;
  }

  private jet(e: Spout) {
    if (e.aliveCount >= e.maxAlive) return;
    const s = this.state;
    const speed = e.speed * (0.94 + 0.12 * mulberry32(s));
    const angle = e.dir * Math.PI / 2 + (mulberry32(s) - 0.5) * Math.PI / 30;
    if (this.water(e.x, e.y, Math.cos(angle) * speed, Math.sin(angle) * speed, e.id)) e.aliveCount++;
  }

  private updateEntities() {
    const s = this.state;
    for (const e of s.entities) {
      if (!e.alive) continue;
      const prev = e.clock;
      e.clock += localRate(s, e);
      // The half-open local interval [prev, clock) crosses an integer once, even in amber.
      const t = Math.ceil(prev - EPS);
      const ticked = t < e.clock - EPS;
      switch (e.kind) {
        case 'spout':
          if (ticked && t % e.interval === 0) this.jet(e);
          break;
        case 'dispenser':
          if (ticked && t >= e.first && (t - e.first) % e.period === 0) this.spawnBomb(e.spawn, e.mega);
          break;
        case 'sentinel': {
          const elapsed = Math.floor(prev + EPS) - e.offset;
          if (ticked && t >= e.offset - 20 && (t + 20 - e.offset) % e.period === 0) {
            this.emit({ type: 'sentinelCharge', id: e.id }, e.x, localRate(s, e) < 1);
          }
          const firing = elapsed >= 0 && elapsed % e.period < e.pulse;
          if (firing && (!e.firing || (ticked && (t - e.offset) % e.period === 0))) {
            e.hitThisPulse = false;
            this.emit({ type: 'sentinelFire', id: e.id }, e.x, localRate(s, e) < 1);
          }
          e.firing = firing;
          break;
        }
        case 'bomb': this.moveBomb(e); break;
        case 'wheel': e.spin = Math.max(0, e.spin - 0.5 * (e.clock - prev)); break;
        case 'chalice':
          if (e.awake && this.level.win.type === 'none' && e.clock >= 300) {
            e.awake = false;
            e.fill = 0;
          }
          break;
      }
    }
    if (s.boss && s.winFrame < 0) this.updateBoss();
  }

  private spawnBomb(origin: Vec2, mega: boolean, vx = 0, vy = 0) {
    const s = this.state;
    const e = makeEntity({ kind: 'bomb', x: origin.x, y: origin.y, mega, vx, vy }, s.nextId++);
    s.entities.push(e);
    this.emit({ type: 'bombSpawn', id: e.id }, e.x);
  }

  private moveBomb(e: Bomb) {
    const s = this.state, r = e.radius;
    const n = Math.max(2, Math.ceil((Math.hypot(e.vx, e.vy) + GRAVITY * FIXED_DT) * FIXED_DT / r));
    for (let j = 0; j < n; j++) {
      const dt = localRate(s, e) * FIXED_DT / n;
      const g = (1 + s.grid.grain[cellAt(e)]) & 3;
      e.x += (e.vx + DX[g] * GRAVITY * dt / 2) * dt;
      e.y += (e.vy + DY[g] * GRAVITY * dt / 2) * dt;
      e.vx += DX[g] * GRAVITY * dt;
      e.vy += DY[g] * GRAVITY * dt;
      const slow = localRate(s, e) < 1;
      if (slow && !e.inAmber) this.emit({ type: 'amberEnter', id: e.id, x: e.x, y: e.y }, e.x, true);
      e.inAmber = slow;
      for (let y = Math.floor((e.y - r) / CELL); y <= Math.floor((e.y + r) / CELL); y++) {
        for (let x = Math.floor((e.x - r) / CELL); x <= Math.floor((e.x + r) / CELL); x++) {
          if (!solid(s.grid.mat[index(x, y)])) continue;
          const dx = e.x - clamp(e.x, x * CELL, (x + 1) * CELL);
          const dy = e.y - clamp(e.y, y * CELL, (y + 1) * CELL);
          const d = Math.hypot(dx, dy);
          if (d > r) continue;
          if (d) translate(e, dx * (r / d - 1), dy * (r / d - 1));
          return this.detonate(e);
        }
      }
      for (const other of s.entities) {
        if (other !== e && other.alive && other.solid && distanceToBox(e, box(other)) <= r) return this.detonate(e);
      }
    }
  }

  private ejectWater() {
    const s = this.state;
    const solids = s.entities.filter(e => e.alive && e.solid).map(box);
    const free = (p: Vec2) => inside(p, { x: 0, y: 0, w: WORLD_W, h: WORLD_H })
      && !solid(s.grid.mat[cellAt(p)]) && !solids.some(b => distanceToBox(p, b) < FLUID_RADIUS);
    s.fluids = s.fluids.filter(p => {
      if (free(p)) return true;
      let distance = Infinity, best: Vec2 | null = null;
      const x = Math.floor(p.x / CELL), y = Math.floor(p.y / CELL);
      for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) {
        if (i * i + j * j > 4 || !inPlay(x + i, y + j)) continue;
        const q = { x: (x + i + 0.5) * CELL, y: (y + j + 0.5) * CELL };
        const d = (q.x - p.x) ** 2 + (q.y - p.y) ** 2;
        if (d < distance && free(q)) { distance = d; best = q; }
      }
      if (best) { p.x = best.x; p.y = best.y; }
      return !!best;
    });
    this.countWater();
  }

  private countWater() {
    const s = this.state;
    for (const e of s.entities) {
      if (e.kind !== 'spout') continue;
      e.aliveCount = 0;
      for (const p of s.fluids) if (p.source === e.id) e.aliveCount++;
      if (s.held) for (const p of s.held.fluids) if (p.source === e.id) e.aliveCount++;
    }
  }

  private collide(p: FluidParticle, id: number) {
    const s = this.state;
    const x0 = Math.floor((p.x - FLUID_RADIUS) / CELL), x1 = Math.floor((p.x + FLUID_RADIUS) / CELL);
    const y0 = Math.floor((p.y - FLUID_RADIUS) / CELL), y1 = Math.floor((p.y + FLUID_RADIUS) / CELL);
    let impact = 0;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const i = index(x, y), m = s.grid.mat[i];
      if (m === Mat.Flame || m === Mat.Lava) this.touchingFire[id] = i;
      if (solid(m)) impact = Math.max(impact, repel(p, x * CELL, y * CELL, CELL, CELL));
    }
    for (const b of this.solids) impact = Math.max(impact, repel(p, b.x, b.y, b.w, b.h));
    if (impact > 175) this.emit({ type: 'splash', x: p.x, y: p.y, speed: impact }, p.x, localRate(s, p) < 1);
  }

  private separate(ps: FluidParticle[]) {
    const { heads, links } = this;
    heads.fill(-1);
    // Reverse insertion makes each bin visit particle indices in ascending order.
    for (let i = ps.length - 1; i >= 0; i--) {
      this.predictedX[i] = ps[i].x;
      this.predictedY[i] = ps[i].y;
      const bin = binOf(ps[i]);
      links[i] = heads[bin];
      heads[bin] = i;
    }
    for (let i = 0; i < ps.length; i++) {
      const p = ps[i], bin = binOf(p);
      for (let y = bin - BIN_W; y <= bin + BIN_W; y += BIN_W) for (let x = y - 1; x <= y + 1; x++) {
        for (let j = heads[x]; j >= 0; j = links[j]) {
          if (j <= i) continue;
          const q = ps[j];
          let dx = q.x - p.x, dy = q.y - p.y;
          const d2 = dx * dx + dy * dy;
          if (d2 >= FLUID_REST * FLUID_REST) continue;
          if (d2 < EPS) { dx = (i & 1) ? 0.001 : -0.001; dy = 0; }
          const k = 0.5 * (FLUID_REST / Math.sqrt(dx * dx + dy * dy) - 1);
          p.x -= dx * k;
          p.y -= dy * k;
          q.x += dx * k;
          q.y += dy * k;
        }
      }
      // Bounded projection prevents a crowded bin from pushing water through a whole tile.
      const x = this.predictedX[i], y = this.predictedY[i];
      p.x = clamp(p.x, x - FLUID_RADIUS, x + FLUID_RADIUS);
      p.y = clamp(p.y, y - FLUID_RADIUS, y + FLUID_RADIUS);
      this.collide(p, i);
      // Feed pressure back into the pool. An unimpeded jet has exactly zero correction.
      p.vx += (p.x - x) / FIXED_DT;
      p.vy += (p.y - y) / FIXED_DT;
      limitSpeed(p);
    }
  }

  private updateFluids() {
    const s = this.state, ps = s.fluids;
    if (!ps.length) return;
    this.solids = s.entities.filter(e => e.alive && e.solid).map(box);
    this.touchingFire.fill(-1, 0, ps.length);
    for (let i = 0; i < ps.length; i++) {
      const p = ps[i];
      this.beforeX[i] = p.x;
      this.beforeY[i] = p.y;
      for (let sub = 0; sub < 2; sub++) {
        const g = (1 + s.grid.grain[cellAt(p)]) & 3;
        const rate = localRate(s, p) * 0.5;
        const dt = rate * FIXED_DT;
        p.life -= rate;
        const vx = p.vx, vy = p.vy;
        p.vx += DX[g] * GRAVITY * dt;
        p.vy += DY[g] * GRAVITY * dt;
        limitSpeed(p);
        p.x += (vx + p.vx) * (dt / 2);
        p.y += (vy + p.vy) * (dt / 2);
        this.collide(p, i);
      }
    }
    this.separate(ps);
    this.separate(ps);
    let keep = 0;
    for (let i = 0; i < ps.length; i++) {
      const p = ps[i], fire = this.touchingFire[i];
      if (p.life <= EPS) continue;
      if (fire !== -1 && s.grid.hp[fire] > 0) {
        if (--s.grid.hp[fire] === 0) {
          const basalt = s.grid.mat[fire] === Mat.Lava;
          setMat(s.grid, fire, basalt ? Mat.Basalt : Mat.Clear);
          this.emit({ type: 'quench', cx: fire % GRID_W, cy: Math.floor(fire / GRID_W), to: basalt ? 'basalt' : 'steam' });
        }
        continue;
      }
      let absorbed = false;
      for (const e of s.entities) {
        if (!e.alive) continue;
        if (e.kind === 'chalice' && e.need === 'water' && inside(p, e.bowl)) {
          if (!e.awake) this.fill(e, 1);
          absorbed = true;
          break;
        }
        if (e.kind === 'drain' && inside(p, box(e))) { absorbed = true; break; }
        if (e.kind === 'wheel' && inside(p, box(e)) && !inside({ x: this.beforeX[i], y: this.beforeY[i] }, box(e))) {
          if (++e.spin >= e.target && e.spin - 1 < e.target) this.emit({ type: 'chaliceAwake', id: e.id, x: e.x, y: e.y });
        }
      }
      if (!absorbed) ps[keep++] = p;
    }
    ps.length = keep;
    this.countWater();
  }

  private fill(e: Chalice, amount: number) {
    const fill = clamp(e.fill + amount, 0, e.target);
    if (e.awake || e.fill === fill) return;
    e.fill = fill;
    this.emit({ type: 'chaliceProgress', id: e.id, fill01: fill / e.target }, e.x);
    if (fill === e.target) {
      e.awake = true;
      e.clock = 0;
      this.emit({ type: 'chaliceAwake', id: e.id, x: e.x, y: e.y });
    }
  }

  private traceBeams() {
    const s = this.state;
    const old = s.beams;
    s.beams = [];
    const lit = new Set<number>(), heated = new Set<number>();
    for (const e of s.entities) {
      if (!e.alive) continue;
      if (e.kind === 'oculus' && e.active) this.trace(e, false, 1, old, lit, heated);
      if (e.kind === 'sentinel' && e.firing) {
        const t = (e.clock - e.offset) % e.period;
        this.trace(e, true, clamp(Math.min(t, e.pulse + 1 - t) / 2, 0.05, 1), old, lit, heated);
      }
      if (e.kind === 'bossScepter' && s.boss?.phase === 1) {
        const t = s.boss.phaseStep % 120;
        if (t >= 40 && t < 64) this.trace(e, true, 1, old, lit, heated);
      }
    }
    for (const e of s.entities) {
      if (e.alive && e.kind === 'chalice' && e.need === 'light') this.fill(e, lit.has(e.id) ? 1 : -2);
    }
  }

  private trace(source: Entity, ruby: boolean, intensity: number, old: BeamSegment[], lit: Set<number>, heated: Set<number>) {
    const s = this.state;
    let dir = source.dir, a: Vec2 = { x: source.x, y: source.y };
    let x = a.x, y = a.y, lens = 0, mirrors = 0, previous: number = Mat.Clear;
    let kind: BeamKind = ruby ? 'ruby' : 'sun';
    let target: Entity | null = null, hit: Vec2 | null = null;
    const segment = (b: Vec2, end: BeamSegment['end'], hitId = 0) => {
      s.beams.push({ sourceId: source.id, a, b, end, hitId, lens, intensity, kind, focused: kind === 'gold' });
      a = b;
    };
    // Intersect entities once per straight ray. Grid traversal then stops at the nearer blocker.
    let newDirection = true;
    for (let n = 0; n < 200; n++) {
      const dx = DX[dir], dy = DY[dir];
      if (newDirection) {
        newDirection = false;
        target = null;
        hit = null;
        let nearest = Infinity;
        for (const e of s.entities) {
          if (!e.alive || (e === source && mirrors === 0)) continue;
          if (!e.blocksBeam && e.kind !== 'bomb' && e.kind !== 'sentinel' && e.kind !== 'chalice') continue;
          const h = rayIntersectRect(a, { x: dx, y: dy }, box(e));
          if (h && h.t < nearest) { nearest = h.t; target = e; hit = h.point; }
        }
      }
      const edgeX = x + dx * CELL / 2, edgeY = y + dy * CELL / 2;
      if (target && hit && (hit.x - edgeX) * dx + (hit.y - edgeY) * dy <= EPS) {
        segment(hit, 'entity', target.id);
        if (!ruby && target.kind === 'chalice' && target.need === 'light') lit.add(target.id);
        if (ruby || lens >= 2) {
          this.emit({ type: 'beamHit', x: hit.x, y: hit.y, kind });
          this.beamDamage(source, target, hit, ruby, heated);
        }
        return;
      }
      x += dx * CELL;
      y += dy * CELL;
      const cx = Math.floor(x / CELL), cy = Math.floor(y / CELL);
      const i = index(cx, cy), m = s.grid.mat[i];
      if (!inPlay(cx, cy) || opaque(m)) {
        segment({ x: edgeX, y: edgeY }, inPlay(cx, cy) ? 'cell' : 'frame');
        if (ruby || lens >= 2) this.emit({ type: 'beamHit', x: edgeX, y: edgeY, kind });
        if (lens >= 2 && m === Mat.Ice && !heated.has(-i)) {
          heated.add(-i);
          if (--s.grid.hp[i] === 0) this.melt(i);
        }
        return;
      }
      if (!ruby && (m === Mat.Crystal || m === Mat.CrystalDouble)) {
        // Adjacent panes are distinct lenses only at a real solder boundary.
        const entering = previous !== m || s.seams.some(seam => {
          if (seam.kind === 'scar') return false;
          const b = px(seam.rect);
          return inside({ x, y }, b) !== inside({ x: x - dx * CELL, y: y - dy * CELL }, b);
        });
        if (entering) {
          const edge = { x: edgeX, y: edgeY };
          segment(edge, 'upgrade');
          const wasGold = lens >= 2;
          lens += m === Mat.CrystalDouble ? 2 : 1;
          kind = lens >= 2 ? 'gold' : 'focus';
          if (!wasGold && lens >= 2 && !old.some(b => b.sourceId === source.id && b.kind === 'gold')) {
            this.emit({ type: 'lensFocus', ...edge });
          }
        }
      }
      if (m === Mat.MirrorSlash || m === Mat.MirrorBack) {
        segment({ x, y }, 'mirror');
        if (++mirrors >= 16) return;
        dir = (dir ^ (m === Mat.MirrorSlash ? 3 : 1)) as Dir;
        newDirection = true;
      }
      previous = m;
    }
  }

  private beamDamage(source: Entity, target: Entity, hit: Vec2, ruby: boolean, heated: Set<number>) {
    if (ruby) {
      if (source.kind === 'sentinel') {
        if (source.hitThisPulse) return;
        source.hitThisPulse = true;
      } else {
        if (source.heat > 0) return;
        source.heat = 1;
      }
    } else {
      if (heated.has(target.id)) return;
      heated.add(target.id);
    }
    const weak = 'weak' in target && target.weak;
    if (weak && distanceToBox(hit, weak) > EPS) {
      if (ruby || this.state.simStep % GOLD_TICKS_PER_DAMAGE === 0) this.emit({ type: 'armorClink', ...hit });
      return;
    }
    if (target.kind === 'bomb') return this.detonate(target);
    if (target.kind === 'sentinel') return this.damage(target, 1);
    const vulnerable = target.kind === 'lock'
      || (ruby && target.kind === 'bossShield' && this.state.boss?.phase === 1)
      || (!ruby && target.kind === 'bossHeart' && this.state.boss?.phase === 2);
    if (!vulnerable) {
      if (ruby && (target.kind === 'safe' || target.kind.startsWith('boss'))) this.emit({ type: 'armorClink', ...hit });
      return;
    }
    if (!ruby) {
      if (++target.heat < GOLD_TICKS_PER_DAMAGE) return;
      target.heat = 0;
    }
    this.damage(target, 1);
  }

  private melt(i: number) {
    const s = this.state;
    const cx = i % GRID_W, cy = Math.floor(i / GRID_W);
    setMat(s.grid, i, Mat.Clear);
    this.emit({ type: 'iceMelt', cx, cy });
    for (let j = 0; j < 6; j++) {
      const x = (cx + (j % 3 + 0.5) / 3) * CELL, y = (cy + (j < 3 ? 0.3 : 0.7)) * CELL;
      this.water(x, y, (mulberry32(s) - 0.5) * 100, -mulberry32(s) * 60);
    }
  }

  private damage(e: Entity, amount: number) {
    if (amount < e.armor) {
      this.emit({ type: 'armorClink', x: e.x, y: e.y });
      return;
    }
    e.hp = Math.max(0, e.hp - amount);
    e.alive = e.hp > 0;
    const { id, hp, x, y } = e;
    switch (e.kind) {
      case 'sentinel':
        if (!e.alive) this.emit({ type: 'sentinelDeath', id, x, y });
        break;
      case 'lock':
        this.emit({ type: 'lockHit', id, hp }, x);
        if (!e.alive) this.emit({ type: 'lockBreak', id, rect: box(e) });
        break;
      case 'safe':
        if (!e.alive) {
          this.emit({ type: 'safeBreak', rect: box(e) });
          const cup = makeEntity({ kind: 'chalice', x, y, w: 75, h: 75, target: 1 }, this.state.nextId++);
          this.state.entities.push(cup);
          if (cup.kind === 'chalice') this.fill(cup, 1);
        }
        break;
      case 'bossShield': case 'bossHeart': case 'bossCrown':
        this.emit({ type: 'bossHit', part: e.kind === 'bossShield' ? 'shield' : e.kind === 'bossHeart' ? 'heart' : 'crown', hp }, x);
        break;
    }
  }

  private detonate(e: Bomb) {
    if (!e.alive) return;
    e.alive = false;
    if (e.defused) this.emit({ type: 'dud', x: e.x, y: e.y });
    else this.explode(e.mega ? 'mega' : 'bomb', e.x, e.y);
  }

  private explode(kind: ExplosionKind, x: number, y: number) {
    const s = this.state;
    const flat = kind === 'released' || kind === 'megaReleased';
    const mega = kind === 'mega' || kind === 'megaReleased';
    const e: ExplosionState = {
      id: s.nextId++, kind, x, y, age: 0, radius: 0, flat, maxDamage: mega ? 6 : 3,
      maxRadius: mega ? (flat ? 190 : 160) : (flat ? 140 : 110),
      duration: mega ? (flat ? 0.4 : 0.5) : (flat ? 0.35 : 0.45),
      hit: [], captured: false, perfect: false,
    };
    s.explosions.push(e);
    const slow = localRate(s, e) < 1;
    if (flat) this.emit({ type: 'explosionRelease', id: e.id, kind, x, y }, x, slow);
    else this.emit({ type: 'explosionStart', id: e.id, kind, x, y, slow }, x, slow);
  }

  private blastEntities(e: ExplosionState, previousRadius: number) {
    for (const target of this.state.entities) {
      if (!target.alive || e.hit.includes(target.id)) continue;
      if (!['sentinel', 'lock', 'bomb', 'safe', 'bossShield', 'bossHeart', 'bossCrown'].includes(target.kind)) continue;
      const body = box(target);
      const weak = ('weak' in target && target.weak) || body;
      const d = distanceToBox(e, weak);
      if (d > e.radius) {
        const contact = distanceToBox(e, body);
        if (weak !== body && contact <= e.radius && (contact > previousRadius || previousRadius === 0)) {
          this.emit({ type: 'armorClink', x: target.x, y: target.y });
        }
        continue;
      }
      e.hit.push(target.id);
      if (target.kind === 'bomb') { this.detonate(target); continue; }
      if (target.kind === 'bossShield' || target.kind === 'bossHeart'
        || (target.kind === 'bossCrown' && (this.state.boss?.phase !== 3 || e.kind !== 'megaReleased'))) {
        this.emit({ type: 'armorClink', x: target.x, y: target.y });
        continue;
      }
      const ring = e.flat ? 0 : Math.min(2, Math.floor(3 * d / e.maxRadius));
      this.damage(target, e.maxDamage * (3 - ring) / 3);
    }
  }

  private updateExplosions() {
    const s = this.state;
    for (const e of s.explosions) {
      const old = e.radius;
      e.age += FIXED_DT * localRate(s, e);
      e.radius = e.maxRadius * (1 - (1 - Math.min(1, e.age / e.duration)) ** 3);
      this.blastEntities(e, old);
      const minX = Math.max(PLAY.cx0, Math.floor((e.x - e.radius) / CELL));
      const minY = Math.max(PLAY.cy0, Math.floor((e.y - e.radius) / CELL));
      const maxX = Math.min(PLAY.cx1, Math.floor((e.x + e.radius) / CELL));
      const maxY = Math.min(PLAY.cy1, Math.floor((e.y + e.radius) / CELL));
      for (let y = minY; y <= maxY; y++) for (let x = minX; x <= maxX; x++) {
        const i = index(x, y), m = s.grid.mat[i];
        if (m !== Mat.Ice && !(e.flat && (m === Mat.Ivory || m === Mat.Basalt || m === Mat.Emerald))) continue;
        if (distanceToBox(e, { x: x * CELL, y: y * CELL, w: CELL, h: CELL }) > e.radius) continue;
        if (m === Mat.Ice) this.melt(i);
        else if (!(s.grid.flags[i] & CellFlag.Locked)) setMat(s.grid, i, Mat.Clear);
      }
      for (const p of s.fluids) {
        const d = Math.hypot(p.x - e.x, p.y - e.y);
        if (d <= e.radius && (d > old || old === 0)) impulse(p, e, e.maxRadius, 2 * SHOCK_IMPULSE);
      }
      if (e.age + EPS >= e.duration && e.kind === 'mega' && s.boss && !this.caughtMegas.delete(e.id)) {
        s.boss.crack = Math.min(1, s.boss.crack + 0.12);
        this.emit({ type: 'bossCrack', crack: s.boss.crack });
      }
    }
    s.explosions = s.explosions.filter(e => e.age + EPS < e.duration);
    s.entities = s.entities.filter(e => e.alive || e.kind !== 'bomb');
  }

  private updateBoss() {
    const s = this.state, b = s.boss!;
    b.crack = Math.min(1, b.crack + 1 / 10800);
    if (b.stagger > 0) b.stagger--;
    if (b.phase === 1) {
      const t = b.phaseStep % 120;
      const staff = s.entities.find(e => e.kind === 'bossScepter');
      b.telegraph = t < 40 ? (t + 1) / 40 : 0;
      if (t === 0) this.emit({ type: 'bossTelegraph' }, staff?.x);
      if (t === 40 && staff) {
        staff.heat = 0;
        this.emit({ type: 'bossFire' }, staff.x);
      }
    } else if (b.phase === 3 && b.phaseStep >= 60 && (b.phaseStep - 60) % 480 === 0) {
      const hand = s.entities.find(e => e.kind === 'bossHand');
      if (hand) {
        b.bombsThrown++;
        this.spawnBomb(hand, true, -357, -559);
      }
    }
  }

  private startPhase(phase: 2 | 3) {
    const s = this.state, b = s.boss!;
    b.phase = phase;
    b.phaseStep = b.telegraph = 0;
    b.crack = Math.max(0, b.crack - 0.15);
    b.stagger = 60;
    if (phase === 2) {
      for (const socket of this.level.locks) {
        if (socket[2] !== 2 || socket[3] !== 3) continue;
        eachCell(cells(socket), i => {
          setMat(s.grid, i, Mat.Crystal);
          s.grid.flags[i] &= ~CellFlag.Locked;
        });
      }
      for (const e of s.entities) if (e.kind === 'oculus') e.active = true;
    }
    this.emit({ type: 'bossPhase', phase });
    this.checkpoint = this.snapshot();
    this.checkpoint.state.hitstop = 0;
    this.checkpoint.state.simStep++;
  }

  private resolveGoals() {
    const s = this.state, b = s.boss;
    if (s.winFrame >= 0 || this.warming) return;
    const broken = (kind: Entity['kind']) => s.entities.some(e => e.kind === kind && !e.alive);
    if (b) {
      b.phaseStep++;
      if (b.phase === 1 && broken('bossShield')) return this.startPhase(2);
      if (b.phase === 2 && broken('bossHeart')) return this.startPhase(3);
      if (b.phase === 3 && broken('bossCrown')) {
        this.emit({ type: 'bossDeath' });
      } else {
        if (b.crack >= 1 - EPS) {
          s.status = 'failed';
          this.retryFrame = s.tick + 90;
          this.emit({ type: 'fail' });
        }
        return;
      }
    } else if (this.level.win.type === 'none'
      || (this.level.win.type === 'chalice' && !s.entities.some(e => e.kind === 'chalice' && e.awake))
      || (this.level.win.type === 'safe' && !broken('safe'))) return;
    s.winFrame = s.tick;
    this.emit({ type: 'win' });
  }
}

export { VitreumEngine as Engine, VitreumEngine as SimEngine };
