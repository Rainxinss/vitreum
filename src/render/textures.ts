import * as THREE from 'three';
import { clamp, createRng } from '../sim/math.ts';
import { PALETTE_HEX } from './palette.ts';

/**
 * VITREUM Museum-Grade Procedural PBR Texture & Cathedral PMREM Library
 *
 * Deterministic (seeded PRNG), seamless tileable surface textures synthesized on 2D canvases
 * with analytical Sobel tangent-space normal maps, calibrated linear roughness maps, and
 * a real-time HalfFloat HDR-style Venetian Cathedral stained-glass PMREM reflection environment.
 */

export interface PbrTextureSet {
  /** Base color / albedo map (`SRGBColorSpace`). Spreadable directly into `MeshStandardMaterial`. */
  readonly map: THREE.Texture;
  /** Tangent-space Sobel normal map (`NoColorSpace`). */
  readonly normalMap: THREE.Texture;
  /** Calibrated surface roughness map across RGB channels (`NoColorSpace`). */
  readonly roughnessMap: THREE.Texture;
  /** Non-enumerable alias for `map` (albedo / diffuse texture). */
  readonly albedo: THREE.Texture;
  /** Non-enumerable square pixel resolution (`256` or `512`). */
  readonly size: number;
}

export interface VitreumTexturePack {
  /** 512x512 Venetian Travertine Stone: dressed warm ivory blocks, marble veins, beveled mortar & corner brass dot inlays. */
  readonly stone: PbrTextureSet;
  /** 256x256 Gothic Chiseled Obsidian: dark sanctuary basalt, stonemason chisel grooves & gilded lead-gold edge molding. */
  readonly obsidian: PbrTextureSet;
  /** 256x256 Glacial Faceted Ice: frozen Voronoi crystal facets, internal stress fractures & glossy low-roughness finish. */
  readonly ice: PbrTextureSet;
  /** 256x256 Brushed Venetian Brass: anisotropic brushed grain + embossed 6-fold Art Nouveau clockwork filigree. */
  readonly brass: PbrTextureSet;
  /** 256x256 Brushed 24k Gold: luminous satin-burnished bullion + embossed 8-fold royal Art Nouveau crown filigree. */
  readonly gold: PbrTextureSet;
  /** 256x256 Hammered Murano Stained Glass: blown cylinder-glass organic wave & trapped micro-bubble normal map. */
  readonly glassNormal: THREE.Texture;
  /** Real-time prefiltered HalfFloat Cathedral Stained-Glass PMREM environment reflection map (`scene.environment`). */
  readonly envMap: THREE.Texture;
  /** Wall-clock synthesis duration in milliseconds. */
  readonly generationTimeMs: number;
  /** Frees all GPU textures, canvases, and PMREM render targets, and evicts this renderer's cache entry. */
  dispose(): void;
}

interface Rgb {
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

interface VoronoiAtlas {
  readonly border: Float32Array;
  readonly radial: Float32Array;
  readonly cellId: Float32Array;
  readonly tilt: Float32Array;
}

interface NoiseAtlas {
  readonly size: number;
  readonly mask: number;
  readonly fbmSmooth: Float32Array;
  readonly fbmDetail: Float32Array;
  readonly macroCells: VoronoiAtlas;
  readonly microCells: VoronoiAtlas;
}

const ATLAS_SIZE = 128;
const ATLAS_MASK = ATLAS_SIZE - 1;
const ATLAS_SHIFT = 7; // log2(128)
const SEED_ATLAS = 0x56495452; // 'VITR'
const SEED_MACRO_CELLS = 0x4d555241; // 'MURA'
const SEED_MICRO_CELLS = 0x4b494e54; // 'KINT'
const TAU = Math.PI * 2;

const SIN_LUT_SIZE = 2048;
const SIN_LUT_MASK = SIN_LUT_SIZE - 1;
const SIN_LUT = new Float32Array(SIN_LUT_SIZE);
for (let i = 0; i < SIN_LUT_SIZE; i++) {
  SIN_LUT[i] = Math.sin((i / SIN_LUT_SIZE) * TAU);
}

/** Fast periodic `sin(turns * 2 * PI)` via 2048-point table (precision < 0.0015). */
function fastSinTurns(turns: number): number {
  return SIN_LUT[((turns * SIN_LUT_SIZE) | 0) & SIN_LUT_MASK];
}

const GRAD_COUNT = 16;
const GRAD_X = new Float32Array(GRAD_COUNT);
const GRAD_Y = new Float32Array(GRAD_COUNT);
for (let i = 0; i < GRAD_COUNT; i++) {
  const angle = (i / GRAD_COUNT) * TAU;
  GRAD_X[i] = Math.cos(angle);
  GRAD_Y[i] = Math.sin(angle);
}

let cachedAtlas: NoiseAtlas | null = null;
const rendererPackCache = new WeakMap<THREE.WebGLRenderer, { pack: VitreumTexturePack; disposed: boolean }>();

function hexToRgb(hex: string): Rgb {
  const clean = hex.startsWith('#') ? hex.slice(1) : hex;
  const num = Number.parseInt(clean, 16);
  return {
    r: (num >> 16) & 0xff,
    g: (num >> 8) & 0xff,
    b: num & 0xff,
  };
}

function clamp01(x: number): number {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}

function mix(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = (x - edge0) / (edge1 - edge0);
  const c = t < 0 ? 0 : t > 1 ? 1 : t;
  return c * c * (3 - 2 * c);
}

function hash2D(ix: number, iy: number, seed: number): number {
  let h = (Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 0x100000000;
}

function buildPermutation(seed: number): Uint8Array {
  const rng = createRng(seed);
  const p = new Uint8Array(512);
  for (let i = 0; i < 256; i++) p[i] = i;
  for (let i = 255; i > 0; i--) {
    const j = rng.int(0, i);
    const tmp = p[i];
    p[i] = p[j];
    p[j] = tmp;
  }
  for (let i = 0; i < 256; i++) p[i + 256] = p[i];
  return p;
}

function addPeriodicOctave(
  out: Float32Array,
  perm: Uint8Array,
  period: number,
  offset: number,
  amp: number,
): void {
  const periodMask = period - 1;
  const ox = offset & 255;
  const scale = period / ATLAS_SIZE;

  for (let py = 0; py < ATLAS_SIZE; py++) {
    const y = py * scale;
    const iy = y | 0;
    const fy = y - iy;
    const fy1 = fy - 1.0;
    const uy = fy * fy * fy * (fy * (fy * 6.0 - 15.0) + 10.0);
    const y0 = iy & periodMask;
    const y1 = (y0 + 1) & periodMask;
    const rowOff = py << ATLAS_SHIFT;

    for (let px = 0; px < ATLAS_SIZE; px++) {
      const x = px * scale;
      const ix = x | 0;
      const fx = x - ix;
      const fx1 = fx - 1.0;
      const ux = fx * fx * fx * (fx * (fx * 6.0 - 15.0) + 10.0);
      const x0 = ix & periodMask;
      const x1 = (x0 + 1) & periodMask;

      const p0 = perm[(x0 + ox) & 255];
      const p1 = perm[(x1 + ox) & 255];
      const g00 = perm[(p0 + y0) & 255] & 15;
      const g10 = perm[(p1 + y0) & 255] & 15;
      const g01 = perm[(p0 + y1) & 255] & 15;
      const g11 = perm[(p1 + y1) & 255] & 15;

      const n00 = GRAD_X[g00] * fx + GRAD_Y[g00] * fy;
      const n10 = GRAD_X[g10] * fx1 + GRAD_Y[g10] * fy;
      const n01 = GRAD_X[g01] * fx + GRAD_Y[g01] * fy1;
      const n11 = GRAD_X[g11] * fx1 + GRAD_Y[g11] * fy1;

      const nx0 = n00 + (n10 - n00) * ux;
      const nx1 = n01 + (n11 - n01) * ux;
      out[rowOff + px] += (nx0 + (nx1 - nx0) * uy) * amp;
    }
  }
}

function buildPeriodicVoronoiPow2(size: number, cells: number, jitter: number, seed: number): VoronoiAtlas {
  const rng = createRng(seed);
  const cellMask = cells - 1;
  const totalCells = cells * cells;
  const siteX = new Float32Array(totalCells);
  const siteY = new Float32Array(totalCells);
  const siteId = new Float32Array(totalCells);
  const siteTiltX = new Float32Array(totalCells);
  const siteTiltY = new Float32Array(totalCells);

  for (let cy = 0; cy < cells; cy++) {
    for (let cx = 0; cx < cells; cx++) {
      const idx = cy * cells + cx;
      siteX[idx] = cx + 0.5 + (rng.next() - 0.5) * jitter;
      siteY[idx] = cy + 0.5 + (rng.next() - 0.5) * jitter;
      siteId[idx] = rng.next();
      const angle = rng.next() * TAU;
      const mag = 0.35 + rng.next() * 0.65;
      siteTiltX[idx] = Math.cos(angle) * mag;
      siteTiltY[idx] = Math.sin(angle) * mag;
    }
  }

  const pixelCount = size * size;
  const border = new Float32Array(pixelCount);
  const radial = new Float32Array(pixelCount);
  const cellId = new Float32Array(pixelCount);
  const tilt = new Float32Array(pixelCount);
  const invSize = cells / size;

  for (let py = 0; py < size; py++) {
    const gy = (py + 0.5) * invSize;
    const baseCy = gy | 0;
    const rowOffset = py * size;

    for (let px = 0; px < size; px++) {
      const gx = (px + 0.5) * invSize;
      const baseCx = gx | 0;

      let bestD2 = 1e9;
      let secondD2 = 1e9;
      let bestCell = 0;
      let bestRelX = 0;
      let bestRelY = 0;

      for (let dy = -1; dy <= 1; dy++) {
        const ny = baseCy + dy;
        const wy = ny & cellMask;
        const wrapOffY = ny - wy;
        const wyRow = wy * cells;
        for (let dx = -1; dx <= 1; dx++) {
          const nx = baseCx + dx;
          const wx = nx & cellMask;
          const cIdx = wyRow + wx;
          const ox = gx - (siteX[cIdx] + (nx - wx));
          const oy = gy - (siteY[cIdx] + wrapOffY);
          const d2 = ox * ox + oy * oy;
          if (d2 < bestD2) {
            secondD2 = bestD2;
            bestD2 = d2;
            bestCell = cIdx;
            bestRelX = ox;
            bestRelY = oy;
          } else if (d2 < secondD2) {
            secondD2 = d2;
          }
        }
      }

      const d1 = Math.sqrt(bestD2);
      const d2 = Math.sqrt(secondD2);
      const outIdx = rowOffset + px;
      const edge = (d2 - d1) * 0.68;
      border[outIdx] = edge < 0 ? 0 : edge > 1 ? 1 : edge;
      radial[outIdx] = d1 > 1 ? 1 : d1;
      cellId[outIdx] = siteId[bestCell];
      const tVal = 0.5 + (bestRelX * siteTiltX[bestCell] + bestRelY * siteTiltY[bestCell]) * 0.55;
      tilt[outIdx] = tVal < 0 ? 0 : tVal > 1 ? 1 : tVal;
    }
  }

  return { border, radial, cellId, tilt };
}

function getNoiseAtlas(): NoiseAtlas {
  if (cachedAtlas) return cachedAtlas;

  const perm = buildPermutation(SEED_ATLAS);
  const count = ATLAS_SIZE * ATLAS_SIZE;
  const fbmSmooth = new Float32Array(count);
  const fbmDetail = new Float32Array(count);
  fbmSmooth.fill(0.5);
  fbmDetail.fill(0.5);

  addPeriodicOctave(fbmSmooth, perm, 4, 11, 0.56 * 0.88);
  addPeriodicOctave(fbmSmooth, perm, 8, 37, 0.29 * 0.88);
  addPeriodicOctave(fbmSmooth, perm, 16, 73, 0.15 * 0.88);

  addPeriodicOctave(fbmDetail, perm, 8, 19, 0.52 * 0.92);
  addPeriodicOctave(fbmDetail, perm, 16, 53, 0.31 * 0.92);
  addPeriodicOctave(fbmDetail, perm, 32, 97, 0.17 * 0.92);

  for (let i = 0; i < count; i++) {
    const s = fbmSmooth[i];
    fbmSmooth[i] = s < 0 ? 0 : s > 1 ? 1 : s;
    const d = fbmDetail[i];
    fbmDetail[i] = d < 0 ? 0 : d > 1 ? 1 : d;
  }

  const macroCells = buildPeriodicVoronoiPow2(ATLAS_SIZE, 8, 0.82, SEED_MACRO_CELLS);
  const microCells = buildPeriodicVoronoiPow2(ATLAS_SIZE, 16, 0.86, SEED_MICRO_CELLS);

  cachedAtlas = {
    size: ATLAS_SIZE,
    mask: ATLAS_MASK,
    fbmSmooth,
    fbmDetail,
    macroCells,
    microCells,
  };
  return cachedAtlas;
}

function sampleAtlas(field: Float32Array, u: number, v: number): number {
  const wu = (u + 64.0) * ATLAS_SIZE;
  const wv = (v + 64.0) * ATLAS_SIZE;
  const x0 = wu | 0;
  const y0 = wv | 0;
  const fx = wu - x0;
  const fy = wv - y0;

  const ix0 = x0 & ATLAS_MASK;
  const iy0 = y0 & ATLAS_MASK;
  const ix1 = (ix0 + 1) & ATLAS_MASK;
  const iy1 = (iy0 + 1) & ATLAS_MASK;

  const row0 = iy0 << ATLAS_SHIFT;
  const row1 = iy1 << ATLAS_SHIFT;
  const v00 = field[row0 + ix0];
  const v10 = field[row0 + ix1];
  const v01 = field[row1 + ix0];
  const v11 = field[row1 + ix1];

  const top = v00 + (v10 - v00) * fx;
  const bot = v01 + (v11 - v01) * fx;
  return top + (bot - top) * fy;
}

function configureSurfaceTexture(
  tex: THREE.Texture,
  colorSpace: THREE.ColorSpace,
  anisotropy: number,
  name: string,
): THREE.Texture {
  tex.name = name;
  tex.colorSpace = colorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  return tex;
}

function createRgbaTexture(
  rgba: Uint8ClampedArray,
  size: number,
  colorSpace: THREE.ColorSpace,
  anisotropy: number,
  name: string,
): THREE.Texture {
  if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      const img = ctx.createImageData(size, size);
      img.data.set(rgba);
      ctx.putImageData(img, 0, 0);
      const canvasTex = new THREE.CanvasTexture(canvas) as unknown as THREE.Texture;
      return configureSurfaceTexture(canvasTex, colorSpace, anisotropy, name);
    }
  }

