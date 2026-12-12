import * as THREE from 'three';
import {
  GLASS_PRESETS,
  type GlassPresetName,
  PALETTE,
  type VisualPhase,
  VISUAL_PHASE_CONFIGS,
  getVisualPhase,
  phaseToUniformValue,
  resolveColor,
} from './palette.ts';

/**
 * VITREUM Custom GLSL Shader Architecture
 * Venetian Blown Glass (Murano) x Alfons Mucha Art Nouveau Lead Tracery x Japanese Kintsugi Gold
 *
 * Compatible with Three.js WebGL1/WebGL2 ShaderMaterial pipelines:
 * - Relies on Three.js built-in precision/attribute/matrix prefixes (zero redeclaration conflicts).
 * - Uses analytic Beer-Lambert power-law glass transmission in linear-sRGB working space.
 * - Concludes every fragment shader with Three.js tonemapping + colorspace chunks.
 * - Supports Mesh, ExtrudeGeometry, ShapeGeometry, InstancedMesh, Line, and Points primitives.
 */

export type TypedShaderMaterial<U extends { [uniform: string]: THREE.IUniform }> =
  THREE.ShaderMaterial & {
    uniforms: U;
  };

export interface BaseShaderOptions {
  time?: number;
  resolution?: THREE.Vector2 | [number, number];
  phase?: VisualPhase | number;
  greybox?: number;
  opacity?: number;
  transparent?: boolean;
  depthWrite?: boolean;
  depthTest?: boolean;
  side?: THREE.Side;
  blending?: THREE.Blending;
}

export type BaseShaderUniforms = {
  [uniform: string]: THREE.IUniform;
  uTime: THREE.IUniform<number>;
  uResolution: THREE.IUniform<THREE.Vector2>;
  uPhase: THREE.IUniform<number>;
  uGreybox: THREE.IUniform<number>;
};

function resolveResolution(input?: THREE.Vector2 | [number, number]): THREE.Vector2 {
  if (!input) {
    if (typeof window !== 'undefined' && window.innerWidth > 0 && window.innerHeight > 0) {
      return new THREE.Vector2(window.innerWidth, window.innerHeight);
    }
    return new THREE.Vector2(1920, 1080);
  }
  if (input instanceof THREE.Vector2) {
    return input.clone();
  }
  return new THREE.Vector2(input[0], input[1]);
}

function resolvePhaseAndGreybox(options?: BaseShaderOptions): {
  uPhase: number;
  uGreybox: number;
} {
  const phaseInput = options?.phase ?? getVisualPhase();
  const uPhase = phaseToUniformValue(phaseInput);
  let defaultGreybox = 0.0;
  if (typeof phaseInput === 'string') {
    defaultGreybox = VISUAL_PHASE_CONFIGS[phaseInput].uGreybox;
  } else if (uPhase < 0.5) {
    defaultGreybox = 1.0;
  }
  const uGreybox = options?.greybox !== undefined ? options.greybox : defaultGreybox;
  return { uPhase, uGreybox };
}

// ---------------------------------------------------------------------------
// Shared Vertex & Fragment GLSL Chunks
// ---------------------------------------------------------------------------

const GLSL_STANDARD_VERTEX = /* glsl */ `
uniform float uTime;
uniform float uPointSize;

varying vec2 vUv;
varying vec3 vLocalPos;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec3 vViewDir;
varying vec3 vVertColor;

void main() {
  vUv = uv;
  vLocalPos = position;

  vec4 localPosition = vec4(position, 1.0);
  vec3 localNormal = normal;

  #ifdef USE_INSTANCING
    localPosition = instanceMatrix * localPosition;
    localNormal = mat3(instanceMatrix) * localNormal;
  #endif

  vec3 vertCol = vec3(1.0);
  #if defined(USE_COLOR_ALPHA)
    vertCol *= color.rgb;
  #elif defined(USE_COLOR)
    vertCol *= color;
  #endif
  #ifdef USE_INSTANCING_COLOR
    vertCol *= instanceColor;
  #endif
  vVertColor = vertCol;

  vec4 worldPosition = modelMatrix * localPosition;
  vWorldPos = worldPosition.xyz;

  vec3 rawWorldNormal = mat3(modelMatrix) * localNormal;
  float normalLen = length(rawWorldNormal);
  vWorldNormal = normalLen > 1e-5 ? (rawWorldNormal / normalLen) : vec3(0.0, 0.0, 1.0);

  vec3 orthoForward = vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]);
  float orthoLen = length(orthoForward);
  vec3 perspVec = cameraPosition - worldPosition.xyz;
  float perspLen = length(perspVec);

  vViewDir = isOrthographic
    ? (orthoLen > 1e-5 ? (orthoForward / orthoLen) : vec3(0.0, 0.0, 1.0))
    : (perspLen > 1e-5 ? (perspVec / perspLen) : vec3(0.0, 0.0, 1.0));

  vec4 mvPosition = viewMatrix * worldPosition;
  gl_Position = projectionMatrix * mvPosition;
  gl_PointSize = max(1.0, uPointSize * (300.0 / max(0.5, -mvPosition.z)));
}
`;

const GLSL_COMMON_MATH = /* glsl */ `
const float VTR_PI = 3.14159265359;
const float VTR_TAU = 6.28318530718;

mat2 vtrRot(float a) {
  float s = sin(a);
  float c = cos(a);
  return mat2(c, -s, s, c);
}

float vtrHash21(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

vec2 vtrHash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}

float vtrNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);

  float a = vtrHash21(i);
  float b = vtrHash21(i + vec2(1.0, 0.0));
  float c = vtrHash21(i + vec2(0.0, 1.0));
  float d = vtrHash21(i + vec2(1.0, 1.0));

  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float vtrFbm(vec2 p) {
  float sum = 0.0;
  float amp = 0.5;
  mat2 octRot = mat2(0.80, -0.60, 0.60, 0.80);
  for (int i = 0; i < 4; i++) {
    sum += amp * vtrNoise(p);
    p = octRot * p * 2.03 + vec2(17.1, 31.7);
    amp *= 0.5;
  }
  return sum;
}

/**
 * Exact equidistant cell-edge Voronoi (Quilez metric).
 * Returns vec3(centerDistance, borderDistance, cellHash).
 */
vec3 vtrVoronoi(vec2 x, float jitter) {
  vec2 n = floor(x);
  vec2 f = fract(x);

  vec2 mg = vec2(0.0);
  vec2 mr = vec2(0.0);
  float md = 8.0;
  float cellId = 0.0;

  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 g = vec2(float(i), float(j));
      vec2 o = mix(vec2(0.5), vtrHash22(n + g), jitter);
      vec2 r = g + o - f;
      float d = dot(r, r);
      if (d < md) {
        md = d;
        mr = r;
        mg = g;
        cellId = vtrHash21(n + g);
      }
    }
  }

  float edgeDist = 8.0;
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 g = mg + vec2(float(i), float(j));
      vec2 o = mix(vec2(0.5), vtrHash22(n + g), jitter);
      vec2 r = g + o - f;
      vec2 diff = r - mr;
      float diffLen = length(diff);
      if (diffLen > 1e-4) {
        edgeDist = min(edgeDist, dot(0.5 * (mr + r), diff / diffLen));
      }
    }
  }

  return vec3(sqrt(max(md, 0.0)), edgeDist, cellId);
}

/**
 * Mineral Cauchy prism dispersion in linear-sRGB working space.
 * Venetian carmine rose -> gilded marigold -> Murano viridian -> cerulean -> amethyst.
 */
vec3 vtrPrismSpectrum(float t) {
  vec3 a = vec3(0.64, 0.54, 0.58);
  vec3 b = vec3(0.35, 0.31, 0.33);
  vec3 c = vec3(1.0, 1.0, 1.0);
  vec3 d = vec3(0.00, 0.30, 0.60);
  vec3 srgb = clamp(a + b * cos(VTR_TAU * (c * t + d)), 0.0, 1.0);
  return pow(max(srgb, vec3(1e-5)), vec3(2.2));
}

float vtrGreyboxFactor(float greyUniform, float phaseUniform) {
  float phaseGrey = 1.0 - smoothstep(0.0, 1.15, phaseUniform);
  return clamp(max(greyUniform, phaseGrey), 0.0, 1.0);
}

float vtrShaderRichness(float greyUniform, float phaseUniform) {
  float phaseDetail = smoothstep(0.75, 1.95, phaseUniform);
  return clamp(phaseDetail * (1.0 - greyUniform), 0.0, 1.0);
}

float vtrFinalPolish(float greyUniform, float phaseUniform) {
  return clamp(smoothstep(2.0, 3.0, phaseUniform) * (1.0 - greyUniform), 0.0, 1.0);
}

float vtrAutoScale(vec3 worldPos) {
  float fw = length(fwidth(worldPos.xy));
  return fw > 0.22 ? 0.012 : 1.0;
}
`;

// ===========================================================================
// 1. BACKDROP SHADER: Art Nouveau Cathedral Stained-Glass Sanctuary
// ===========================================================================

export interface BackdropMaterialOptions extends BaseShaderOptions {
  sunPos?: THREE.Vector2 | [number, number];
  godRayIntensity?: number;
  vignetteStrength?: number;
  traceryOpacity?: number;
}

export type BackdropUniforms = BaseShaderUniforms & {
  uPointSize: THREE.IUniform<number>;
  uObsidianColor: THREE.IUniform<THREE.Color>;
  uLeadColor: THREE.IUniform<THREE.Color>;
  uPewterColor: THREE.IUniform<THREE.Color>;
  uIvoryColor: THREE.IUniform<THREE.Color>;
  uDaylightColor: THREE.IUniform<THREE.Color>;
  uGoldColor: THREE.IUniform<THREE.Color>;
  uCobaltColor: THREE.IUniform<THREE.Color>;
  uRubyColor: THREE.IUniform<THREE.Color>;
  uAmberColor: THREE.IUniform<THREE.Color>;
  uEmeraldColor: THREE.IUniform<THREE.Color>;
  uGreyCanvasColor: THREE.IUniform<THREE.Color>;
  uGreyGridColor: THREE.IUniform<THREE.Color>;
  uSunPos: THREE.IUniform<THREE.Vector2>;
  uGodRayIntensity: THREE.IUniform<number>;
  uVignetteStrength: THREE.IUniform<number>;
  uTraceryOpacity: THREE.IUniform<number>;
};

