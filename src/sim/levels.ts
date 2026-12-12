// VITREUM bölümleri: DESIGN_SPEC §4 verisi. Koordinatlar belgedeki tablolarla birebir aynıdır;
// C[cx, cy, cw, ch] hücre, R(x, y, w, h) ve P(x, y) dünya pikselidir. Çerçeveyi motor kurar.
import { CELL, LIGHT_CHALICE_TICKS, Mat, WORLD_H, WORLD_W } from './types.ts';
import type { DemoAction, Dir, EntitySpec, InputCommand, LevelDef, PxRect } from './types.ts';

export interface LevelText {
  titleEn: string; titleTr: string;
  subtitleEn: string; subtitleTr: string;
  hintEn: string; hintTr: string;
}

/** `demo` belgedeki eylem tablosudur; `demoCommands` aynı tablonun imleç yolu çizilmiş hâlidir. */
export interface VitreumLevel extends LevelDef, LevelText {
  demoCommands: InputCommand[];
}

type CellBox = [cx: number, cy: number, cw: number, ch: number];
type Fill = LevelDef['fills'][number];
type Point = [x: number, y: number];

// ───────── Cam ve kurşun ─────────
const fillRect = (mat: Mat, cx: number, cy: number, cw: number, ch: number, locked = false): Fill =>
  locked ? { mat, rect: [cx, cy, cw, ch], locked } : { mat, rect: [cx, cy, cw, ch] };
const floor = (cx = 1, cw = 46) => fillRect(Mat.Ivory, cx, 24, cw, 2);
const well = (cx: number) => fillRect(Mat.Clear, cx, 24, 3, 2);
const lensOnShelf = (cx: number, cy: number): Fill[] =>
  [fillRect(Mat.Crystal, cx, cy, 2, 3), fillRect(Mat.Ivory, cx - 1, cy + 3, 4, 1)];
/** Baklava kurşun kafes: yalnızca Locked bayrağı, malzemeye dokunmaz. */
const leadCage = (...cages: CellBox[]): CellBox[] => cages;

// ───────── Varlıklar ─────────
const rect = (x: number, y: number, w: number, h: number): PxRect => ({ x, y, w, h });
const boxed = (r: PxRect) => ({ x: r.x + r.w / 2, y: r.y + r.h / 2, w: r.w, h: r.h });
const rowY = (cy: number) => cy * CELL + CELL / 2;

const spout = (x: number, y: number, extra: Record<string, unknown> = {}): EntitySpec =>
  ({ kind: 'spout', x, y, w: CELL, h: CELL, dir: 1, interval: 2, speed: 300, maxAlive: 400, ...extra });
const drain = (cx: number): EntitySpec => ({ kind: 'drain', ...boxed(rect(cx * CELL, 600, 75, 50)) });
/** (x, y) kâsenin ağız ortasıdır; kâse bunun altındaki 25 px'lik şerittir. */
const waterChalice = (x: number, y: number, bowlW: number, target: number): EntitySpec => ({
  kind: 'chalice', x, y, w: bowlW, h: 50, anchored: true,
  need: 'water', bowl: rect(x - bowlW / 2, y, bowlW, 25), target,
});
const lightChalice = (box: PxRect): EntitySpec =>
  ({ kind: 'chalice', ...boxed(box), anchored: true, need: 'light', bowl: box, target: LIGHT_CHALICE_TICKS });
const sentinel = (x: number, y: number, dir: Dir): EntitySpec =>
  ({ kind: 'sentinel', x, y, w: 44, h: 44, dir, hp: 1, armor: 1, period: 72, pulse: 20, offset: 30 });
const lock = (box: PxRect, hp: number, weak: PxRect = box, anchored = true): EntitySpec =>
  ({ kind: 'lock', ...boxed(box), anchored, solid: true, blocksBeam: true, hp, armor: 1, weak });
const oculus = (row: number, active = true): EntitySpec =>
  ({ kind: 'oculus', x: CELL / 2, y: rowY(row), w: CELL, h: CELL, dir: 0, anchored: true, active });