  const raw = new Uint8Array(size * size * 4);
  raw.set(rgba);
  const dataTex = new THREE.DataTexture(
    raw,
    size,
    size,
    THREE.RGBAFormat,
    THREE.UnsignedByteType,
  ) as unknown as THREE.Texture;
  dataTex.flipY = true;
  return configureSurfaceTexture(dataTex, colorSpace, anisotropy, name);
}

/**
 * Converts a periodic scalar heightfield (`[0..1]`, `size x size`) into a seamless
 * tangent-space normal map (`THREE.NoColorSpace`) using a wrapped 3x3 Sobel filter.
 */
export function heightToNormalTexture(
  heightData: ArrayLike<number>,
  size: number,
  strength = 2.6,
  anisotropy = 4,
  name = 'vitreum-normal',
): THREE.Texture {
  const safeSize = Math.max(2, Math.floor(size));
  const total = safeSize * safeSize;
  const h = heightData instanceof Float32Array ? heightData : Float32Array.from(heightData);
  const rgba = new Uint8ClampedArray(total * 4);
  const u32 = new Uint32Array(rgba.buffer);
  const isPow2 = (safeSize & (safeSize - 1)) === 0;
  const mask = safeSize - 1;

  if (isPow2 && h.length >= total) {
    for (let y = 0; y < safeSize; y++) {
      const ym1 = ((y - 1) & mask) * safeSize;
      const yc = y * safeSize;
      const yp1 = ((y + 1) & mask) * safeSize;

      for (let x = 0; x < safeSize; x++) {
        const xm1 = (x - 1) & mask;
        const xp1 = (x + 1) & mask;

        const tl = h[ym1 + xm1];
        const tc = h[ym1 + x];
        const tr = h[ym1 + xp1];
        const ml = h[yc + xm1];
        const mr = h[yc + xp1];
        const bl = h[yp1 + xm1];
        const bc = h[yp1 + x];
        const br = h[yp1 + xp1];

        const nx = -((tr + mr + mr + br) - (tl + ml + ml + bl)) * strength;
        const ny = ((bl + bc + bc + br) - (tl + tc + tc + tr)) * strength;
        const invLen = 127.5 / Math.sqrt(nx * nx + ny * ny + 1.0);

        const nr = (nx * invLen + 128.0) | 0;
        const ng = (ny * invLen + 128.0) | 0;
        const nb = (invLen + 128.0) | 0;
        u32[yc + x] = 0xff000000 | (nb << 16) | (ng << 8) | nr;
      }
    }
  } else {
    for (let y = 0; y < safeSize; y++) {
      const ym1 = (((y - 1) % safeSize + safeSize) % safeSize) * safeSize;
      const yc = y * safeSize;
      const yp1 = ((y + 1) % safeSize) * safeSize;

      for (let x = 0; x < safeSize; x++) {
        const xm1 = ((x - 1) % safeSize + safeSize) % safeSize;
        const xp1 = (x + 1) % safeSize;

        const tl = h[ym1 + xm1] ?? 0;
        const tc = h[ym1 + x] ?? 0;
        const tr = h[ym1 + xp1] ?? 0;
        const ml = h[yc + xm1] ?? 0;
        const mr = h[yc + xp1] ?? 0;
        const bl = h[yp1 + xm1] ?? 0;
        const bc = h[yp1 + x] ?? 0;
        const br = h[yp1 + xp1] ?? 0;

        const nx = -((tr + mr + mr + br) - (tl + ml + ml + bl)) * strength;
        const ny = ((bl + bc + bc + br) - (tl + tc + tc + tr)) * strength;
        const invLen = 127.5 / Math.sqrt(nx * nx + ny * ny + 1.0);

        const nr = (nx * invLen + 128.0) | 0;
        const ng = (ny * invLen + 128.0) | 0;
        const nb = (invLen + 128.0) | 0;
        u32[yc + x] = 0xff000000 | (nb << 16) | (ng << 8) | nr;
      }
    }
  }

  return createRgbaTexture(rgba, safeSize, THREE.NoColorSpace, anisotropy, name);
}