const BACKDROP_FRAGMENT = /* glsl */ `
uniform float uTime;
uniform vec2 uResolution;
uniform float uPhase;
uniform float uGreybox;

uniform vec3 uObsidianColor;
uniform vec3 uLeadColor;
uniform vec3 uPewterColor;
uniform vec3 uIvoryColor;
uniform vec3 uDaylightColor;
uniform vec3 uGoldColor;
uniform vec3 uCobaltColor;
uniform vec3 uRubyColor;
uniform vec3 uAmberColor;
uniform vec3 uEmeraldColor;
uniform vec3 uGreyCanvasColor;
uniform vec3 uGreyGridColor;

uniform vec2 uSunPos;
uniform float uGodRayIntensity;
uniform float uVignetteStrength;
uniform float uTraceryOpacity;

varying vec2 vUv;
varying vec3 vWorldPos;

${GLSL_COMMON_MATH}

void main() {
  float grey = vtrGreyboxFactor(uGreybox, uPhase);
  float richness = vtrShaderRichness(uGreybox, uPhase);
  float polish = vtrFinalPolish(uGreybox, uPhase);

  float aspect = max(uResolution.x, 1.0) / max(uResolution.y, 1.0);
  vec2 centered = (vUv - 0.5) * vec2(aspect, 1.0);
  vec2 sunUv = vec2((uSunPos.x - 0.5) * aspect, uSunPos.y - 0.5);

  // --- Greybox architectural drafting grid (Phase 01: M1_greybox) ---
  vec2 gridUv = centered * 12.0;
  vec2 minorDist = abs(fract(gridUv - 0.5) - 0.5);
  float minorLine = 1.0 - smoothstep(0.0, 0.045, min(minorDist.x, minorDist.y));
  vec2 majorDist = abs(fract(gridUv * 0.25 - 0.5) - 0.5);
  float majorLine = 1.0 - smoothstep(0.0, 0.02, min(majorDist.x, majorDist.y));
  vec3 greyBackdrop = mix(uGreyCanvasColor, uGreyGridColor, minorLine * 0.45 + majorLine * 0.75);
  greyBackdrop *= 1.0 - 0.22 * dot(centered, centered);

  // --- Art Nouveau Cathedral Lancet Arch & Rose Medallion Lead Tracery ---
  vec2 archP = vec2(abs(centered.x), centered.y + 0.14);
  float ogiveOuter = abs(length(vec2(archP.x + 0.44, max(archP.y + 0.02, 0.0))) - 1.24);
  float ogiveInner = abs(length(vec2(archP.x + 0.50, max(archP.y + 0.02, 0.0))) - 1.10);
  float archLead = min(ogiveOuter, ogiveInner);

  // Rose window medallion centered exactly at the sun focal origin
  vec2 roseVec = centered - sunUv;
  float roseR = length(roseVec);
  float roseAng = atan(roseVec.y, abs(roseVec.x) < 1e-5 ? 1e-5 : roseVec.x);

  float roseRings = min(abs(roseR - 0.16), min(abs(roseR - 0.35), abs(roseR - 0.54)));
  float petalFoil = abs(roseR - (0.25 + 0.052 * cos(roseAng * 8.0)));
  float roseSpokes = mix(
    1.0,
    abs(sin(roseAng * 6.0 + 0.14 * sin(roseR * 12.0))) * roseR,
    smoothstep(0.06, 0.12, roseR) * (1.0 - smoothstep(0.50, 0.56, roseR))
  );

  // Sinuous Alfons Mucha botanical whiplash lead mullions
  float whiplashA = abs(abs(centered.x) - (0.38 + 0.05 * sin(centered.y * 4.2 + 0.5)));
  float whiplashB = abs(abs(centered.x) - (0.72 - 0.045 * cos(centered.y * 3.1)));
  float curvedTransom = abs(centered.y + 0.24 - 0.06 * cos(centered.x * 2.8));

  // Background stained-glass Voronoi leaded panes
  vec3 mosaicVoro = vtrVoronoi(centered * 5.2 + vec2(0.0, 0.12 * sin(centered.x * 2.4)), 0.76);
  float mosaicCame = mosaicVoro.y;

  float structuralDist = min(
    min(archLead, min(roseRings, petalFoil)),
    min(min(whiplashA, whiplashB), min(roseSpokes, curvedTransom))
  );
  float structuralMask = 1.0 - smoothstep(0.004, 0.010, structuralDist);
  float subCameMask = (1.0 - smoothstep(0.006, 0.017, mosaicCame)) * 0.65;
  float totalCame = clamp(max(structuralMask, subCameMask) * uTraceryOpacity, 0.0, 1.0);

  // Subtle gilded-pewter graze where rose sunlight catches the iron lead cames
  float cameRim = (1.0 - smoothstep(0.009, 0.019, structuralDist)) * (1.0 - structuralMask);

  // --- Deep Jewel-Toned Sanctuary Panes (restrained luminance for foreground readability) ---
  float paneId = mosaicVoro.z;
  vec3 baseSanctuary = mix(uObsidianColor * 0.95, uCobaltColor * 0.22, smoothstep(0.08, 0.36, paneId));
  baseSanctuary = mix(
    baseSanctuary,
    uEmeraldColor * 0.24,
    smoothstep(0.36, 0.64, paneId) * (1.0 - smoothstep(0.64, 0.80, paneId))
  );
  baseSanctuary = mix(
    baseSanctuary,
    uRubyColor * 0.16,
    smoothstep(0.66, 0.82, paneId) * (1.0 - smoothstep(0.82, 0.92, paneId))
  );
  baseSanctuary = mix(baseSanctuary, uAmberColor * 0.24, smoothstep(0.84, 0.98, paneId));

  // Warm parchment-amber radiance inside the rose window crown
  float roseCrownGlow = exp(-roseR * 3.1);
  baseSanctuary = mix(baseSanctuary, mix(uAmberColor, uDaylightColor, 0.5) * 0.38, roseCrownGlow);

  // Procedural antique blown-glass sand & micro-bubbles (FBM)
  float sandFbm = vtrFbm(centered * 12.5);
  float fineGrain = vtrNoise(centered * 52.0);
  vec3 seedVoro = vtrVoronoi(centered * 28.0, 0.95);
  float seedBubbles = (1.0 - smoothstep(0.028, 0.055, seedVoro.x)) * step(0.87, seedVoro.z);

  vec3 glassSanctuary = baseSanctuary * (0.72 + 0.48 * sandFbm + 0.08 * fineGrain);
  glassSanctuary += uDaylightColor * seedBubbles * 0.06 * richness;

  // Apply dark cathedral obsidian & iron lead came tracery
  vec3 leadIron = mix(uObsidianColor * 0.65, uLeadColor * 0.85, 0.5 + 0.5 * sandFbm);
  glassSanctuary = mix(glassSanctuary, leadIron, totalCame * (0.65 + 0.30 * richness));
  glassSanctuary += mix(uPewterColor, uGoldColor, 0.38) * cameRim * (0.16 + 0.16 * roseCrownGlow) * richness;

  // --- Volumetric Cathedral God-Rays Streaming from the Rose Medallion ---
  float slowDrift = uTime * 0.07;
  float rayBandA = sin(roseAng * 12.0 + slowDrift) * 0.5 + 0.5;
  float rayBandB = sin(roseAng * 19.0 - slowDrift * 1.3 + 0.9) * 0.5 + 0.5;
  float rayNoise = vtrNoise(vec2(roseAng * 6.5, roseR * 1.2 - slowDrift * 0.6));

  float shaftMask = pow(max(rayBandA, 1e-4), 3.2) * 0.55
                  + pow(max(rayBandB, 1e-4), 5.0) * 0.28
                  + rayNoise * 0.22;
  // Downward sanctuary cone weighting so beams sweep diagonally across the cathedral nave
  float downwardSweep = smoothstep(0.32, -0.55, roseVec.y) * 0.65 + 0.35;
  float radialFalloff = exp(-roseR * 1.28) * downwardSweep;

  float dustFbm = vtrFbm(centered * 8.5 + vec2(slowDrift * 0.3, -slowDrift * 0.5));
  float godRays = shaftMask * radialFalloff * (0.72 + 0.48 * dustFbm) * uGodRayIntensity * (0.18 + 0.82 * richness + 0.22 * polish);

  vec3 sunbeamTint = mix(uDaylightColor, uIvoryColor, 0.42);
  sunbeamTint = mix(sunbeamTint, uGoldColor, 0.22);
  glassSanctuary += sunbeamTint * godRays * 0.34;

  // --- Warm Cathedral Obsidian Vignette ---
  float vigRadius = length(centered * vec2(0.74, 0.94));
  float vignette = 1.0 - smoothstep(0.36, 1.10, vigRadius) * uVignetteStrength;
  vec3 deepObsidian = uObsidianColor * 0.42;
  glassSanctuary = mix(deepObsidian, glassSanctuary, clamp(vignette, 0.0, 1.0));

  vec3 finalColor = mix(glassSanctuary, greyBackdrop, grey);

  gl_FragColor = vec4(max(finalColor, vec3(0.0)), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export function createBackdropMaterial(
  options: BackdropMaterialOptions = {},
): TypedShaderMaterial<BackdropUniforms> {
  const { uPhase, uGreybox } = resolvePhaseAndGreybox(options);
  const sunPos =
    options.sunPos instanceof THREE.Vector2
      ? options.sunPos.clone()
      : Array.isArray(options.sunPos)
        ? new THREE.Vector2(options.sunPos[0], options.sunPos[1])
        : new THREE.Vector2(0.5, 0.78);

  const uniforms: BackdropUniforms = {
    uTime: { value: options.time ?? 0.0 },
    uResolution: { value: resolveResolution(options.resolution) },
    uPhase: { value: uPhase },
    uGreybox: { value: uGreybox },
    uPointSize: { value: 1.0 },
    uObsidianColor: { value: PALETTE.cathedralObsidian.clone() },
    uLeadColor: { value: PALETTE.leadCameFrame.clone() },
    uPewterColor: { value: PALETTE.leadPewterBevel.clone() },
    uIvoryColor: { value: PALETTE.ivoryParchment.clone() },
    uDaylightColor: { value: PALETTE.cathedralDaylight.clone() },
    uGoldColor: { value: PALETTE.kintsugiGold.clone() },
    uCobaltColor: { value: PALETTE.cobaltWater.clone() },
    uRubyColor: { value: PALETTE.rubyLava.clone() },
    uAmberColor: { value: PALETTE.amberTime.clone() },
    uEmeraldColor: { value: PALETTE.emeraldPrism.clone() },
    uGreyCanvasColor: { value: PALETTE.greyboxCanvas.clone() },
    uGreyGridColor: { value: PALETTE.greyboxGrid.clone() },
    uSunPos: { value: sunPos },
    uGodRayIntensity: { value: options.godRayIntensity ?? 1.0 },
    uVignetteStrength: { value: options.vignetteStrength ?? 0.86 },
    uTraceryOpacity: { value: options.traceryOpacity ?? 0.92 },
  };

  return new THREE.ShaderMaterial({
    name: 'VitreumBackdropMaterial',
    uniforms,
    vertexShader: GLSL_STANDARD_VERTEX,
    fragmentShader: BACKDROP_FRAGMENT,
    transparent: options.transparent ?? false,
    depthWrite: options.depthWrite ?? false,
    depthTest: options.depthTest ?? true,
    side: options.side ?? THREE.DoubleSide,
  }) as TypedShaderMaterial<BackdropUniforms>;
}

// ===========================================================================
// 2. GLASS SHARD SHADER: Venetian Blown Glass + Bevel + Dispersion + Kintsugi
// ===========================================================================

export interface GlassShardMaterialOptions extends BaseShaderOptions {
  preset?: GlassPresetName;
  glassTint?: THREE.ColorRepresentation;
  tint?: THREE.ColorRepresentation;
  color?: THREE.ColorRepresentation;
  goldGlow?: number;
  amberFactor?: number;
  prismBoost?: number;
  crackAmount?: number;
  bevelWidth?: number;
  refraction?: number;
  ior?: number;
  lightDir?: THREE.Vector3 | [number, number, number];
}

export type GlassShardUniforms = BaseShaderUniforms & {
  uPointSize: THREE.IUniform<number>;
  uGlassTint: THREE.IUniform<THREE.Color>;
  uGoldGlow: THREE.IUniform<number>;
  uAmberFactor: THREE.IUniform<number>;
  uPrismBoost: THREE.IUniform<number>;
  uCrackAmount: THREE.IUniform<number>;
  uOpacity: THREE.IUniform<number>;
  uBevelWidth: THREE.IUniform<number>;
  uRefraction: THREE.IUniform<number>;
  uIor: THREE.IUniform<number>;
  uLightDir: THREE.IUniform<THREE.Vector3>;
  uGoldColor: THREE.IUniform<THREE.Color>;
  uGoldSolderColor: THREE.IUniform<THREE.Color>;
  uGoldGlintColor: THREE.IUniform<THREE.Color>;
  uBronzeColor: THREE.IUniform<THREE.Color>;
  uAmberColor: THREE.IUniform<THREE.Color>;
  uAmberHoneyColor: THREE.IUniform<THREE.Color>;
  uAmberDeepColor: THREE.IUniform<THREE.Color>;
  uDaylightColor: THREE.IUniform<THREE.Color>;
  uLeadColor: THREE.IUniform<THREE.Color>;
  uGreyShardColor: THREE.IUniform<THREE.Color>;
  uGreyWireColor: THREE.IUniform<THREE.Color>;
};

const GLASS_SHARD_FRAGMENT = /* glsl */ `
uniform float uTime;
uniform vec2 uResolution;
uniform float uPhase;
uniform float uGreybox;