const dispenser = (x: number, period: number, first: number): EntitySpec =>
  ({ kind: 'dispenser', x, y: 37.5, anchored: true, period, first, mega: false, spawn: { x, y: 62.5 } });

// ───────── Demo yazımı ─────────
const cut = (at: number, from: Point, to: Point, dur: number): DemoAction => ({ at, do: 'cut', from, to, dur });
const turn = (at: number, dir: 1 | -1): DemoAction => ({ at, do: 'rotate', dir });
const carry = (at: number, to: Point, dur: number): DemoAction => ({ at, do: 'carry', to, dur });
const place = (at: number): DemoAction => ({ at, do: 'place' });
const shatter = (at: number): DemoAction => ({ at, do: 'shatter' });

const minJerk = (t: number) => t * t * t * (10 + t * (6 * t - 15));
const tenth = (v: number) => Math.round(v * 10) / 10;

/**
 * Eylem tablosunu tick başına imleç komutlarına çevirir. El hareketi minimum sarsım eğrisiyle
 * hızlanıp yavaşlar ve hafifçe yukarı kavis çizer; kesim sürüklemesi düz gider. Simülasyonu
 * yalnızca kesim köşeleri ile lehim ve parçalama anındaki imleç belirler, yol yalnızca görüntüdür.
 */
export function compileDemoCommands(demo: readonly DemoAction[]): InputCommand[] {
  const out: InputCommand[] = [];
  let pos: Point = [WORLD_W / 2, WORLD_H / 2]; // motorun başlangıç imleci
  let free = 0;                                // elin yeniden oynayabileceği ilk kare

  function glide(start: number, end: number, to: Point, arc: boolean, land: boolean) {
    const [x0, y0] = pos, dx = to[0] - x0, dy = to[1] - y0;
    const dist = Math.hypot(dx, dy) || 1;
    const bow = arc ? Math.min(0.06 * dist, 26) / dist * (dx < 0 ? -1 : 1) : 0;
    for (let f = start + 1; f < end; f++) {
      const s = minJerk((f - start) / (end - start)), lift = Math.sin(Math.PI * s) * bow;
      out.push({ frame: f, type: 'cursor', x: tenth(x0 + dx * s + dy * lift), y: tenth(y0 + dy * s - dx * lift) });
    }
    if (land) out.push({ frame: end, type: 'cursor', x: to[0], y: to[1] });
    pos = to;
  }

  for (const a of [...demo].sort((p, q) => p.at - q.at)) {
    switch (a.do) {
      case 'cut': {
        const reach = Math.hypot(a.from[0] - pos[0], a.from[1] - pos[1]) > 300 ? 20 : 12;
        glide(Math.max(free, a.at - reach, 0), a.at, a.from, true, false);
        out.push({ frame: a.at, type: 'cutBegin', x: a.from[0], y: a.from[1] });
        glide(a.at, a.at + a.dur, a.to, false, false);
        out.push({ frame: a.at + a.dur, type: 'cutEnd', x: a.to[0], y: a.to[1] });
        free = a.at + a.dur + 1;
        break;
      }
      case 'carry':
        glide(a.at, a.at + a.dur, a.to, true, true);
        free = a.at + a.dur + 1;
        break;
      case 'rotate':
        out.push({ frame: a.at, type: 'rotate', dir: a.dir });
        break;
      default:
        out.push({ frame: a.at, type: a.do });
        free = Math.max(free, a.at + 1);
    }
  }
  return out.sort((p, q) => p.frame - q.frame);
}

const level = (def: Omit<LevelDef, 'name' | 'demoCommands'> & LevelText): VitreumLevel =>
  ({ ...def, name: def.titleTr, demoCommands: compileDemoCommands(def.demo) });