function packRgb32(r: number, g: number, b: number): number {
  const ri = r <= 0 ? 0 : r >= 255 ? 255 : (r + 0.5) | 0;
  const gi = g <= 0 ? 0 : g >= 255 ? 255 : (g + 0.5) | 0;
  const bi = b <= 0 ? 0 : b >= 255 ? 255 : (b + 0.5) | 0;
  return 0xff000000 | (bi << 16) | (gi << 8) | ri;
}

function packGray32(unitVal: number): number {
  const g = unitVal <= 0.02 ? 5 : unitVal >= 1.0 ? 255 : (unitVal * 255.0 + 0.5) | 0;
  return 0xff000000 | (g * 0x010101);
}

function makePbrSet(
  map: THREE.Texture,
  normalMap: THREE.Texture,
  roughnessMap: THREE.Texture,
  size: number,
): PbrTextureSet {
  const set = { map, normalMap, roughnessMap } as PbrTextureSet;
  Object.defineProperties(set, {
    albedo: { value: map, enumerable: false, configurable: false },
    size: { value: size, enumerable: false, configurable: false },
  });
  return set;
}

/**
 * 1. Venetian Travertine Stone (512x512):
 * Dressed warm ivory ashlar blocks, sedimentary marble veins, deep chamfered mortar joints,
 * and domed corner Venetian micro-brass dot inlays.
 */
function buildTravertineStone(atlas: NoiseAtlas, anisotropy: number): PbrTextureSet {
  const size = 512;
  const count = size * size;
  const albedo = new Uint8ClampedArray(count * 4);
  const albedo32 = new Uint32Array(albedo.buffer);
  const roughRgba = new Uint8ClampedArray(count * 4);
  const rough32 = new Uint32Array(roughRgba.buffer);
  const height = new Float32Array(count);

  const cIvory = hexToRgb(PALETTE_HEX.ivoryParchment);
  const cDaylight = hexToRgb(PALETTE_HEX.cathedralDaylight);
  const cVellum = hexToRgb(PALETTE_HEX.agedVellum);
  const cCrown = hexToRgb(PALETTE_HEX.sunbeamCrown);
  const cGold = hexToRgb(PALETTE_HEX.kintsugiGold);
  const cGlint = hexToRgb(PALETTE_HEX.kintsugiGlint);
  const cBronze = hexToRgb(PALETTE_HEX.urushiBronze);
  const cMortarR = 104;
  const cMortarG = 89;
  const cMortarB = 68;

  const rows = 4;
  const cols = 2;
  const blockW = size / cols; // 256 px
  const blockH = size / rows; // 128 px
  const invSize = 1.0 / size;

  const blockUOff = new Int32Array(rows * cols);
  const blockVOff = new Int32Array(rows * cols);
  const blockUFloat = new Float32Array(rows * cols);
  const blockVFloat = new Float32Array(rows * cols);
  const blockToneArr = new Float32Array(rows * cols);
  const blockSeedArr = new Float32Array(rows * cols);
  for (let rIdx = 0; rIdx < rows; rIdx++) {
    for (let cIdx = 0; cIdx < cols; cIdx++) {
      const bi = rIdx * cols + cIdx;
      const hu = hash2D(cIdx, rIdx, 101);
      const hv = hash2D(cIdx, rIdx, 211);
      blockUFloat[bi] = hu;
      blockVFloat[bi] = hv;
      blockUOff[bi] = (hu * ATLAS_SIZE) | 0;
      blockVOff[bi] = (hv * ATLAS_SIZE) | 0;
      blockToneArr[bi] = (hash2D(cIdx, rIdx, 307) - 0.5) * 0.08;
      blockSeedArr[bi] = rIdx * 17 + cIdx * 31;
    }
  }

  const fbmSmooth = atlas.fbmSmooth;
  const fbmDetail = atlas.fbmDetail;
  for (let y = 0; y < size; y++) {
    const v = y * invSize;
    const rowFloat = v * rows;
    const row = rowFloat | 0;
    const localV = rowFloat - row;
    const dyPx = (localV < 0.5 ? localV : 1.0 - localV) * blockH;
    const stagger = (row & 1) * 0.5;
    const nearCornerY = Math.abs(dyPx - 16.5) < 5.2;
    const rowBase = y * size;
    const smoothY = (y >> 2) & ATLAS_MASK;
    const poreY = (y * 3) & ATLAS_MASK;
    const detY = (y >> 1) & ATLAS_MASK;

    for (let x = 0; x < size; x++) {
      const u = x * invSize;
      const idx = rowBase + x;

      const uStagger = u + stagger >= 1.0 ? u + stagger - 1.0 : u + stagger;
      const colFloat = uStagger * cols;
      const col = colFloat | 0;
      const localU = colFloat - col;
      const dxPx = (localU < 0.5 ? localU : 1.0 - localU) * blockW;

      const bi = row * cols + col;
      const uOff = blockUFloat[bi];
      const vOff = blockVFloat[bi];
      const iUOff = blockUOff[bi];
      const iVOff = blockVOff[bi];
      const blockTone = blockToneArr[bi];
      const bSeed = blockSeedArr[bi];

      // Bilinear-free smooth lookup on 4x downsampled smooth Perlin + 1 neighbor average
      const sx0 = ((x >> 2) + iUOff) & ATLAS_MASK;
      const sx1 = (sx0 + 1) & ATLAS_MASK;
      const sy0 = ((smoothY + iVOff) & ATLAS_MASK) << ATLAS_SHIFT;
      const sy1 = ((smoothY + 1 + iVOff) & ATLAS_MASK) << ATLAS_SHIFT;
      const fx4 = (x & 3) * 0.25;
      const fy4 = (y & 3) * 0.25;
      const sTop = fbmSmooth[sy0 | sx0] + (fbmSmooth[sy0 | sx1] - fbmSmooth[sy0 | sx0]) * fx4;
      const sBot = fbmSmooth[sy1 | sx0] + (fbmSmooth[sy1 | sx1] - fbmSmooth[sy1 | sx0]) * fx4;
      const nSmooth = sTop + (sBot - sTop) * fy4;

      const nDetail = fbmDetail[(((detY + iVOff) & ATLAS_MASK) << ATLAS_SHIFT) | (((x >> 1) + iUOff) & ATLAS_MASK)];
      const nPores = fbmDetail[(((poreY + iVOff) & ATLAS_MASK) << ATLAS_SHIFT) | (((x >> 2) + iUOff) & ATLAS_MASK)];

      const edgePx = (dxPx < dyPx ? dxPx : dyPx) + (nDetail - 0.5) * 1.3;

      let mortarMask = 1.0;
      let chamfer = 1.0;
      let chamferRidge = 0.0;
      if (edgePx < 13.2) {
        mortarMask = smoothstep(1.9, 3.0, edgePx);
        chamfer = smoothstep(2.4, 9.2, edgePx);
        chamferRidge = smoothstep(6.8, 9.2, edgePx) * (1.0 - smoothstep(9.2, 13.0, edgePx));
      }

      const wu = u + uOff + (nSmooth - 0.5) * 0.13;
      const wv = v + vOff + (nDetail - 0.5) * 0.045;
      const strata = 0.5 + 0.5 * SIN_LUT[(((wv * 10.0 + nSmooth * 2.8) * SIN_LUT_SIZE) | 0) & SIN_LUT_MASK];

      const vpSin = 1.0 - Math.abs(SIN_LUT[(((wu * 3.0 + wv * 4.5 + nSmooth * 2.4) * (SIN_LUT_SIZE * 0.5)) | 0) & SIN_LUT_MASK]);
      const vp2 = vpSin * vpSin;
      const vp4 = vp2 * vp2;
      const veinPrimary = vp4 * vp4 * vpSin;

      const vhSin = 1.0 - Math.abs(SIN_LUT[(((wu * 6.5 - wv * 3.5 + nDetail * 1.7 + bSeed) * (SIN_LUT_SIZE * 0.5)) | 0) & SIN_LUT_MASK]);
      const vh2 = vhSin * vhSin;
      const vh4 = vh2 * vh2;
      const veinHairline = vh4 * vh4 * vh4 * vhSin;

      let poreMask = 0.0;
      if (nPores < 0.31) {
        const pt = nPores <= 0.21 ? 0.0 : (nPores - 0.21) * 10.0;
        poreMask = (1.0 - pt * pt * (3.0 - 2.0 * pt)) * chamfer;
      }

      const smRaw = strata * 0.52 + nSmooth * 0.34 + blockTone;
      const stoneMix = smRaw < 0 ? 0 : smRaw > 1 ? 1 : smRaw;
      let r = cDaylight.r + (cIvory.r - cDaylight.r) * stoneMix;
      let g = cDaylight.g + (cIvory.g - cDaylight.g) * stoneMix;
      let b = cDaylight.b + (cIvory.b - cDaylight.b) * stoneMix;

      const omRaw = veinPrimary * 0.72 + poreMask * 0.48;
      const ochreMix = omRaw > 1 ? 1 : omRaw;
      r += (cVellum.r * 0.92 - r) * ochreMix;
      g += (cVellum.g * 0.90 - g) * ochreMix;
      b += (cVellum.b * 0.88 - b) * ochreMix;

      const crownMix = veinHairline * 0.45 + chamferRidge * 0.28;
      r += (cCrown.r - r) * crownMix;
      g += (cCrown.g - g) * crownMix;
      b += (cCrown.b - b) * crownMix;

      let h = 0.72 + strata * 0.06 + (nDetail - 0.5) * 0.05 - poreMask * 0.14 - veinPrimary * 0.03;
      const srRaw = 0.56 + (1.0 - strata) * 0.12 + poreMask * 0.26 - veinHairline * 0.10;
      let rgh = srRaw < 0.40 ? 0.40 : srRaw > 0.90 ? 0.90 : srRaw;

      if (edgePx < 13.2) {
        const bevelShade = 0.78 + 0.22 * chamfer;
        const mortarShade = 0.82 + nDetail * 0.32;
        r = cMortarR * mortarShade + (r * bevelShade - cMortarR * mortarShade) * mortarMask;
        g = cMortarG * mortarShade + (g * bevelShade - cMortarG * mortarShade) * mortarMask;
        b = cMortarB * mortarShade + (b * bevelShade - cMortarB * mortarShade) * mortarMask;
        const mH = 0.07 + nDetail * 0.05;
        h = mH + (h - mH) * chamfer;
        rgh = 0.92 + (rgh - 0.92) * mortarMask;
      }

      if (nearCornerY && Math.abs(dxPx - 16.5) < 5.2) {
        const cdx = dxPx - 16.5;
        const cdy = dyPx - 16.5;
        const cornerDist = Math.sqrt(cdx * cdx + cdy * cdy);
        if (cornerDist < 5.2) {
          const sg1 = cornerDist <= 3.3 ? 0 : cornerDist >= 4.1 ? 1 : (cornerDist - 3.3) * 1.25;
          const sg2 = cornerDist <= 4.1 ? 0 : cornerDist >= 5.1 ? 1 : cornerDist - 4.1;
          const seatGroove = sg1 * sg1 * (3 - 2 * sg1) * (1 - sg2 * sg2 * (3 - 2 * sg2)) * 0.85;

          const pmT = cornerDist <= 3.1 ? 0 : cornerDist >= 3.65 ? 1 : (cornerDist - 3.1) * (1 / 0.55);
          const pinMask = 1.0 - pmT * pmT * (3 - 2 * pmT);

          const normR = cornerDist >= 3.45 ? 1.0 : cornerDist / 3.45;
          const dome = Math.sqrt(1.0 - normR * normR);

          r += (cBronze.r * 0.75 - r) * seatGroove;
          g += (cBronze.g * 0.75 - g) * seatGroove;
          b += (cBronze.b * 0.75 - b) * seatGroove;

          const pinHighlight = dome * dome * 0.65;
          const pinR = cGold.r + (cGlint.r - cGold.r) * pinHighlight;
          const pinG = cGold.g + (cGlint.g - cGold.g) * pinHighlight;
          const pinB = cGold.b + (cGlint.b - cGold.b) * pinHighlight;

          r += (pinR - r) * pinMask;
          g += (pinG - g) * pinMask;
          b += (pinB - b) * pinMask;

          h = h - seatGroove * 0.094 + pinMask * (0.16 * dome);
          rgh += (0.21 - rgh) * pinMask;
        }
      }

      const ri = r <= 0 ? 0 : r >= 255 ? 255 : (r + 0.5) | 0;
      const gi = g <= 0 ? 0 : g >= 255 ? 255 : (g + 0.5) | 0;
      const biC = b <= 0 ? 0 : b >= 255 ? 255 : (b + 0.5) | 0;
      albedo32[idx] = 0xff000000 | (biC << 16) | (gi << 8) | ri;
      height[idx] = h < 0 ? 0 : h > 1 ? 1 : h;
      const rgByte = (rgh * 255.0 + 0.5) | 0;
      rough32[idx] = 0xff000000 | (rgByte * 0x010101);
    }
  }

  return makePbrSet(
    createRgbaTexture(albedo, size, THREE.SRGBColorSpace, anisotropy, 'vitreum-stone-map'),
    heightToNormalTexture(height, size, 3.15, anisotropy, 'vitreum-stone-normal'),
    createRgbaTexture(roughRgba, size, THREE.NoColorSpace, anisotropy, 'vitreum-stone-roughness'),
    size,
  );
}