uniform vec3 uGlassTint;
uniform float uGoldGlow;
uniform float uAmberFactor;
uniform float uPrismBoost;
uniform float uCrackAmount;
uniform float uOpacity;
uniform float uBevelWidth;
uniform float uRefraction;
uniform float uIor;
uniform vec3 uLightDir;

uniform vec3 uGoldColor;
uniform vec3 uGoldSolderColor;
uniform vec3 uGoldGlintColor;
uniform vec3 uBronzeColor;
uniform vec3 uAmberColor;
uniform vec3 uAmberHoneyColor;
uniform vec3 uAmberDeepColor;
uniform vec3 uDaylightColor;
uniform vec3 uLeadColor;
uniform vec3 uGreyShardColor;
uniform vec3 uGreyWireColor;

varying vec2 vUv;
varying vec3 vLocalPos;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec3 vViewDir;
varying vec3 vVertColor;

${GLSL_COMMON_MATH}

float vtrBacklightCaustic(vec2 p, float t) {
  vec2 flow = p * 1.9 + vec2(sin(p.y * 2.1 + t * 0.45), cos(p.x * 2.3 - t * 0.38)) * 0.28;
  float waveA = sin(flow.x * 3.8 + flow.y * 2.2 + t * 0.6) * 0.5 + 0.5;
  float waveB = cos(flow.y * 4.4 - flow.x * 2.7 - t * 0.48) * 0.5 + 0.5;
  float fbmVal = vtrFbm(flow * 1.35);
  return pow(max(waveA * waveB, 1e-4), 1.6) * 0.72 + fbmVal * 0.42;
}

