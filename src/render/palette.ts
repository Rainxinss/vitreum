import * as THREE from 'three';

/**
 * VITREUM Color Architecture & Visual Phase System
 * Aesthetic Lineage: 19th-Century Murano Glassworks x Alfons Mucha Art Nouveau x Japanese Kintsugi
 * Zero synthetic neon: all hues derive from mineral glass oxides, iron lead cames, parchment daylight, and 24k gold leaf.
 */

export type VisualPhase = 'greybox' | 'mechanics' | 'shaders' | 'final';

export const VISUAL_PHASES: readonly VisualPhase[] = [
  'greybox',
  'mechanics',
  'shaders',
  'final',
] as const;

export const PALETTE_HEX = {
  // 1. Cathedral Obsidian & Lead Came Frame
  cathedralObsidian: '#0D1018',
  leadCameFrame: '#1C212E',
  leadPewterBevel: '#2B313E',
  sanctuaryShadow: '#141822',

  // 2. Warm Ivory Parchment & Cathedral Daylight
  ivoryParchment: '#F6EFE2',
  cathedralDaylight: '#E8D8B8',
  sunbeamCrown: '#FFF7E8',
  agedVellum: '#C9B591',

  // 3. Molten Kintsugi Gold
  kintsugiGold: '#D4AF37',
  kintsugiGlint: '#FFE680',
  kintsugiHotSolder: '#F5B731',
  urushiBronze: '#7D5B14',
  incandescentGoldCore: '#FFF6CC',

  // 4. Cobalt Water Glass
  cobaltWater: '#1E5FA8',
  cobaltShimmer: '#59B8F5',
  cobaltFoam: '#DFF5FF',
  abyssalCobalt: '#103562',

  // 5. Ruby Lava & Sentinel Glass
  rubyLava: '#B82234',
  rubyEmber: '#FF5A36',
  rubyCore: '#FFD27D',
  rubyCrust: '#5C0E19',

  // 6. Amber Time-Trap Glass
  amberTime: '#C87A14',
  amberHoneyGlow: '#FFB830',
  amberDeepFossil: '#6E3805',
  amberHalo: '#FFE39E',

  // 7. Emerald & Crystal Prism Glass + Mineral Cauchy Dispersion
  emeraldPrism: '#1F7A63',
  crystalClear: '#DDF3FF',
  prismRose: '#D95B66',
  prismMarigold: '#E8AF3F',
  prismViridian: '#2F9C7E',
  prismCerulean: '#3E8ED0',
  prismAmethyst: '#7D62B8',

  // 8. Glacier Ice Glass
  glacierGlass: '#7EC8E3',
  glacierFrostGlint: '#EBF9FF',
  glacierDeep: '#3B7894',

  // Greybox Prototype Drafting Neutrals (Phase 01: M1_greybox)
  greyboxCanvas: '#1E2127',
  greyboxGrid: '#2C313A',
  greyboxSolid: '#757C88',
  greyboxShard: '#A5AEBC',
  greyboxWire: '#DCE1E8',
  greyboxWater: '#4B79A6',
  greyboxHazard: '#9E4B48',
  greyboxAmber: '#9E7B42',
} as const;

export type PaletteColorKey = keyof typeof PALETTE_HEX;