/**
 * 2. Gothic Chiseled Obsidian (256x256):
 * Dark volcanic basalt/obsidian blocks, diagonal stonemason drove-chisel marks,
 * conchoidal micro-facets, and gilded lead-gold architectural edge molding.
 */
function buildChiseledObsidian(atlas: NoiseAtlas, anisotropy: number): PbrTextureSet {
  const size = 256;
  const count = size * size;
  const albedo = new Uint8ClampedArray(count * 4);
  const albedo32 = new Uint32Array(albedo.buffer);
  const roughRgba = new Uint8ClampedArray(count * 4);
  const rough32 = new Uint32Array(roughRgba.buffer);
  const height = new Float32Array(count);

  const cObsidian = hexToRgb(PALETTE_HEX.cathedralObsidian);
  const cShadow = hexToRgb(PALETTE_HEX.sanctuaryShadow);
  const cLead = hexToRgb(PALETTE_HEX.leadCameFrame);
  const cPewter = hexToRgb(PALETTE_HEX.leadPewterBevel);
  const cBronze = hexToRgb(PALETTE_HEX.urushiBronze);
  const cGold = hexToRgb(PALETTE_HEX.kintsugiGold);

  const rows = 4;
  const cols = 2;
  const blockW = size / cols; // 128 px
  const blockH = size / rows; // 64 px
  const invSize = 1.0 / size;

  const blockUOff = new Int32Array(rows * cols);
  const blockVOff = new Int32Array(rows * cols);
  for (let rIdx = 0; rIdx < rows; rIdx++) {
    for (let cIdx = 0; cIdx < cols; cIdx++) {
      const bi = rIdx * cols + cIdx;
      blockUOff[bi] = (hash2D(cIdx, rIdx, 409) * ATLAS_SIZE) | 0;
      blockVOff[bi] = (hash2D(cIdx, rIdx, 521) * ATLAS_SIZE) | 0;
    }
  }

  const fbmDetail = atlas.fbmDetail;
  const cellBorderField = atlas.microCells.border;
  const cellTiltField = atlas.microCells.tilt;

  for (let y = 0; y < size; y++) {
    const v = y * invSize;
    const rowFloat = v * rows;
    const row = rowFloat | 0;
    const localV = rowFloat - row;
    const dyPx = (localV < 0.5 ? localV : 1.0 - localV) * blockH;
    const stagger = (row & 1) * 0.5;
    const rowBase = y * size;
    const ay = (y >> 1) & ATLAS_MASK;

    for (let x = 0; x < size; x++) {
      const u = x * invSize;
      const idx = rowBase + x;

      const uStagger = u + stagger >= 1.0 ? u + stagger - 1.0 : u + stagger;
      const colFloat = uStagger * cols;
      const col = colFloat | 0;
      const localU = colFloat - col;
      const dxPx = (localU < 0.5 ? localU : 1.0 - localU) * blockW;

      const bi = row * cols + col;
      const iUOff = blockUOff[bi];
      const iVOff = blockVOff[bi];
      const angleSign = ((row + col) & 1) === 0 ? 1 : -1;

      const cellLookup = (((ay + iVOff) & ATLAS_MASK) << ATLAS_SHIFT) | (((x >> 1) + iUOff) & ATLAS_MASK);
      const detLookup = (((y + iVOff) & ATLAS_MASK) << ATLAS_SHIFT) | ((x + iUOff) & ATLAS_MASK);
      const nSmooth = atlas.fbmSmooth[((((y >> 1) + iVOff) & ATLAS_MASK) << ATLAS_SHIFT) | (((x >> 1) + iUOff) & ATLAS_MASK)];
      const nDetail = fbmDetail[detLookup];
      const cellBorder = cellBorderField[cellLookup];
      const cellTilt = cellTiltField[cellLookup];

      const edgePx = (dxPx < dyPx ? dxPx : dyPx) + (nDetail - 0.5) * 0.55;

      const chiselCoord = (localU * blockW * 0.84 + angleSign * localV * blockH * 0.54) + nSmooth * 3.2;
      const chiselFlute = Math.sqrt(Math.abs(SIN_LUT[((chiselCoord * (0.76 * SIN_LUT_SIZE / TAU)) | 0) & SIN_LUT_MASK]));
      const cbClamped = cellBorder > 0.25 ? 0 : 1.0 - cellBorder * 4.0;
      const fractureRidge = cbClamped * cbClamped * cbClamped;

      const sheen = clamp01(cellTilt * 0.45 + chiselFlute * 0.35 + nSmooth * 0.2);
      let r = cObsidian.r + (cLead.r + 6 - cObsidian.r) * sheen;
      let g = cObsidian.g + (cLead.g + 7 - cObsidian.g) * sheen;
      let b = cObsidian.b + (cLead.b + 10 - cObsidian.b) * sheen;

      const fracMix = fractureRidge * 0.36;
      r += (cPewter.r - r) * fracMix;
      g += (cPewter.g - g) * fracMix;
      b += (cPewter.b - b) * fracMix;

      let h = 0.54 + chiselFlute * 0.11 + (cellTilt - 0.5) * 0.08 - fractureRidge * 0.05 + (nDetail - 0.5) * 0.04;
      let rgh = 0.24 + (1.0 - chiselFlute) * 0.28 + fractureRidge * 0.14 - cellTilt * 0.08;

      if (edgePx < 7.5) {
        const mortarMask = smoothstep(0.9, 1.7, edgePx);
        const pewterStep = smoothstep(1.5, 3.6, edgePx);
        const goldTrim = smoothstep(3.4, 4.2, edgePx) * (1.0 - smoothstep(5.2, 6.0, edgePx));
        const innerGroove = smoothstep(5.6, 6.2, edgePx) * (1.0 - smoothstep(6.6, 7.4, edgePx));
        const faceMask = smoothstep(5.8, 7.2, edgePx);

        const frameR = cShadow.r + (cPewter.r - cShadow.r) * (pewterStep * 0.85);
        const frameG = cShadow.g + (cPewter.g - cShadow.g) * (pewterStep * 0.85);
        const frameB = cShadow.b + (cPewter.b - cShadow.b) * (pewterStep * 0.85);

        r = frameR + (r - frameR) * faceMask;
        g = frameG + (g - frameG) * faceMask;
        b = frameB + (b - frameB) * faceMask;

        if (goldTrim > 0.001) {
          const goldLuster = clamp01(0.42 + nSmooth * 0.58);
          const trimR = cBronze.r + (cGold.r - cBronze.r) * goldLuster;
          const trimG = cBronze.g + (cGold.g - cBronze.g) * goldLuster;
          const trimB = cBronze.b + (cGold.b - cBronze.b) * goldLuster;
          const gt = goldTrim * 0.92;
          r += (trimR - r) * gt;
          g += (trimG - g) * gt;
          b += (trimB - b) * gt;
        }

        const ig = innerGroove * 0.75;
        r += (cObsidian.r * 0.7 - r) * ig;
        g += (cObsidian.g * 0.7 - g) * ig;
        b += (cObsidian.b * 0.7 - b) * ig;

        r = cObsidian.r * 0.55 + (r - cObsidian.r * 0.55) * mortarMask;
        g = cObsidian.g * 0.55 + (g - cObsidian.g * 0.55) * mortarMask;
        b = cObsidian.b * 0.58 + (b - cObsidian.b * 0.58) * mortarMask;

        h = mix(0.05, mix(0.42 * pewterStep, h, faceMask), mortarMask) + goldTrim * 0.19 - innerGroove * 0.09;
        rgh = mix(0.86, mix(0.36, rgh, faceMask), mortarMask);
        rgh += (0.19 - rgh) * goldTrim;
      }

      albedo32[idx] = packRgb32(r, g, b);
      height[idx] = h < 0 ? 0 : h > 1 ? 1 : h;
      rough32[idx] = packGray32(rgh < 0.14 ? 0.14 : rgh > 0.92 ? 0.92 : rgh);
    }
  }

  return makePbrSet(
    createRgbaTexture(albedo, size, THREE.SRGBColorSpace, anisotropy, 'vitreum-obsidian-map'),
    heightToNormalTexture(height, size, 3.25, anisotropy, 'vitreum-obsidian-normal'),
    createRgbaTexture(roughRgba, size, THREE.NoColorSpace, anisotropy, 'vitreum-obsidian-roughness'),
    size,
  );
}

