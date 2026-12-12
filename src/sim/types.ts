// ───────── Sabitler ─────────
export const WORLD_W = 1200;
export const WORLD_H = 675;
export const CELL = 25;
export const GRID_W = 48;
export const GRID_H = 27;
export const FIXED_DT = 1 / 60;
export const PLAY = { cx0: 1, cy0: 2, cx1: 46, cy1: 25 } as const; // dahil
export const MIN_CUT = 2;
export const MAX_CUT = 8;
export const GRAVITY = 900;            // px/s²
export const FLUID_RADIUS = 4;
export const FLUID_REST = 7;
export const FLUID_MAX_SPEED = 700;
export const FLUID_LIFE = 900;         // tick
export const MAX_FLUID = 1000;
export const AMBER_TIME_SCALE = 0.08;
export const UNDO_DEPTH = 8;
export const ROTATE_COOLDOWN = 6;      // tick
export const SHOCK_RADIUS = 180;
export const SHOCK_IMPULSE = 260;
export const LIGHT_CHALICE_TICKS = 60;
export const GOLD_TICKS_PER_DAMAGE = 30;

// ───────── Temel tipler ─────────
export type Vec2 = { x: number; y: number };
export type PxRect = { x: number; y: number; w: number; h: number };
export type CellRect = { cx: number; cy: number; cw: number; ch: number };
export type Rot = 0 | 1 | 2 | 3;       // saat yönünde çeyrek tur
export type Dir = 0 | 1 | 2 | 3;       // 0 sağ, 1 aşağı, 2 sol, 3 yukarı
export type LevelId = 1 | 2 | 3 | 4 | 5 | 6 | 7;
export type VisualPhase = 'greybox' | 'mechanics' | 'shaders' | 'final';

export const Mat = {
  Clear: 0, Obsidian: 1, Ivory: 2, Emerald: 3, Basalt: 4, Lava: 5, Flame: 6,
  Ice: 7, Amber: 8, Crystal: 9, CrystalDouble: 10, MirrorSlash: 11, MirrorBack: 12,
} as const;
export type Mat = (typeof Mat)[keyof typeof Mat];

export const CellFlag = { Locked: 1 } as const;