void main() {
  float grey = vtrGreyboxFactor(uGreybox, uPhase);
  float richness = vtrShaderRichness(uGreybox, uPhase);
  float polish = vtrFinalPolish(uGreybox, uPhase);

  float coordScale = vtrAutoScale(vWorldPos);
  vec2 glassCoord = vLocalPos.xy * coordScale;
  vec2 worldCoord = vWorldPos.xy * coordScale;

  // Dilate internal fluid/time rate toward 0.08x when trapped in Amber stasis
  float amberClamp = clamp(uAmberFactor, 0.0, 1.0);
  float localTime = uTime * mix(1.0, 0.08, amberClamp);

  // --- Chiseled 3D Faceted Bevel & Murano Blown-Glass Surface Normal ---
  vec3 N = normalize(vWorldNormal);
  vec3 V = normalize(vViewDir);
  vec3 L = normalize(uLightDir);

  float unitUvValid = step(-0.002, vUv.x) * step(vUv.x, 1.002)
                    * step(-0.002, vUv.y) * step(vUv.y, 1.002);
  float bw = max(uBevelWidth, 0.008);
  float uvEdgeDist = min(min(vUv.x, 1.0 - vUv.x), min(vUv.y, 1.0 - vUv.y));
  float uvBevel = (1.0 - smoothstep(0.0, bw, uvEdgeDist)) * unitUvValid;

  // Directional 4-facet chamfer normal tilts outward on each bevel side
  vec2 bevelTilt = vec2(
    smoothstep(bw, 0.0, 1.0 - vUv.x) - smoothstep(bw, 0.0, vUv.x),
    smoothstep(bw, 0.0, 1.0 - vUv.y) - smoothstep(bw, 0.0, vUv.y)
  ) * unitUvValid;

  // Hand-rolled Murano blown-glass ripples & reamy striations (analytic gradient)
  vec2 ripplePos = glassCoord * 2.15;
  float eps = 0.04;
  float hCenter = vtrFbm(ripplePos + vec2(0.0, localTime * 0.035));
  float hDx = vtrFbm(ripplePos + vec2(eps, localTime * 0.035)) - hCenter;
  float hDy = vtrFbm(ripplePos + vec2(0.0, eps + localTime * 0.035)) - hCenter;
  vec2 muranoGrad = vec2(hDx, hDy) / eps;

  vec3 glassNormal = normalize(
    N + vec3(bevelTilt * 0.95 + muranoGrad * 0.20 * richness, 0.0)
  );

  float ndotv = clamp(abs(dot(glassNormal, V)), 0.0, 1.0);
  float fresnel = pow(max(1.0 - ndotv, 1e-4), 2.6);
  float bevelFactor = clamp(max(uvBevel, pow(max(1.0 - abs(dot(N, V)), 1e-4), 1.65)), 0.0, 1.0);

  // Directional chamfer lighting: sunlit top-left bevel vs deep jewel-shadowed bottom-right bevel
  float bevelSunCatch = clamp(dot(-bevelTilt, L.xy) * 1.35 + 0.35, 0.0, 1.6) * uvBevel;

  // --- Greybox Representation (Phase 01: M1_greybox) ---
  float greyEdge = smoothstep(0.55, 0.92, bevelFactor);
  float greyHatch = step(0.94, fract((glassCoord.x + glassCoord.y) * 2.5));
  vec3 greyBase = mix(uGreyShardColor, uGlassTint * 0.35 + uGreyShardColor * 0.72, 0.16);
  vec3 greyColor = mix(greyBase, uGreyWireColor, greyEdge * 0.85 + greyHatch * 0.08);
  greyColor *= 0.78 + 0.26 * clamp(dot(N, L), 0.0, 1.0);

  // --- Chromatic Aberration & Backlight Refraction ---
  float dispStrength = (0.055 + 0.14 * bevelFactor + 0.09 * clamp(uPrismBoost, 0.0, 2.0)) * uRefraction * richness;
  vec2 refractDir = glassNormal.xy + muranoGrad * 0.25;

  float backR = vtrBacklightCaustic(worldCoord + refractDir * dispStrength * (uIor - 0.38), localTime);
  float backG = vtrBacklightCaustic(worldCoord + refractDir * dispStrength * (uIor - 0.52), localTime);
  float backB = vtrBacklightCaustic(worldCoord + refractDir * dispStrength * (uIor - 0.66), localTime);
  vec3 refractedCaustic = vec3(backR, backG, backB);

  // Exact Beer-Lambert power-law transmittance: T(d) = baseTint^d preserves rich Murano jewel saturation
  vec3 baseTint = clamp(uGlassTint * vVertColor, vec3(0.004), vec3(0.995));
  float reamyStreak = vtrNoise(vec2(glassCoord.x * 5.5 + hCenter * 2.2, glassCoord.y * 1.4));
  float opticalDepth = mix(1.18, 0.62, bevelSunCatch * 0.65) * (0.82 + 0.38 * hCenter + 0.16 * reamyStreak);
  vec3 jewelTransmittance = pow(baseTint, vec3(opticalDepth));

  vec3 backlightRadiance = mix(vec3(0.62), uDaylightColor * 1.38, refractedCaustic);
  vec3 glassColor = jewelTransmittance * backlightRadiance;

  // Chromatic aberration edge fringe along the chiseled bevel
  vec3 chromaSplit = vec3(backR - backG, 0.0, backB - backG) * (0.55 + 0.75 * bevelFactor) * richness;
  glassColor += chromaSplit * mix(baseTint, uDaylightColor, 0.6) * 0.75;

  // --- Seed Air Bubbles (sparse antique Murano micro-bubbles with crescent highlights) ---
  vec3 bubbleCell = vtrVoronoi(glassCoord * 8.5 + muranoGrad * 0.22, 0.94);
  float bubbleR = 0.042 + 0.032 * bubbleCell.z;
  float bubbleRing = smoothstep(bubbleR, bubbleR * 0.62, bubbleCell.x)
                   * smoothstep(bubbleR * 0.25, bubbleR * 0.68, bubbleCell.x)
                   * step(0.84, bubbleCell.z);
  glassColor += mix(baseTint, uDaylightColor, 0.78) * bubbleRing * 0.45 * richness;

  // --- Amber Time-Trap Glass Transformation (uAmberFactor) ---
  if (amberClamp > 0.001) {
    vec2 ambCenter = unitUvValid > 0.5 ? (vUv - 0.5) * 2.0 : (fract(glassCoord * 0.35) - 0.5) * 2.0;
    float ambR = length(ambCenter);
    float ambAng = atan(ambCenter.y, abs(ambCenter.x) < 1e-5 ? 1e-5 : ambCenter.x);

    // Slowed viscous Baltic honey ripples + rotating Art Nouveau temporal astrolabe rings
    float honeyWave = sin(ambR * 13.0 - uTime * 0.52 + hCenter * 4.2) * 0.5 + 0.5;
    float ringA = (1.0 - smoothstep(0.0, 0.026, abs(ambR - 0.44)))
                * (0.45 + 0.55 * step(0.2, sin(ambAng * 16.0 + uTime * 0.24)));
    float ringB = (1.0 - smoothstep(0.0, 0.022, abs(ambR - 0.68)))
                * (0.5 + 0.5 * step(0.35, sin(ambAng * 28.0 - uTime * 0.18)));
    float radialHand = (1.0 - smoothstep(0.0, 0.018, abs(sin(ambAng * 3.0 - uTime * 0.11)) * ambR))
                     * smoothstep(0.12, 0.25, ambR) * (1.0 - smoothstep(0.62, 0.70, ambR));

    vec3 honeyBody = mix(uAmberDeepColor, uAmberColor, 0.28 + 0.68 * hCenter);
    honeyBody = mix(honeyBody, uAmberHoneyColor, honeyWave * 0.42 + bevelSunCatch * 0.28);
    honeyBody += mix(uAmberHoneyColor, uGoldGlintColor, 0.55) * (ringA * 0.65 + ringB * 0.72 + radialHand * 0.38);

    glassColor = mix(glassColor, honeyBody, amberClamp * (0.76 + 0.22 * richness));
  }

  // --- Crystal Prism Spectral Dispersion Boost (uPrismBoost) ---
  float prismAmt = clamp(uPrismBoost, 0.0, 2.0) * richness;
  if (prismAmt > 0.001) {
    float dispersionPhase = fract(
      dot(glassNormal.xy, vec2(1.5, -1.2)) * 1.4
      + (backR - backB) * 2.0
      + bevelFactor * 0.85
      + localTime * 0.06
    );
    vec3 rainbow = vtrPrismSpectrum(dispersionPhase);
    float prismMask = clamp(bevelSunCatch * 0.75 + bevelFactor * 0.45 + fresnel * 0.8 + abs(backR - backB) * 1.5, 0.0, 1.0);
    glassColor += rainbow * prismMask * prismAmt * (0.48 + 0.22 * polish);
  }

  // --- Organic Branched Voronoi Fragility Fracture Veins (uCrackAmount) ---
  float crackAmt = clamp(uCrackAmount, 0.0, 1.0);
  float crackVeinMask = 0.0;
  if (crackAmt > 0.001) {
    // Stress-field localization so fractures branch organically from stress epicenters instead of uniform wire mesh
    float stressZone = vtrFbm(glassCoord * 1.45 + vec2(4.2, 8.7));
    float stressReach = smoothstep(1.05 - crackAmt * 1.15, 1.25 - crackAmt * 0.85, stressZone + bevelFactor * 0.35);

    vec2 stressWarp = vec2(
      vtrFbm(glassCoord * 3.8),
      vtrFbm(glassCoord * 3.8 + vec2(19.3, 7.1))
    ) * 0.26;
    vec3 primaryVoro = vtrVoronoi(glassCoord * 2.5 + stressWarp, 0.94);
    vec3 branchVoro = vtrVoronoi(glassCoord * 5.8 - stressWarp * 1.3, 0.92);

    float taper = stressReach * (0.55 + 0.45 * primaryVoro.z);
    float primaryWidth = mix(0.003, 0.028, crackAmt) * taper;
    float branchWidth = mix(0.0, 0.016, smoothstep(0.28, 1.0, crackAmt)) * stressReach;

    float primaryCrack = (1.0 - smoothstep(primaryWidth * 0.18, max(primaryWidth, 0.0008), primaryVoro.y)) * step(0.08, taper);
    float branchCrack = (1.0 - smoothstep(branchWidth * 0.18, max(branchWidth, 0.0008), branchVoro.y))
                      * step(0.45, primaryVoro.z) * stressReach;

    crackVeinMask = clamp(max(primaryCrack, branchCrack * 0.78), 0.0, 1.0);

    // Dark refractive edge relief next to bright internal crystal fracture flash
    float crackRelief = (1.0 - smoothstep(primaryWidth, primaryWidth * 2.8 + 0.004, primaryVoro.y)) * stressReach;
    glassColor *= 1.0 - crackRelief * 0.42 * crackAmt;
    vec3 fractureGlint = mix(baseTint * 1.5 + vec3(0.25), uDaylightColor, 0.72);
    glassColor = mix(glassColor, fractureGlint, crackVeinMask * (0.72 + 0.22 * richness));
  }

  // --- Chiseled Bevel Specular Highlight & Dark Iron Lead Came Border ---
  vec3 H = normalize(L + V);
  float spec = pow(max(dot(glassNormal, H), 1e-4), 46.0);
  glassColor += mix(uDaylightColor, vec3(1.0), 0.55) * (spec * 0.85 + bevelSunCatch * 0.24 + fresnel * 0.26) * richness;

  float outerLeadMask = smoothstep(0.76, 0.98, bevelFactor);
  glassColor = mix(glassColor, uLeadColor * 0.85, outerLeadMask * 0.62 * richness);

  // --- Molten Kintsugi Gold Seam & Solder Glow (uGoldGlow: 1.0 -> 0.35) ---
  float goldAmt = max(uGoldGlow, 0.0) * mix(0.35, 1.0, richness);
  if (goldAmt > 0.001) {
    float goldWave = vtrFbm(glassCoord * 5.2 - vec2(uTime * 0.55, uTime * 0.38));
    // Crisp metallic Kintsugi rim bead along outer seam + flowing molten gold inside fracture veins
    float rimBead = smoothstep(0.62, 0.90, bevelFactor);
    float innerBeadSpine = smoothstep(0.84, 0.99, bevelFactor);
    float goldMask = clamp(max(rimBead * (0.65 + 0.35 * goldWave), crackVeinMask * 1.15), 0.0, 1.0);

    vec3 metallicGold = mix(uBronzeColor, uGoldColor, smoothstep(0.15, 0.65, goldMask));
    metallicGold = mix(metallicGold, uGoldSolderColor, goldWave * 0.65);
    float hotSpine = clamp(innerBeadSpine * 0.75 + crackVeinMask * 0.65, 0.0, 1.0)
                   * (0.6 + 0.4 * sin(uTime * 4.8 + goldWave * VTR_TAU));
    metallicGold = mix(metallicGold, uGoldGlintColor, hotSpine);

    glassColor = mix(glassColor, metallicGold, clamp(goldMask * min(goldAmt, 1.0) * 0.92, 0.0, 0.95));
    glassColor += metallicGold * goldMask * goldAmt * (0.42 + 0.32 * polish);
  }

  // Phase 02 ('mechanics') clean readable intermediate tint
  float mechanicsFlat = (1.0 - richness) * (1.0 - grey);
  if (mechanicsFlat > 0.001) {
    vec3 cleanMech = mix(pow(baseTint, vec3(0.85)), uDaylightColor, bevelFactor * 0.22);
    glassColor = mix(glassColor, cleanMech, mechanicsFlat * 0.68);
  }

  vec3 finalColor = mix(glassColor, greyColor, grey);
  float finalAlpha = mix(
    clamp(uOpacity + bevelFactor * 0.08 + clamp(uGoldGlow, 0.0, 1.0) * 0.06 + crackVeinMask * 0.08, 0.0, 1.0),
    0.96,
    grey
  );

  gl_FragColor = vec4(max(finalColor, vec3(0.0)), finalAlpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export function createGlassShardMaterial(
  options: GlassShardMaterialOptions = {},
): TypedShaderMaterial<GlassShardUniforms> {
  const { uPhase, uGreybox } = resolvePhaseAndGreybox(options);
  const preset = options.preset ? GLASS_PRESETS[options.preset] : undefined;

  const rawTint = options.glassTint ?? options.tint ?? options.color;
  const resolvedTint =
    rawTint !== undefined
      ? resolveColor(rawTint, PALETTE.cobaltWater)
      : preset
        ? preset.tint.clone()
        : PALETTE.cobaltWater.clone();

  const lightDir =
    options.lightDir instanceof THREE.Vector3
      ? options.lightDir.clone().normalize()
      : Array.isArray(options.lightDir)
        ? new THREE.Vector3(options.lightDir[0], options.lightDir[1], options.lightDir[2]).normalize()
        : new THREE.Vector3(-0.42, 0.78, 0.46).normalize();

  const uniforms: GlassShardUniforms = {
    uTime: { value: options.time ?? 0.0 },
    uResolution: { value: resolveResolution(options.resolution) },
    uPhase: { value: uPhase },
    uGreybox: { value: uGreybox },
    uPointSize: { value: 8.0 },
    uGlassTint: { value: resolvedTint },
    uGoldGlow: { value: options.goldGlow ?? 0.0 },
    uAmberFactor: { value: options.amberFactor ?? preset?.amberFactor ?? 0.0 },
    uPrismBoost: { value: options.prismBoost ?? preset?.prismBoost ?? 0.18 },
    uCrackAmount: { value: options.crackAmount ?? 0.0 },
    uOpacity: { value: options.opacity ?? preset?.opacity ?? 0.88 },
    uBevelWidth: { value: options.bevelWidth ?? 0.075 },
    uRefraction: { value: options.refraction ?? 1.0 },
    uIor: { value: options.ior ?? preset?.ior ?? 1.53 },
    uLightDir: { value: lightDir },
    uGoldColor: { value: PALETTE.kintsugiGold.clone() },
    uGoldSolderColor: { value: PALETTE.kintsugiHotSolder.clone() },
    uGoldGlintColor: { value: PALETTE.kintsugiGlint.clone() },
    uBronzeColor: { value: PALETTE.urushiBronze.clone() },
    uAmberColor: { value: PALETTE.amberTime.clone() },
    uAmberHoneyColor: { value: PALETTE.amberHoneyGlow.clone() },
    uAmberDeepColor: { value: PALETTE.amberDeepFossil.clone() },
    uDaylightColor: { value: PALETTE.ivoryParchment.clone() },
    uLeadColor: { value: PALETTE.leadCameFrame.clone() },
    uGreyShardColor: { value: PALETTE.greyboxShard.clone() },
    uGreyWireColor: { value: PALETTE.greyboxWire.clone() },
  };

  return new THREE.ShaderMaterial({
    name: 'VitreumGlassShardMaterial',
    uniforms,
    vertexShader: GLSL_STANDARD_VERTEX,
    fragmentShader: GLASS_SHARD_FRAGMENT,
    transparent: options.transparent ?? true,
    depthWrite: options.depthWrite ?? true,
    depthTest: options.depthTest ?? true,
    side: options.side ?? THREE.DoubleSide,
    blending: options.blending ?? THREE.NormalBlending,
  }) as TypedShaderMaterial<GlassShardUniforms>;
}

// ===========================================================================
// 3. KINTSUGI SEAM SHADER: Breathing Molten 24k Liquid Gold Ribbon / Line
// ===========================================================================

export interface KintsugiSeamMaterialOptions extends BaseShaderOptions {
  goldColor?: THREE.ColorRepresentation;
  solderColor?: THREE.ColorRepresentation;
  glintColor?: THREE.ColorRepresentation;
  intensity?: number;
  flowSpeed?: number;
  pulseSpeed?: number;
}

export type KintsugiSeamUniforms = BaseShaderUniforms & {
  uPointSize: THREE.IUniform<number>;
  uGoldColor: THREE.IUniform<THREE.Color>;
  uSolderColor: THREE.IUniform<THREE.Color>;
  uGlintColor: THREE.IUniform<THREE.Color>;
  uBronzeColor: THREE.IUniform<THREE.Color>;
  uCoreColor: THREE.IUniform<THREE.Color>;
  uGreyWireColor: THREE.IUniform<THREE.Color>;
  uIntensity: THREE.IUniform<number>;
  uFlowSpeed: THREE.IUniform<number>;
  uPulseSpeed: THREE.IUniform<number>;
  uOpacity: THREE.IUniform<number>;
};

const KINTSUGI_SEAM_FRAGMENT = /* glsl */ `
uniform float uTime;
uniform vec2 uResolution;
uniform float uPhase;
uniform float uGreybox;

uniform vec3 uGoldColor;
uniform vec3 uSolderColor;
uniform vec3 uGlintColor;
uniform vec3 uBronzeColor;
uniform vec3 uCoreColor;
uniform vec3 uGreyWireColor;

uniform float uIntensity;
uniform float uFlowSpeed;
uniform float uPulseSpeed;
uniform float uOpacity;

varying vec2 vUv;
varying vec3 vLocalPos;
varying vec3 vWorldPos;
varying vec3 vVertColor;

${GLSL_COMMON_MATH}

void main() {
  float grey = vtrGreyboxFactor(uGreybox, uPhase);
  float richness = vtrShaderRichness(uGreybox, uPhase);
  float polish = vtrFinalPolish(uGreybox, uPhase);

  float coordScale = vtrAutoScale(vWorldPos);
  float alongCoord = vUv.x * 7.0 + (vWorldPos.x + vWorldPos.y) * coordScale * 1.45;

  // Across-ribbon 3D convex cylindrical meniscus (gracefully stays solid if vUv.y == 0 on THREE.Line)
  float hasRibbonWidth = step(0.002, vUv.y) * step(vUv.y, 0.998);
  float signedCross = mix(0.0, (vUv.y - 0.5) * 2.0, hasRibbonWidth);
  float radialCross = abs(signedCross);

  // Hand-brushed urushi lacquer & molten gold bead thickness modulation
  float beadNoise = vtrFbm(vec2(alongCoord * 1.5 - uTime * uFlowSpeed * 0.5, uTime * 0.22));
  float dynamicEdge = 0.72 + 0.26 * beadNoise;
  float ribbonAlpha = 1.0 - smoothstep(dynamicEdge * 0.62, dynamicEdge, radialCross);

  // Greybox clean drafting cut line
  float dash = step(0.28, fract(alongCoord * 1.6 - uTime * 0.8));
  vec3 greyLine = uGreyWireColor * (0.8 + 0.2 * dash);

  // 3D cylindrical normal across the molten gold bead for authentic metallic specular reflection
  float normY = clamp(signedCross / max(dynamicEdge, 0.1), -1.0, 1.0);
  float normZ = sqrt(max(1.0 - normY * normY, 0.0));
  float metalRipple = (vtrNoise(vec2(alongCoord * 6.5 - uTime * uFlowSpeed * 2.8, signedCross * 3.0)) - 0.5) * 0.35;
  vec3 beadNormal = normalize(vec3(metalRipple, normY * 0.85, normZ));
  vec3 lightVec = normalize(vec3(-0.3, 0.55, 0.78));
  float metalSpec = pow(max(dot(beadNormal, lightVec), 1e-4), 18.0);

  float flowPulse = sin(alongCoord * 3.4 - uTime * uFlowSpeed * 2.6 + beadNoise * 5.0) * 0.5 + 0.5;
  float breath = 0.86 + 0.14 * sin(uTime * uPulseSpeed * 2.5 + alongCoord * 0.8);

  // Deep burnished urushi-bronze base -> 24k Venetian gold -> hot orange-gold solder -> bright specular ridge
  vec3 goldBody = mix(uBronzeColor * 0.65, uGoldColor, smoothstep(0.95, 0.28, radialCross));
  goldBody = mix(goldBody, uSolderColor, flowPulse * 0.58 * normZ);
  goldBody += uGlintColor * metalSpec * (0.95 + 0.35 * flowPulse);

  // Kinpun (24k gold-dust flecks sparkling along the flowing molten vein)
  float sparkleField = vtrNoise(vec2(alongCoord * 20.0 - uTime * uFlowSpeed * 3.6, signedCross * 7.5));
  float kinpunSparkle = smoothstep(0.83, 0.97, sparkleField) * normZ;
  goldBody += uCoreColor * kinpunSparkle * (1.35 + 0.5 * polish);

  goldBody *= breath * uIntensity * vVertColor * (0.88 + 0.40 * richness + 0.18 * polish);

  vec3 finalColor = mix(goldBody, greyLine, grey);
  float finalAlpha = clamp(mix(ribbonAlpha, 1.0 - smoothstep(0.68, 0.96, radialCross), grey) * uOpacity, 0.0, 1.0);

  gl_FragColor = vec4(max(finalColor, vec3(0.0)), finalAlpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export function createKintsugiSeamMaterial(
  options: KintsugiSeamMaterialOptions = {},
): TypedShaderMaterial<KintsugiSeamUniforms> {
  const { uPhase, uGreybox } = resolvePhaseAndGreybox(options);

  const uniforms: KintsugiSeamUniforms = {
    uTime: { value: options.time ?? 0.0 },
    uResolution: { value: resolveResolution(options.resolution) },
    uPhase: { value: uPhase },
    uGreybox: { value: uGreybox },
    uPointSize: { value: 6.0 },
    uGoldColor: { value: resolveColor(options.goldColor, PALETTE.kintsugiGold) },
    uSolderColor: { value: resolveColor(options.solderColor, PALETTE.kintsugiHotSolder) },
    uGlintColor: { value: resolveColor(options.glintColor, PALETTE.kintsugiGlint) },
    uBronzeColor: { value: PALETTE.urushiBronze.clone() },
    uCoreColor: { value: PALETTE.incandescentGoldCore.clone() },
    uGreyWireColor: { value: PALETTE.greyboxWire.clone() },
    uIntensity: { value: options.intensity ?? 1.2 },
    uFlowSpeed: { value: options.flowSpeed ?? 1.4 },
    uPulseSpeed: { value: options.pulseSpeed ?? 1.0 },
    uOpacity: { value: options.opacity ?? 1.0 },
  };

  return new THREE.ShaderMaterial({
    name: 'VitreumKintsugiSeamMaterial',
    uniforms,
    vertexShader: GLSL_STANDARD_VERTEX,
    fragmentShader: KINTSUGI_SEAM_FRAGMENT,
    transparent: options.transparent ?? true,
    depthWrite: options.depthWrite ?? false,
    depthTest: options.depthTest ?? true,
    side: options.side ?? THREE.DoubleSide,
    blending: options.blending ?? THREE.NormalBlending,
  }) as TypedShaderMaterial<KintsugiSeamUniforms>;
}

// ===========================================================================
// 4. WATER STREAM SHADER: Flowing Art Nouveau Cobalt-Turquoise Liquid Glass
// ===========================================================================

export interface WaterStreamMaterialOptions extends BaseShaderOptions {
  deepColor?: THREE.ColorRepresentation;
  shimmerColor?: THREE.ColorRepresentation;
  foamColor?: THREE.ColorRepresentation;
  flowDir?: THREE.Vector2 | [number, number];
  flowSpeed?: number;
  foamAmount?: number;
  amberFactor?: number;
  points?: boolean;
  pointSize?: number;
}

export type WaterStreamUniforms = BaseShaderUniforms & {
  uPointSize: THREE.IUniform<number>;
  uIsPoints: THREE.IUniform<number>;
  uDeepColor: THREE.IUniform<THREE.Color>;
  uAbyssColor: THREE.IUniform<THREE.Color>;
  uShimmerColor: THREE.IUniform<THREE.Color>;
  uFoamColor: THREE.IUniform<THREE.Color>;
  uGoldGlintColor: THREE.IUniform<THREE.Color>;
  uGreyWaterColor: THREE.IUniform<THREE.Color>;
  uFlowDir: THREE.IUniform<THREE.Vector2>;
  uFlowSpeed: THREE.IUniform<number>;
  uFoamAmount: THREE.IUniform<number>;
  uAmberFactor: THREE.IUniform<number>;
  uOpacity: THREE.IUniform<number>;
};

const WATER_STREAM_FRAGMENT = /* glsl */ `
uniform float uTime;
uniform vec2 uResolution;
uniform float uPhase;
uniform float uGreybox;

uniform float uIsPoints;
uniform vec3 uDeepColor;
uniform vec3 uAbyssColor;
uniform vec3 uShimmerColor;
uniform vec3 uFoamColor;
uniform vec3 uGoldGlintColor;
uniform vec3 uGreyWaterColor;

uniform vec2 uFlowDir;
uniform float uFlowSpeed;
uniform float uFoamAmount;
uniform float uAmberFactor;
uniform float uOpacity;

varying vec2 vUv;
varying vec3 vLocalPos;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec3 vViewDir;
varying vec3 vVertColor;

${GLSL_COMMON_MATH}

void main() {
  float grey = vtrGreyboxFactor(uGreybox, uPhase);
  float richness = vtrShaderRichness(uGreybox, uPhase);
  float polish = vtrFinalPolish(uGreybox, uPhase);

  // Support both Mesh/InstancedMesh streams/droplets and THREE.Points particle clouds
  vec2 localUv = uIsPoints > 0.5 ? vec2(gl_PointCoord.x, 1.0 - gl_PointCoord.y) : vUv;
  float pointMask = 1.0;
  float dropletLens = 0.0;
  if (uIsPoints > 0.5) {
    vec2 ptDelta = localUv - 0.5;
    float ptR = length(ptDelta) * 2.0;
    if (ptR > 1.0) discard;
    pointMask = 1.0 - smoothstep(0.70, 1.0, ptR);
    dropletLens = 1.0 - ptR * ptR;
  }

  float coordScale = vtrAutoScale(vWorldPos);
  vec2 flowDir = length(uFlowDir) > 1e-4 ? normalize(uFlowDir) : vec2(0.0, -1.0);
  vec2 perpDir = vec2(-flowDir.y, flowDir.x);
  float waterTime = uTime * uFlowSpeed * mix(1.0, 0.08, clamp(uAmberFactor, 0.0, 1.0));

  // Project coordinates into anisotropic stream space (elongated silky Art Nouveau currents)
  vec2 worldP = vWorldPos.xy * coordScale;
  float sAlong = dot(worldP, flowDir);
  float sAcross = dot(worldP, perpDir);

  float sinuousMeander = sin(sAlong * 2.4 - waterTime * 1.9) * 0.16
                       + cos(sAlong * 4.1 - waterTime * 2.7) * 0.07;
  vec2 currentA = vec2(sAlong * 1.15 - waterTime * 1.55, (sAcross + sinuousMeander) * 3.6);
  vec2 currentB = vec2(sAlong * 1.85 - waterTime * 2.35 + 4.3, (sAcross - sinuousMeander * 0.8) * 5.2);

  // Silky domain-warped FBM liquid currents + smooth focused caustic light cusps
  float fbmA = vtrFbm(currentA);
  float fbmB = vtrFbm(currentB + vec2(fbmA * 0.85, -fbmA * 0.65));
  float liquidRibbon = sin((sAcross + sinuousMeander + fbmB * 0.32) * 14.0) * 0.5 + 0.5;

  // Soft optical caustic interference (smooth lens cusps, zero stiff polygon grid)
  vec3 softVoro = vtrVoronoi(vec2(sAlong * 1.8 - waterTime * 1.8, (sAcross + fbmA * 0.25) * 2.6), 0.92);
  float smoothCaustic = pow(max(1.0 - softVoro.x * 0.82, 1e-4), 3.4);

  float crossRibbon = step(0.002, localUv.y) * step(localUv.y, 0.998) * (abs(localUv.y - 0.5) * 2.0);
  float bankFoam = smoothstep(0.58, 0.94, crossRibbon) * (0.5 + 0.5 * fbmB);

  // Deep Murano cobalt -> turquoise refraction shimmer -> curved Art Nouveau seafoam filaments
  vec3 waterBody = mix(uAbyssColor, uDeepColor, 0.30 + 0.70 * fbmA);
  float turquoiseShift = clamp(fbmB * 0.72 + smoothCaustic * 0.65 + dropletLens * 0.45, 0.0, 1.0);
  waterBody = mix(waterBody, uShimmerColor, turquoiseShift);

  float filamentCrest = pow(max(liquidRibbon * fbmB, 1e-4), 2.6) * 1.35;
  float foamMask = clamp((filamentCrest + smoothCaustic * 0.45 + bankFoam * 0.75) * uFoamAmount, 0.0, 1.0);
  waterBody = mix(waterBody, uFoamColor, foamMask * (0.42 + 0.55 * richness));

  // Specular sunlit water glints & slight chromatic turquoise dispersion
  float glintNoise = vtrNoise(currentB * 3.8);
  float sunGlint = smoothstep(0.84, 0.97, glintNoise) * (0.5 + 0.5 * liquidRibbon);
  waterBody += mix(uFoamColor, uGoldGlintColor, 0.22) * sunGlint * (0.9 + 0.35 * polish) * richness;
  waterBody *= vVertColor;

  // Greybox functional prototype blue stream
  float flowChevron = step(0.62, fract(sAlong * 2.2 - waterTime * 0.85));
  vec3 greyWater = mix(uGreyWaterColor, uGreyWaterColor * 1.32, flowChevron * 0.35);

  vec3 finalColor = mix(waterBody, greyWater, grey);
  float softStreamBank = 1.0 - smoothstep(0.82, 1.0, crossRibbon) * 0.55;
  float finalAlpha = clamp((uOpacity + foamMask * 0.10) * pointMask * softStreamBank, 0.0, 1.0);

  gl_FragColor = vec4(max(finalColor, vec3(0.0)), finalAlpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export function createWaterStreamMaterial(
  options: WaterStreamMaterialOptions = {},
): TypedShaderMaterial<WaterStreamUniforms> {
  const { uPhase, uGreybox } = resolvePhaseAndGreybox(options);
  const flowDir =
    options.flowDir instanceof THREE.Vector2
      ? options.flowDir.clone()
      : Array.isArray(options.flowDir)
        ? new THREE.Vector2(options.flowDir[0], options.flowDir[1])
        : new THREE.Vector2(0.0, -1.0);

  const uniforms: WaterStreamUniforms = {
    uTime: { value: options.time ?? 0.0 },
    uResolution: { value: resolveResolution(options.resolution) },
    uPhase: { value: uPhase },
    uGreybox: { value: uGreybox },
    uPointSize: { value: options.pointSize ?? 14.0 },
    uIsPoints: { value: options.points ? 1.0 : 0.0 },
    uDeepColor: { value: resolveColor(options.deepColor, PALETTE.cobaltWater) },
    uAbyssColor: { value: PALETTE.abyssalCobalt.clone() },
    uShimmerColor: { value: resolveColor(options.shimmerColor, PALETTE.cobaltShimmer) },
    uFoamColor: { value: resolveColor(options.foamColor, PALETTE.cobaltFoam) },
    uGoldGlintColor: { value: PALETTE.kintsugiGlint.clone() },
    uGreyWaterColor: { value: PALETTE.greyboxWater.clone() },
    uFlowDir: { value: flowDir },
    uFlowSpeed: { value: options.flowSpeed ?? 1.75 },
    uFoamAmount: { value: options.foamAmount ?? 0.75 },
    uAmberFactor: { value: options.amberFactor ?? 0.0 },
    uOpacity: { value: options.opacity ?? 0.86 },
  };

  return new THREE.ShaderMaterial({
    name: 'VitreumWaterStreamMaterial',
    uniforms,
    vertexShader: GLSL_STANDARD_VERTEX,
    fragmentShader: WATER_STREAM_FRAGMENT,
    transparent: options.transparent ?? true,
    depthWrite: options.depthWrite ?? false,
    depthTest: options.depthTest ?? true,
    side: options.side ?? THREE.DoubleSide,
    blending: options.blending ?? THREE.NormalBlending,
  }) as TypedShaderMaterial<WaterStreamUniforms>;
}

// ===========================================================================
// 5. LAVA HAZARD SHADER: Venetian Ruby-Ember Churning Magma & Sentinel Glass
// ===========================================================================

export interface LavaHazardMaterialOptions extends BaseShaderOptions {
  rubyColor?: THREE.ColorRepresentation;
  emberColor?: THREE.ColorRepresentation;
  coreColor?: THREE.ColorRepresentation;
  boilSpeed?: number;
  heatIntensity?: number;
  amberFactor?: number;
}

export type LavaHazardUniforms = BaseShaderUniforms & {
  uPointSize: THREE.IUniform<number>;
  uRubyColor: THREE.IUniform<THREE.Color>;
  uEmberColor: THREE.IUniform<THREE.Color>;
  uCoreColor: THREE.IUniform<THREE.Color>;
  uCrustColor: THREE.IUniform<THREE.Color>;
  uLeadColor: THREE.IUniform<THREE.Color>;
  uGreyHazardColor: THREE.IUniform<THREE.Color>;
  uBoilSpeed: THREE.IUniform<number>;
  uHeatIntensity: THREE.IUniform<number>;
  uAmberFactor: THREE.IUniform<number>;
  uOpacity: THREE.IUniform<number>;
};

const LAVA_HAZARD_FRAGMENT = /* glsl */ `
uniform float uTime;
uniform vec2 uResolution;
uniform float uPhase;
uniform float uGreybox;

uniform vec3 uRubyColor;
uniform vec3 uEmberColor;
uniform vec3 uCoreColor;
uniform vec3 uCrustColor;
uniform vec3 uLeadColor;
uniform vec3 uGreyHazardColor;

uniform float uBoilSpeed;
uniform float uHeatIntensity;
uniform float uAmberFactor;
uniform float uOpacity;

varying vec2 vUv;
varying vec3 vLocalPos;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec3 vViewDir;
varying vec3 vVertColor;

${GLSL_COMMON_MATH}

void main() {
  float grey = vtrGreyboxFactor(uGreybox, uPhase);
  float richness = vtrShaderRichness(uGreybox, uPhase);
  float polish = vtrFinalPolish(uGreybox, uPhase);

  float coordScale = vtrAutoScale(vWorldPos);
  float magmaTime = uTime * uBoilSpeed * mix(1.0, 0.08, clamp(uAmberFactor, 0.0, 1.0));
  vec2 p = vWorldPos.xy * coordScale * 2.1;

  // Domain-warped FBM magma convection beneath Venetian ruby glass
  vec2 warpA = vec2(
    vtrFbm(p + vec2(magmaTime * 0.20, -magmaTime * 0.15)),
    vtrFbm(p + vec2(-magmaTime * 0.17, magmaTime * 0.22) + vec2(5.2, 1.3))
  );
  vec2 warpedP = p + (warpA - 0.5) * 1.45;
  float magmaField = vtrFbm(warpedP * 1.55 - vec2(0.0, magmaTime * 0.26));

  // Slow-bubbling Voronoi magma crust plates & incandescent fissures
  vec3 crustCells = vtrVoronoi(warpedP * 1.75, 0.9);
  float fissure = 1.0 - smoothstep(0.012, 0.14, crustCells.y);
  float bubblePulse = sin(magmaTime * 2.2 + crustCells.z * VTR_TAU) * 0.5 + 0.5;
  float hotPocket = (1.0 - smoothstep(0.05, 0.25, crustCells.x)) * pow(max(bubblePulse, 1e-4), 2.2) * 0.6;

  float heat = clamp(fissure * 0.85 + magmaField * 0.52 + hotPocket, 0.0, 1.3) * uHeatIntensity;

  vec3 lavaGlass = mix(uCrustColor, uRubyColor, smoothstep(0.16, 0.60, heat));
  lavaGlass = mix(lavaGlass, uEmberColor, smoothstep(0.54, 0.92, heat));
  lavaGlass = mix(lavaGlass, uCoreColor, smoothstep(0.84, 1.18, heat) * (0.72 + 0.28 * polish));

  // Vitray beveled ruby sheen & dark iron lead came rim
  float unitUv = step(-0.002, vUv.x) * step(vUv.x, 1.002) * step(-0.002, vUv.y) * step(vUv.y, 1.002);
  float edgeDist = min(min(vUv.x, 1.0 - vUv.x), min(vUv.y, 1.0 - vUv.y));
  float bevel = (1.0 - smoothstep(0.0, 0.075, edgeDist)) * unitUv;
  float fresnel = pow(max(1.0 - abs(dot(normalize(vWorldNormal), normalize(vViewDir))), 1e-4), 2.5);

  lavaGlass += uEmberColor * (fresnel * 0.35 + bevel * 0.24) * richness;
  lavaGlass = mix(lavaGlass, uLeadColor * 0.85, smoothstep(0.78, 0.98, bevel) * 0.68 * richness);
  lavaGlass *= vVertColor;

  // Greybox readable hazard striping
  float hazardStripe = step(0.5, fract((p.x + p.y) * 1.8));
  vec3 greyHazard = mix(uGreyHazardColor * 0.72, uGreyHazardColor * 1.15, hazardStripe * 0.5);

  vec3 finalColor = mix(lavaGlass, greyHazard, grey);
  gl_FragColor = vec4(max(finalColor, vec3(0.0)), clamp(uOpacity, 0.0, 1.0));
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export function createLavaHazardMaterial(
  options: LavaHazardMaterialOptions = {},
): TypedShaderMaterial<LavaHazardUniforms> {
  const { uPhase, uGreybox } = resolvePhaseAndGreybox(options);

  const uniforms: LavaHazardUniforms = {
    uTime: { value: options.time ?? 0.0 },
    uResolution: { value: resolveResolution(options.resolution) },
    uPhase: { value: uPhase },
    uGreybox: { value: uGreybox },
    uPointSize: { value: 10.0 },
    uRubyColor: { value: resolveColor(options.rubyColor, PALETTE.rubyLava) },
    uEmberColor: { value: resolveColor(options.emberColor, PALETTE.rubyEmber) },
    uCoreColor: { value: resolveColor(options.coreColor, PALETTE.rubyCore) },
    uCrustColor: { value: PALETTE.rubyCrust.clone() },
    uLeadColor: { value: PALETTE.leadCameFrame.clone() },
    uGreyHazardColor: { value: PALETTE.greyboxHazard.clone() },
    uBoilSpeed: { value: options.boilSpeed ?? 0.85 },
    uHeatIntensity: { value: options.heatIntensity ?? 1.05 },
    uAmberFactor: { value: options.amberFactor ?? 0.0 },
    uOpacity: { value: options.opacity ?? 0.95 },
  };

  return new THREE.ShaderMaterial({
    name: 'VitreumLavaHazardMaterial',
    uniforms,
    vertexShader: GLSL_STANDARD_VERTEX,
    fragmentShader: LAVA_HAZARD_FRAGMENT,
    transparent: options.transparent ?? (options.opacity !== undefined && options.opacity < 1.0),
    depthWrite: options.depthWrite ?? true,
    depthTest: options.depthTest ?? true,
    side: options.side ?? THREE.DoubleSide,
    blending: options.blending ?? THREE.NormalBlending,
  }) as TypedShaderMaterial<LavaHazardUniforms>;
}

// ===========================================================================
// 6. SOLAR BEAM SHADER: Focused Golden Prism Laser + Dispersion + Dust Motes
// ===========================================================================

export interface SolarBeamMaterialOptions extends BaseShaderOptions {
  coreColor?: THREE.ColorRepresentation;
  goldColor?: THREE.ColorRepresentation;
  intensity?: number;
  prismDispersion?: number;
  dustDensity?: number;
}

export type SolarBeamUniforms = BaseShaderUniforms & {
  uPointSize: THREE.IUniform<number>;
  uCoreColor: THREE.IUniform<THREE.Color>;
  uGoldColor: THREE.IUniform<THREE.Color>;
  uGlintColor: THREE.IUniform<THREE.Color>;
  uGreyWireColor: THREE.IUniform<THREE.Color>;
  uIntensity: THREE.IUniform<number>;
  uPrismDispersion: THREE.IUniform<number>;
  uDustDensity: THREE.IUniform<number>;
  uOpacity: THREE.IUniform<number>;
};

const SOLAR_BEAM_FRAGMENT = /* glsl */ `
uniform float uTime;
uniform vec2 uResolution;
uniform float uPhase;
uniform float uGreybox;

uniform vec3 uCoreColor;
uniform vec3 uGoldColor;
uniform vec3 uGlintColor;
uniform vec3 uGreyWireColor;

uniform float uIntensity;
uniform float uPrismDispersion;
uniform float uDustDensity;
uniform float uOpacity;

varying vec2 vUv;
varying vec3 vWorldPos;
varying vec3 vVertColor;

${GLSL_COMMON_MATH}

void main() {
  float grey = vtrGreyboxFactor(uGreybox, uPhase);
  float richness = vtrShaderRichness(uGreybox, uPhase);
  float polish = vtrFinalPolish(uGreybox, uPhase);

  float coordScale = vtrAutoScale(vWorldPos);

  // Transverse beam profile across vUv.y in [0..1] (centered at 0.5)
  float signedCross = (vUv.y - 0.5) * 2.0;
  float absCross = abs(signedCross);
  float along = vUv.x * 8.0 + (vWorldPos.x + vWorldPos.y) * coordScale * 0.65;

  // Tight white-gold incandescent laser core + rich Venetian gold corona
  float energyWave = 0.90 + 0.10 * sin(along * 5.5 - uTime * 8.0);
  float tightCore = exp(-absCross * absCross * 28.0) * energyWave;
  float goldCorona = exp(-absCross * absCross * 5.2);
  float outerEnvelope = 1.0 - smoothstep(0.68, 1.0, absCross);

  vec3 beamColor = uGoldColor * goldCorona * 0.88 + uCoreColor * tightCore * 1.45;
  beamColor += uGlintColor * pow(max(tightCore, 1e-4), 1.8) * 0.55;

  // Opposite-edge Cauchy prismatic spectral dispersion (warm rose/gold top, viridian/cerulean/amethyst bottom)
  float prismAmt = uPrismDispersion * richness;
  if (prismAmt > 0.001) {
    float fringeZone = smoothstep(0.10, 0.42, absCross) * (1.0 - smoothstep(0.70, 0.98, absCross));
    float spectralT = clamp(signedCross * 0.72 + 0.5 + 0.06 * sin(along * 2.4 - uTime * 2.8), 0.0, 1.0);
    vec3 prismEdge = vtrPrismSpectrum(spectralT);
    beamColor += prismEdge * fringeZone * prismAmt * (1.15 + 0.30 * polish);
  }

  // Sparkling cathedral dust motes drifting lazily across the golden laser shaft
  vec2 dustCoordA = vec2(along * 3.0 - uTime * 0.48, signedCross * 3.4 + sin(uTime * 0.35) * 0.35);
  vec2 dustCoordB = vec2(along * 5.2 - uTime * 0.85 + 11.4, signedCross * 5.6 - uTime * 0.22);
  vec3 moteCellA = vtrVoronoi(dustCoordA, 0.96);
  vec3 moteCellB = vtrVoronoi(dustCoordB, 0.96);

  float twinkleA = 0.45 + 0.55 * sin(uTime * 5.2 + moteCellA.z * VTR_TAU);
  float twinkleB = 0.45 + 0.55 * cos(uTime * 6.4 + moteCellB.z * VTR_TAU);

  float moteA = (1.0 - smoothstep(0.025, 0.13, moteCellA.x)) * step(0.56, moteCellA.z) * twinkleA;
  float moteB = (1.0 - smoothstep(0.020, 0.10, moteCellB.x)) * step(0.64, moteCellB.z) * twinkleB;
  float dustSparkle = (moteA + moteB * 0.85) * outerEnvelope * uDustDensity * richness;

  beamColor += mix(uGlintColor, uCoreColor, 0.45) * dustSparkle * 1.65;
  beamColor *= uIntensity * vVertColor * outerEnvelope;

  // Greybox clean geometric light-ray indicator
  float greyBeamMask = 1.0 - smoothstep(0.24, 0.38, absCross);
  vec3 greyBeam = uGreyWireColor * greyBeamMask * 0.85;

  vec3 finalColor = mix(beamColor, greyBeam, grey);
  float finalAlpha = clamp(
    mix((goldCorona * 0.85 + tightCore * 0.45 + dustSparkle * 0.65) * outerEnvelope, greyBeamMask * 0.72, grey) * uOpacity,
    0.0,
    1.0
  );

  gl_FragColor = vec4(max(finalColor, vec3(0.0)), finalAlpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export function createSolarBeamMaterial(
  options: SolarBeamMaterialOptions = {},
): TypedShaderMaterial<SolarBeamUniforms> {
  const { uPhase, uGreybox } = resolvePhaseAndGreybox(options);

  const uniforms: SolarBeamUniforms = {
    uTime: { value: options.time ?? 0.0 },
    uResolution: { value: resolveResolution(options.resolution) },
    uPhase: { value: uPhase },
    uGreybox: { value: uGreybox },
    uPointSize: { value: 8.0 },
    uCoreColor: { value: resolveColor(options.coreColor, PALETTE.sunbeamCrown) },
    uGoldColor: { value: resolveColor(options.goldColor, PALETTE.kintsugiGold) },
    uGlintColor: { value: PALETTE.kintsugiGlint.clone() },
    uGreyWireColor: { value: PALETTE.greyboxWire.clone() },
    uIntensity: { value: options.intensity ?? 1.2 },
    uPrismDispersion: { value: options.prismDispersion ?? 0.95 },
    uDustDensity: { value: options.dustDensity ?? 1.0 },
    uOpacity: { value: options.opacity ?? 0.95 },
  };

  return new THREE.ShaderMaterial({
    name: 'VitreumSolarBeamMaterial',
    uniforms,
    vertexShader: GLSL_STANDARD_VERTEX,
    fragmentShader: SOLAR_BEAM_FRAGMENT,
    transparent: options.transparent ?? true,
    depthWrite: options.depthWrite ?? false,
    depthTest: options.depthTest ?? true,
    side: options.side ?? THREE.DoubleSide,
    blending: options.blending ?? THREE.AdditiveBlending,
  }) as TypedShaderMaterial<SolarBeamUniforms>;
}

// ===========================================================================
// 7. AMBER EXPLOSION SHADER: Frozen (0.08x) / Released Fireball & Shockwave
// ===========================================================================

export interface AmberExplosionMaterialOptions extends BaseShaderOptions {
  progress?: number;
  frozen?: number;
  timeScale?: number;
  intensity?: number;
  amberColor?: THREE.ColorRepresentation;
  honeyColor?: THREE.ColorRepresentation;
  deepColor?: THREE.ColorRepresentation;
}

export type AmberExplosionUniforms = BaseShaderUniforms & {
  uPointSize: THREE.IUniform<number>;
  uAmberColor: THREE.IUniform<THREE.Color>;
  uHoneyColor: THREE.IUniform<THREE.Color>;
  uDeepColor: THREE.IUniform<THREE.Color>;
  uCoreColor: THREE.IUniform<THREE.Color>;
  uGoldColor: THREE.IUniform<THREE.Color>;
  uGreyAmberColor: THREE.IUniform<THREE.Color>;
  uProgress: THREE.IUniform<number>;
  uFrozen: THREE.IUniform<number>;
  uTimeScale: THREE.IUniform<number>;
  uIntensity: THREE.IUniform<number>;
  uOpacity: THREE.IUniform<number>;
};

const AMBER_EXPLOSION_FRAGMENT = /* glsl */ `
uniform float uTime;
uniform vec2 uResolution;
uniform float uPhase;
uniform float uGreybox;

uniform vec3 uAmberColor;
uniform vec3 uHoneyColor;
uniform vec3 uDeepColor;
uniform vec3 uCoreColor;
uniform vec3 uGoldColor;
uniform vec3 uGreyAmberColor;

uniform float uProgress;
uniform float uFrozen;
uniform float uTimeScale;
uniform float uIntensity;
uniform float uOpacity;

varying vec2 vUv;
varying vec3 vLocalPos;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec3 vViewDir;

${GLSL_COMMON_MATH}

void main() {
  float grey = vtrGreyboxFactor(uGreybox, uPhase);
  float richness = vtrShaderRichness(uGreybox, uPhase);
  float polish = vtrFinalPolish(uGreybox, uPhase);

  // Supports both 2D billboard Plane/CircleGeometry and 3D Sphere/Icosahedron domes automatically
  float is3DSphere = step(0.02, abs(vLocalPos.z));
  vec2 planeRadialVec = (vUv - 0.5) * 2.0;
  float planeR = length(planeRadialVec);
  float sphereR = 1.0 - clamp(abs(dot(normalize(vWorldNormal), normalize(vViewDir))), 0.0, 1.0);

  float r = mix(planeR, sphereR, is3DSphere);
  if (is3DSphere < 0.5 && r > 1.02) discard;

  vec2 dir2D = is3DSphere < 0.5
    ? (planeR > 1e-4 ? planeRadialVec / planeR : vec2(1.0, 0.0))
    : normalize(vLocalPos.xy + vec2(1e-4));
  float angle = atan(dir2D.y, abs(dir2D.x) < 1e-5 ? 1e-5 : dir2D.x);

  // 0.08x temporal stasis when uFrozen -> 1.0 (or when uTimeScale = 0.08 directly)
  float freezeAmt = clamp(uFrozen, 0.0, 1.0);
  float rate = mix(1.0, 0.08, freezeAmt) * uTimeScale;
  float animT = uTime * rate;
  float prog = clamp(uProgress, 0.0, 1.0);

  // Turbulent Baltic amber fireball plasma + suspended Voronoi fracture filaments
  vec2 polarNoiseUv = vec2(angle * 2.5, r * 4.2 - animT * 1.45 - prog * 1.8);
  float plasmaFbm = vtrFbm(polarNoiseUv + vec2(animT * 0.35, -animT * 0.5));
  vec3 voroShards = vtrVoronoi(dir2D * (2.8 + r * 3.4) - dir2D * (animT * 0.6 + prog * 1.4), 0.9);
  float fractureFilaments = 1.0 - smoothstep(0.014, 0.095, voroShards.y);

  float coreRadius = mix(0.42, 0.66, prog) + (plasmaFbm - 0.5) * 0.18;
  float fireballMask = 1.0 - smoothstep(coreRadius * 0.42, coreRadius, r);

  // Concentric chronometer stasis rings (prominent when frozen at 0.08x)
  float dialTicks = step(0.45, sin(angle * 24.0 + animT * 1.2));
  float chronoRingA = (1.0 - smoothstep(0.0, 0.024, abs(r - 0.52))) * (0.45 + 0.55 * dialTicks);
  float chronoRingB = (1.0 - smoothstep(0.0, 0.018, abs(r - 0.72)))
                    * step(0.25, sin(angle * 12.0 - animT * 0.9));
  float stasisOverlay = (chronoRingA + chronoRingB) * mix(0.32, 1.0, freezeAmt);

  // Expanding double refractive shockwave ring
  float shockRadius = mix(0.34, 0.92, prog);
  float shockRingOuter = 1.0 - smoothstep(0.0, 0.058, abs(r - shockRadius));
  float shockRingInner = 1.0 - smoothstep(0.0, 0.032, abs(r - shockRadius * 0.82));
  float shockwave = shockRingOuter + shockRingInner * 0.52;

  // Color synthesis with rich internal fossil-amber contrast around incandescent center
  float heat = clamp(fireballMask * (0.45 + 0.72 * plasmaFbm) + fractureFilaments * fireballMask * 0.42, 0.0, 1.35);
  vec3 expColor = mix(uDeepColor, uAmberColor, smoothstep(0.08, 0.48, heat));
  expColor = mix(expColor, uHoneyColor, smoothstep(0.45, 0.88, heat));
  expColor = mix(expColor, uCoreColor, smoothstep(0.86, 1.26, heat));

  // Add Kintsugi gold fracture veins & shockwave crown
  expColor += mix(uHoneyColor, uGoldColor, 0.55) * (shockwave * 1.25 + stasisOverlay * 0.90);
  expColor += uCoreColor * pow(max(shockRingOuter, 1e-4), 2.6) * (0.65 + 0.35 * polish);

  float softCircleEdge = is3DSphere > 0.5 ? 1.0 : (1.0 - smoothstep(0.88, 1.0, r));
  float fadeOut = 1.0 - smoothstep(0.78, 1.0, prog) * (1.0 - freezeAmt * 0.85);
  expColor *= uIntensity * (0.85 + 0.30 * richness);

  // Greybox clean amber ring + core prototype indicator
  float greyCircle = (1.0 - smoothstep(0.0, 0.04, abs(r - shockRadius))) + smoothstep(0.38, 0.34, r) * 0.5;
  vec3 greyExp = uGreyAmberColor * clamp(greyCircle, 0.0, 1.0);

  vec3 finalColor = mix(expColor, greyExp, grey);
  float rawAlpha = clamp(fireballMask * 0.88 + shockwave * 0.95 + stasisOverlay * 0.7, 0.0, 1.0);
  float finalAlpha = clamp(mix(rawAlpha, clamp(greyCircle, 0.0, 0.85), grey) * softCircleEdge * fadeOut * uOpacity, 0.0, 1.0);

  gl_FragColor = vec4(max(finalColor, vec3(0.0)), finalAlpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export function createAmberExplosionMaterial(
  options: AmberExplosionMaterialOptions = {},
): TypedShaderMaterial<AmberExplosionUniforms> {
  const { uPhase, uGreybox } = resolvePhaseAndGreybox(options);

  const uniforms: AmberExplosionUniforms = {
    uTime: { value: options.time ?? 0.0 },
    uResolution: { value: resolveResolution(options.resolution) },
    uPhase: { value: uPhase },
    uGreybox: { value: uGreybox },
    uPointSize: { value: 24.0 },
    uAmberColor: { value: resolveColor(options.amberColor, PALETTE.amberTime) },
    uHoneyColor: { value: resolveColor(options.honeyColor, PALETTE.amberHoneyGlow) },
    uDeepColor: { value: resolveColor(options.deepColor, PALETTE.amberDeepFossil) },
    uCoreColor: { value: PALETTE.incandescentGoldCore.clone() },
    uGoldColor: { value: PALETTE.kintsugiGold.clone() },
    uGreyAmberColor: { value: PALETTE.greyboxAmber.clone() },
    uProgress: { value: options.progress ?? 0.35 },
    uFrozen: { value: options.frozen ?? 0.0 },
    uTimeScale: { value: options.timeScale ?? 1.0 },
    uIntensity: { value: options.intensity ?? 1.2 },
    uOpacity: { value: options.opacity ?? 0.95 },
  };

  return new THREE.ShaderMaterial({
    name: 'VitreumAmberExplosionMaterial',
    uniforms,
    vertexShader: GLSL_STANDARD_VERTEX,
    fragmentShader: AMBER_EXPLOSION_FRAGMENT,
    transparent: options.transparent ?? true,
    depthWrite: options.depthWrite ?? false,
    depthTest: options.depthTest ?? true,
    side: options.side ?? THREE.DoubleSide,
    blending: options.blending ?? THREE.AdditiveBlending,
  }) as TypedShaderMaterial<AmberExplosionUniforms>;
}

// ===========================================================================
// 8. VORONOI SPLINTER SHADER: Tumbling Crystal Shards + Rotating Specular Glint
// ===========================================================================

export interface VoronoiSplinterMaterialOptions extends BaseShaderOptions {
  preset?: GlassPresetName;
  glassTint?: THREE.ColorRepresentation;
  tint?: THREE.ColorRepresentation;
  color?: THREE.ColorRepresentation;
  goldAccent?: number;
  glintIntensity?: number;
  spinSpeed?: number;
  fade?: number;
  points?: boolean;
  pointSize?: number;
}

export type VoronoiSplinterUniforms = BaseShaderUniforms & {
  uPointSize: THREE.IUniform<number>;
  uIsPoints: THREE.IUniform<number>;
  uGlassTint: THREE.IUniform<THREE.Color>;
  uCrystalColor: THREE.IUniform<THREE.Color>;
  uGoldColor: THREE.IUniform<THREE.Color>;
  uGlintColor: THREE.IUniform<THREE.Color>;
  uGreyShardColor: THREE.IUniform<THREE.Color>;
  uGoldAccent: THREE.IUniform<number>;
  uGlintIntensity: THREE.IUniform<number>;
  uSpinSpeed: THREE.IUniform<number>;
  uFade: THREE.IUniform<number>;
  uOpacity: THREE.IUniform<number>;
};

const VORONOI_SPLINTER_FRAGMENT = /* glsl */ `
uniform float uTime;
uniform vec2 uResolution;
uniform float uPhase;
uniform float uGreybox;

uniform float uIsPoints;
uniform vec3 uGlassTint;
uniform vec3 uCrystalColor;
uniform vec3 uGoldColor;
uniform vec3 uGlintColor;
uniform vec3 uGreyShardColor;

uniform float uGoldAccent;
uniform float uGlintIntensity;
uniform float uSpinSpeed;
uniform float uFade;
uniform float uOpacity;

varying vec2 vUv;
varying vec3 vLocalPos;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec3 vViewDir;
varying vec3 vVertColor;

${GLSL_COMMON_MATH}

void main() {
  float grey = vtrGreyboxFactor(uGreybox, uPhase);
  float richness = vtrShaderRichness(uGreybox, uPhase);
  float polish = vtrFinalPolish(uGreybox, uPhase);

  // Optional sharp polygonal crystal cutout when rendered via THREE.Points
  float pointAlpha = 1.0;
  if (uIsPoints > 0.5) {
    vec2 facetUv = vec2(gl_PointCoord.x, 1.0 - gl_PointCoord.y);
    vec2 p = (facetUv - 0.5) * 2.2;
    p = vtrRot(uTime * 1.5 + vWorldPos.x * 2.1) * p;
    float polyDist = max(abs(p.x) * 0.86 + p.y * 0.5, max(abs(p.x) * 0.7 - p.y * 0.75, abs(p.y)));
    if (polyDist > 0.92) discard;
    pointAlpha = 1.0 - smoothstep(0.78, 0.92, polyDist);
  }

  float coordScale = vtrAutoScale(vWorldPos);
  // Deterministic per-splinter seed so 30+ tumbling shards flash out-of-phase like real shattered glass
  float shardHash = vtrHash21(floor(vWorldPos.xy * coordScale * 2.3 + 0.5) + floor(vLocalPos.xy * 1.7));
  float tumblePhase = uTime * uSpinSpeed * (0.72 + 0.68 * shardHash) + shardHash * VTR_TAU;

  // Sharp dual-facet crystal plane normal within each splinter
  vec3 facetVoro = vtrVoronoi(vLocalPos.xy * coordScale * 4.8 + vec2(shardHash * 7.3), 0.88);
  float facetRidge = 1.0 - smoothstep(0.008, 0.055, facetVoro.y);
  float facetAngle = tumblePhase + facetVoro.z * 2.4;

  vec3 baseNormal = normalize(vWorldNormal);
  vec3 facetTilt = vec3(
    sin(facetAngle) * 0.75,
    cos(facetAngle * 1.13 + 0.7) * 0.75,
    cos(facetAngle * 0.89) * 0.50
  );
  vec3 crystalNormal = normalize(baseNormal * 0.55 + facetTilt);
  vec3 V = normalize(vViewDir);
  vec3 L1 = normalize(vec3(-0.38, 0.80, 0.46));
  vec3 L2 = normalize(vec3(0.58, -0.35, 0.73));

  vec3 H1 = normalize(L1 + V);
  vec3 H2 = normalize(L2 + V);

  // Diamond-sharp rotating specular glint flashes
  float glintA = pow(max(dot(crystalNormal, H1), 1e-4), 56.0);
  float glintB = pow(max(dot(crystalNormal, H2), 1e-4), 32.0);
  float sweepFlash = pow(max(sin(tumblePhase) * 0.5 + 0.5, 1e-4), 18.0);
  float totalGlint = (glintA * 1.65 + glintB * 0.85 + sweepFlash * 1.10) * uGlintIntensity;

  float fresnel = pow(max(1.0 - abs(dot(crystalNormal, V)), 1e-4), 2.4);

  // Translucent Beer-Lambert jewel facet body (rich depth contrast against blinding specular glints)
  vec3 baseTint = clamp(uGlassTint * vVertColor, vec3(0.006), vec3(0.99));
  float facetDepth = mix(1.45, 0.65, facetVoro.z);
  vec3 splinterColor = pow(baseTint, vec3(facetDepth)) * (0.55 + 0.55 * fresnel);

  // Prismatic Cauchy rainbow dispersion along fractured facet ridges
  vec3 dispersion = vtrPrismSpectrum(fract(fresnel * 1.3 + facetVoro.z + sin(tumblePhase) * 0.22));
  splinterColor += dispersion * (facetRidge * 0.75 + fresnel * 0.50) * richness;

  // Residual Kintsugi molten gold trace along broken seam edge
  float goldSeamTrace = facetRidge * step(0.52, facetVoro.z) * clamp(uGoldAccent, 0.0, 1.5);
  splinterColor = mix(splinterColor, uGoldColor * 1.25, clamp(goldSeamTrace * 0.85 * richness, 0.0, 0.9));

  // Blinding crystal & Kintsugi specular flash
  splinterColor += mix(uCrystalColor, uGlintColor, 0.35) * totalGlint * (0.40 + 0.65 * richness + 0.25 * polish);

  vec3 greySplinter = uGreyShardColor * (0.72 + 0.28 * facetVoro.z);
  vec3 finalColor = mix(splinterColor, greySplinter, grey);

  float translucentBody = mix(uOpacity * (0.62 + 0.38 * fresnel + facetRidge * 0.25), 0.95, clamp(totalGlint * 0.6 + goldSeamTrace, 0.0, 1.0));
  float finalAlpha = clamp(mix(translucentBody, 0.92, grey) * clamp(uFade, 0.0, 1.0) * pointAlpha, 0.0, 1.0);

  gl_FragColor = vec4(max(finalColor, vec3(0.0)), finalAlpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export function createVoronoiSplinterMaterial(
  options: VoronoiSplinterMaterialOptions = {},
): TypedShaderMaterial<VoronoiSplinterUniforms> {
  const { uPhase, uGreybox } = resolvePhaseAndGreybox(options);
  const preset = options.preset ? GLASS_PRESETS[options.preset] : undefined;
  const rawTint = options.glassTint ?? options.tint ?? options.color;
  const resolvedTint =
    rawTint !== undefined
      ? resolveColor(rawTint, PALETTE.glacierGlass)
      : preset
        ? preset.tint.clone()
        : PALETTE.glacierGlass.clone();

  const uniforms: VoronoiSplinterUniforms = {
    uTime: { value: options.time ?? 0.0 },
    uResolution: { value: resolveResolution(options.resolution) },
    uPhase: { value: uPhase },
    uGreybox: { value: uGreybox },
    uPointSize: { value: options.pointSize ?? 12.0 },
    uIsPoints: { value: options.points ? 1.0 : 0.0 },
    uGlassTint: { value: resolvedTint },
    uCrystalColor: { value: PALETTE.crystalClear.clone() },
    uGoldColor: { value: PALETTE.kintsugiGold.clone() },
    uGlintColor: { value: PALETTE.kintsugiGlint.clone() },
    uGreyShardColor: { value: PALETTE.greyboxShard.clone() },
    uGoldAccent: { value: options.goldAccent ?? 0.55 },
    uGlintIntensity: { value: options.glintIntensity ?? 1.65 },
    uSpinSpeed: { value: options.spinSpeed ?? 4.8 },
    uFade: { value: options.fade ?? 1.0 },
    uOpacity: { value: options.opacity ?? 0.88 },
  };

  return new THREE.ShaderMaterial({
    name: 'VitreumVoronoiSplinterMaterial',
    uniforms,
    vertexShader: GLSL_STANDARD_VERTEX,
    fragmentShader: VORONOI_SPLINTER_FRAGMENT,
    transparent: options.transparent ?? true,
    depthWrite: options.depthWrite ?? false,
    depthTest: options.depthTest ?? true,
    side: options.side ?? THREE.DoubleSide,
    blending: options.blending ?? THREE.NormalBlending,
  }) as TypedShaderMaterial<VoronoiSplinterUniforms>;
}

// ===========================================================================
// Uniform Synchronization Helpers for Render Loop & Visual Phase Switching
// ===========================================================================

export interface ShaderFrameState {
  time?: number;
  resolution?: THREE.Vector2 | [number, number];
  phase?: VisualPhase | number;
  greybox?: number;
}

export function updateVitreumMaterial(
  material: THREE.Material | null | undefined,
  state: ShaderFrameState,
): void {
  if (!material || !(material instanceof THREE.ShaderMaterial)) {
    return;
  }
  const u = material.uniforms;
  if (state.time !== undefined && u.uTime) {
    u.uTime.value = state.time;
  }
  if (state.resolution !== undefined && u.uResolution) {
    const val = u.uResolution.value;
    if (val instanceof THREE.Vector2) {
      if (state.resolution instanceof THREE.Vector2) {
        val.copy(state.resolution);
      } else {
        val.set(state.resolution[0], state.resolution[1]);
      }
    }
  }
  if (state.phase !== undefined) {
    if (u.uPhase) {
      u.uPhase.value = phaseToUniformValue(state.phase);
    }
    if (state.greybox === undefined && typeof state.phase === 'string' && u.uGreybox) {
      u.uGreybox.value = VISUAL_PHASE_CONFIGS[state.phase].uGreybox;
    }
  }
  if (state.greybox !== undefined && u.uGreybox) {
    u.uGreybox.value = state.greybox;
  }
}

export function syncVitreumMaterials(
  materials: Iterable<THREE.Material | null | undefined>,
  state: ShaderFrameState,
): void {
  for (const mat of materials) {
    updateVitreumMaterial(mat, state);
  }
}