export const PALETTE_NUM = {
  cathedralObsidian: 0x0d1018,
  leadCameFrame: 0x1c212e,
  leadPewterBevel: 0x2b313e,
  sanctuaryShadow: 0x141822,

  ivoryParchment: 0xf6efe2,
  cathedralDaylight: 0xe8d8b8,
  sunbeamCrown: 0xfff7e8,
  agedVellum: 0xc9b591,

  kintsugiGold: 0xd4af37,
  kintsugiGlint: 0xffe680,
  kintsugiHotSolder: 0xf5b731,
  urushiBronze: 0x7d5b14,
  incandescentGoldCore: 0xfff6cc,

  cobaltWater: 0x1e5fa8,
  cobaltShimmer: 0x59b8f5,
  cobaltFoam: 0xdff5ff,
  abyssalCobalt: 0x103562,

  rubyLava: 0xb82234,
  rubyEmber: 0xff5a36,
  rubyCore: 0xffd27d,
  rubyCrust: 0x5c0e19,

  amberTime: 0xc87a14,
  amberHoneyGlow: 0xffb830,
  amberDeepFossil: 0x6e3805,
  amberHalo: 0xffe39e,

  emeraldPrism: 0x1f7a63,
  crystalClear: 0xddf3ff,
  prismRose: 0xd95b66,
  prismMarigold: 0xe8af3f,
  prismViridian: 0x2f9c7e,
  prismCerulean: 0x3e8ed0,
  prismAmethyst: 0x7d62b8,

  glacierGlass: 0x7ec8e3,
  glacierFrostGlint: 0xebf9ff,
  glacierDeep: 0x3b7894,

  greyboxCanvas: 0x1e2127,
  greyboxGrid: 0x2c313a,
  greyboxSolid: 0x757c88,
  greyboxShard: 0xa5aebc,
  greyboxWire: 0xdce1e8,
  greyboxWater: 0x4b79a6,
  greyboxHazard: 0x9e4b48,
  greyboxAmber: 0x9e7b42,
} as const;

/**
 * Pre-allocated Three.js Color swatches in working linear-sRGB color space.
 * Use `cloneColor(key)` when mutating a color instance in-place.
 */
export const PALETTE: Readonly<Record<PaletteColorKey, THREE.Color>> = {
  cathedralObsidian: new THREE.Color(PALETTE_HEX.cathedralObsidian),
  leadCameFrame: new THREE.Color(PALETTE_HEX.leadCameFrame),
  leadPewterBevel: new THREE.Color(PALETTE_HEX.leadPewterBevel),
  sanctuaryShadow: new THREE.Color(PALETTE_HEX.sanctuaryShadow),

  ivoryParchment: new THREE.Color(PALETTE_HEX.ivoryParchment),
  cathedralDaylight: new THREE.Color(PALETTE_HEX.cathedralDaylight),
  sunbeamCrown: new THREE.Color(PALETTE_HEX.sunbeamCrown),
  agedVellum: new THREE.Color(PALETTE_HEX.agedVellum),

  kintsugiGold: new THREE.Color(PALETTE_HEX.kintsugiGold),
  kintsugiGlint: new THREE.Color(PALETTE_HEX.kintsugiGlint),
  kintsugiHotSolder: new THREE.Color(PALETTE_HEX.kintsugiHotSolder),
  urushiBronze: new THREE.Color(PALETTE_HEX.urushiBronze),
  incandescentGoldCore: new THREE.Color(PALETTE_HEX.incandescentGoldCore),

  cobaltWater: new THREE.Color(PALETTE_HEX.cobaltWater),
  cobaltShimmer: new THREE.Color(PALETTE_HEX.cobaltShimmer),
  cobaltFoam: new THREE.Color(PALETTE_HEX.cobaltFoam),
  abyssalCobalt: new THREE.Color(PALETTE_HEX.abyssalCobalt),

  rubyLava: new THREE.Color(PALETTE_HEX.rubyLava),
  rubyEmber: new THREE.Color(PALETTE_HEX.rubyEmber),
  rubyCore: new THREE.Color(PALETTE_HEX.rubyCore),
  rubyCrust: new THREE.Color(PALETTE_HEX.rubyCrust),

  amberTime: new THREE.Color(PALETTE_HEX.amberTime),
  amberHoneyGlow: new THREE.Color(PALETTE_HEX.amberHoneyGlow),
  amberDeepFossil: new THREE.Color(PALETTE_HEX.amberDeepFossil),
  amberHalo: new THREE.Color(PALETTE_HEX.amberHalo),

  emeraldPrism: new THREE.Color(PALETTE_HEX.emeraldPrism),
  crystalClear: new THREE.Color(PALETTE_HEX.crystalClear),
  prismRose: new THREE.Color(PALETTE_HEX.prismRose),
  prismMarigold: new THREE.Color(PALETTE_HEX.prismMarigold),
  prismViridian: new THREE.Color(PALETTE_HEX.prismViridian),
  prismCerulean: new THREE.Color(PALETTE_HEX.prismCerulean),
  prismAmethyst: new THREE.Color(PALETTE_HEX.prismAmethyst),

  glacierGlass: new THREE.Color(PALETTE_HEX.glacierGlass),
  glacierFrostGlint: new THREE.Color(PALETTE_HEX.glacierFrostGlint),
  glacierDeep: new THREE.Color(PALETTE_HEX.glacierDeep),

  greyboxCanvas: new THREE.Color(PALETTE_HEX.greyboxCanvas),
  greyboxGrid: new THREE.Color(PALETTE_HEX.greyboxGrid),
  greyboxSolid: new THREE.Color(PALETTE_HEX.greyboxSolid),
  greyboxShard: new THREE.Color(PALETTE_HEX.greyboxShard),
  greyboxWire: new THREE.Color(PALETTE_HEX.greyboxWire),
  greyboxWater: new THREE.Color(PALETTE_HEX.greyboxWater),
  greyboxHazard: new THREE.Color(PALETTE_HEX.greyboxHazard),
  greyboxAmber: new THREE.Color(PALETTE_HEX.greyboxAmber),
};