/**
 * 3. Glacial Faceted Ice (256x256):
 * Multi-scale Voronoi glacier crystal facets, internal frozen stress cracks,
 * sharp crystalline normal map, and glossy low-roughness ice polish.
 */
function buildGlacialIce(atlas: NoiseAtlas, anisotropy: number): PbrTextureSet {
  const size = 256;
  const count = size * size;
  const albedo = new Uint8ClampedArray(count * 4);
  const albedo32 = new Uint32Array(albedo.buffer);
  const roughRgba = new Uint8ClampedArray(count * 4);
  const rough32 = new Uint32Array(roughRgba.buffer);
  const height = new Float32Array(count);

  const cDeep = hexToRgb(PALETTE_HEX.glacierDeep);
  const cIce = hexToRgb(PALETTE_HEX.glacierGlass);
  const cCrystal = hexToRgb(PALETTE_HEX.crystalClear);
  const cFrost = hexToRgb(PALETTE_HEX.glacierFrostGlint);
  const invSize = 1.0 / size;

  const fbmSmooth = atlas.fbmSmooth;
  const fbmDetail = atlas.fbmDetail;
  const macB = atlas.macroCells.border;
  const macT = atlas.macroCells.tilt;
  const macI = atlas.macroCells.cellId;
  const micB = atlas.microCells.border;
  const micT = atlas.microCells.tilt;

  for (let y = 0; y < size; y++) {
    const v = y * invSize;
    const rowBase = y * size;
    const syRow = ((y >> 1) & ATLAS_MASK) << ATLAS_SHIFT;
    const dyRow = (y & ATLAS_MASK) << ATLAS_SHIFT;

    for (let x = 0; x < size; x++) {
      const u = x * invSize;
      const idx = rowBase + x;

      const nSmooth = fbmSmooth[syRow | ((x >> 1) & ATLAS_MASK)];
      const nDetail = fbmDetail[dyRow | (x & ATLAS_MASK)];

      const wu = (u + (nSmooth - 0.5) * 0.055 + 64.0) * ATLAS_SIZE;
      const wv = (v + (nDetail - 0.5) * 0.055 + 64.0) * ATLAS_SIZE;
      const x0 = wu | 0;
      const y0 = wv | 0;
      const fx = wu - x0;
      const fy = wv - y0;
      const ix0 = x0 & ATLAS_MASK;
      const iy0 = y0 & ATLAS_MASK;
      const ix1 = (ix0 + 1) & ATLAS_MASK;
      const iy1 = (iy0 + 1) & ATLAS_MASK;
      const r0 = iy0 << ATLAS_SHIFT;
      const r1 = iy1 << ATLAS_SHIFT;
      const i00 = r0 + ix0;
      const i10 = r0 + ix1;
      const i01 = r1 + ix0;
      const i11 = r1 + ix1;

      const macroBorder = (macB[i00] + (macB[i10] - macB[i00]) * fx) * (1 - fy) + (macB[i01] + (macB[i11] - macB[i01]) * fx) * fy;
      const macroTilt = (macT[i00] + (macT[i10] - macT[i00]) * fx) * (1 - fy) + (macT[i01] + (macT[i11] - macT[i01]) * fx) * fy;
      const macroId = macI[i00];

      const mIdx = (((iy0 + 52) & ATLAS_MASK) << ATLAS_SHIFT) | ((ix0 + 29) & ATLAS_MASK);
      const microBorder = micB[mIdx];
      const microTilt = micT[mIdx];

      const pc = macroBorder < 0.14 ? 1.0 - macroBorder / 0.14 : 0;
      const primaryCrack = pc * pc * pc;
      const sc = microBorder < 0.12 ? 1.0 - microBorder / 0.12 : 0;
      const subCrack = sc * sc * sc * (0.35 + 0.65 * nSmooth);
      const ffRaw = primaryCrack * 0.88 + subCrack * 0.68;
      const frostFeather = ffRaw > 1 ? 1 : ffRaw;

      const facetPlane = 0.36 + macroTilt * 0.34 + microTilt * 0.14 + (macroId - 0.5) * 0.08;
      const h = facetPlane - primaryCrack * 0.24 - subCrack * 0.12 + (nDetail - 0.5) * 0.025;

      const dmRaw = macroTilt * 0.58 + nSmooth * 0.42;
      const depthMix = dmRaw < 0 ? 0 : dmRaw > 1 ? 1 : dmRaw;
      let r = cDeep.r + (cIce.r - cDeep.r) * depthMix;
      let g = cDeep.g + (cIce.g - cDeep.g) * depthMix;
      let b = cDeep.b + (cIce.b - cDeep.b) * depthMix;

      const csRaw = (microTilt - 0.35) * 1.1;
      const crystalSheen = (csRaw < 0 ? 0 : csRaw > 1 ? 1 : csRaw) * 0.58;
      r += (cCrystal.r - r) * crystalSheen;
      g += (cCrystal.g - g) * crystalSheen;
      b += (cCrystal.b - b) * crystalSheen;

      r += (cFrost.r - r) * frostFeather;
      g += (cFrost.g - g) * frostFeather;
      b += (cFrost.b - b) * frostFeather;

      const rghRaw = 0.065 + (0.58 - crystalSheen) * 0.12 + frostFeather * 0.32 + nDetail * 0.03;
      const rgh = rghRaw < 0.05 ? 0.05 : rghRaw > 0.48 ? 0.48 : rghRaw;

      const ri = r <= 0 ? 0 : r >= 255 ? 255 : (r + 0.5) | 0;
      const gi = g <= 0 ? 0 : g >= 255 ? 255 : (g + 0.5) | 0;
      const biC = b <= 0 ? 0 : b >= 255 ? 255 : (b + 0.5) | 0;
      albedo32[idx] = 0xff000000 | (biC << 16) | (gi << 8) | ri;
      height[idx] = h < 0 ? 0 : h > 1 ? 1 : h;
      const rgByte = (rgh * 255.0 + 0.5) | 0;
      rough32[idx] = 0xff000000 | (rgByte * 0x010101);
    }
  }

  return makePbrSet(
    createRgbaTexture(albedo, size, THREE.SRGBColorSpace, anisotropy, 'vitreum-ice-map'),
    heightToNormalTexture(height, size, 3.25, anisotropy, 'vitreum-ice-normal'),
    createRgbaTexture(roughRgba, size, THREE.NoColorSpace, anisotropy, 'vitreum-ice-roughness'),
    size,
  );
}