// ───────── I · İLK KESİK ─────────
// Solda şelale, ortada alev perdesi, sağda kafesin ardında boş kadeh.
const firstCut = level({
  id: 1, roman: 'I', seed: 129101, cutBudget: 3, par: 1, warmupTicks: 90, demoTicks: 480,
  titleEn: 'THE FIRST CUT', titleTr: 'İLK KESİK',
  subtitleEn: 'Water here. Chalice there. Fire in between.',
  subtitleTr: 'Su burada. Kadeh orada. Arada ateş.',
  hintEn: 'Cut the fountain out, turn it with Q, solder it facing the flames.',
  hintTr: 'Çeşmeyi kes, Q ile çevir, alevin karşısına lehimle.',
  fills: [
    floor(),
    well(5),
    fillRect(Mat.Obsidian, 27, 2, 4, 7),
    fillRect(Mat.Flame, 28, 9, 2, 15),
    fillRect(Mat.Ivory, 38, 22, 2, 2),
  ],
  locks: leadCage([31, 2, 16, 7], [30, 9, 17, 15]),
  panes: [],
  entities: [
    spout(162.5, 87.5),
    drain(5),
    waterChalice(975, 525, 100, 40),
  ],
  win: { type: 'chalice' },
  // Videonun ilk üç saniyesi: lehim 82. karede (1.4 s) iner, alev ≈ 160'ta delinir, kadeh ≈ 280'de dolar.
  demo: [
    cut(16, [130, 80], [220, 170], 16),   // C[5,3,4,4]
    turn(38, -1),                         // çeşme sağa bakar
    carry(42, [550, 275], 34),            // C[20,9,4,4]
    place(82),
  ],
});

// ───────── II · AYNADAKİ DÜŞMAN ─────────
// Nöbetçi sol duvarı dövüyor; güneş ışını kristal kapıda kesiliyor, kadeh kapının ardında.
const enemyInTheMirror = level({
  id: 2, roman: 'II', seed: 129102, cutBudget: 3, par: 1, warmupTicks: 0, demoTicks: 480,
  titleEn: 'THE ENEMY IN THE MIRROR', titleTr: 'AYNADAKİ DÜŞMAN',
  subtitleEn: 'Turn the sentinel. Let it break its own lock.',
  subtitleTr: 'Nöbetçiyi çevir. Kendi kilidini kırsın.',
  hintEn: 'Two turns make 180°. Then lift it level with the ruby socket.',
  hintTr: 'İki dönüş 180° eder. Sonra yakut yuvanın hizasına kaldır.',
  fills: [
    floor(),
    fillRect(Mat.Obsidian, 34, 2, 2, 22),
    fillRect(Mat.Clear, 34, 4, 2, 12),
    fillRect(Mat.Ivory, 21, 22, 3, 2),
    fillRect(Mat.Ivory, 1, 18, 2, 6),
    fillRect(Mat.Ivory, 42, 9, 4, 1),
  ],
  locks: leadCage([36, 2, 11, 22]),
  panes: [],
  entities: [
    oculus(6),
    sentinel(562.5, 512.5, 2),
    lock(rect(850, 100, 50, 300), 3, rect(850, 250, 50, 75)),
    lightChalice(rect(1062.5, 125, 75, 100)),
  ],
  win: { type: 'chalice' },
  demo: [
    cut(30, [530, 480], [595, 545], 20),  // C[21,19,3,3]
    turn(56, 1),
    turn(64, 1),                          // 180°
    carry(72, [562, 288], 34),            // C[21,10,3,3]
    place(110),
  ],
});