/**
 * Semantic palette groups organized by physical material family in the Venetian workshop.
 */
export const VITREUM_SWATCHES = {
  obsidian: {
    base: PALETTE_HEX.cathedralObsidian,
    frame: PALETTE_HEX.leadCameFrame,
    bevel: PALETTE_HEX.leadPewterBevel,
    shadow: PALETTE_HEX.sanctuaryShadow,
    color: PALETTE.cathedralObsidian,
    frameColor: PALETTE.leadCameFrame,
  },
  daylight: {
    parchment: PALETTE_HEX.ivoryParchment,
    cathedral: PALETTE_HEX.cathedralDaylight,
    crown: PALETTE_HEX.sunbeamCrown,
    vellum: PALETTE_HEX.agedVellum,
    color: PALETTE.ivoryParchment,
    warmColor: PALETTE.cathedralDaylight,
  },
  kintsugi: {
    gold: PALETTE_HEX.kintsugiGold,
    glint: PALETTE_HEX.kintsugiGlint,
    solder: PALETTE_HEX.kintsugiHotSolder,
    bronze: PALETTE_HEX.urushiBronze,
    core: PALETTE_HEX.incandescentGoldCore,
    color: PALETTE.kintsugiGold,
    glintColor: PALETTE.kintsugiGlint,
    solderColor: PALETTE.kintsugiHotSolder,
  },
  water: {
    cobalt: PALETTE_HEX.cobaltWater,
    shimmer: PALETTE_HEX.cobaltShimmer,
    foam: PALETTE_HEX.cobaltFoam,
    deep: PALETTE_HEX.abyssalCobalt,
    color: PALETTE.cobaltWater,
    shimmerColor: PALETTE.cobaltShimmer,
    foamColor: PALETTE.cobaltFoam,
  },
  lava: {
    ruby: PALETTE_HEX.rubyLava,
    ember: PALETTE_HEX.rubyEmber,
    core: PALETTE_HEX.rubyCore,
    crust: PALETTE_HEX.rubyCrust,
    color: PALETTE.rubyLava,
    emberColor: PALETTE.rubyEmber,
    coreColor: PALETTE.rubyCore,
  },
  amber: {
    base: PALETTE_HEX.amberTime,
    honey: PALETTE_HEX.amberHoneyGlow,
    deep: PALETTE_HEX.amberDeepFossil,
    halo: PALETTE_HEX.amberHalo,
    color: PALETTE.amberTime,
    honeyColor: PALETTE.amberHoneyGlow,
    deepColor: PALETTE.amberDeepFossil,
  },
  prism: {
    emerald: PALETTE_HEX.emeraldPrism,
    crystal: PALETTE_HEX.crystalClear,
    dispersionHex: [
      PALETTE_HEX.prismRose,
      PALETTE_HEX.prismMarigold,
      PALETTE_HEX.prismViridian,
      PALETTE_HEX.prismCerulean,
      PALETTE_HEX.prismAmethyst,
    ] as const,
    dispersionColors: [
      PALETTE.prismRose,
      PALETTE.prismMarigold,
      PALETTE.prismViridian,
      PALETTE.prismCerulean,
      PALETTE.prismAmethyst,
    ] as const,
    emeraldColor: PALETTE.emeraldPrism,
    crystalColor: PALETTE.crystalClear,
  },
  glacier: {
    ice: PALETTE_HEX.glacierGlass,
    glint: PALETTE_HEX.glacierFrostGlint,
    deep: PALETTE_HEX.glacierDeep,
    color: PALETTE.glacierGlass,
    glintColor: PALETTE.glacierFrostGlint,
  },
} as const;