let cachedBrassFiligree: Float32Array | null = null;
let cachedGoldFiligree: Float32Array | null = null;

/**
 * Precomputes a 128x128 seamless Art Nouveau arabesque / cathedral filigree medallion tile
 * using pure algebraic Chebyshev harmonics (zero `atan2` / `cos` calls!).
 */
function buildFiligreeMedallion128(variant: 'brass' | 'gold'): Float32Array {
  if (variant === 'brass' && cachedBrassFiligree) return cachedBrassFiligree;
  if (variant === 'gold' && cachedGoldFiligree) return cachedGoldFiligree;

  const tile = 128;
  const lut = new Float32Array(tile * tile);
  const invTile = 1.0 / tile;
  const isBrass = variant === 'brass';

  for (let y = 0; y < tile; y++) {
    const sv = (y + 0.5) * invTile - 0.5;
    const sv2 = sv * sv;
    const rowOff = y * tile;
    const ayRaw = Math.abs(sv * 2.0) + 1e-5;
    const ay = Math.sqrt(ayRaw * Math.sqrt(ayRaw));
    const cv = Math.abs(sv) - 0.5;
    const cv2 = cv * cv;

    for (let x = 0; x < tile; x++) {
      const su = (x + 0.5) * invTile - 0.5;
      const su2 = su * su;
      const r2 = su2 + sv2 + 1e-12;
      const r = Math.sqrt(r2);
      const invR2 = 1.0 / r2;

      // Chebyshev harmonics: cos(2t), sin(2t), cos(4t), cos(6t), sin(6t), cos(8t), cos(12t)
      const c2 = (su2 - sv2) * invR2;
      const c4 = 2.0 * c2 * c2 - 1.0;

      const axRaw = Math.abs(su * 2.0) + 1e-5;
      const ax = Math.sqrt(axRaw * Math.sqrt(axRaw));
      const ogiveDist = Math.abs(ax + ay - 0.94);
      const ogT = ogiveDist <= 0.016 ? 0 : ogiveDist >= 0.046 ? 1 : (ogiveDist - 0.016) * (1 / 0.030);
      const ogiveRibbon = 1.0 - ogT * ogT * (3 - 2 * ogT);

      const cu = Math.abs(su) - 0.5;
      const cr2 = cu * cu + cv2 + 1e-12;
      const cr = Math.sqrt(cr2);
      const cc2 = (cu * cu - cv2) / cr2;
      const cc4 = 2.0 * cc2 * cc2 - 1.0;
      const cornerDiff = Math.abs(cr - (0.145 + 0.032 * cc4));
      const crT = cornerDiff <= 0.012 ? 0 : cornerDiff >= 0.034 ? 1 : (cornerDiff - 0.012) * (1 / 0.022);
      const cornerRing = 1.0 - crT * crT * (3 - 2 * crT);

      let val: number;
      if (isBrass) {
        const s2 = (2.0 * su * sv) * invR2;
        const c2Sq = c2 * c2;
        const c6 = c2 * (4.0 * c2Sq - 3.0);
        const s6 = s2 * (3.0 - 4.0 * (1.0 - c2Sq));
        const c12 = 2.0 * c6 * c6 - 1.0;

        const spiralPhase = (r * (10.5 / TAU) * SIN_LUT_SIZE) | 0;
        const sinR = SIN_LUT[spiralPhase & SIN_LUT_MASK];
        const cosR = SIN_LUT[(spiralPhase + (SIN_LUT_SIZE >> 2)) & SIN_LUT_MASK];

        // cos(6t + 10.5r) = c6*cosR - s6*sinR ; cos(6t - 10.5r) = c6*cosR + s6*sinR
        const scrollA = 0.275 + 0.082 * (c6 * cosR - s6 * sinR);
        const scrollB = 0.255 + 0.072 * (c6 * cosR + s6 * sinR);

        const dA = Math.abs(r - scrollA);
        const tA = dA <= 0.011 ? 0 : dA >= 0.030 ? 1 : (dA - 0.011) * (1 / 0.019);
        const fadeA = r <= 0.36 ? 1 : r >= 0.46 ? 0 : (0.46 - r) * 10.0;
        const tendrilA = (1.0 - tA * tA * (3 - 2 * tA)) * (fadeA * fadeA * (3 - 2 * fadeA));

        const dB = Math.abs(r - scrollB);
        const tB = dB <= 0.009 ? 0 : dB >= 0.026 ? 1 : (dB - 0.009) * (1 / 0.017);
        const fadeB = r <= 0.34 ? 1 : r >= 0.44 ? 0 : (0.44 - r) * 10.0;
        const tendrilB = (1.0 - tB * tB * (3 - 2 * tB)) * (fadeB * fadeB * (3 - 2 * fadeB)) * 0.9;

        const dG = Math.abs(r - (0.115 + 0.014 * c12));
        const tG = dG <= 0.010 ? 0 : dG >= 0.026 ? 1 : (dG - 0.010) * (1 / 0.016);
        const innerGearRing = 1.0 - tG * tG * (3 - 2 * tG);

        const tS = r <= 0.025 ? 0 : r >= 0.048 ? 1 : (r - 0.025) * (1 / 0.023);
        const centerStud = 1.0 - tS * tS * (3 - 2 * tS);

        val = Math.max(ogiveRibbon * 0.88, cornerRing * 0.85, tendrilA, tendrilB, innerGearRing, centerStud);
      } else {
        const c8 = 2.0 * c4 * c4 - 1.0;
        const dL = Math.abs(r - (0.285 + 0.095 * c8 * c4));
        const tL = dL <= 0.012 ? 0 : dL >= 0.032 ? 1 : (dL - 0.012) * 50.0;
        const fadeL = r <= 0.38 ? 1 : r >= 0.47 ? 0 : (0.47 - r) * (1 / 0.09);
        const lilyRibbon = (1.0 - tL * tL * (3 - 2 * tL)) * (fadeL * fadeL * (3 - 2 * fadeL));

        const dO = Math.abs(r - (0.165 + 0.042 * c8));
        const tO = dO <= 0.010 ? 0 : dO >= 0.028 ? 1 : (dO - 0.010) * (1 / 0.018);
        const lotusRibbon = 1.0 - tO * tO * (3 - 2 * tO);

        let radialSpokes = 0.0;
        if (r > 0.07 && r < 0.18) {
          const spAng = 1.0 - Math.abs(c4);
          if (spAng < 0.94) {
            const tSp = spAng <= 0.68 ? 0 : (spAng - 0.68) * (1 / 0.26);
            const rIn = r >= 0.11 ? 1 : (r - 0.07) * 25.0;
            const rOut = r <= 0.15 ? 1 : (0.18 - r) * (1 / 0.03);
            radialSpokes = (1.0 - tSp * tSp * (3 - 2 * tSp)) * rIn * rOut * 0.72;
          }
        }

        const tJ = r <= 0.028 ? 0 : r >= 0.055 ? 1 : (r - 0.028) * (1 / 0.027);
        const crownJewel = 1.0 - tJ * tJ * (3 - 2 * tJ);
        val = Math.max(ogiveRibbon, cornerRing * 0.92, lilyRibbon, lotusRibbon, radialSpokes, crownJewel);
      }

      lut[rowOff + x] = val < 0 ? 0 : val > 1 ? 1 : val;
    }
  }

  if (isBrass) cachedBrassFiligree = lut;
  else cachedGoldFiligree = lut;
  return lut;
}

/**
 * Precomputes the shared 256x256 anisotropic brushed-metal grain & sheen field
 * once so both Venetian Brass and 24k Gold share zero redundant noise sampling.
 */
function buildBrushedGrainField(atlas: NoiseAtlas, size: number): { brush: Float32Array; sheen: Float32Array } {
  const count = size * size;
  const brush = new Float32Array(count);
  const sheen = new Float32Array(count);
  const invSize = 1.0 / size;
  const fbmDetail = atlas.fbmDetail;
  const fbmSmooth = atlas.fbmSmooth;

  for (let y = 0; y < size; y++) {
    const v = y * invSize;
    const rowBase = y * size;
    const coarseRow = ((y * 6) & ATLAS_MASK) << ATLAS_SHIFT;
    const fineRow = ((y * 16) & ATLAS_MASK) << ATLAS_SHIFT;
    const macroRow = ((y >> 1) & ATLAS_MASK) << ATLAS_SHIFT;

    for (let x = 0; x < size; x++) {
      const idx = rowBase + x;
      const brushCoarse = fbmDetail[coarseRow | ((x >> 3) & ATLAS_MASK)];
      const brushFine = fbmSmooth[fineRow | ((x >> 2) & ATLAS_MASK)];
      const nMacro = fbmSmooth[macroRow | ((x >> 1) & ATLAS_MASK)];
      const microScratch = 0.5 + 0.5 * fastSinTurns(v * 96.0 + brushCoarse * 1.8);
      const bVal = clamp01(brushCoarse * 0.52 + brushFine * 0.30 + microScratch * 0.18);
      brush[idx] = bVal;
      sheen[idx] = clamp01(bVal * 0.65 + nMacro * 0.35);
    }
  }

  return { brush, sheen };
}