/** Tohumlu PRNG. Durum SimState.rng içinde yaşar; kopyalanır ve geri alınır. */
export function mulberry32(s: { rng: number }): number {
  let t = (s.rng = (s.rng + 0x6d2b79f5) | 0);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

// ───────── Izgara ─────────
export interface Cell { mat: Mat; grain: Rot; hp: number; flags: number }

/** Dizin = cy * GRID_W + cx. Parçada: j * cw + i. */
export interface GridState {
  mat: Uint8Array;    // Mat
  grain: Uint8Array;  // Rot; yerçekimi yönü = (1 + grain) & 3
  hp: Uint8Array;     // Lava 8, Flame 4, Ice 30; diğerleri 0
  flags: Uint8Array;  // CellFlag bit alanı
}

// ───────── Varlıklar ─────────
export type EntityKind =
  | 'spout' | 'drain' | 'chalice' | 'sentinel' | 'lock' | 'oculus'
  | 'dispenser' | 'bomb' | 'safe' | 'wheel'
  | 'bossScepter' | 'bossShield' | 'bossHeart' | 'bossCrown' | 'bossHand';

export interface EntityBase {
  id: number;
  kind: EntityKind;
  x: number; y: number;          // merkez (dünyada dünya px, parçada yerel px)
  w: number; h: number;          // eksene hizalı kutu
  dir: Dir;                      // yönü olmayanlarda 0
  anchored: boolean;             // true: kesilemez, üstüne lehim tutmaz
  solid: boolean;                // akışkanı ve bombayı durdurur
  blocksBeam: boolean;
  hp: number;
  armor: number;
  heat: number;                  // altın lazer temas sayacı
  clock: number;                 // yerel zaman (tick, kesirli); kehribarda yavaş akar
  alive: boolean;
}
export interface Spout extends EntityBase {
  kind: 'spout'; interval: number; speed: number; maxAlive: number; aliveCount: number;
}
export interface Drain extends EntityBase { kind: 'drain' }
export interface Chalice extends EntityBase {
  kind: 'chalice'; need: 'water' | 'light'; bowl: PxRect; fill: number; target: number; awake: boolean;
}
export interface Sentinel extends EntityBase {
  kind: 'sentinel'; period: number; pulse: number; offset: number; firing: boolean; hitThisPulse: boolean;
}
export interface Lock extends EntityBase { kind: 'lock'; weak: PxRect }
export interface Oculus extends EntityBase { kind: 'oculus'; active: boolean }
export interface Dispenser extends EntityBase {
  kind: 'dispenser'; period: number; first: number; mega: boolean; spawn: Vec2;
}
export interface Bomb extends EntityBase {
  kind: 'bomb'; vx: number; vy: number; radius: number; mega: boolean; defused: boolean; inAmber: boolean;
}
export type Projectile = Bomb;
export interface Safe extends EntityBase { kind: 'safe' }
export interface Wheel extends EntityBase { kind: 'wheel'; spin: number; target: number }
export interface BossPart extends EntityBase {
  kind: 'bossScepter' | 'bossShield' | 'bossHeart' | 'bossCrown' | 'bossHand';
  weak: PxRect | null;
}
export type Entity =
  | Spout | Drain | Chalice | Sentinel | Lock | Oculus
  | Dispenser | Bomb | Safe | Wheel | BossPart;

// ───────── Akışkan, ışın, patlama ─────────
export interface FluidParticle {
  id: number;
  kind: 'water';
  x: number; y: number; vx: number; vy: number;
  life: number;      // kalan tick
  source: number;    // çeşme id'si (maxAlive sayımı), yoksa 0
}

export type BeamKind = 'sun' | 'focus' | 'gold' | 'ruby';
/** Her tick sıfırdan üretilir. Bir ışın, uç uca eklenen parçalardan oluşur. */
export interface BeamSegment {
  sourceId: number;
  kind: BeamKind;
  a: Vec2; b: Vec2;
  lens: number;                 // bu parçadaki mercek sayısı
  intensity: number;            // 0..1; yakut atış zarfı, güneşte 1
  end: 'cell' | 'entity' | 'mirror' | 'upgrade' | 'frame';
  hitId: number;                // end === 'entity' ise varlık id'si, değilse 0
  focused?: boolean;            // kind === 'gold'
}

export type ExplosionKind = 'bomb' | 'released' | 'mega' | 'megaReleased';
export interface ExplosionState {
  id: number;
  kind: ExplosionKind;
  x: number; y: number;
  age: number;                  // yerel saniye
  duration: number;
  maxRadius: number;
  radius: number;               // maxRadius * easeOutCubic(age / duration)
  flat: boolean;                // true: tüm yarıçapta tam hasar
  maxDamage: number;            // 3 ya da 6
  hit: number[];                // hasar almış varlık id'leri
  captured: boolean;            // bir parçanın içinde donuk
  perfect: boolean;             // yaşının ilk %25'inde yakalandı
}

// ───────── Parça, dikiş ─────────
export interface ShardState {
  id: number;
  origin: CellRect;             // dünyadan koptuğu yer
  cw: number; ch: number;       // güncel (döndürülmüş) hücre boyutu
  rot: Rot;                     // kesimden beri toplam dönüş
  grid: GridState;              // cw*ch, güncel yönelimde
  entities: Entity[];           // yerel px, güncel yönelimde, saatleri donuk
  fluids: FluidParticle[];      // yerel px
  explosions: ExplosionState[]; // yerel px, captured = true
  pos: Vec2;                    // dünya px; parçanın merkezi = imleç
  snap: { cx: number; cy: number }; // lehimlenirse sol üst hücre
  canPlace: boolean;
  invalidCells: number[];       // önizleme için sorunlu yerel hücre dizinleri
  poly: Vec2[];                 // yerel dış hat; v1'de 4 köşe
  cutFrame: number;
  rotFrame: number;             // son dönüşün tick'i (yay animasyonu)
  rotDir: 1 | -1 | 0;
}

export interface SeamState {
  id: number;
  kind: 'solder' | 'scar' | 'merge' | 'pane'; // lehim, kesik izi, mercek çakışması, bölümde hazır pano
  rect: CellRect;
  rot: Rot;
  frame: number;                // doğduğu tick
}

export interface CutDragState { anchor: Vec2; rect: CellRect; valid: boolean; invalidCells: number[] }

export interface BossState {
  phase: 1 | 2 | 3;
  phaseStep: number;            // faz başından beri simStep
  stagger: number;              // faz geçişinde kalan sersemleme tick'i
  crack: number;                // 0..1; 1'de pencere kırılır
  telegraph: number;            // 0..1; asa şarjı
  bombsThrown: number;
}

// ───────── Ana durum ─────────
export interface SimState {
  version: 1;
  tick: number;                 // bölüm yüklendiğinden beri; hiç geri gitmez; komut ve olay dizini
  simStep: number;              // fizik adımı; hit-stop'ta durur, geri alınca geri sarar
  seed: number;
  rng: number;
  levelId: LevelId;
  status: 'playing' | 'won' | 'failed';
  winFrame: number;             // yoksa -1
  grid: GridState;
  entities: Entity[];
  nextId: number;
  fluids: FluidParticle[];
  beams: BeamSegment[];
  explosions: ExplosionState[];
  held: ShardState | null;
  cut: CutDragState | null;
  cursor: Vec2;
  seams: SeamState[];
  cutsUsed: number;
  cutBudget: number;
  undosUsed: number;
  hitstop: number;              // kalan tick
  boss: BossState | null;
  vfx: VfxEvent[];              // yalnızca bu tick'in olayları
  audio: AudioEvent[];          // yalnızca bu tick'in olayları
}

// ───────── Girdi ve demo ─────────
/** frame = bölüm tick'i. Oyuncu girdisi de, demo da, replay de bu listedir. */
export type InputCommand =
  | { frame: number; type: 'cursor'; x: number; y: number }
  | { frame: number; type: 'cutBegin'; x: number; y: number }
  | { frame: number; type: 'cutEnd'; x: number; y: number }
  | { frame: number; type: 'cutCancel' }
  | { frame: number; type: 'rotate'; dir: 1 | -1 }
  | { frame: number; type: 'place' }
  | { frame: number; type: 'shatter' }
  | { frame: number; type: 'undo' }
  | { frame: number; type: 'reset' }
  | { frame: number; type: 'loadLevel'; level: LevelId };

/** Demo yazım dili; compileDemo() bunu InputCommand[] yapar ve imleç yolunu üretir. */
export type DemoAction =
  | { at: number; do: 'cut'; from: [number, number]; to: [number, number]; dur: number }
  | { at: number; do: 'rotate'; dir: 1 | -1 }
  | { at: number; do: 'carry'; to: [number, number]; dur: number }
  | { at: number; do: 'place' }
  | { at: number; do: 'shatter' }
  | { at: number; do: 'undo' };

export type DemoCommand = InputCommand;

// ───────── Bölüm tanımı ─────────
export type EntitySpec =
  { kind: EntityKind; x: number; y: number; w?: number; h?: number; dir?: Dir; anchored?: boolean }
  & Record<string, unknown>; // türe özgü alanlar; zod ile doğrulanır

export interface LevelDef {
  id: LevelId;
  roman: string;                // 'I'
  name: string;                 // 'İLK KESİK'
  seed: number;
  cutBudget: number;            // Atölye: 999
  par: number;
  warmupTicks: number;          // yüklemede sessizce ileri sarılır; tick 0 bundan sonra başlar
  fills: { mat: Mat; rect: [number, number, number, number]; locked?: boolean }[]; // sırayla, çerçeveden sonra
  locks: [number, number, number, number][]; // yalnızca Locked bayrağı
  panes: [number, number, number, number][]; // hazır pano dış hatları (SeamState kind 'pane')
  entities: EntitySpec[];
  win: { type: 'chalice' } | { type: 'safe' } | { type: 'crown' } | { type: 'none' };
  demo: DemoAction[];
  demoCommands?: DemoCommand[];
  demoTicks: number;            // demo + zafer gösterisi için kare bütçesi
}

// ───────── Olaylar ─────────
type Ev<T extends string, P = {}> = { frame: number; seed: number; type: T } & P;

export type VfxEvent =
  | Ev<'levelStart', { level: LevelId }>
  | Ev<'cutDone', { rect: PxRect; shardId: number }>
  | Ev<'cutInvalid', { rect: PxRect }>
  | Ev<'rotate', { shardId: number; dir: 1 | -1 }>
  | Ev<'solder', { rect: PxRect; seamId: number; merged: boolean }>
  | Ev<'placeInvalid', { rect: PxRect }>
  | Ev<'shatter', { rect: PxRect; rot: Rot; mainMat: Mat; shardCount: number }>
  | Ev<'shock', { x: number; y: number; radius: number }>
  | Ev<'undo'> | Ev<'reset'>
  | Ev<'quench', { cx: number; cy: number; to: 'steam' | 'basalt' }>
  | Ev<'iceMelt', { cx: number; cy: number }>
  | Ev<'splash', { x: number; y: number; speed: number }>
  | Ev<'sentinelCharge', { id: number }>
  | Ev<'sentinelFire', { id: number }>
  | Ev<'sentinelDeath', { id: number; x: number; y: number }>
  | Ev<'beamHit', { x: number; y: number; kind: BeamKind }>
  | Ev<'lensFocus', { x: number; y: number }>
  | Ev<'lockHit', { id: number; hp: number }>
  | Ev<'lockBreak', { id: number; rect: PxRect }>
  | Ev<'armorClink', { x: number; y: number }>
  | Ev<'bombSpawn', { id: number }>
  | Ev<'amberEnter', { id: number; x: number; y: number }>
  | Ev<'explosionStart', { id: number; kind: ExplosionKind; x: number; y: number; slow: boolean }>
  | Ev<'explosionCapture', { id: number; shardId: number; perfect: boolean }>
  | Ev<'explosionRelease', { id: number; kind: ExplosionKind; x: number; y: number }>
  | Ev<'dud', { x: number; y: number }>
  | Ev<'safeBreak', { rect: PxRect }>
  | Ev<'chaliceProgress', { id: number; fill01: number }>
  | Ev<'chaliceAwake', { id: number; x: number; y: number }>
  | Ev<'bossTelegraph'> | Ev<'bossFire'>
  | Ev<'bossHit', { part: 'shield' | 'heart' | 'crown'; hp: number }>
  | Ev<'bossPhase', { phase: 2 | 3 }>
  | Ev<'bossCrack', { crack: number }>
  | Ev<'bossDeath'>
  | Ev<'win'> | Ev<'fail'>;

export type VfxType = VfxEvent['type'];

/** Tek atımlık sesler VfxType ile aynı adı taşır; 'loops' sürekli seslerin 6 tick'te bir anlık miksidir. */
export type AudioEvent =
  | { frame: number; type: VfxType; x: number; gain: number; pitch: number; slow: boolean }
  | { frame: number; type: 'scratch'; x: number; gain: number; pitch: number; slow: boolean }
  | { frame: number; type: 'loops'; water: number; flame: number; beam: number; gold: number; amber: number; scratch: number };

export const FEEL: Partial<Record<VfxType, { hitstop: number; trauma: number }>> = {
  cutDone: { hitstop: 3, trauma: 0.12 },
  solder: { hitstop: 5, trauma: 0.18 },
  shatter: { hitstop: 8, trauma: 0.55 },
  explosionStart: { hitstop: 4, trauma: 0.45 },
  explosionCapture: { hitstop: 6, trauma: 0.2 },
  explosionRelease: { hitstop: 11, trauma: 0.9 },
  lensFocus: { hitstop: 4, trauma: 0.25 },
  lockBreak: { hitstop: 6, trauma: 0.4 },
  safeBreak: { hitstop: 10, trauma: 0.8 },
  bossHit: { hitstop: 6, trauma: 0.5 },
  bossPhase: { hitstop: 14, trauma: 0.9 },
  bossDeath: { hitstop: 20, trauma: 1.0 },
  chaliceAwake: { hitstop: 6, trauma: 0.15 },
  quench: { hitstop: 0, trauma: 0.03 },
  iceMelt: { hitstop: 0, trauma: 0.05 },
  sentinelFire: { hitstop: 0, trauma: 0.06 },
  beamHit: { hitstop: 0, trauma: 0.04 },
  armorClink: { hitstop: 0, trauma: 0.05 },
};

export interface FrameInfo {
  tick: number;
  alpha: number;
  capture: boolean;
}
export interface IRenderer {
  init(canvas: HTMLCanvasElement): Promise<void>;
  resize(pixelW: number, pixelH: number): void;
  setVisualPhase(phase: VisualPhase): void;
  setHudVisible(visible: boolean): void;
  onVfx(e: VfxEvent, s: Readonly<SimState>): void;
  advance(ticks: number): void;
  render(s: Readonly<SimState>, f: FrameInfo): void;
}
export interface IAudio {
  init(): Promise<void>;
  setVisualPhase(phase: VisualPhase): void;
  setMuted(muted: boolean): void;
  onAudio(e: AudioEvent): void;
  renderOffline(events: AudioEvent[], frames: number): Promise<ArrayBuffer>;
}

export interface StateSummary {
  tick: number; simStep: number; levelId: LevelId; phase: VisualPhase;
  status: SimState['status']; winFrame: number;
  cutsUsed: number; cutBudget: number; holding: boolean;
  fluidCount: number; chaliceFill01: number;
  bossPhase: 0 | 1 | 2 | 3; bossCrack: number;
  hash: string;
}

export interface VitreumAPI {
  readonly version: string;
  readonly ready: Promise<void>;
  setCaptureMode(on: boolean): Promise<void>;
  setVisualPhase(phase: VisualPhase): Promise<void>;
  getVisualPhase(): VisualPhase;
  setHudVisible(visible: boolean): void;
  loadLevel(id: LevelId, opts?: { autoDemo?: boolean; seed?: number }): Promise<void>;
  stepFrame(n?: number): number;
  runDemoScript(cmds: InputCommand[], opts?: { base?: 'now' | 'level' }): void;
  compileDemo(actions: DemoAction[]): InputCommand[];
  isDemoDone(): boolean;
  getState(): Readonly<SimState>;
  getSummary(): StateSummary;
  getStateHash(): string;
  getRecording(): InputCommand[];
  getRecordedAudioEvents(): AudioEvent[];
  renderAudioOffline(): Promise<ArrayBuffer>;
  on(type: 'vfx' | 'audio' | 'win' | 'fail', cb: (e: unknown) => void): () => void;
}
export type VitreumAutomationAPI = VitreumAPI;
declare global { interface Window { __VITREUM__: VitreumAPI } }