export type GlassPresetName =
  | 'ivory'
  | 'cobalt'
  | 'ruby'
  | 'amber'
  | 'emerald'
  | 'crystal'
  | 'glacier'
  | 'gold'
  | 'obsidian';

export interface GlassOpticalPreset {
  name: GlassPresetName;
  hex: string;
  highlightHex: string;
  deepHex: string;
  tint: THREE.Color;
  highlight: THREE.Color;
  deep: THREE.Color;
  ior: number;
  prismBoost: number;
  amberFactor: number;
  opacity: number;
}

export const GLASS_PRESETS: Readonly<Record<GlassPresetName, GlassOpticalPreset>> = {
  ivory: {
    name: 'ivory',
    hex: PALETTE_HEX.ivoryParchment,
    highlightHex: PALETTE_HEX.sunbeamCrown,
    deepHex: PALETTE_HEX.agedVellum,
    tint: PALETTE.ivoryParchment,
    highlight: PALETTE.sunbeamCrown,
    deep: PALETTE.agedVellum,
    ior: 1.51,
    prismBoost: 0.15,
    amberFactor: 0.0,
    opacity: 0.84,
  },
  cobalt: {
    name: 'cobalt',
    hex: PALETTE_HEX.cobaltWater,
    highlightHex: PALETTE_HEX.cobaltShimmer,
    deepHex: PALETTE_HEX.abyssalCobalt,
    tint: PALETTE.cobaltWater,
    highlight: PALETTE.cobaltShimmer,
    deep: PALETTE.abyssalCobalt,
    ior: 1.53,
    prismBoost: 0.2,
    amberFactor: 0.0,
    opacity: 0.88,
  },
  ruby: {
    name: 'ruby',
    hex: PALETTE_HEX.rubyLava,
    highlightHex: PALETTE_HEX.rubyEmber,
    deepHex: PALETTE_HEX.rubyCrust,
    tint: PALETTE.rubyLava,
    highlight: PALETTE.rubyEmber,
    deep: PALETTE.rubyCrust,
    ior: 1.55,
    prismBoost: 0.18,
    amberFactor: 0.0,
    opacity: 0.9,
  },
  amber: {
    name: 'amber',
    hex: PALETTE_HEX.amberTime,
    highlightHex: PALETTE_HEX.amberHoneyGlow,
    deepHex: PALETTE_HEX.amberDeepFossil,
    tint: PALETTE.amberTime,
    highlight: PALETTE.amberHoneyGlow,
    deep: PALETTE.amberDeepFossil,
    ior: 1.54,
    prismBoost: 0.12,
    amberFactor: 1.0,
    opacity: 0.9,
  },
  emerald: {
    name: 'emerald',
    hex: PALETTE_HEX.emeraldPrism,
    highlightHex: PALETTE_HEX.crystalClear,
    deepHex: PALETTE_HEX.cathedralObsidian,
    tint: PALETTE.emeraldPrism,
    highlight: PALETTE.crystalClear,
    deep: PALETTE.cathedralObsidian,
    ior: 1.57,
    prismBoost: 0.65,
    amberFactor: 0.0,
    opacity: 0.87,
  },
  crystal: {
    name: 'crystal',
    hex: PALETTE_HEX.crystalClear,
    highlightHex: PALETTE_HEX.sunbeamCrown,
    deepHex: PALETTE_HEX.glacierGlass,
    tint: PALETTE.crystalClear,
    highlight: PALETTE.sunbeamCrown,
    deep: PALETTE.glacierGlass,
    ior: 1.62,
    prismBoost: 1.0,
    amberFactor: 0.0,
    opacity: 0.78,
  },
  glacier: {
    name: 'glacier',
    hex: PALETTE_HEX.glacierGlass,
    highlightHex: PALETTE_HEX.glacierFrostGlint,
    deepHex: PALETTE_HEX.glacierDeep,
    tint: PALETTE.glacierGlass,
    highlight: PALETTE.glacierFrostGlint,
    deep: PALETTE.glacierDeep,
    ior: 1.49,
    prismBoost: 0.35,
    amberFactor: 0.0,
    opacity: 0.85,
  },
  gold: {
    name: 'gold',
    hex: PALETTE_HEX.kintsugiGold,
    highlightHex: PALETTE_HEX.kintsugiGlint,
    deepHex: PALETTE_HEX.urushiBronze,
    tint: PALETTE.kintsugiGold,
    highlight: PALETTE.kintsugiGlint,
    deep: PALETTE.urushiBronze,
    ior: 1.58,
    prismBoost: 0.3,
    amberFactor: 0.15,
    opacity: 0.93,
  },
  obsidian: {
    name: 'obsidian',
    hex: PALETTE_HEX.leadCameFrame,
    highlightHex: PALETTE_HEX.leadPewterBevel,
    deepHex: PALETTE_HEX.cathedralObsidian,
    tint: PALETTE.leadCameFrame,
    highlight: PALETTE.leadPewterBevel,
    deep: PALETTE.cathedralObsidian,
    ior: 1.5,
    prismBoost: 0.05,
    amberFactor: 0.0,
    opacity: 0.96,
  },
};