/**
 * 4. Brushed Venetian Brass & 24k Gold (256x256 each):
 * Anisotropic directional brushed metal lines + embossed Art Nouveau filigree normal & metallic roughness.
 */
function buildPreciousMetal(
  grain: { brush: Float32Array; sheen: Float32Array },
  variant: 'brass' | 'gold',
  anisotropy: number,
): PbrTextureSet {
  const size = 256;
  const count = size * size;
  const albedo = new Uint8ClampedArray(count * 4);
  const albedo32 = new Uint32Array(albedo.buffer);
  const roughRgba = new Uint8ClampedArray(count * 4);
  const rough32 = new Uint32Array(roughRgba.buffer);
  const height = new Float32Array(count);
  const filigreeLut = buildFiligreeMedallion128(variant);

  const isGold = variant === 'gold';
  const cDark = isGold ? { r: 162, g: 118, b: 24 } : hexToRgb(PALETTE_HEX.urushiBronze);
  const cBase = isGold ? hexToRgb(PALETTE_HEX.kintsugiGold) : { r: 186, g: 142, b: 54 };
  const cBright = isGold ? hexToRgb(PALETTE_HEX.kintsugiHotSolder) : hexToRgb(PALETTE_HEX.kintsugiGold);
  const cCrest = isGold ? hexToRgb(PALETTE_HEX.kintsugiGlint) : { r: 242, g: 212, b: 124 };
  const patinaStrength = isGold ? 0.42 : 0.68;
  const crestGain = isGold ? 0.82 : 0.72;
  const brushAmp = isGold ? 0.055 : 0.08;
  const crestRough = isGold ? 0.09 : 0.17;
  const creviceRough = isGold ? 0.34 : 0.54;
  const brushArr = grain.brush;
  const sheenArr = grain.sheen;

  for (let y = 0; y < size; y++) {
    const rowBase = y * size;
    const filRow = (y & 127) << 7;

    for (let x = 0; x < size; x++) {
      const idx = rowBase + x;
      const brush = brushArr[idx];
      const baseSheen = sheenArr[idx];

      const filigree = filigreeLut[filRow + (x & 127)];

      let r = cBase.r * 0.90 + (cBright.r - cBase.r * 0.90) * baseSheen;
      let g = cBase.g * 0.90 + (cBright.g - cBase.g * 0.90) * baseSheen;
      let b = cBase.b * 0.90 + (cBright.b - cBase.b * 0.90) * baseSheen;

      const brushRelief = (brush - 0.5) * brushAmp;
      let h = 0.32 + brushRelief;
      let rgh = isGold ? 0.18 + (1.0 - brush) * 0.11 : 0.29 + (1.0 - brush) * 0.16;

      if (filigree > 0.02) {
        const crevice = smoothstep(0.02, 0.22, filigree) * (1.0 - smoothstep(0.22, 0.58, filigree));
        const cp = crevice * patinaStrength;
        r += (cDark.r - r) * cp;
        g += (cDark.g - g) * cp;
        b += (cDark.b - b) * cp;

        const crestMask = smoothstep(0.35, 0.92, filigree);
        const cg = crestMask * crestGain;
        r += (cCrest.r - r) * cg;
        g += (cCrest.g - g) * cg;
        b += (cCrest.b - b) * cg;

        h = 0.32 + brushRelief * (1.0 - crestMask * 0.65) + filigree * 0.46;
        rgh += (creviceRough - rgh) * (crevice * 0.75);
        rgh += (crestRough - rgh) * crestMask;
      }

      albedo32[idx] = packRgb32(r, g, b);
      height[idx] = h < 0 ? 0 : h > 1 ? 1 : h;
      rough32[idx] = packGray32(rgh < 0.07 ? 0.07 : rgh > 0.65 ? 0.65 : rgh);
    }
  }

  const prefix = `vitreum-${variant}`;
  return makePbrSet(
    createRgbaTexture(albedo, size, THREE.SRGBColorSpace, anisotropy, `${prefix}-map`),
    heightToNormalTexture(height, size, isGold ? 2.45 : 2.7, anisotropy, `${prefix}-normal`),
    createRgbaTexture(roughRgba, size, THREE.NoColorSpace, anisotropy, `${prefix}-roughness`),
    size,
  );
}

/**
 * 5. Hammered Murano Stained Glass Normal Map (256x256):
 * Mouth-blown Venetian cylinder-glass organic wave undulations, soft marver dimples,
 * and trapped spherical micro-bubbles for authentic optical light refraction.
 */
function buildMuranoGlassNormal(atlas: NoiseAtlas, anisotropy: number): THREE.Texture {
  const size = 256;
  const height = new Float32Array(size * size);
  const invSize = 1.0 / size;
  const fbmSmooth = atlas.fbmSmooth;
  const macRad = atlas.macroCells.radial;
  const micId = atlas.microCells.cellId;
  const micRad = atlas.microCells.radial;

  for (let y = 0; y < size; y++) {
    const v = y * invSize;
    const rowBase = y * size;
    const ay0 = (y >> 1) & ATLAS_MASK;
    const ayA = ay0 << ATLAS_SHIFT;
    const ayB = ((ay0 + 78) & ATLAS_MASK) << ATLAS_SHIFT;

    for (let x = 0; x < size; x++) {
      const u = x * invSize;
      const idx = rowBase + x;
      const ax0 = (x >> 1) & ATLAS_MASK;
      const aLookup = ayA | ax0;

      const nSmoothA = fbmSmooth[aLookup];
      const nSmoothB = fbmSmooth[ayB | ((ax0 + 47) & ATLAS_MASK)];

      const waveX = SIN_LUT[(((u * 2.0 + nSmoothA * 0.48) * SIN_LUT_SIZE) | 0) & SIN_LUT_MASK];
      const waveY = SIN_LUT[(((v * 3.0 + nSmoothB * 0.48 + 0.25) * SIN_LUT_SIZE) | 0) & SIN_LUT_MASK];
      const marverDimple = sampleAtlas(macRad, u + (nSmoothA - 0.5) * 0.04, v + (nSmoothB - 0.5) * 0.04);
      const bt = marverDimple >= 0.65 ? 1.0 : marverDimple / 0.65;
      const softBowl = bt * bt * (3.0 - 2.0 * bt);

      const bubbleId = micId[aLookup];
      let bubbleMeniscus = 0.0;
      if (bubbleId > 0.75) {
        const bubbleRadial = micRad[aLookup];
        const radius = 0.09 + (bubbleId - 0.75) * 0.32;
        if (bubbleRadial < radius) {
          const nr = bubbleRadial / radius;
          bubbleMeniscus = Math.sqrt(1.0 - nr * nr) * 0.19;
        }
      }

      const h = 0.5 + waveX * 0.11 + waveY * 0.11 + (nSmoothA - 0.5) * 0.20 + softBowl * 0.12 + bubbleMeniscus;
      height[idx] = h < 0 ? 0 : h > 1 ? 1 : h;
    }
  }

  return heightToNormalTexture(height, size, 1.55, anisotropy, 'vitreum-murano-glass-normal');
}

/**
 * 6. Cathedral Stained-Glass PMREM HDR Environment Map:
 * Builds a self-illuminated mini Venetian Gothic cathedral sanctuary with HDR-scaled colors:
 * - Warm golden sun rose windows (`#FFE4A0`)
 * - Cobalt blue side Gothic lancet arches (`#1E5FA8`)
 * - Ruby upper triforium & vault arches (`#B82234`)
 * - Emerald diagonal sanctuary accents (`#1F7A63`)
 * - Deep obsidian architectural shell & lead tracery (`#0B0F17`)
 */
