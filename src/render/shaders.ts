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

  // --- Art Nouveau Gothic Cathedral Lancet Arches & 12-Petal Rose Window Tracery ---
  vec2 archP = vec2(abs(centered.x), centered.y + 0.16);
  // Pointed Gothic nave ogive arch (outer stone-molded architrave + inner bevel rib)
  float ogiveOuter = abs(length(vec2(archP.x + 0.42, max(archP.y + 0.04, 0.0))) - 1.24);
  float ogiveInner = abs(length(vec2(archP.x + 0.48, max(archP.y + 0.04, 0.0))) - 1.12);
  float ogiveCusp = abs(length(vec2(archP.x + 0.54, max(archP.y + 0.04, 0.0))) - 1.01);
  // Secondary side-aisle pointed lancet arches
  vec2 aisleP = vec2(abs(abs(centered.x) - 0.545), centered.y + 0.22);
  float aisleArch = abs(length(vec2(aisleP.x + 0.28, max(aisleP.y + 0.02, 0.0))) - 0.48);
  float archLead = min(min(ogiveOuter, ogiveInner), min(ogiveCusp, aisleArch));

  // Crisp 12-petal Gothic rose window medallion centered at the sun focal origin
  vec2 roseVec = centered - sunUv;
  float roseR = length(roseVec);
  float roseAng = atan(roseVec.y, abs(roseVec.x) < 1e-5 ? 1e-5 : roseVec.x);

  float sectorSize = VTR_TAU / 12.0;
  float sector12 = mod(roseAng + sectorSize * 0.5, sectorSize) - sectorSize * 0.5;
  float sector24 = mod(roseAng + sectorSize * 0.25, sectorSize * 0.5) - sectorSize * 0.25;

  // Molded concentric rose wheel rings (oculus, collar, petal crown, outer cornice)
  float roseRings = min(
    min(abs(roseR - 0.095), abs(roseR - 0.195)),
    min(abs(roseR - 0.375), min(abs(roseR - 0.485), abs(roseR - 0.535)))
  );

  // 12 pointed lancet petals + outer 12 trefoil cusps (uniform architectural lead thickness)
  float inPetalBand = smoothstep(0.16, 0.19, roseR) * (1.0 - smoothstep(0.49, 0.52, roseR));
  float petalArch12 = mix(
    1.0,
    abs(roseR - (0.315 + 0.062 * cos(sector12 * 12.0))),
    smoothstep(0.18, 0.21, roseR) * (1.0 - smoothstep(0.41, 0.44, roseR))
  );
  float outerCusp12 = mix(
    1.0,
    abs(roseR - (0.432 + 0.036 * cos(sector12 * 12.0 + VTR_PI))),
    smoothstep(0.36, 0.39, roseR) * (1.0 - smoothstep(0.49, 0.52, roseR))
  );
  // 12 crisp radial primary spokes + 24 outer secondary trefoil ribs
  float spoke12 = mix(
    1.0,
    abs(sector12) * roseR,
    smoothstep(0.088, 0.105, roseR) * (1.0 - smoothstep(0.48, 0.50, roseR))
  );
  float spoke24 = mix(
    1.0,
    abs(sector24) * roseR,
    smoothstep(0.365, 0.385, roseR) * (1.0 - smoothstep(0.48, 0.50, roseR))
  );
  // Delicate circular rose trefoil eyelets between the 12 outer petals
  vec2 eyeletCenter = vec2(0.432, 0.0);
  vec2 sectorCartesian = vec2(cos(sector12), sin(sector12)) * roseR;
  float roseEyelet = mix(1.0, abs(length(sectorCartesian - eyeletCenter) - 0.032), inPetalBand);
  float roseTracery = min(
    min(roseRings, min(petalArch12, outerCusp12)),
    min(min(spoke12, spoke24), roseEyelet)
  );

  // Architectural Art Nouveau Gothic vertical colonnettes & gently arched transom sill
  float archSpring = smoothstep(0.16, 0.46, centered.y);
  float mullionA = abs(abs(centered.x) - (0.375 + 0.022 * archSpring * archSpring));
  float mullionB = abs(abs(centered.x) - (0.715 - 0.018 * archSpring));
  float curvedTransom = abs(centered.y + 0.28 - 0.028 * cos(centered.x * 3.14159));
  float architecturalMullions = min(min(mullionA, mullionB), curvedTransom);

  // Background stained-glass leaded Voronoi quarries (crisp faceted panes)
  vec3 mosaicVoro = vtrVoronoi(centered * 5.6 + vec2(0.0, 0.06 * sin(centered.x * 2.6)), 0.72);
  float mosaicCame = mosaicVoro.y;

  float structuralDist = min(min(archLead, roseTracery), architecturalMullions);
  float combinedCameDist = min(structuralDist, mosaicCame * 1.15);

  // Razor-sharp architectural lead profiles
  float structuralMask = 1.0 - smoothstep(0.0028, 0.0072, structuralDist);
  float stoneArchRib = 1.0 - smoothstep(0.006, 0.016, min(ogiveOuter, abs(roseR - 0.535)));
  float subCameMask = (1.0 - smoothstep(0.0035, 0.0105, mosaicCame)) * 0.78;
  float totalCame = clamp(max(max(structuralMask, stoneArchRib * 0.85), subCameMask) * uTraceryOpacity, 0.0, 1.0);

  // 3D embossed half-round H-came metallic bevel relief catching rose-window sunlight
  vec2 cameGrad = vec2(dFdx(combinedCameDist), dFdy(combinedCameDist));
  float cameGradLen = length(cameGrad);
  vec2 cameNormal2D = cameGradLen > 1e-5 ? (cameGrad / cameGradLen) : vec2(0.0, 1.0);
  vec2 toSunDir = normalize(sunUv - centered + vec2(1e-5));
  float cameSunDot = dot(cameNormal2D, toSunDir);

  float cameBevelBand = (1.0 - smoothstep(0.0065, 0.0155, structuralDist)) * (1.0 - structuralMask * 0.45);
  float subBevelBand = (1.0 - smoothstep(0.008, 0.017, mosaicCame)) * (1.0 - subCameMask * 0.65) * 0.45;
  float cameCrownRidge = (1.0 - smoothstep(0.0018, 0.0062, structuralDist)) * smoothstep(0.0, 0.0018, structuralDist);
  float embossedSpec = clamp(cameSunDot * 0.65 + 0.35, 0.0, 1.0) * (cameBevelBand + subBevelBand)
                     + cameCrownRidge * (0.45 + 0.55 * clamp(cameSunDot + 0.35, 0.0, 1.0));
  float embossedShadow = clamp(-cameSunDot, 0.0, 1.0) * cameBevelBand;

  // --- Deep Nocturnal-Warm Cathedral Sanctuary Panes (high contrast for 3D foreground pop) ---
  float paneId = mosaicVoro.z;
  vec3 baseSanctuary = mix(uObsidianColor * 0.56, uCobaltColor * 0.135, smoothstep(0.08, 0.38, paneId));
  baseSanctuary = mix(
    baseSanctuary,
    uEmeraldColor * 0.135,
    smoothstep(0.38, 0.64, paneId) * (1.0 - smoothstep(0.64, 0.80, paneId))
  );
  baseSanctuary = mix(
    baseSanctuary,
    uRubyColor * 0.115,
    smoothstep(0.66, 0.82, paneId) * (1.0 - smoothstep(0.82, 0.92, paneId))
  );
  baseSanctuary = mix(baseSanctuary, uAmberColor * 0.155, smoothstep(0.84, 0.98, paneId));

  // Richer jewel tinting inside the 12-petal rose window (alternating ruby, sapphire & warm honey glass)
  float inRoseDisc = 1.0 - smoothstep(0.485, 0.525, roseR);
  float petalParity = step(0.0, sin(roseAng * 6.0));
  vec3 roseJewel = mix(uCobaltColor * 0.17, uRubyColor * 0.17, petalParity);
  roseJewel = mix(roseJewel, uAmberColor * 0.28, 1.0 - smoothstep(0.10, 0.34, roseR));
  baseSanctuary = mix(baseSanctuary, roseJewel, inRoseDisc * 0.72);

  // Warm parchment-amber hearth radiance focused tightly inside the rose window oculus
  float roseCrownGlow = exp(-roseR * 3.85);
  baseSanctuary = mix(baseSanctuary, mix(uAmberColor, uDaylightColor, 0.45) * 0.30, roseCrownGlow);

  // Procedural antique blown-glass sand & micro-bubbles (FBM)
  float sandFbm = vtrFbm(centered * 12.5);
  float fineGrain = vtrNoise(centered * 54.0);
  vec3 seedVoro = vtrVoronoi(centered * 28.0, 0.95);
  float seedBubbles = (1.0 - smoothstep(0.024, 0.050, seedVoro.x)) * step(0.88, seedVoro.z);

  vec3 glassSanctuary = baseSanctuary * (0.64 + 0.50 * sandFbm + 0.07 * fineGrain);
  glassSanctuary += uDaylightColor * seedBubbles * 0.045 * richness;

  // Apply deep obsidian-iron lead came tracery + 3D embossed pewter-gold bevel highlights
  vec3 leadIron = mix(uObsidianColor * 0.40, uLeadColor * 0.72, 0.35 + 0.45 * sandFbm);
  leadIron = mix(leadIron, uPewterColor * 0.92, stoneArchRib * 0.32 * (0.5 + 0.5 * cameSunDot));
  glassSanctuary *= 1.0 - embossedShadow * 0.48 * uTraceryOpacity;
  glassSanctuary = mix(glassSanctuary, leadIron, totalCame * (0.74 + 0.24 * richness));
  vec3 cameSpecColor = mix(uPewterColor * 1.45, uGoldColor * 1.15, 0.42 + 0.38 * roseCrownGlow);
  glassSanctuary += cameSpecColor * embossedSpec * (0.28 + 0.36 * roseCrownGlow) * uTraceryOpacity * richness;

  // --- Volumetric Cathedral God-Rays Streaming from the 12-Petal Rose Medallion ---
  float slowDrift = uTime * 0.065;
  float rayBandA = sin(roseAng * 12.0 + slowDrift) * 0.5 + 0.5;
  float rayBandB = sin(roseAng * 24.0 - slowDrift * 1.25 + 0.8) * 0.5 + 0.5;
  float rayNoise = vtrNoise(vec2(roseAng * 6.5, roseR * 1.25 - slowDrift * 0.55));

  float shaftMask = pow(max(rayBandA, 1e-4), 3.4) * 0.56
                  + pow(max(rayBandB, 1e-4), 5.2) * 0.28
                  + rayNoise * 0.18;
  // Downward sanctuary cone weighting so beams sweep diagonally across the cathedral nave
  float downwardSweep = (1.0 - smoothstep(-0.58, 0.30, roseVec.y)) * 0.68 + 0.32;
  float radialFalloff = exp(-roseR * 1.38) * downwardSweep;

  float dustFbm = vtrFbm(centered * 8.5 + vec2(slowDrift * 0.3, -slowDrift * 0.5));
  float beamVolume = shaftMask * radialFalloff * uGodRayIntensity * (0.16 + 0.84 * richness + 0.20 * polish);
  float godRays = beamVolume * (0.68 + 0.46 * dustFbm);

  vec3 sunbeamTint = mix(uDaylightColor, uIvoryColor, 0.36);
  sunbeamTint = mix(sunbeamTint, uGoldColor, 0.30);
  glassSanctuary += sunbeamTint * godRays * 0.28;

  // --- Drifting Backlit Golden Cathedral Dust Motes Suspended in the Sunbeams ---
  float moteTime = uTime * 0.18;
  vec2 moteUvA = centered * 11.5 + vec2(-moteTime * 0.55 + sin(centered.y * 3.4 + moteTime * 1.1) * 0.24, -moteTime * 0.85);
  vec2 moteUvB = centered * 21.0 + vec2(moteTime * 0.38 + cos(centered.y * 4.8 - moteTime * 0.9) * 0.20, -moteTime * 1.15 + 7.3);
  vec2 moteUvC = centered * 35.0 + vec2(-moteTime * 0.24, -moteTime * 0.62 + 13.7);

  vec3 moteCellA = vtrVoronoi(moteUvA, 0.96);
  vec3 moteCellB = vtrVoronoi(moteUvB, 0.96);
  vec3 moteCellC = vtrVoronoi(moteUvC, 0.96);

  float twinkleA = 0.38 + 0.62 * sin(uTime * 1.7 + moteCellA.z * VTR_TAU);
  float twinkleB = 0.35 + 0.65 * cos(uTime * 2.3 + moteCellB.z * VTR_TAU);
  float twinkleC = 0.40 + 0.60 * sin(uTime * 3.1 + moteCellC.z * VTR_TAU);

  float moteA = (1.0 - smoothstep(0.012, 0.072, moteCellA.x)) * step(0.76, moteCellA.z) * twinkleA;
  float moteB = (1.0 - smoothstep(0.010, 0.056, moteCellB.x)) * step(0.79, moteCellB.z) * twinkleB;
  float moteC = (1.0 - smoothstep(0.008, 0.044, moteCellC.x)) * step(0.83, moteCellC.z) * twinkleC;

  float beamBacklight = smoothstep(0.03, 0.36, shaftMask * radialFalloff) * uGodRayIntensity;
  float totalMotes = (moteA * 1.15 + moteB * 0.90 + moteC * 0.60) * (0.14 + 1.25 * beamBacklight) * richness * (0.85 + 0.35 * polish);
  vec3 moteGold = mix(uGoldColor * 1.35, uIvoryColor * 1.25, 0.42);
  glassSanctuary += moteGold * totalMotes * 0.62;

  // --- Deep Warm Cathedral Obsidian Vignette (frames glowing foreground stage) ---
  float vigRadius = length(centered * vec2(0.76, 0.96));
  float vignette = 1.0 - smoothstep(0.30, 1.04, vigRadius) * uVignetteStrength;
  vec3 deepObsidian = uObsidianColor * 0.28;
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
  float edgeX = min(vUv.x, 1.0 - vUv.x);
  float edgeY = min(vUv.y, 1.0 - vUv.y);
  float uvEdgeDist = min(edgeX, edgeY);
  float uvBevel = (1.0 - smoothstep(0.0, bw, uvEdgeDist)) * unitUvValid;

  // Sharp inner miter crease where flat crystal table meets the 45-deg chamfered bevel
  float creaseDelta = (uvEdgeDist - bw * 0.86) / max(bw * 0.18, 0.0035);
  float chamferCrease = exp(-(creaseDelta * creaseDelta)) * unitUvValid;
  float chamferOuterLip = (1.0 - smoothstep(0.0, bw * 0.34, uvEdgeDist)) * unitUvValid;

  // Directional 4-facet chamfer normal tilts outward crisply on each bevel side
  vec2 bevelTilt = vec2(
    smoothstep(0.0, bw, vUv.x) - smoothstep(0.0, bw, 1.0 - vUv.x),
    smoothstep(0.0, bw, vUv.y) - smoothstep(0.0, bw, 1.0 - vUv.y)
  ) * unitUvValid;

  // Subtle internal hand-blown Murano glass undulation & reamy striations (analytic gradient)
  vec2 ripplePos = glassCoord * 2.15;
  float eps = 0.04;
  float hSwell = vtrFbm(ripplePos * 0.45 + vec2(localTime * 0.022, -localTime * 0.016));
  float hCenter = vtrFbm(ripplePos + vec2(hSwell * 0.35, localTime * 0.035));
  float hDx = vtrFbm(ripplePos + vec2(eps + hSwell * 0.35, localTime * 0.035)) - hCenter;
  float hDy = vtrFbm(ripplePos + vec2(hSwell * 0.35, eps + localTime * 0.035)) - hCenter;
  float reamyRipple = sin(glassCoord.x * 6.8 + glassCoord.y * 2.6 + hCenter * 4.2 + localTime * 0.18) * 0.5 + 0.5;
  vec2 muranoGrad = vec2(hDx, hDy) / eps + vec2(cos(glassCoord.x * 6.8 + hCenter * 4.2), sin(glassCoord.y * 2.6 + hCenter * 3.1)) * 0.16;

  vec3 glassNormal = normalize(
    N + vec3(bevelTilt * 1.15 + muranoGrad * 0.24 * richness, 0.0)
  );

  float ndotv = clamp(abs(dot(glassNormal, V)), 0.0, 1.0);
  float fresnel = pow(max(1.0 - ndotv, 1e-4), 2.5);
  float bevelFactor = clamp(max(uvBevel, pow(max(1.0 - abs(dot(N, V)), 1e-4), 1.65)), 0.0, 1.0);

  // Directional chamfer lighting: sunlit top-left bevel + internal counter-bevel crystal bounce
  float bevelSunCatch = clamp(dot(-bevelTilt, L.xy) * 1.48 + 0.32, 0.0, 1.75) * uvBevel;
  float bevelBounce = clamp(dot(bevelTilt, L.xy) * 1.15 + 0.10, 0.0, 1.1) * uvBevel;

  // --- Greybox Representation (Phase 01: M1_greybox) ---
  float greyEdge = smoothstep(0.55, 0.92, bevelFactor);
  float greyHatch = step(0.94, fract((glassCoord.x + glassCoord.y) * 2.5));
  vec3 greyBase = mix(uGreyShardColor, uGlassTint * 0.35 + uGreyShardColor * 0.72, 0.16);
  vec3 greyColor = mix(greyBase, uGreyWireColor, greyEdge * 0.85 + greyHatch * 0.08);
  greyColor *= 0.78 + 0.26 * clamp(dot(N, L), 0.0, 1.0);

  // --- Chromatic Aberration & Backlight Refraction ---
  float dispStrength = (0.058 + 0.16 * bevelFactor + 0.095 * clamp(uPrismBoost, 0.0, 2.0)) * uRefraction * richness;
  vec2 refractDir = glassNormal.xy + muranoGrad * 0.28;

  float backR = vtrBacklightCaustic(worldCoord + refractDir * dispStrength * (uIor - 0.38), localTime);
  float backG = vtrBacklightCaustic(worldCoord + refractDir * dispStrength * (uIor - 0.52), localTime);
  float backB = vtrBacklightCaustic(worldCoord + refractDir * dispStrength * (uIor - 0.66), localTime);
  vec3 refractedCaustic = vec3(backR, backG, backB);

  // Exact Beer-Lambert power-law transmittance: T(d) = baseTint^d preserves rich Murano jewel saturation
  vec3 baseTint = clamp(uGlassTint * vVertColor, vec3(0.004), vec3(0.995));
  float reamyStreak = vtrNoise(vec2(glassCoord.x * 5.5 + hCenter * 2.2, glassCoord.y * 1.4));
  float opticalDepth = mix(1.22, 0.56, bevelSunCatch * 0.68) * (0.78 + 0.34 * hCenter + 0.14 * hSwell + 0.14 * reamyStreak + 0.08 * reamyRipple);
  vec3 jewelTransmittance = pow(baseTint, vec3(opticalDepth));

  vec3 backlightRadiance = mix(vec3(0.58), uDaylightColor * 1.44, refractedCaustic);
  vec3 glassColor = jewelTransmittance * backlightRadiance;

  // Chromatic aberration edge fringe along the chiseled bevel
  vec3 chromaSplit = vec3(backR - backG, 0.0, backB - backG) * (0.60 + 0.85 * bevelFactor) * richness;
  glassColor += chromaSplit * mix(baseTint, uDaylightColor, 0.62) * 0.82;

  // --- Seed Air Bubbles (sparse antique Murano micro-bubbles with crescent highlights) ---
  vec3 bubbleCell = vtrVoronoi(glassCoord * 8.5 + muranoGrad * 0.22, 0.94);
  float bubbleR = 0.042 + 0.032 * bubbleCell.z;
  float bubbleRing = smoothstep(bubbleR, bubbleR * 0.62, bubbleCell.x)
                   * smoothstep(bubbleR * 0.25, bubbleR * 0.68, bubbleCell.x)
                   * step(0.84, bubbleCell.z);
  glassColor += mix(baseTint, uDaylightColor, 0.78) * bubbleRing * 0.48 * richness;

  // --- Amber Time-Trap Glass Transformation (uAmberFactor) ---
  if (amberClamp > 0.001) {
    vec2 ambCenter = unitUvValid > 0.5 ? (vUv - 0.5) * 2.0 : (fract(glassCoord * 0.35) - 0.5) * 2.0;
    float ambR = length(ambCenter);
    float ambAng = atan(ambCenter.y, abs(ambCenter.x) < 1e-5 ? 1e-5 : ambCenter.x);

    // Rich stratified Baltic honey resin layers + deep warm internal core glow
    float resinStrataA = vtrFbm(ambCenter * 2.4 + vec2(hSwell * 0.85, -uTime * 0.024));
    float resinStrataB = vtrFbm(ambCenter * 5.2 - vec2(uTime * 0.018, resinStrataA * 0.9));
    float honeyWave = sin(ambR * 12.0 - uTime * 0.44 + resinStrataA * 5.2) * 0.5 + 0.5;
    float coreWarmth = exp(-ambR * 1.9) * (0.82 + 0.18 * sin(uTime * 1.55));
    vec3 resinFleck = vtrVoronoi(ambCenter * 9.5 + vec2(resinStrataA * 0.4), 0.94);
    float amberInclusion = (1.0 - smoothstep(0.018, 0.062, resinFleck.x)) * step(0.82, resinFleck.z);

    // Rotating golden clock-face markings: outer 12-hour dial, inner 60-tick escapement & gilded hands
    float outerBezel = 1.0 - smoothstep(0.006, 0.022, abs(ambR - 0.78));
    float midBezel = 1.0 - smoothstep(0.005, 0.018, abs(ambR - 0.52));
    float innerPivot = 1.0 - smoothstep(0.005, 0.018, abs(ambR - 0.13));
    float pivotJewel = 1.0 - smoothstep(0.02, 0.065, ambR);

    float hourAngle = ambAng + uTime * 0.075;
    float hourTicks = pow(max(abs(cos(hourAngle * 6.0)), 1e-4), 36.0)
                    * smoothstep(0.64, 0.67, ambR) * (1.0 - smoothstep(0.76, 0.79, ambR));
    float minuteTicks = pow(max(abs(cos((ambAng - uTime * 0.13) * 18.0)), 1e-4), 24.0)
                      * smoothstep(0.45, 0.47, ambR) * (1.0 - smoothstep(0.52, 0.54, ambR));

    // Directional rotating golden hour & minute hands
    float hHandAng = ambAng - uTime * 0.16;
    float mHandAng = ambAng + uTime * 0.52;
    float hourHand = (1.0 - smoothstep(0.006, 0.020, abs(sin(hHandAng)) * ambR))
                   * step(0.0, cos(hHandAng)) * smoothstep(0.08, 0.12, ambR) * (1.0 - smoothstep(0.44, 0.49, ambR));
    float minuteHand = (1.0 - smoothstep(0.004, 0.013, abs(sin(mHandAng)) * ambR))
                     * step(0.0, cos(mHandAng)) * smoothstep(0.08, 0.12, ambR) * (1.0 - smoothstep(0.68, 0.74, ambR));

    float clockDialMask = clamp(
      outerBezel * 0.68 + midBezel * 0.55 + innerPivot * 0.75 + pivotJewel * 0.90
      + hourTicks * 0.95 + minuteTicks * 0.60 + hourHand * 0.92 + minuteHand * 0.85,
      0.0,
      1.35
    );

    vec3 honeyBody = mix(uAmberDeepColor * 0.62, uAmberDeepColor * 1.15, smoothstep(0.15, 0.85, resinStrataA));
    honeyBody = mix(honeyBody, uAmberColor * 1.18, smoothstep(0.22, 0.80, resinStrataB * 0.65 + (1.0 - ambR) * 0.45));
    honeyBody = mix(honeyBody, uAmberHoneyColor * 1.25, clamp(honeyWave * 0.34 + coreWarmth * 0.62 + bevelSunCatch * 0.28, 0.0, 1.0));
    honeyBody += uAmberHoneyColor * amberInclusion * 0.55;
    honeyBody += mix(uGoldColor * 1.15, uGoldGlintColor * 1.35, 0.52) * clockDialMask * (0.72 + 0.35 * richness + 0.18 * polish);

    glassColor = mix(glassColor, honeyBody, amberClamp * (0.80 + 0.18 * richness));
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
    float prismMask = clamp(bevelSunCatch * 0.78 + chamferCrease * 0.55 + bevelFactor * 0.42 + fresnel * 0.82 + abs(backR - backB) * 1.5, 0.0, 1.0);
    glassColor += rainbow * prismMask * prismAmt * (0.50 + 0.24 * polish);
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

  // --- Chiseled 3D Chamfered Bevel Specular Highlight & Dark Iron Lead Came Border ---
  vec3 H = normalize(L + V);
  float specTight = pow(max(dot(glassNormal, H), 1e-4), 120.0);
  float specBroad = pow(max(dot(glassNormal, H), 1e-4), 34.0);
  float chamferEdgeGlint = chamferCrease * (0.48 + 0.95 * bevelSunCatch) + chamferOuterLip * (0.35 + 0.55 * bevelSunCatch);
  vec3 crystalHighlight = mix(uDaylightColor, vec3(1.0), 0.68);
  glassColor += crystalHighlight * (specTight * 1.45 + specBroad * 0.52 + bevelSunCatch * 0.34 + chamferEdgeGlint * 0.56 + fresnel * 0.28) * richness;
  glassColor += mix(baseTint * 1.35, uDaylightColor, 0.55) * bevelBounce * 0.24 * richness;

  float outerLeadMask = smoothstep(0.78, 0.98, bevelFactor);
  glassColor = mix(glassColor, uLeadColor * 0.82, outerLeadMask * 0.64 * richness);

  // --- Molten Kintsugi Gold Seam, Corner Pools & Liquid Specular Glow (uGoldGlow: 1.0 -> 0.35) ---
  float goldAmt = max(uGoldGlow, 0.0) * mix(0.35, 1.0, richness);
  if (goldAmt > 0.001) {
    float goldWave = vtrFbm(glassCoord * 5.6 - vec2(uTime * 0.55, uTime * 0.38));
    // Crisp metallic Kintsugi rim bead along outer seam + gleaming molten gold corner pools + fracture veins
    float rimBead = smoothstep(0.64, 0.90, bevelFactor);
    float innerBeadSpine = smoothstep(0.84, 0.99, bevelFactor);
    float cornerPoolRaw = (1.0 - smoothstep(0.0, bw * 2.45, edgeX)) * (1.0 - smoothstep(0.0, bw * 2.45, edgeY)) * unitUvValid;
    float cornerPool = smoothstep(0.14, 0.72, cornerPoolRaw * (0.78 + 0.45 * goldWave));
    float cornerHighlight = smoothstep(0.45, 0.95, cornerPoolRaw);

    float goldMask = clamp(max(max(rimBead * (0.68 + 0.32 * goldWave), cornerPool * 1.08), crackVeinMask * 1.15), 0.0, 1.0);
    vec3 goldNormal = normalize(glassNormal + vec3(bevelTilt * 0.55 + (goldWave - 0.5) * 0.28, 0.0));
    float goldSpec = pow(max(dot(goldNormal, H), 1e-4), 64.0);

    vec3 metallicGold = mix(uBronzeColor * 0.85, uGoldColor * 1.10, smoothstep(0.12, 0.60, goldMask));
    metallicGold = mix(metallicGold, uGoldSolderColor * 1.12, clamp(goldWave * 0.58 + cornerPool * 0.42, 0.0, 1.0));
    float hotSpine = clamp(innerBeadSpine * 0.72 + cornerHighlight * 0.88 + crackVeinMask * 0.65, 0.0, 1.0)
                   * (0.65 + 0.35 * sin(uTime * 4.8 + goldWave * VTR_TAU));
    metallicGold = mix(metallicGold, uGoldGlintColor * 1.20, hotSpine);
    metallicGold += uGoldGlintColor * (goldSpec * 1.35 + cornerHighlight * 0.55);

    glassColor = mix(glassColor, metallicGold, clamp(goldMask * min(goldAmt, 1.0) * 0.94, 0.0, 0.96));
    glassColor += metallicGold * goldMask * goldAmt * (0.48 + 0.36 * polish);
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

  // Hand-brushed urushi lacquer & molten gold bead thickness modulation + corner/endpoint pooling
  float endProximity = 1.0 - smoothstep(0.0, 0.16, min(vUv.x, 1.0 - vUv.x));
  float cornerPool = endProximity * hasRibbonWidth * (0.65 + 0.35 * sin(vUv.y * VTR_PI));
  float beadNoise = vtrFbm(vec2(alongCoord * 1.5 - uTime * uFlowSpeed * 0.5, uTime * 0.22));
  float dynamicEdge = clamp(0.74 + 0.22 * beadNoise + cornerPool * 0.14, 0.55, 0.99);
  float ribbonAlpha = 1.0 - smoothstep(dynamicEdge * 0.64, dynamicEdge, radialCross);
  float urushiSkirt = smoothstep(dynamicEdge * 0.66, dynamicEdge * 0.94, radialCross) * ribbonAlpha;

  // Greybox clean drafting cut line
  float dash = step(0.28, fract(alongCoord * 1.6 - uTime * 0.8));
  vec3 greyLine = uGreyWireColor * (0.8 + 0.2 * dash);

  // 3D cylindrical meniscus normal across the molten gold bead for razor-sharp liquid metallic specular
  float normY = clamp(signedCross / max(dynamicEdge, 0.1), -1.0, 1.0);
  float normZ = sqrt(max(1.0 - normY * normY, 0.0));
  float metalRipple = (vtrNoise(vec2(alongCoord * 7.2 - uTime * uFlowSpeed * 2.8, signedCross * 3.4)) - 0.5) * 0.38;
  vec3 beadNormal = normalize(vec3(metalRipple, normY * 0.90, normZ));
  vec3 lightVec = normalize(vec3(-0.32, 0.56, 0.76));
  float metalSpecBroad = pow(max(dot(beadNormal, lightVec), 1e-4), 16.0);
  float metalSpecSharp = pow(max(dot(beadNormal, lightVec), 1e-4), 68.0);

  float flowPulse = sin(alongCoord * 3.6 - uTime * uFlowSpeed * 2.7 + beadNoise * 5.2) * 0.5 + 0.5;
  float breath = 0.88 + 0.12 * sin(uTime * uPulseSpeed * 2.5 + alongCoord * 0.8);

  // Deep burnished urushi-bronze contact rim -> 24k liquid Venetian gold -> hot solder core -> razor specular crest
  vec3 goldBody = mix(uBronzeColor * 0.42, uGoldColor * 1.08, 1.0 - smoothstep(0.24, 0.92, radialCross));
  goldBody = mix(goldBody, uBronzeColor * 0.30, urushiSkirt * 0.75);
  goldBody = mix(goldBody, uSolderColor * 1.15, clamp((flowPulse * 0.62 + cornerPool * 0.48) * normZ, 0.0, 1.0));
  goldBody += uGlintColor * (metalSpecBroad * 0.82 + metalSpecSharp * 1.55) * (0.95 + 0.35 * flowPulse + 0.45 * cornerPool);
  goldBody += uCoreColor * pow(max(normZ, 1e-4), 6.0) * (0.28 + 0.42 * cornerPool);

  // Kinpun (24k gold-dust flecks sparkling along the flowing molten vein & corner pools)
  float sparkleField = vtrNoise(vec2(alongCoord * 22.0 - uTime * uFlowSpeed * 3.6, signedCross * 8.0));
  float kinpunSparkle = smoothstep(0.81, 0.96, sparkleField) * normZ;
  goldBody += uCoreColor * kinpunSparkle * (1.50 + 0.55 * polish);

  goldBody *= breath * uIntensity * vVertColor * (0.90 + 0.42 * richness + 0.20 * polish);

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

  // Support Mesh/InstancedMesh streams & CircleGeometry glass-bead droplets + THREE.Points clouds
  vec2 localUv = uIsPoints > 0.5 ? vec2(gl_PointCoord.x, 1.0 - gl_PointCoord.y) : vUv;
  vec2 beadDelta = (localUv - 0.5) * 2.0;
  float beadR = length(beadDelta);
  float pointMask = 1.0;
  if (uIsPoints > 0.5) {
    if (beadR > 1.0) discard;
    pointMask = 1.0 - smoothstep(0.76, 1.0, beadR);
  }
  float beadInside = 1.0 - smoothstep(0.92, 1.04, beadR);
  float dropletLens = max(1.0 - beadR * beadR, 0.0) * beadInside;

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

  // 3D Murano glass-bead lens normal for spherical specular catchlight & vivid internal refraction
  float beadZ = sqrt(max(1.0 - min(dot(beadDelta, beadDelta), 0.98), 0.02));
  vec2 liquidPerturb = vec2(fbmA - 0.5, fbmB - 0.5) * 0.24;
  vec3 beadNormal = normalize(vec3(beadDelta * 0.88 + liquidPerturb, beadZ));
  vec3 beadKeyLight = normalize(vec3(-0.46, 0.70, 0.54));
  vec3 beadView = vec3(0.0, 0.0, 1.0);
  vec3 beadHalf = normalize(beadKeyLight + beadView);

  float beadFresnel = pow(max(1.0 - beadNormal.z, 1e-4), 2.1) * beadInside;
  float beadSpecSharp = pow(max(dot(beadNormal, beadHalf), 1e-4), 92.0) * beadInside;
  float beadSpecSoft = pow(max(dot(beadNormal, beadHalf), 1e-4), 18.0) * beadInside;
  float beadPinGlint = pow(max(dot(beadNormal, normalize(vec3(0.46, -0.54, 0.70))), 1e-4), 72.0) * beadInside;

  // Lower-right transmitted internal caustic crescent (refracted sunlight focused inside a glass bead)
  vec2 refractFocusDir = normalize(vec2(0.52, -0.85));
  float internalCausticCrescent = smoothstep(-0.08, 0.88, dot(beadDelta, refractFocusDir))
                                * smoothstep(0.22, 0.82, beadR)
                                * (1.0 - smoothstep(0.84, 1.0, beadR));

  float crossRibbon = step(0.002, localUv.y) * step(localUv.y, 0.998) * (abs(localUv.y - 0.5) * 2.0);
  float bankFoam = smoothstep(0.62, 0.96, crossRibbon) * (0.5 + 0.5 * fbmB);

  // Deep jewel abyssal cobalt rim -> vibrant cobalt-turquoise internal refraction -> silky seafoam filaments
  vec3 waterBody = mix(uAbyssColor * 0.82, uDeepColor * 1.18, 0.28 + 0.72 * fbmA);
  float turquoiseShift = clamp(fbmB * 0.68 + smoothCaustic * 0.62 + dropletLens * 0.55 + internalCausticCrescent * 0.85, 0.0, 1.0);
  waterBody = mix(waterBody, uShimmerColor * 1.28, turquoiseShift);

  // Deepen the grazing meniscus rim like real blown cobalt glass beads for crisp edge readability
  waterBody = mix(waterBody, uAbyssColor * 0.62, beadFresnel * 0.58 * richness);
  // Vivid turquoise-cyan internal caustic glow in the lower-right refracted belly of the bead
  waterBody += mix(uShimmerColor, uFoamColor, 0.42) * internalCausticCrescent * (0.72 + 0.28 * polish) * richness;

  float filamentCrest = pow(max(liquidRibbon * fbmB, 1e-4), 2.5) * 1.38;
  float foamMask = clamp((filamentCrest + smoothCaustic * 0.48 + bankFoam * 0.55) * uFoamAmount, 0.0, 1.0);
  waterBody = mix(waterBody, uFoamColor, foamMask * (0.38 + 0.52 * richness));

  // Glass-bead glossy top-left specular catchlight + sunlit micro-glints
  float glintNoise = vtrNoise(currentB * 3.8);
  float sunGlint = smoothstep(0.83, 0.97, glintNoise) * (0.5 + 0.5 * liquidRibbon);
  vec3 beadSpecTint = mix(uFoamColor, vec3(1.0), 0.72);
  waterBody += beadSpecTint * (beadSpecSharp * 1.65 + beadSpecSoft * 0.30 + beadPinGlint * 0.48) * (0.85 + 0.30 * polish) * richness;
  waterBody += mix(uFoamColor, uGoldGlintColor, 0.22) * sunGlint * (0.95 + 0.35 * polish) * richness;
  waterBody *= vVertColor;

  // Greybox functional prototype blue stream
  float flowChevron = step(0.62, fract(sAlong * 2.2 - waterTime * 0.85));
  vec3 greyWater = mix(uGreyWaterColor, uGreyWaterColor * 1.32, flowChevron * 0.35);

  vec3 finalColor = mix(waterBody, greyWater, grey);
  float softStreamBank = 1.0 - smoothstep(0.88, 1.0, crossRibbon) * 0.24;
  float finalAlpha = clamp((uOpacity + foamMask * 0.08 + beadSpecSharp * 0.14) * pointMask * softStreamBank, 0.0, 1.0);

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
  vec2 warpedP = p + (warpA - 0.5) * 1.48;
  float magmaField = vtrFbm(warpedP * 1.65 - vec2(0.0, magmaTime * 0.28));

  // Multi-scale tectonic Voronoi basalt crust plates & scorching ruby-gold fissures
  vec3 crustCells = vtrVoronoi(warpedP * 1.75, 0.90);
  vec3 subCrust = vtrVoronoi(warpedP * 3.85 + vec2(3.7, -2.1), 0.92);
  float primaryFissure = 1.0 - smoothstep(0.008, 0.105, crustCells.y);
  float incandescentSpine = 1.0 - smoothstep(0.003, 0.036, crustCells.y);
  float branchFissure = (1.0 - smoothstep(0.005, 0.056, subCrust.y)) * smoothstep(0.30, 0.78, magmaField);
  float bubblePulse = sin(magmaTime * 2.4 + crustCells.z * VTR_TAU) * 0.5 + 0.5;
  float hotPocket = (1.0 - smoothstep(0.04, 0.20, crustCells.x)) * pow(max(bubblePulse, 1e-4), 2.8) * 0.72;

  // Deep blackened cooled basalt plates with subtle volcanic slag micro-relief
  float basaltRelief = vtrFbm(warpedP * 6.8 + vec2(1.9, -4.3));
  vec3 blackenedBasalt = mix(vec3(0.012, 0.007, 0.010), uCrustColor * 0.34, basaltRelief * 0.78);
  // Subtle volcanic obsidian sheen along plate ridges away from fissures
  float crustMask = smoothstep(0.05, 0.22, crustCells.y);
  blackenedBasalt += vec3(0.045, 0.020, 0.024) * smoothstep(0.62, 0.92, basaltRelief) * crustMask;

  float veinHeat = clamp(
    primaryFissure * 1.08 + branchFissure * 0.72 + incandescentSpine * 0.55 + hotPocket * 0.85 + magmaField * 0.24,
    0.0,
    1.65
  ) * uHeatIntensity;

  vec3 lavaGlass = mix(blackenedBasalt, uCrustColor * 0.85, smoothstep(0.14, 0.36, veinHeat));
  lavaGlass = mix(lavaGlass, uRubyColor * 1.38, smoothstep(0.32, 0.66, veinHeat));
  lavaGlass = mix(lavaGlass, uEmberColor * 1.55, smoothstep(0.62, 0.96, veinHeat));
  lavaGlass = mix(lavaGlass, uCoreColor * 1.85, smoothstep(0.92, 1.32, veinHeat) * (0.78 + 0.26 * polish));
  // Extra white-hot molten ruby-gold core flash directly along the deepest magma vein centerlines
  lavaGlass += mix(uEmberColor, uCoreColor * 1.75, 0.72) * (incandescentSpine * 0.85 + branchFissure * 0.38) * uHeatIntensity * (0.85 + 0.25 * polish);

  // Vitray beveled ruby sheen & dark iron lead came rim
  float unitUv = step(-0.002, vUv.x) * step(vUv.x, 1.002) * step(-0.002, vUv.y) * step(vUv.y, 1.002);
  float edgeDist = min(min(vUv.x, 1.0 - vUv.x), min(vUv.y, 1.0 - vUv.y));
  float bevel = (1.0 - smoothstep(0.0, 0.075, edgeDist)) * unitUv;
  float fresnel = pow(max(1.0 - abs(dot(normalize(vWorldNormal), normalize(vViewDir))), 1e-4), 2.5);

  lavaGlass += mix(uEmberColor, uCoreColor, 0.35) * (fresnel * 0.42 + bevel * 0.30) * richness;
  lavaGlass = mix(lavaGlass, uLeadColor * 0.72, smoothstep(0.78, 0.98, bevel) * 0.74 * richness);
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