// ───────── III · GÜNEŞ PRİZMASI ─────────
// Buz barajının ardında dolu hazne, altında boş kadeh; raflarda iki mercek.
const sunPrism = level({
  id: 3, roman: 'III', seed: 129103, cutBudget: 3, par: 2, warmupTicks: 600, demoTicks: 480,
  titleEn: 'THE SUN PRISM', titleTr: 'GÜNEŞ PRİZMASI',
  subtitleEn: 'One lens glows. Two lenses burn.',
  subtitleTr: 'Tek mercek parlar. İki mercek yakar.',
  hintEn: 'Solder both lenses onto the sunbeam, one on top of the other.',
  hintTr: 'İki merceği güneş ışınının üstünde üst üste lehimle.',
  fills: [
    floor(),
    fillRect(Mat.Obsidian, 30, 2, 2, 4),
    fillRect(Mat.Ice, 30, 6, 2, 3),
    fillRect(Mat.Obsidian, 30, 9, 9, 1),
    fillRect(Mat.Obsidian, 38, 2, 1, 7),
    fillRect(Mat.Obsidian, 30, 10, 1, 14),
    fillRect(Mat.Emerald, 25, 5, 1, 5, true),
    fillRect(Mat.Ivory, 25, 10, 1, 14, true),
    fillRect(Mat.Ivory, 27, 22, 2, 2),
    ...lensOnShelf(8, 14),
    ...lensOnShelf(16, 18),
  ],
  locks: leadCage([32, 2, 6, 7], [26, 9, 4, 15]),
  panes: [],
  entities: [
    oculus(8),
    spout(887.5, 62.5, { maxAlive: 300, anchored: true }),
    waterChalice(700, 525, 100, 45),
  ],
  win: { type: 'chalice' },
  demo: [
    cut(24, [205, 355], [245, 420], 16),  // mercek A
    carry(46, [325, 212], 30),            // C[12,7,2,3]
    place(78),
    cut(92, [405, 455], [445, 520], 16),  // mercek B
    carry(114, [325, 212], 30),
    place(146),                           // çift mercek, altın lazer
  ],
});

// ───────── IV · KEHRİBAR HAPSİ ─────────
// Bomba kehribarda ağır çekime giriyor; kasa uçurumun öte yakasında.
const amberTrap = level({
  id: 4, roman: 'IV', seed: 129104, cutBudget: 3, par: 1, warmupTicks: 0, demoTicks: 480,
  titleEn: 'THE AMBER TRAP', titleTr: 'KEHRİBAR HAPSİ',
  subtitleEn: "Don't cut the bomb. Cut the blast.",
  subtitleTr: 'Bombayı kesme. Patlamayı kes.',
  hintEn: 'Wait for the fireball to bloom, cut it out, shatter it over the safe.',
  hintTr: 'Alev topu açılınca kes, kasanın üstünde parçala.',
  fills: [
    fillRect(Mat.Ivory, 1, 22, 15, 4),
    fillRect(Mat.Ivory, 34, 22, 13, 4),
    fillRect(Mat.Lava, 16, 25, 18, 1),
    fillRect(Mat.Amber, 7, 14, 7, 8),
  ],
  locks: leadCage([34, 2, 13, 20]),
  panes: [],
  entities: [
    dispenser(262.5, 600, 30),
    { kind: 'safe', ...boxed(rect(950, 450, 100, 100)), anchored: true, hp: 3, armor: 3 },
  ],
  win: { type: 'safe' },
  demo: [
    cut(304, [205, 455], [320, 545], 12), // C[8,18,5,4], alev topu içinde
    carry(322, [1000, 440], 50),
    shatter(380),
  ],
});