/**
 * Single-switch Visual Phase configuration driving the devlog transformation:
 * 'greybox' (M1) -> 'mechanics' (M2) -> 'shaders' (M3) -> 'final' (M4/M5)
 */
export interface VisualPhaseConfig {
  phase: VisualPhase;
  /** Numeric uniform index (`0 = greybox`, `1 = mechanics`, `2 = shaders`, `3 = final`). */
  uPhase: number;
  /** `1.0` = pure greybox prototype, `0.0` = full Venetian stained glass. */
  uGreybox: number;
  shaderComplexity: number;
  refractionScale: number;
  kintsugiGlowScale: number;
  godRaysIntensity: number;
  bloomStrength: number;
  bloomRadius: number;
  bloomThreshold: number;
  particlesEnabled: boolean;
  audioJuiceEnabled: boolean;
  hitStopMs: number;
  screenShakeScale: number;
  clearColorHex: string;
  labelTr: string;
}

export const VISUAL_PHASE_CONFIGS: Readonly<Record<VisualPhase, VisualPhaseConfig>> = {
  greybox: {
    phase: 'greybox',
    uPhase: 0.0,
    uGreybox: 1.0,
    shaderComplexity: 0.0,
    refractionScale: 0.0,
    kintsugiGlowScale: 0.0,
    godRaysIntensity: 0.0,
    bloomStrength: 0.0,
    bloomRadius: 0.0,
    bloomThreshold: 1.0,
    particlesEnabled: false,
    audioJuiceEnabled: false,
    hitStopMs: 0,
    screenShakeScale: 0.0,
    clearColorHex: PALETTE_HEX.greyboxCanvas,
    labelTr: 'ASAMA 01: HAM GRI KUTU PROTOTIPI',
  },
  mechanics: {
    phase: 'mechanics',
    uPhase: 1.0,
    uGreybox: 0.62,
    shaderComplexity: 0.25,
    refractionScale: 0.18,
    kintsugiGlowScale: 0.3,
    godRaysIntensity: 0.15,
    bloomStrength: 0.12,
    bloomRadius: 0.25,
    bloomThreshold: 0.92,
    particlesEnabled: true,
    audioJuiceEnabled: false,
    hitStopMs: 0,
    screenShakeScale: 0.0,
    clearColorHex: '#151821',
    labelTr: 'ASAMA 02: FIZIK VE 5 CEKIRDEK MEKANIK',
  },
  shaders: {
    phase: 'shaders',
    uPhase: 2.0,
    uGreybox: 0.0,
    shaderComplexity: 1.0,
    refractionScale: 1.0,
    kintsugiGlowScale: 1.0,
    godRaysIntensity: 0.85,
    bloomStrength: 0.52,
    bloomRadius: 0.42,
    bloomThreshold: 0.78,
    particlesEnabled: true,
    audioJuiceEnabled: false,
    hitStopMs: 0,
    screenShakeScale: 0.25,
    clearColorHex: PALETTE_HEX.cathedralObsidian,
    labelTr: 'ASAMA 03: VENEDIK VITRAY VE KINTSUGI GLSL',
  },
  final: {
    phase: 'final',
    uPhase: 3.0,
    uGreybox: 0.0,
    shaderComplexity: 1.0,
    refractionScale: 1.12,
    kintsugiGlowScale: 1.2,
    godRaysIntensity: 1.0,
    bloomStrength: 0.68,
    bloomRadius: 0.5,
    bloomThreshold: 0.72,
    particlesEnabled: true,
    audioJuiceEnabled: true,
    hitStopMs: 45,
    screenShakeScale: 1.0,
    clearColorHex: PALETTE_HEX.cathedralObsidian,
    labelTr: 'ASAMA 04-05: TAM SANAT, PROSEDUREL SES VE KATEDRAL MUHAFIZI',
  },
};