function buildCathedralEnvMap(renderer: THREE.WebGLRenderer): THREE.WebGLCubeRenderTarget {
  const HEX_SUN_GOLD = '#FFE4A0';
  const HEX_COBALT_ARCH = '#1E5FA8';
  const HEX_RUBY_ARCH = '#B82234';
  const HEX_EMERALD_ACCENT = '#1F7A63';
  const HEX_OBSIDIAN_BASE = '#0B0F17';

  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color(HEX_OBSIDIAN_BASE);

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];

  const makeHdrBasic = (hex: string, intensity: number): THREE.MeshBasicMaterial => {
    const mat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(hex).multiplyScalar(intensity),
      toneMapped: false,
      side: THREE.FrontSide,
    });
    materials.push(mat);
    return mat;
  };

  const trackGeo = <T extends THREE.BufferGeometry>(geo: T): T => {
    geometries.push(geo);
    return geo;
  };

  const matLeadRib = makeHdrBasic(HEX_OBSIDIAN_BASE, 0.85);
  const matSunOuter = makeHdrBasic(HEX_SUN_GOLD, 4.4);
  const matSunCore = makeHdrBasic(HEX_SUN_GOLD, 7.2);
  const matCobalt = makeHdrBasic(HEX_COBALT_ARCH, 3.8);
  const matCobaltCrown = makeHdrBasic(HEX_COBALT_ARCH, 5.0);
  const matRuby = makeHdrBasic(HEX_RUBY_ARCH, 3.5);
  const matEmerald = makeHdrBasic(HEX_EMERALD_ACCENT, 3.2);

  // Helper to assemble a Gothic Rose Window with dark lead-came spokes & stone tracery ring
  const addRoseWindow = (pos: THREE.Vector3, lookTarget: THREE.Vector3, radius: number, coreScale: number): void => {
    const group = new THREE.Group();
    group.position.copy(pos);
    group.lookAt(lookTarget);

    const disc = new THREE.Mesh(trackGeo(new THREE.CircleGeometry(radius, 32)), matSunOuter);
    group.add(disc);

    const core = new THREE.Mesh(trackGeo(new THREE.CircleGeometry(radius * coreScale, 24)), matSunCore);
    core.position.z = 0.08;
    group.add(core);

    const traceryRing = new THREE.Mesh(
      trackGeo(new THREE.RingGeometry(radius * 0.56, radius * 0.63, 28)),
      matLeadRib,
    );
    traceryRing.position.z = 0.14;
    group.add(traceryRing);

    const spokeGeo = trackGeo(new THREE.PlaneGeometry(radius * 2.02, radius * 0.075));
    for (let i = 0; i < 6; i++) {
      const spoke = new THREE.Mesh(spokeGeo, matLeadRib);
      spoke.rotation.z = (i * Math.PI) / 6;
      spoke.position.z = 0.15;
      group.add(spoke);
    }

    envScene.add(group);
  };

  const origin = new THREE.Vector3(0, 0, 0);

  // Rear sanctuary backlight Golden Sun Window (-Z) + Front-upper Clerestory Sun Window (+Z/+Y)
  // so both front-facing orthographic 3D props and backlit rim facets reflect warm #FFE4A0 sunlight!
  addRoseWindow(new THREE.Vector3(0, 6.2, -20), origin, 6.4, 0.46);
  addRoseWindow(new THREE.Vector3(3.2, 8.2, 20), origin, 5.6, 0.42);

  // Helper for tall Gothic pointed lancet stained-glass arch panels with lead mullions
  const lancetBodyGeo = trackGeo(new THREE.PlaneGeometry(3.8, 10.5));
  const lancetCrownGeo = trackGeo(new THREE.CircleGeometry(1.9, 16, 0, Math.PI));
  const mullionHGeo = trackGeo(new THREE.PlaneGeometry(4.0, 0.28));
  const mullionVGeo = trackGeo(new THREE.PlaneGeometry(0.26, 12.2));

  const addLancetArch = (
    pos: THREE.Vector3,
    bodyMat: THREE.MeshBasicMaterial,
    crownMat: THREE.MeshBasicMaterial,
  ): void => {
    const group = new THREE.Group();
    group.position.copy(pos);
    group.lookAt(origin);

    const body = new THREE.Mesh(lancetBodyGeo, bodyMat);
    group.add(body);

    const crown = new THREE.Mesh(lancetCrownGeo, crownMat);
    crown.position.y = 5.25;
    group.add(crown);

    const vBar = new THREE.Mesh(mullionVGeo, matLeadRib);
    vBar.position.set(0, 0.8, 0.1);
    group.add(vBar);

    for (const yBar of [-2.4, 0.8, 4.0]) {
      const hBar = new THREE.Mesh(mullionHGeo, matLeadRib);
      hBar.position.set(0, yBar, 0.1);
      group.add(hBar);
    }

    envScene.add(group);
  };

  // Left & Right Nave Walls: Cobalt Blue Side Arches (#1E5FA8)
  for (const side of [-1, 1]) {
    for (const zOff of [-8.5, 0, 8.5]) {
      addLancetArch(new THREE.Vector3(side * 19.5, 2.2, zOff), matCobalt, matCobaltCrown);
    }
  }

  // Ruby Upper Cathedral Vault & Triforium Arches (#B82234)
  const rubyVaultGeo = trackGeo(new THREE.PlaneGeometry(11.5, 4.2));
  for (const zVault of [-10.5, 0, 10.5]) {
    const vaultPanel = new THREE.Mesh(rubyVaultGeo, matRuby);
    vaultPanel.position.set(0, 18.5, zVault);
    vaultPanel.lookAt(origin);
    envScene.add(vaultPanel);
  }
  for (const side of [-1, 1]) {
    const upperRubyArch = new THREE.Mesh(trackGeo(new THREE.CircleGeometry(3.2, 20)), matRuby);
    upperRubyArch.position.set(side * 9.5, 14.5, 11.0);
    upperRubyArch.lookAt(origin);
    envScene.add(upperRubyArch);
  }

  // Emerald Sanctuary Diagonal Accents (#1F7A63)
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      addLancetArch(new THREE.Vector3(sx * 14.5, 1.8, sz * 14.5), matEmerald, matEmerald);
    }
  }

  // Subtle stained-glass caustic bounce pools on the dark #0B0F17 obsidian sanctuary floor
  const matFloorGoldBounce = makeHdrBasic(HEX_SUN_GOLD, 0.42);
  const matFloorCobaltBounce = makeHdrBasic(HEX_COBALT_ARCH, 0.28);
  const matFloorEmeraldBounce = makeHdrBasic(HEX_EMERALD_ACCENT, 0.24);
  const poolGeo = trackGeo(new THREE.CircleGeometry(6.5, 20));

  const goldPool = new THREE.Mesh(poolGeo, matFloorGoldBounce);
  goldPool.position.set(0, -14.5, 2.0);
  goldPool.rotation.x = -Math.PI / 2;
  envScene.add(goldPool);

  for (const side of [-1, 1]) {
    const cobaltPool = new THREE.Mesh(poolGeo, matFloorCobaltBounce);
    cobaltPool.position.set(side * 9.5, -14.4, 0);
    cobaltPool.rotation.x = -Math.PI / 2;
    envScene.add(cobaltPool);
  }

  const emeraldPool = new THREE.Mesh(poolGeo, matFloorEmeraldBounce);
  emeraldPool.position.set(0, -14.3, -8.0);
  emeraldPool.rotation.x = -Math.PI / 2;
  envScene.add(emeraldPool);

  const pmremGenerator = new THREE.PMREMGenerator(renderer);
  const prevRenderTarget = renderer.getRenderTarget();
  const prevXrEnabled = renderer.xr.enabled;
  renderer.xr.enabled = false;

  try {
    return pmremGenerator.fromScene(envScene, 0, 0.1, 100, { size: 128 });
  } finally {
    renderer.xr.enabled = prevXrEnabled;
    renderer.setRenderTarget(prevRenderTarget);
    pmremGenerator.dispose();
    for (const geo of geometries) geo.dispose();
    for (const mat of materials) mat.dispose();
  }
}

/**
 * Generates (or returns the cached) complete procedural Venetian PBR texture pack
 * and real-time Cathedral Stained-Glass PMREM environment reflection map for `renderer`.
 */
export function createVitreumTextures(renderer: THREE.WebGLRenderer): VitreumTexturePack {
  const existing = rendererPackCache.get(renderer);
  if (existing && !existing.disposed) {
    return existing.pack;
  }

  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const maxAniso = typeof renderer?.capabilities?.getMaxAnisotropy === 'function'
    ? clamp(renderer.capabilities.getMaxAnisotropy(), 1, 8)
    : 4;

  const atlas = getNoiseAtlas();
  // Run 256x256 passes first so V8 Maglev/TurboFan compiles heightToNormalTexture & createRgbaTexture before 512x512 stone
  const glassNormal = buildMuranoGlassNormal(atlas, maxAniso);
  const ice = buildGlacialIce(atlas, maxAniso);
  const obsidian = buildChiseledObsidian(atlas, maxAniso);
  const metalGrain = buildBrushedGrainField(atlas, 256);
  const brass = buildPreciousMetal(metalGrain, 'brass', maxAniso);
  const gold = buildPreciousMetal(metalGrain, 'gold', maxAniso);
  const stone = buildTravertineStone(atlas, maxAniso);

  const pmremTarget = buildCathedralEnvMap(renderer);
  const envMap = pmremTarget.texture as unknown as THREE.Texture;
  envMap.name = 'vitreum-cathedral-pmrem-env';

  const generationTimeMs = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0;

  const entry = {
    disposed: false,
    pack: null as unknown as VitreumTexturePack,
  };

  const allSets: readonly PbrTextureSet[] = [stone, obsidian, ice, brass, gold];

  const pack: VitreumTexturePack = {
    stone,
    obsidian,
    ice,
    brass,
    gold,
    glassNormal,
    envMap,
    generationTimeMs,
    dispose(): void {
      if (entry.disposed) return;
      entry.disposed = true;
      rendererPackCache.delete(renderer);

      for (const set of allSets) {
        set.map.dispose();
        set.normalMap.dispose();
        set.roughnessMap.dispose();
      }
      glassNormal.dispose();
      pmremTarget.dispose();
    },
  };

  entry.pack = pack;
  rendererPackCache.set(renderer, entry);
  return pack;
}