// ───────── V · BÜYÜK KİNTSUGİ ─────────
// Kepenk, nöbetçi, iki mercek, çeşme, buz kapaklı havuz: dört parçalı zincir.
const greatKintsugi = level({
  id: 5, roman: 'V', seed: 129105, cutBudget: 6, par: 4, warmupTicks: 120, demoTicks: 720,
  titleEn: 'THE GREAT KINTSUGI', titleTr: 'BÜYÜK KİNTSUGİ',
  subtitleEn: 'Four pieces. One golden seam.',
  subtitleTr: 'Dört parça. Tek altın dikiş.',
  hintEn: 'The sentinel opens the shutter, the lenses melt the ice, the fountain fills the pool.',
  hintTr: 'Nöbetçi kepengi açar, mercekler buzu eritir, çeşme havuzu doldurur.',
  fills: [
    floor(),
    well(26),
    fillRect(Mat.Obsidian, 35, 3, 3, 2),
    fillRect(Mat.Obsidian, 37, 5, 1, 1),
    fillRect(Mat.MirrorBack, 36, 5, 1, 1, true),
    fillRect(Mat.Obsidian, 32, 10, 1, 14),
    fillRect(Mat.Obsidian, 40, 10, 1, 14),
    fillRect(Mat.Ice, 33, 12, 7, 2),
    fillRect(Mat.Ivory, 36, 22, 1, 2),
    ...lensOnShelf(5, 17),
    ...lensOnShelf(14, 19),
  ],
  locks: leadCage([33, 10, 7, 2], [33, 14, 7, 10]),
  panes: [],
  entities: [
    oculus(5),
    lock(rect(25, 75, 50, 150), 2),
    sentinel(312.5, 187.5, 0),
    spout(687.5, 362.5),
    drain(26),
    waterChalice(912.5, 525, 125, 60),
  ],
  win: { type: 'chalice' },
  demo: [
    cut(24, [280, 155], [345, 220], 16),  // nöbetçi C[11,6,3,3]
    turn(44, 1),
    turn(54, 1),
    carry(60, [312, 187], 8),
    place(70),                            // yerine, ters dönük
    cut(84, [130, 430], [170, 495], 14),  // mercek A
    carry(102, [475, 137], 30),           // C[18,4,2,3]
    place(134),
    cut(148, [355, 480], [395, 545], 14), // mercek B
    carry(166, [475, 137], 28),
    place(196),                           // altın lazer prizmadan buza iner
    cut(212, [655, 355], [745, 445], 18), // çeşme C[26,14,4,4]
    turn(236, -1),
    carry(244, [550, 100], 34),           // C[20,2,4,4]
    place(280),
  ],
});

// ───────── VI · KATEDRAL MUHAFIZI ─────────
// Üç faz: kalkan (kendi yakut ışını), kalp (çift mercek), taç (donmuş mega patlama).
// Asa döngüsü, yuvaların kristalleşmesi ve bomba atışı motorun Muhafız zekâsındadır (§4.6).
const cathedralGuardian = level({
  id: 6, roman: 'VI', seed: 129106, cutBudget: 12, par: 6, warmupTicks: 0, demoTicks: 1620,
  titleEn: 'THE CATHEDRAL GUARDIAN', titleTr: 'KATEDRAL MUHAFIZI',
  subtitleEn: 'Shield. Heart. Crown.',
  subtitleTr: 'Kalkan. Kalp. Taç.',
  hintEn: 'Send its ruby beam back, crack the heart with gold, break the crown with its own bomb.',
  hintTr: 'Yakut ışınını geri yolla, kalbi altınla çatlat, tacı kendi bombasıyla kır.',
  fills: [
    floor(1, 32),
    fillRect(Mat.Obsidian, 33, 24, 14, 2),
    fillRect(Mat.Amber, 9, 16, 7, 8),
    fillRect(Mat.MirrorBack, 3, 21, 1, 1),
    fillRect(Mat.MirrorSlash, 5, 21, 1, 1),
    fillRect(Mat.Ivory, 2, 22, 5, 1),
  ],
  locks: leadCage([33, 2, 14, 22], [20, 11, 2, 3], [26, 19, 2, 3]),
  panes: [[3, 20, 3, 2]],
  entities: [
    oculus(15, false),
    { kind: 'bossScepter', x: 862.5, y: 187.5, w: 44, h: 44, dir: 2, anchored: true },
    {
      kind: 'bossShield', ...boxed(rect(825, 225, 50, 325)), anchored: true, blocksBeam: true,
      hp: 3, armor: 1, weak: rect(825, 225, 50, 25),
    },
    { kind: 'bossHeart', ...boxed(rect(925, 362.5, 50, 50)), anchored: true, hp: 6, armor: 1 },
    { kind: 'bossCrown', ...boxed(rect(925, 75, 150, 75)), anchored: true, hp: 6, armor: 6 },
    { kind: 'bossHand', x: 875, y: 300, w: 50, h: 50, anchored: true },
  ],
  win: { type: 'crown' },
  demo: [
    cut(30, [80, 505], [145, 545], 16),     // köşe prizması C[3,20,3,2]
    turn(52, 1),                            // 2×3: üstte /, altta \
    carry(60, [275, 212], 30),              // C[10,7,2,3]
    place(92),                              // ışın satır 9'dan mühre döner
    cut(520, [505, 280], [545, 345], 14),   // mercek A
    carry(538, [625, 387], 28),             // C[24,14,2,3]
    place(568),
    cut(582, [655, 480], [695, 545], 14),   // mercek B
    carry(600, [625, 387], 28),
    place(630),                             // altın lazer kalpte
    cut(1260, [230, 480], [370, 595], 14),  // mega patlama C[9,19,6,5]
    carry(1280, [1000, 80], 60),
    shatter(1350),                          // tacın üstünde
  ],
});