export function cloneColor(key: PaletteColorKey): THREE.Color {
  return PALETTE[key].clone();
}

export function resolveColor(
  input: THREE.ColorRepresentation | undefined,
  fallback: THREE.Color = PALETTE.cobaltWater,
): THREE.Color {
  if (input === undefined) {
    return fallback.clone();
  }
  if (input instanceof THREE.Color) {
    return input.clone();
  }
  return new THREE.Color(input);
}

/**
 * Evaluates a smooth continuous color along the Venetian mineral prism dispersion spectrum (`t` in `[0..1]`).
 */
export function samplePrismSpectrum(t: number, target = new THREE.Color()): THREE.Color {
  const stops = VITREUM_SWATCHES.prism.dispersionColors;
  const clamped = Math.max(0, Math.min(1, t));
  const scaled = clamped * (stops.length - 1);
  const idx = Math.min(stops.length - 2, Math.floor(scaled));
  const frac = scaled - idx;
  return target.copy(stops[idx]).lerp(stops[idx + 1], frac);
}

export function phaseToUniformValue(phase: VisualPhase | number): number {
  if (typeof phase === 'number') {
    return Math.max(0, Math.min(3, phase));
  }
  return VISUAL_PHASE_CONFIGS[phase].uPhase;
}

export function getVisualPhaseConfig(phase: VisualPhase = currentVisualPhase): VisualPhaseConfig {
  return VISUAL_PHASE_CONFIGS[phase];
}

type VisualPhaseListener = (config: VisualPhaseConfig) => void;

let currentVisualPhase: VisualPhase = 'final';
const phaseListeners = new Set<VisualPhaseListener>();

export function getVisualPhase(): VisualPhase {
  return currentVisualPhase;
}

export function setVisualPhase(phase: VisualPhase): VisualPhaseConfig {
  currentVisualPhase = phase;
  const config = VISUAL_PHASE_CONFIGS[phase];
  for (const listener of phaseListeners) {
    listener(config);
  }
  return config;
}

export function onVisualPhaseChange(listener: VisualPhaseListener): () => void {
  phaseListeners.add(listener);
  return () => {
    phaseListeners.delete(listener);
  };
}