// ───────── VII · VENEDİK ATÖLYESİ ─────────
// Serbest tezgâh: kazanma yok, kafes yok. Demo üç perdelik vitrindir: şelale çarkı çevirip alevi
// deler ve lavı söndürür; üst üste iki mercek buzu eritir; kehribardaki patlama nöbetçinin üstünde kırılır.
const venetianAtelier = level({
  id: 7, roman: 'VII', seed: 129107, cutBudget: 999, par: 0, warmupTicks: 120, demoTicks: 600,
  titleEn: 'THE VENETIAN ATELIER', titleTr: 'VENEDİK ATÖLYESİ',
  subtitleEn: 'No goal. Only glass, water, fire and time.',
  subtitleTr: 'Hedef yok. Yalnızca cam, su, ateş ve zaman.',
  hintEn: 'Cut anything. Turn it. Solder it or shatter it.',
  hintTr: 'Her şeyi kes. Çevir. Lehimle ya da parçala.',
  fills: [
    floor(),
    well(3),
    fillRect(Mat.Flame, 12, 14, 2, 10),
    fillRect(Mat.Lava, 16, 24, 5, 1),
    fillRect(Mat.Crystal, 24, 4, 2, 3),
    fillRect(Mat.Crystal, 28, 4, 2, 3),
    fillRect(Mat.MirrorSlash, 33, 5, 1, 1),
    fillRect(Mat.Ice, 40, 9, 2, 3),
    fillRect(Mat.Amber, 34, 16, 7, 8),
  ],
  locks: [],
  panes: [],
  entities: [
    spout(112.5, 87.5, { interval: 1, speed: 420, maxAlive: 600 }), // çarkı çevirecek kadar gür
    drain(3),
    { kind: 'wheel', ...boxed(rect(200, 462.5, 75, 75)), target: 40 },
    waterChalice(300, 575, 100, 40),
    sentinel(612.5, 562.5, 2),
    lock(rect(450, 500, 25, 100), 3, undefined, false),
    oculus(10),
    lightChalice(rect(1087.5, 212.5, 75, 100)),
    dispenser(937.5, 480, 120),
  ],
  win: { type: 'none' },
  demo: [
    cut(16, [80, 80], [170, 170], 16),      // çeşme C[3,3,4,4]
    turn(38, -1),
    carry(42, [125, 475], 34),              // C[3,17,4,4]: jet çarktan geçer, alevi deler, lava iner
    place(82),                              // çark çanı ≈ 171
    cut(184, [605, 105], [645, 170], 14),   // mercek A
    carry(204, [975, 262], 30),             // C[38,9,2,3]: buzun hemen önü, bomba hattının sağı
    place(238),
    cut(256, [705, 105], [745, 170], 14),   // mercek B
    carry(276, [975, 262], 30),
    place(310),                             // çift mercek; buz ≈ 380'de açılır, ışık kadehi ≈ 440
    // Isınmada düşen ilk bomba kehribarda ≈ 240'ta patlar ve ≈ 580'e kadar yanar.
    cut(456, [880, 505], [995, 595], 12),   // C[35,20,5,4]
    carry(478, [612, 510], 40),             // nöbetçinin üstü
    shatter(524),
  ],
});

export const LEVELS: VitreumLevel[] = [
  firstCut, enemyInTheMirror, sunPrism, amberTrap, greatKintsugi, cathedralGuardian, venetianAtelier,
];

export function getLevelById(id: number): VitreumLevel {
  const found = LEVELS.find(l => l.id === id);
  if (!found) throw new RangeError(`VITREUM has no level ${id} (valid: 1-${LEVELS.length})`);
  return found;
}
