import * as THREE from 'three';
import {
  CELL,
  GRAVITY,
  Mat,
  WORLD_H,
  WORLD_W,
  type VfxEvent,
} from '../sim/types.ts';
import {
  createRng,
  generateVoronoiSplinters,
  type Rng,
  type VoronoiSplinter,
} from '../sim/math.ts';
import {
  PALETTE,
  PALETTE_HEX,
  VISUAL_PHASE_CONFIGS,
  type VisualPhase,
  getVisualPhase,
  phaseToUniformValue,
  samplePrismSpectrum,
} from './palette.ts';
import {
  type AmberExplosionUniforms,
  type KintsugiSeamUniforms,
  type TypedShaderMaterial,
  type VoronoiSplinterUniforms,
  createAmberExplosionMaterial,
  createKintsugiSeamMaterial,
  createVoronoiSplinterMaterial,
  updateVitreumMaterial,
} from './shaders.ts';

/**
 * VITREUM Pooled VFX Particle, Kintsugi Weld, Shockwave & 3D Voronoi Shatter System
 *
 * Architecture guarantees:
 * - Zero per-frame heap allocations (Struct-of-Arrays typed buffers + pre-allocated object pools).
 * - Deterministic mulberry32 PRNG (zero Math.random / wall-clock calls).
 * - Seamless 4-phase visual transformation: clean technical wireframe/flat indicators in 'greybox',
 *   readable flat tones in 'mechanics', and full Venetian Murano glass & 24k Kintsugi gold in 'shaders'/'final'.
 */

export interface VfxSystemOptions {
  /** Initial deterministic PRNG seed. */
  seed?: number;
  /**
   * Coordinate convention for vertical motion.
   * `false` (default): standard Three.js `+Y` is UP (gravity pulls `-Y`, steam/victory rises `+Y`).
   * `true`: screen-space `+Y` is DOWN (gravity pulls `+Y`, steam/victory rises `-Y`).
   */
  yDown?: boolean;
  /** Initial visual phase. */
  phase?: VisualPhase;
}

// ---------------------------------------------------------------------------
// Pool Capacities & Constants
// ---------------------------------------------------------------------------

const SPARK_CAPACITY = 1024;
const PLUME_CAPACITY = 384;
const WELD_POOL_SIZE = 16;
const WAVE_POOL_SIZE = 14;
const SPLINTER_POOL_SIZE = 160;

/** Max convex polygon vertices per Voronoi cell (clipped rectangle <= 14). */
const MAX_SPLINTER_POLY_VERTS = 14;
/**
 * Front fan: (N - 2) tris = 12
 * Back fan:  (N - 2) tris = 12
 * Side rim:  2 * N tris   = 28
 * Total max triangles = 52 -> 156 vertices.
 */
const MAX_SPLINTER_TRIS = (MAX_SPLINTER_POLY_VERTS - 2) * 2 + MAX_SPLINTER_POLY_VERTS * 2;
const MAX_SPLINTER_VERTS = MAX_SPLINTER_TRIS * 3;

const SPARK_BEHAVIOR_BALLISTIC = 0;
const SPARK_BEHAVIOR_BUOYANT_GOLD = 1;
const SPARK_BEHAVIOR_LEAF_FLUTTER = 2;
const SPARK_BEHAVIOR_AMBER_STASIS = 3;

const PLUME_BEHAVIOR_STEAM = 0;
const PLUME_BEHAVIOR_SUNBEAM = 1;

// Module-level scratch math singletons (zero per-frame GC)
const _mat4 = new THREE.Matrix4();
const _pos = new THREE.Vector3();
const _scale = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _euler = new THREE.Euler();
const _color = new THREE.Color();
const _colorB = new THREE.Color();

// ---------------------------------------------------------------------------
// Custom Instanced Particle Shaders (Faceted Jewel Sparks & Billowing Plumes)
// ---------------------------------------------------------------------------

interface InstancedParticleUniforms {
  [uniform: string]: THREE.IUniform;
  uTime: THREE.IUniform<number>;
  uPhase: THREE.IUniform<number>;
  uGreybox: THREE.IUniform<number>;
  uGreyColor: THREE.IUniform<THREE.Color>;
}

const INSTANCED_PARTICLE_VERTEX = /* glsl */ `
attribute float aInstanceAlpha;
attribute float aInstanceSeed;

varying vec2 vUv;
varying vec3 vLocalPos;
varying vec3 vWorldNormal;
varying vec3 vColor;
varying float vAlpha;
varying float vSeed;

void main() {
  vUv = uv;
  vLocalPos = position;
  vAlpha = aInstanceAlpha;
  vSeed = aInstanceSeed;

  vec3 col = vec3(1.0);
  #ifdef USE_INSTANCING_COLOR
    col = instanceColor;
  #endif
  vColor = col;

  vec4 localPos = vec4(position, 1.0);
  vec3 localNorm = normal;
  #ifdef USE_INSTANCING
    localPos = instanceMatrix * localPos;
    localNorm = mat3(instanceMatrix) * localNorm;
  #endif

  vec3 worldNorm = mat3(modelMatrix) * localNorm;
  float nLen = length(worldNorm);
  vWorldNormal = nLen > 1e-5 ? (worldNorm / nLen) : vec3(0.0, 0.0, 1.0);

  gl_Position = projectionMatrix * modelViewMatrix * localPos;
}
`;

const SPARK_PARTICLE_FRAGMENT = /* glsl */ `
uniform float uTime;
uniform float uPhase;
uniform float uGreybox;
uniform vec3 uGreyColor;

varying vec2 vUv;
varying vec3 vLocalPos;
varying vec3 vWorldNormal;
varying vec3 vColor;
varying float vAlpha;
varying float vSeed;

void main() {
  if (vAlpha <= 0.002) discard;

  float phaseGrey = 1.0 - smoothstep(0.0, 1.15, uPhase);
  float grey = clamp(max(uGreybox, phaseGrey), 0.0, 1.0);
  float richness = clamp(smoothstep(0.75, 1.95, uPhase) * (1.0 - uGreybox), 0.0, 1.0);

  vec3 N = normalize(vWorldNormal);
  vec3 L = normalize(vec3(-0.42, 0.78, 0.46));
  vec3 V = vec3(0.0, 0.0, 1.0);
  vec3 H = normalize(L + V);

  float facetDiff = 0.52 + 0.48 * clamp(abs(dot(N, L)), 0.0, 1.0);
  float spec = pow(max(abs(dot(N, H)), 1e-4), 28.0);
  float twinkle = 0.78 + 0.22 * sin(uTime * 16.0 + vSeed * 6.2831853);

  float coreDist = length(vLocalPos.xy);
  float hotCore = 1.0 - smoothstep(0.0, 0.55, coreDist);

  vec3 jewelCol = vColor * facetDiff * twinkle;
  jewelCol += mix(vColor, vec3(1.0, 0.98, 0.92), 0.65) * (spec * 1.15 + hotCore * 0.45) * richness;

  // Greybox mode: crisp minimal technical drafting diamond outline / flat tone
  float edgeBorder = smoothstep(0.56, 0.76, abs(vLocalPos.x) + abs(vLocalPos.y));
  vec3 greyCol = mix(uGreyColor * 0.65, uGreyColor * 1.15, edgeBorder);

  vec3 finalCol = mix(jewelCol, greyCol, grey);
  float finalAlpha = clamp(vAlpha * mix(1.0, 0.82, grey), 0.0, 1.0);

  gl_FragColor = vec4(max(finalCol, vec3(0.0)), finalAlpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

const PLUME_PARTICLE_FRAGMENT = /* glsl */ `
uniform float uTime;
uniform float uPhase;
uniform float uGreybox;
uniform vec3 uGreyColor;

varying vec2 vUv;
varying vec3 vLocalPos;
varying vec3 vColor;
varying float vAlpha;
varying float vSeed;

float plumeHash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float plumeNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(plumeHash(i), plumeHash(i + vec2(1.0, 0.0)), u.x),
    mix(plumeHash(i + vec2(0.0, 1.0)), plumeHash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

void main() {
  if (vAlpha <= 0.002) discard;

  float phaseGrey = 1.0 - smoothstep(0.0, 1.15, uPhase);
  float grey = clamp(max(uGreybox, phaseGrey), 0.0, 1.0);
  float richness = clamp(smoothstep(0.75, 1.95, uPhase) * (1.0 - uGreybox), 0.0, 1.0);

  vec2 centered = (vUv - 0.5) * 2.0;
  float r = length(centered);
  if (r > 1.0) discard;

  float swirl = plumeNoise(centered * 2.4 + vec2(vSeed * 11.3, -uTime * 0.75)) * 0.55
              + plumeNoise(centered * 4.8 - vec2(uTime * 0.45, vSeed * 7.1)) * 0.45;

  float softMask = (1.0 - smoothstep(0.28, 0.98, r + (swirl - 0.5) * 0.24 * richness));
  vec3 softCol = vColor * (0.84 + 0.30 * swirl * richness);

  // Greybox mode: clean technical concentric wireframe ring
  float wireRing = 1.0 - smoothstep(0.0, 0.11, abs(r - 0.76));
  vec3 greyCol = uGreyColor * 0.9;
  float greyMask = clamp(wireRing * 0.85 + (1.0 - smoothstep(0.0, 0.8, r)) * 0.18, 0.0, 1.0);

  vec3 finalCol = mix(softCol, greyCol, grey);
  float finalAlpha = clamp(vAlpha * mix(softMask, greyMask, grey), 0.0, 1.0);
  if (finalAlpha <= 0.002) discard;

  gl_FragColor = vec4(max(finalCol, vec3(0.0)), finalAlpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

// ---------------------------------------------------------------------------
// Pooled Slot Definitions
// ---------------------------------------------------------------------------

interface PooledWeldSlot {
  active: boolean;
  age: number;
  duration: number;
  x: number;
  y: number;
  w: number;
  h: number;
  group: THREE.Group;
  edges: [THREE.Mesh, THREE.Mesh, THREE.Mesh, THREE.Mesh]; // top, right, bottom, left
  corners: [THREE.Mesh, THREE.Mesh, THREE.Mesh, THREE.Mesh];
  material: TypedShaderMaterial<KintsugiSeamUniforms>;
}

interface PooledWaveSlot {
  active: boolean;
  age: number;
  duration: number;
  x: number;
  y: number;
  maxRadius: number;
  isFrozen: boolean;
  mesh: THREE.Mesh;
  material: TypedShaderMaterial<AmberExplosionUniforms>;
}

interface PooledSplinterSlot {
  active: boolean;
  age: number;
  maxLife: number;
  spawnX: number;
  spawnY: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  rx: number;
  ry: number;
  rz: number;
  wx: number;
  wy: number;
  wz: number;
  geometry: THREE.BufferGeometry;
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  wireGeometry: THREE.BufferGeometry;
  wirePositions: Float32Array;
  mesh: THREE.Mesh;
  wireLoop: THREE.LineLoop;
  material: TypedShaderMaterial<VoronoiSplinterUniforms>;
}

// ---------------------------------------------------------------------------
// Procedural Faceted Jewel Geometry Builder (Built once at startup)
// ---------------------------------------------------------------------------

function createDiamondSparkGeometry(): THREE.BufferGeometry {
  // 3D 6-vertex bipyramid / faceted diamond cut (8 crisp crystal triangles)
  const geo = new THREE.OctahedronGeometry(0.55, 0);
  geo.scale(0.85, 1.25, 0.55);
  geo.computeVertexNormals();
  return geo;
}

function createPlumeDiscGeometry(): THREE.BufferGeometry {
  // 16-segment disc with UVs in [0..1] for soft scalloped steam clouds & sunbeam shafts
  return new THREE.CircleGeometry(0.5, 16);
}

function matToDefaultHex(mat: Mat): string {
  switch (mat) {
    case Mat.Ice:
      return PALETTE_HEX.glacierGlass;
    case Mat.Lava:
    case Mat.Flame:
      return PALETTE_HEX.rubyLava;
    case Mat.Amber:
      return PALETTE_HEX.amberTime;
    case Mat.Emerald:
      return PALETTE_HEX.emeraldPrism;
    case Mat.Ivory:
      return PALETTE_HEX.ivoryParchment;
    case Mat.Basalt:
    case Mat.Obsidian:
      return PALETTE_HEX.leadPewterBevel;
    case Mat.Clear:
    case Mat.Crystal:
    case Mat.CrystalDouble:
    case Mat.MirrorSlash:
    case Mat.MirrorBack:
    default:
      return PALETTE_HEX.crystalClear;
  }
}

// ---------------------------------------------------------------------------
// VfxSystem Implementation
// ---------------------------------------------------------------------------

export class VfxSystem extends THREE.Group {
  private visualPhase: VisualPhase;
  private yDown: boolean;
  private simTime = 0;
  private rngState: number;
  private readonly fallbackRng: Rng;

  // --- 1. Pooled Diamond/Crystal Spark InstancedMesh (Struct-of-Arrays) ---
  private sparkCount = 0;
  private readonly sparkMesh: THREE.InstancedMesh;
  private readonly sparkMaterial: THREE.ShaderMaterial & { uniforms: InstancedParticleUniforms };
  private readonly sparkAlphaAttr: THREE.InstancedBufferAttribute;
  private readonly sparkSeedAttr: THREE.InstancedBufferAttribute;
  private readonly sparkAlphas = new Float32Array(SPARK_CAPACITY);
  private readonly sparkSeeds = new Float32Array(SPARK_CAPACITY);

  private readonly spX = new Float32Array(SPARK_CAPACITY);
  private readonly spY = new Float32Array(SPARK_CAPACITY);
  private readonly spZ = new Float32Array(SPARK_CAPACITY);
  private readonly spVx = new Float32Array(SPARK_CAPACITY);
  private readonly spVy = new Float32Array(SPARK_CAPACITY);
  private readonly spVz = new Float32Array(SPARK_CAPACITY);
  private readonly spRx = new Float32Array(SPARK_CAPACITY);
  private readonly spRy = new Float32Array(SPARK_CAPACITY);
  private readonly spRz = new Float32Array(SPARK_CAPACITY);
  private readonly spWx = new Float32Array(SPARK_CAPACITY);
  private readonly spWy = new Float32Array(SPARK_CAPACITY);
  private readonly spWz = new Float32Array(SPARK_CAPACITY);
  private readonly spAge = new Float32Array(SPARK_CAPACITY);
  private readonly spMaxLife = new Float32Array(SPARK_CAPACITY);
  private readonly spSizeX = new Float32Array(SPARK_CAPACITY);
  private readonly spSizeY = new Float32Array(SPARK_CAPACITY);
  private readonly spGravScale = new Float32Array(SPARK_CAPACITY);
  private readonly spDrag = new Float32Array(SPARK_CAPACITY);
  private readonly spR = new Float32Array(SPARK_CAPACITY);
  private readonly spG = new Float32Array(SPARK_CAPACITY);
  private readonly spB = new Float32Array(SPARK_CAPACITY);
  private readonly spSeed = new Float32Array(SPARK_CAPACITY);
  private readonly spBehavior = new Uint8Array(SPARK_CAPACITY);

  // --- 2. Pooled Steam & Cathedral Sunbeam Plume InstancedMesh (SoA) ---
  private plumeCount = 0;
  private readonly plumeMesh: THREE.InstancedMesh;
  private readonly plumeMaterial: THREE.ShaderMaterial & { uniforms: InstancedParticleUniforms };
  private readonly plumeAlphaAttr: THREE.InstancedBufferAttribute;
  private readonly plumeSeedAttr: THREE.InstancedBufferAttribute;
  private readonly plumeAlphas = new Float32Array(PLUME_CAPACITY);
  private readonly plumeSeeds = new Float32Array(PLUME_CAPACITY);

  private readonly plX = new Float32Array(PLUME_CAPACITY);
  private readonly plY = new Float32Array(PLUME_CAPACITY);
  private readonly plZ = new Float32Array(PLUME_CAPACITY);
  private readonly plVx = new Float32Array(PLUME_CAPACITY);
  private readonly plVy = new Float32Array(PLUME_CAPACITY);
  private readonly plRot = new Float32Array(PLUME_CAPACITY);
  private readonly plWRot = new Float32Array(PLUME_CAPACITY);
  private readonly plAge = new Float32Array(PLUME_CAPACITY);
  private readonly plMaxLife = new Float32Array(PLUME_CAPACITY);
  private readonly plStartW = new Float32Array(PLUME_CAPACITY);
  private readonly plEndW = new Float32Array(PLUME_CAPACITY);
  private readonly plStartH = new Float32Array(PLUME_CAPACITY);
  private readonly plEndH = new Float32Array(PLUME_CAPACITY);
  private readonly plR = new Float32Array(PLUME_CAPACITY);
  private readonly plG = new Float32Array(PLUME_CAPACITY);
  private readonly plB = new Float32Array(PLUME_CAPACITY);
  private readonly plPeakAlpha = new Float32Array(PLUME_CAPACITY);
  private readonly plSeed = new Float32Array(PLUME_CAPACITY);
  private readonly plBehavior = new Uint8Array(PLUME_CAPACITY);

  // --- 3. Pooled Kintsugi Liquid Gold Weld Frames ---
  private readonly weldSharedEdgeGeo: THREE.PlaneGeometry;
  private readonly weldSharedCornerGeo: THREE.CircleGeometry;
  private readonly weldPool: PooledWeldSlot[] = [];
  private weldCursor = 0;

  // --- 4. Pooled Amber / Fireball Shockwave Meshes ---
  private readonly waveSharedGeo: THREE.PlaneGeometry;
  private readonly wavePool: PooledWaveSlot[] = [];
  private waveCursor = 0;

  // --- 5. Pooled 3D Convex Voronoi Splinters ---
  private readonly splinterWireMaterial: THREE.LineBasicMaterial;
  private readonly splinterPool: PooledSplinterSlot[] = [];
  private splinterCursor = 0;

  constructor(options: VfxSystemOptions = {}) {
    super();
    this.name = 'VitreumVfxSystem';
    this.visualPhase = options.phase ?? getVisualPhase();
    this.yDown = options.yDown ?? false;
    this.rngState = (options.seed ?? 0x517cc1b7) >>> 0;
    this.fallbackRng = createRng(this.rngState);

    const phaseCfg = VISUAL_PHASE_CONFIGS[this.visualPhase];

    // 1. Initialize Faceted Diamond Spark InstancedMesh
    const sparkGeo = createDiamondSparkGeometry();
    this.sparkAlphaAttr = new THREE.InstancedBufferAttribute(this.sparkAlphas, 1);
    this.sparkAlphaAttr.setUsage(THREE.DynamicDrawUsage);
    this.sparkSeedAttr = new THREE.InstancedBufferAttribute(this.sparkSeeds, 1);
    this.sparkSeedAttr.setUsage(THREE.DynamicDrawUsage);
    sparkGeo.setAttribute('aInstanceAlpha', this.sparkAlphaAttr);
    sparkGeo.setAttribute('aInstanceSeed', this.sparkSeedAttr);

    this.sparkMaterial = new THREE.ShaderMaterial({
      name: 'VitreumInstancedSparkMaterial',
      uniforms: {
        uTime: { value: 0 },
        uPhase: { value: phaseCfg.uPhase },
        uGreybox: { value: phaseCfg.uGreybox },
        uGreyColor: { value: PALETTE.greyboxWire.clone() },
      },
      vertexShader: INSTANCED_PARTICLE_VERTEX,
      fragmentShader: SPARK_PARTICLE_FRAGMENT,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    }) as THREE.ShaderMaterial & { uniforms: InstancedParticleUniforms };

    this.sparkMesh = new THREE.InstancedMesh(sparkGeo, this.sparkMaterial, SPARK_CAPACITY);
    this.sparkMesh.name = 'VfxSparkInstancedPool';
    this.sparkMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.sparkMesh.frustumCulled = false;
    for (let i = 0; i < SPARK_CAPACITY; i++) {
      this.sparkMesh.setColorAt(i, PALETTE.sunbeamCrown);
    }
    if (this.sparkMesh.instanceColor) {
      this.sparkMesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    }
    this.sparkMesh.count = 0;
    this.sparkMesh.renderOrder = 82;
    this.add(this.sparkMesh);

    // 2. Initialize Billowing Steam & Sunbeam Plume InstancedMesh
    const plumeGeo = createPlumeDiscGeometry();
    this.plumeAlphaAttr = new THREE.InstancedBufferAttribute(this.plumeAlphas, 1);
    this.plumeAlphaAttr.setUsage(THREE.DynamicDrawUsage);
    this.plumeSeedAttr = new THREE.InstancedBufferAttribute(this.plumeSeeds, 1);
    this.plumeSeedAttr.setUsage(THREE.DynamicDrawUsage);
    plumeGeo.setAttribute('aInstanceAlpha', this.plumeAlphaAttr);
    plumeGeo.setAttribute('aInstanceSeed', this.plumeSeedAttr);

    this.plumeMaterial = new THREE.ShaderMaterial({
      name: 'VitreumInstancedPlumeMaterial',
      uniforms: {
        uTime: { value: 0 },
        uPhase: { value: phaseCfg.uPhase },
        uGreybox: { value: phaseCfg.uGreybox },
        uGreyColor: { value: PALETTE.greyboxShard.clone() },
      },
      vertexShader: INSTANCED_PARTICLE_VERTEX,
      fragmentShader: PLUME_PARTICLE_FRAGMENT,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      side: THREE.DoubleSide,
      blending: THREE.NormalBlending,
    }) as THREE.ShaderMaterial & { uniforms: InstancedParticleUniforms };

    this.plumeMesh = new THREE.InstancedMesh(plumeGeo, this.plumeMaterial, PLUME_CAPACITY);
    this.plumeMesh.name = 'VfxPlumeInstancedPool';
    this.plumeMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.plumeMesh.frustumCulled = false;
    for (let i = 0; i < PLUME_CAPACITY; i++) {
      this.plumeMesh.setColorAt(i, PALETTE.ivoryParchment);
    }
    if (this.plumeMesh.instanceColor) {
      this.plumeMesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    }
    this.plumeMesh.count = 0;
    this.plumeMesh.renderOrder = 80;
    this.add(this.plumeMesh);

    // 3. Pre-allocate Kintsugi Weld Perimeter Ribbon Pool
    this.weldSharedEdgeGeo = new THREE.PlaneGeometry(1, 1, 12, 1);
    this.weldSharedCornerGeo = new THREE.CircleGeometry(0.5, 12);
    for (let i = 0; i < WELD_POOL_SIZE; i++) {
      const mat = createKintsugiSeamMaterial({
        phase: this.visualPhase,
        intensity: 1.9,
        flowSpeed: 2.4,
        pulseSpeed: 1.6,
        blending: THREE.AdditiveBlending,
      });
      const group = new THREE.Group();
      group.name = `VfxKintsugiWeld_${i}`;
      group.visible = false;
      group.renderOrder = 79;

      const edges: [THREE.Mesh, THREE.Mesh, THREE.Mesh, THREE.Mesh] = [
        new THREE.Mesh(this.weldSharedEdgeGeo, mat),
        new THREE.Mesh(this.weldSharedEdgeGeo, mat),
        new THREE.Mesh(this.weldSharedEdgeGeo, mat),
        new THREE.Mesh(this.weldSharedEdgeGeo, mat),
      ];
      const corners: [THREE.Mesh, THREE.Mesh, THREE.Mesh, THREE.Mesh] = [
        new THREE.Mesh(this.weldSharedCornerGeo, mat),
        new THREE.Mesh(this.weldSharedCornerGeo, mat),
        new THREE.Mesh(this.weldSharedCornerGeo, mat),
        new THREE.Mesh(this.weldSharedCornerGeo, mat),
      ];

      for (let e = 0; e < 4; e++) {
        edges[e].frustumCulled = false;
        corners[e].frustumCulled = false;
        group.add(edges[e]);
        group.add(corners[e]);
      }
      this.add(group);

      this.weldPool.push({
        active: false,
        age: 0,
        duration: 0.68,
        x: 0,
        y: 0,
        w: 100,
        h: 100,
        group,
        edges,
        corners,
        material: mat,
      });
    }

    // 4. Pre-allocate Amber / Fireball Shockwave Pool
    this.waveSharedGeo = new THREE.PlaneGeometry(2, 2, 1, 1);
    for (let i = 0; i < WAVE_POOL_SIZE; i++) {
      const mat = createAmberExplosionMaterial({
        phase: this.visualPhase,
        progress: 0,
        frozen: 0,
        intensity: 1.25,
      });
      const mesh = new THREE.Mesh(this.waveSharedGeo, mat);
      mesh.name = `VfxExplosionWave_${i}`;
      mesh.visible = false;
      mesh.frustumCulled = false;
      mesh.renderOrder = 81;
      this.add(mesh);

      this.wavePool.push({
        active: false,
        age: 0,
        duration: 0.45,
        x: 0,
        y: 0,
        maxRadius: 140,
        isFrozen: false,
        mesh,
        material: mat,
      });
    }

    // 5. Pre-allocate 3D Convex Voronoi Splinter Pool
    this.splinterWireMaterial = new THREE.LineBasicMaterial({
      color: PALETTE.greyboxWire,
      transparent: true,
      opacity: 0.88,
      depthWrite: false,
    });

    for (let i = 0; i < SPLINTER_POOL_SIZE; i++) {
      const positions = new Float32Array(MAX_SPLINTER_VERTS * 3);
      const normals = new Float32Array(MAX_SPLINTER_VERTS * 3);
      const uvs = new Float32Array(MAX_SPLINTER_VERTS * 2);

      const geometry = new THREE.BufferGeometry();
      const posAttr = new THREE.BufferAttribute(positions, 3);
      const normAttr = new THREE.BufferAttribute(normals, 3);
      const uvAttr = new THREE.BufferAttribute(uvs, 2);
      posAttr.setUsage(THREE.DynamicDrawUsage);
      normAttr.setUsage(THREE.DynamicDrawUsage);
      uvAttr.setUsage(THREE.DynamicDrawUsage);
      geometry.setAttribute('position', posAttr);
      geometry.setAttribute('normal', normAttr);
      geometry.setAttribute('uv', uvAttr);
      geometry.setDrawRange(0, 0);

      const wirePositions = new Float32Array(MAX_SPLINTER_POLY_VERTS * 3);
      const wireGeometry = new THREE.BufferGeometry();
      const wirePosAttr = new THREE.BufferAttribute(wirePositions, 3);
      wirePosAttr.setUsage(THREE.DynamicDrawUsage);
      wireGeometry.setAttribute('position', wirePosAttr);
      wireGeometry.setDrawRange(0, 0);

      const material = createVoronoiSplinterMaterial({
        phase: this.visualPhase,
        goldAccent: 0.58,
        glintIntensity: 1.7,
        spinSpeed: 5.0,
      });

      const mesh = new THREE.Mesh(geometry, material);
      mesh.name = `VfxVoronoiSplinter_${i}`;
      mesh.visible = false;
      mesh.frustumCulled = false;
      mesh.renderOrder = 83;

      const wireLoop = new THREE.LineLoop(wireGeometry, this.splinterWireMaterial);
      wireLoop.visible = this.visualPhase === 'greybox';
      wireLoop.frustumCulled = false;
      wireLoop.position.z = 2.4;
      mesh.add(wireLoop);

      this.add(mesh);

      this.splinterPool.push({
        active: false,
        age: 0,
        maxLife: 1.55,
        spawnX: 0,
        spawnY: 0,
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        rx: 0,
        ry: 0,
        rz: 0,
        wx: 0,
        wy: 0,
        wz: 0,
        geometry,
        positions,
        normals,
        uvs,
        wireGeometry,
        wirePositions,
        mesh,
        wireLoop,
        material,
      });
    }

    this.applyPhaseStyling(this.visualPhase);
  }

  /** Self-reference so both `scene.add(vfx)` and `scene.add(vfx.group)` work seamlessly. */
  get group(): this {
    return this;
  }

  /** Sets vertical axis direction (`false` = `+Y` up, `true` = `+Y` down). */
  setYDown(yDown: boolean): void {
    this.yDown = yDown;
  }

  /** Reseeds internal deterministic mulberry32 PRNG (e.g. from `VfxEvent.seed`). */
  setSeed(seed: number): void {
    this.rngState = seed >>> 0;
  }

  setVisualPhase(phase: VisualPhase): void {
    if (this.visualPhase === phase) return;
    this.visualPhase = phase;
    this.applyPhaseStyling(phase);
  }

  private upSign(): number {
    return this.yDown ? -1 : 1;
  }

  /** Deterministic mulberry32 float in `[0, 1)`. */
  private nextRand(): number {
    let t = (this.rngState = (this.rngState + 0x6d2b79f5) | 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  private randRange(min: number, max: number): number {
    return min + (max - min) * this.nextRand();
  }

  // -------------------------------------------------------------------------
  // Internal Low-Level Zero-GC Particle Spawners
  // -------------------------------------------------------------------------

  private spawnSpark(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    sizeX: number,
    sizeY: number,
    life: number,
    gravScale: number,
    drag: number,
    color: THREE.Color,
    behavior: number,
  ): void {
    if (this.sparkCount >= SPARK_CAPACITY) {
      // Overwrite a random older slot deterministically when saturated
      const idx = Math.floor(this.nextRand() * SPARK_CAPACITY);
      this.writeSparkSlot(
        idx,
        x,
        y,
        z,
        vx,
        vy,
        vz,
        sizeX,
        sizeY,
        life,
        gravScale,
        drag,
        color,
        behavior,
      );
      return;
    }
    const idx = this.sparkCount++;
    this.writeSparkSlot(
      idx,
      x,
      y,
      z,
      vx,
      vy,
      vz,
      sizeX,
      sizeY,
      life,
      gravScale,
      drag,
      color,
      behavior,
    );
  }

  private writeSparkSlot(
    idx: number,
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    sizeX: number,
    sizeY: number,
    life: number,
    gravScale: number,
    drag: number,
    color: THREE.Color,
    behavior: number,
  ): void {
    this.spX[idx] = x;
    this.spY[idx] = y;
    this.spZ[idx] = z;
    this.spVx[idx] = vx;
    this.spVy[idx] = vy;
    this.spVz[idx] = vz;
    this.spRx[idx] = this.randRange(0, Math.PI * 2);
    this.spRy[idx] = this.randRange(0, Math.PI * 2);
    this.spRz[idx] = this.randRange(0, Math.PI * 2);
    this.spWx[idx] = this.randRange(-11, 11);
    this.spWy[idx] = this.randRange(-11, 11);
    this.spWz[idx] = this.randRange(-9, 9);
    this.spAge[idx] = 0;
    this.spMaxLife[idx] = Math.max(0.08, life);
    this.spSizeX[idx] = sizeX;
    this.spSizeY[idx] = sizeY;
    this.spGravScale[idx] = gravScale;
    this.spDrag[idx] = drag;
    this.spR[idx] = color.r;
    this.spG[idx] = color.g;
    this.spB[idx] = color.b;
    this.spSeed[idx] = this.nextRand();
    this.spBehavior[idx] = behavior;
  }

  private removeSparkAt(idx: number): void {
    const last = --this.sparkCount;
    if (idx !== last && last >= 0) {
      this.spX[idx] = this.spX[last];
      this.spY[idx] = this.spY[last];
      this.spZ[idx] = this.spZ[last];
      this.spVx[idx] = this.spVx[last];
      this.spVy[idx] = this.spVy[last];
      this.spVz[idx] = this.spVz[last];
      this.spRx[idx] = this.spRx[last];
      this.spRy[idx] = this.spRy[last];
      this.spRz[idx] = this.spRz[last];
      this.spWx[idx] = this.spWx[last];
      this.spWy[idx] = this.spWy[last];
      this.spWz[idx] = this.spWz[last];
      this.spAge[idx] = this.spAge[last];
      this.spMaxLife[idx] = this.spMaxLife[last];
      this.spSizeX[idx] = this.spSizeX[last];
      this.spSizeY[idx] = this.spSizeY[last];
      this.spGravScale[idx] = this.spGravScale[last];
      this.spDrag[idx] = this.spDrag[last];
      this.spR[idx] = this.spR[last];
      this.spG[idx] = this.spG[last];
      this.spB[idx] = this.spB[last];
      this.spSeed[idx] = this.spSeed[last];
      this.spBehavior[idx] = this.spBehavior[last];
    }
  }

  private spawnPlume(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    startW: number,
    endW: number,
    startH: number,
    endH: number,
    life: number,
    peakAlpha: number,
    color: THREE.Color,
    behavior: number,
  ): void {
    const idx =
      this.plumeCount < PLUME_CAPACITY
        ? this.plumeCount++
        : Math.floor(this.nextRand() * PLUME_CAPACITY);

    this.plX[idx] = x;
    this.plY[idx] = y;
    this.plZ[idx] = z;
    this.plVx[idx] = vx;
    this.plVy[idx] = vy;
    this.plRot[idx] = behavior === PLUME_BEHAVIOR_SUNBEAM ? 0 : this.randRange(0, Math.PI * 2);
    this.plWRot[idx] = behavior === PLUME_BEHAVIOR_SUNBEAM ? 0 : this.randRange(-1.4, 1.4);
    this.plAge[idx] = 0;
    this.plMaxLife[idx] = Math.max(0.1, life);
    this.plStartW[idx] = startW;
    this.plEndW[idx] = endW;
    this.plStartH[idx] = startH;
    this.plEndH[idx] = endH;
    this.plR[idx] = color.r;
    this.plG[idx] = color.g;
    this.plB[idx] = color.b;
    this.plPeakAlpha[idx] = peakAlpha;
    this.plSeed[idx] = this.nextRand();
    this.plBehavior[idx] = behavior;
  }

  private removePlumeAt(idx: number): void {
    const last = --this.plumeCount;
    if (idx !== last && last >= 0) {
      this.plX[idx] = this.plX[last];
      this.plY[idx] = this.plY[last];
      this.plZ[idx] = this.plZ[last];
      this.plVx[idx] = this.plVx[last];
      this.plVy[idx] = this.plVy[last];
      this.plRot[idx] = this.plRot[last];
      this.plWRot[idx] = this.plWRot[last];
      this.plAge[idx] = this.plAge[last];
      this.plMaxLife[idx] = this.plMaxLife[last];
      this.plStartW[idx] = this.plStartW[last];
      this.plEndW[idx] = this.plEndW[last];
      this.plStartH[idx] = this.plStartH[last];
      this.plEndH[idx] = this.plEndH[last];
      this.plR[idx] = this.plR[last];
      this.plG[idx] = this.plG[last];
      this.plB[idx] = this.plB[last];
      this.plPeakAlpha[idx] = this.plPeakAlpha[last];
      this.plSeed[idx] = this.plSeed[last];
      this.plBehavior[idx] = this.plBehavior[last];
    }
  }

  // -------------------------------------------------------------------------
  // 1. Diamond Cutter Scribe Sparks
  // -------------------------------------------------------------------------

  /**
   * Emits incandescent white-gold & crystal glass dust leaping along the diamond scribe cut line.
   */
  emitScribeSparks(x: number, y: number, count = 16): void {
    const up = this.upSign();
    const total = Math.max(1, Math.min(96, Math.round(count)));

    for (let i = 0; i < total; i++) {
      const angle = this.randRange(0, Math.PI * 2);
      const speed = this.randRange(75, 290);
      const vx = Math.cos(angle) * speed;
      const vy = Math.sin(angle) * speed + up * this.randRange(30, 95);
      const vz = this.randRange(15, 75);

      const pick = this.nextRand();
      const col =
        pick < 0.42
          ? PALETTE.incandescentGoldCore
          : pick < 0.76
            ? PALETTE.sunbeamCrown
            : pick < 0.92
              ? PALETTE.kintsugiGlint
              : PALETTE.crystalClear;

      const size = this.randRange(2.4, 5.2);
      this.spawnSpark(
        x + this.randRange(-3, 3),
        y + this.randRange(-3, 3),
        this.randRange(4, 12),
        vx,
        vy,
        vz,
        size * 0.85,
        size * 1.45,
        this.randRange(0.22, 0.48),
        0.55,
        3.8,
        col,
        SPARK_BEHAVIOR_BALLISTIC,
      );
    }
  }

  // -------------------------------------------------------------------------
  // 2. Kintsugi Molten Gold Weld Ribbons & Kinpun Sparks
  // -------------------------------------------------------------------------

  /**
   * Surges molten 24k Kintsugi gold ribbons along all 4 perimeter seams of `(x, y, w, h)`
   * (`(x, y)` = center) and scatters warm `kinpun` gold-dust sparks + delicate solder wisps.
   */
  emitKintsugiWeld(x: number, y: number, w: number, h: number): void {
    const safeW = Math.max(12, Math.abs(w));
    const safeH = Math.max(12, Math.abs(h));
    const halfW = safeW * 0.5;
    const halfH = safeH * 0.5;
    const up = this.upSign();

    // Claim pooled 4-edge Kintsugi Seam ribbon slot
    const slot = this.weldPool[this.weldCursor];
    this.weldCursor = (this.weldCursor + 1) % WELD_POOL_SIZE;

    slot.active = true;
    slot.age = 0;
    slot.duration = 0.72;
    slot.x = x;
    slot.y = y;
    slot.w = safeW;
    slot.h = safeH;

    const seamThickness = 7.5;
    slot.group.position.set(x, y, 7.5);
    slot.group.scale.set(1.04, 1.04, 1);
    slot.group.visible = true;

    // Top, Right, Bottom, Left ribbon segments
    const [topEdge, rightEdge, bottomEdge, leftEdge] = slot.edges;
    topEdge.position.set(0, halfH, 0);
    topEdge.rotation.set(0, 0, 0);
    topEdge.scale.set(safeW + seamThickness * 0.5, seamThickness, 1);

    bottomEdge.position.set(0, -halfH, 0);
    bottomEdge.rotation.set(0, 0, 0);
    bottomEdge.scale.set(safeW + seamThickness * 0.5, seamThickness, 1);

    rightEdge.position.set(halfW, 0, 0);
    rightEdge.rotation.set(0, 0, Math.PI * 0.5);
    rightEdge.scale.set(safeH + seamThickness * 0.5, seamThickness, 1);

    leftEdge.position.set(-halfW, 0, 0);
    leftEdge.rotation.set(0, 0, Math.PI * 0.5);
    leftEdge.scale.set(safeH + seamThickness * 0.5, seamThickness, 1);

    const cornerCoords: [number, number][] = [
      [-halfW, halfH],
      [halfW, halfH],
      [halfW, -halfH],
      [-halfW, -halfH],
    ];
    for (let c = 0; c < 4; c++) {
      slot.corners[c].position.set(cornerCoords[c][0], cornerCoords[c][1], 0.2);
      slot.corners[c].scale.set(seamThickness * 1.45, seamThickness * 1.45, 1);
    }

    slot.material.uniforms.uIntensity.value = 2.35;
    slot.material.uniforms.uOpacity.value = 1.0;
    updateVitreumMaterial(slot.material, {
      time: this.simTime,
      phase: this.visualPhase,
    });

    // Scatter 56 hot kinpun gold flecks along all 4 borders
    const sparkTotal = 56;
    for (let i = 0; i < sparkTotal; i++) {
      const side = i & 3;
      const t = this.randRange(-0.5, 0.5);
      let px = x;
      let py = y;
      let nx = 0;
      let ny = 0;

      if (side === 0) {
        px = x + t * safeW;
        py = y + halfH;
        ny = 1;
      } else if (side === 1) {
        px = x + halfW;
        py = y + t * safeH;
        nx = 1;
      } else if (side === 2) {
        px = x + t * safeW;
        py = y - halfH;
        ny = -1;
      } else {
        px = x - halfW;
        py = y + t * safeH;
        nx = -1;
      }

      const outSpeed = this.randRange(38, 155);
      const tangSpeed = this.randRange(-65, 65);
      const vx = nx * outSpeed - ny * tangSpeed;
      const vy = ny * outSpeed + nx * tangSpeed + up * this.randRange(15, 55);

      const pick = this.nextRand();
      const col =
        pick < 0.35
          ? PALETTE.kintsugiGold
          : pick < 0.68
            ? PALETTE.kintsugiHotSolder
            : pick < 0.9
              ? PALETTE.kintsugiGlint
              : PALETTE.incandescentGoldCore;

      const sz = this.randRange(2.8, 6.2);
      this.spawnSpark(
        px,
        py,
        this.randRange(6, 14),
        vx,
        vy,
        this.randRange(10, 45),
        sz,
        sz * 1.25,
        this.randRange(0.38, 0.82),
        -0.12,
        2.6,
        col,
        SPARK_BEHAVIOR_BUOYANT_GOLD,
      );
    }

    // Subtle warm solder smoke wisps at the 4 corners & midpoints
    for (let i = 0; i < 10; i++) {
      const side = i & 3;
      const t = this.randRange(-0.48, 0.48);
      const wx = side === 1 ? x + halfW : side === 3 ? x - halfW : x + t * safeW;
      const wy = side === 0 ? y + halfH : side === 2 ? y - halfH : y + t * safeH;
      _color.copy(PALETTE.ivoryParchment).lerp(PALETTE.kintsugiGlint, 0.35);
      this.spawnPlume(
        wx,
        wy,
        6,
        this.randRange(-18, 18),
        up * this.randRange(28, 64),
        8,
        24,
        8,
        24,
        this.randRange(0.38, 0.65),
        0.34,
        _color,
        PLUME_BEHAVIOR_STEAM,
      );
    }
  }

  // -------------------------------------------------------------------------
  // 3. 3D Convex Voronoi Glass Shatter
  // -------------------------------------------------------------------------

  /**
   * Shatters a stained-glass pane centered at `(x, y)` of size `(w, h)` into 32+ 3D-extruded
   * convex Voronoi splinters tumbling under gravity with rotating diamond specular glints.
   */
  emitVoronoiShatter(
    x: number,
    y: number,
    w: number,
    h: number,
    splinters?: readonly VoronoiSplinter[] | null,
    tintHex?: THREE.ColorRepresentation,
  ): void {
    const safeW = Math.max(CELL, Math.abs(w) || CELL * 3);
    const safeH = Math.max(CELL, Math.abs(h) || CELL * 3);
    const up = this.upSign();

    if (tintHex !== undefined) {
      _color.set(tintHex);
    } else {
      _color.copy(PALETTE.glacierGlass);
    }

    let cells: readonly VoronoiSplinter[];
    if (splinters && splinters.length > 0) {
      cells = splinters;
    } else {
      this.fallbackRng.restoreState(this.rngState);
      cells = generateVoronoiSplinters(safeW, safeH, { x: 0, y: 0 }, 32, this.fallbackRng);
      this.rngState = this.fallbackRng.cloneState();
    }

    const halfThickness = 2.2;

    for (let s = 0; s < cells.length; s++) {
      const cell = cells[s];
      const verts = cell.vertices;
      const n = Math.min(verts.length, MAX_SPLINTER_POLY_VERTS);
      if (n < 3) continue;

      const slot = this.splinterPool[this.splinterCursor];
      this.splinterCursor = (this.splinterCursor + 1) % SPLINTER_POOL_SIZE;

      const cx = cell.centroid.x;
      const cy = cell.centroid.y;

      // Build 3D convex glass prism directly in pre-allocated typed arrays (zero allocation!)
      const posArr = slot.positions;
      const normArr = slot.normals;
      const uvArr = slot.uvs;
      const wireArr = slot.wirePositions;

      let vCursor = 0;
      const invW = 1 / Math.max(1, safeW);
      const invH = 1 / Math.max(1, safeH);

      const writeVertex = (
        lx: number,
        ly: number,
        lz: number,
        nx: number,
        ny: number,
        nz: number,
      ): void => {
        const p3 = vCursor * 3;
        const p2 = vCursor * 2;
        posArr[p3] = lx;
        posArr[p3 + 1] = ly;
        posArr[p3 + 2] = lz;
        normArr[p3] = nx;
        normArr[p3 + 1] = ny;
        normArr[p3 + 2] = nz;
        uvArr[p2] = (lx + cx) * invW + 0.5;
        uvArr[p2 + 1] = (ly + cy) * invH + 0.5;
        vCursor++;
      };

      const v0x = verts[0].x - cx;
      const v0y = (verts[0].y - cy) * (this.yDown ? 1 : -1);

      // Wireframe outline vertices
      for (let i = 0; i < n; i++) {
        const wx = verts[i].x - cx;
        const wy = (verts[i].y - cy) * (this.yDown ? 1 : -1);
        wireArr[i * 3] = wx;
        wireArr[i * 3 + 1] = wy;
        wireArr[i * 3 + 2] = 0;
      }

      // Front face triangle fan (+halfThickness) & Back face triangle fan (-halfThickness)
      for (let i = 1; i < n - 1; i++) {
        const ax = verts[i].x - cx;
        const ay = (verts[i].y - cy) * (this.yDown ? 1 : -1);
        const bx = verts[i + 1].x - cx;
        const by = (verts[i + 1].y - cy) * (this.yDown ? 1 : -1);

        // Front face
        writeVertex(v0x, v0y, halfThickness, 0, 0, 1);
        writeVertex(ax, ay, halfThickness, 0, 0, 1);
        writeVertex(bx, by, halfThickness, 0, 0, 1);

        // Back face
        writeVertex(v0x, v0y, -halfThickness, 0, 0, -1);
        writeVertex(bx, by, -halfThickness, 0, 0, -1);
        writeVertex(ax, ay, -halfThickness, 0, 0, -1);
      }

      // 3D fracture rim thickness quads around perimeter edges
      for (let i = 0; i < n; i++) {
        const next = (i + 1) % n;
        const ax = verts[i].x - cx;
        const ay = (verts[i].y - cy) * (this.yDown ? 1 : -1);
        const bx = verts[next].x - cx;
        const by = (verts[next].y - cy) * (this.yDown ? 1 : -1);

        const edx = bx - ax;
        const edy = by - ay;
        const eLen = Math.hypot(edx, edy) || 1;
        // Outward edge normal in XY
        let enx = edy / eLen;
        let eny = -edx / eLen;
        if (enx * (ax + bx) + eny * (ay + by) < 0) {
          enx = -enx;
          eny = -eny;
        }

        writeVertex(ax, ay, halfThickness, enx, eny, 0);
        writeVertex(bx, by, halfThickness, enx, eny, 0);
        writeVertex(bx, by, -halfThickness, enx, eny, 0);

        writeVertex(ax, ay, halfThickness, enx, eny, 0);
        writeVertex(bx, by, -halfThickness, enx, eny, 0);
        writeVertex(ax, ay, -halfThickness, enx, eny, 0);
      }

      slot.geometry.setDrawRange(0, vCursor);
      (slot.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
      (slot.geometry.getAttribute('normal') as THREE.BufferAttribute).needsUpdate = true;
      (slot.geometry.getAttribute('uv') as THREE.BufferAttribute).needsUpdate = true;

      slot.wireGeometry.setDrawRange(0, n);
      (slot.wireGeometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;

      const worldOffsetY = this.yDown ? cy : -cy;
      const velY = (this.yDown ? cell.velocity.y : -cell.velocity.y) + up * this.randRange(55, 165);

      slot.active = true;
      slot.age = 0;
      slot.maxLife = this.randRange(1.38, 1.72);
      slot.spawnX = x;
      slot.spawnY = y;
      slot.x = x + cx;
      slot.y = y + worldOffsetY;
      slot.z = this.randRange(8, 20);
      slot.vx = cell.velocity.x * this.randRange(0.92, 1.18);
      slot.vy = velY;
      slot.vz = this.randRange(35, 130);
      slot.rx = this.randRange(-0.15, 0.15);
      slot.ry = this.randRange(-0.15, 0.15);
      slot.rz = 0;
      slot.wx = this.randRange(-8.5, 8.5);
      slot.wy = this.randRange(-9.5, 9.5);
      slot.wz = cell.angularVelocity || this.randRange(-8, 8);

      slot.material.uniforms.uGlassTint.value.copy(_color);
      slot.material.uniforms.uFade.value = 1.0;
      updateVitreumMaterial(slot.material, {
        time: this.simTime,
        phase: this.visualPhase,
      });

      slot.wireLoop.visible = this.visualPhase === 'greybox';
      slot.mesh.position.set(slot.x, slot.y, slot.z);
      slot.mesh.rotation.set(slot.rx, slot.ry, slot.rz);
      slot.mesh.visible = true;
    }

    // Fine pulverised glass dust burst accompanying the 32+ Voronoi splinters
    for (let i = 0; i < 42; i++) {
      const ang = this.randRange(0, Math.PI * 2);
      const spd = this.randRange(110, 420);
      _colorB.copy(_color).lerp(PALETTE.sunbeamCrown, this.randRange(0.35, 0.85));
      const sz = this.randRange(2.5, 5.8);
      this.spawnSpark(
        x + this.randRange(-safeW * 0.35, safeW * 0.35),
        y + this.randRange(-safeH * 0.35, safeH * 0.35),
        this.randRange(8, 22),
        Math.cos(ang) * spd,
        Math.sin(ang) * spd + up * 75,
        this.randRange(25, 90),
        sz,
        sz * 1.35,
        this.randRange(0.35, 0.78),
        0.85,
        2.2,
        _colorB,
        SPARK_BEHAVIOR_BALLISTIC,
      );
    }
  }

  // -------------------------------------------------------------------------
  // 4. Steam & Lava/Flame Quench Sparks
  // -------------------------------------------------------------------------

  /**
   * Emits rising warm ivory-parchment steam billows + hot ruby-gold quench embers when water hits lava/flame.
   */
  emitSteam(x: number, y: number, count = 14): void {
    const up = this.upSign();
    const steamTotal = Math.max(2, Math.min(64, Math.round(count)));

    for (let i = 0; i < steamTotal; i++) {
      const t = this.nextRand();
      _color
        .copy(PALETTE.ivoryParchment)
        .lerp(t < 0.5 ? PALETTE.cathedralDaylight : PALETTE.agedVellum, this.randRange(0.15, 0.55));

      const startR = this.randRange(9, 16);
      const endR = startR * this.randRange(2.1, 3.1);
      this.spawnPlume(
        x + this.randRange(-11, 11),
        y + this.randRange(-8, 8),
        this.randRange(5, 11),
        this.randRange(-28, 28),
        up * this.randRange(48, 115),
        startR,
        endR,
        startR,
        endR,
        this.randRange(0.55, 0.96),
        this.randRange(0.42, 0.68),
        _color,
        PLUME_BEHAVIOR_STEAM,
      );
    }

    // Hissing hot quench embers snapping out of the cooled magma crust
    const emberCount = Math.max(4, Math.round(steamTotal * 0.65));
    for (let i = 0; i < emberCount; i++) {
      const ang = this.randRange(0, Math.PI * 2);
      const spd = this.randRange(65, 210);
      const col = this.nextRand() < 0.55 ? PALETTE.rubyEmber : PALETTE.rubyCore;
      const sz = this.randRange(2.4, 4.8);
      this.spawnSpark(
        x + this.randRange(-8, 8),
        y + this.randRange(-6, 6),
        this.randRange(7, 14),
        Math.cos(ang) * spd,
        Math.sin(ang) * spd + up * this.randRange(45, 110),
        this.randRange(10, 50),
        sz,
        sz * 1.3,
        this.randRange(0.25, 0.55),
        0.75,
        2.9,
        col,
        SPARK_BEHAVIOR_BALLISTIC,
      );
    }
  }

  // -------------------------------------------------------------------------
  // 5. Glacier Ice Melt & Prismatic Crystal Lock Break
  // -------------------------------------------------------------------------

  /**
   * Emits glistening glacier-blue ice needles & cobalt melt droplets as the golden prism laser melts ice.
   */
  emitIceMelt(x: number, y: number, count = 18): void {
    const up = this.upSign();
    const total = Math.max(4, Math.min(72, Math.round(count)));

    for (let i = 0; i < total; i++) {
      const isDroplet = i % 3 === 0;
      const ang = this.randRange(0, Math.PI * 2);
      const spd = isDroplet ? this.randRange(35, 115) : this.randRange(70, 195);
      const col = isDroplet
        ? this.nextRand() < 0.5
          ? PALETTE.cobaltShimmer
          : PALETTE.cobaltFoam
        : this.nextRand() < 0.55
          ? PALETTE.glacierFrostGlint
          : PALETTE.glacierGlass;

      const sz = isDroplet ? this.randRange(3.2, 5.4) : this.randRange(2.6, 5.8);
      this.spawnSpark(
        x + this.randRange(-10, 10),
        y + this.randRange(-10, 10),
        this.randRange(6, 14),
        Math.cos(ang) * spd,
        Math.sin(ang) * spd + (isDroplet ? -up * 30 : up * 40),
        this.randRange(12, 48),
        sz * (isDroplet ? 0.9 : 0.7),
        sz * (isDroplet ? 1.15 : 1.7),
        this.randRange(0.32, 0.68),
        isDroplet ? 1.05 : 0.55,
        2.4,
        col,
        SPARK_BEHAVIOR_BALLISTIC,
      );
    }

    // Subtle cool frost vapor puff
    _color.copy(PALETTE.glacierFrostGlint);
    this.spawnPlume(
      x,
      y,
      5,
      this.randRange(-12, 12),
      up * 32,
      10,
      26,
      10,
      26,
      0.45,
      0.28,
      _color,
      PLUME_BEHAVIOR_STEAM,
    );
  }

  /**
   * Emits sharp mineral-dispersed crystal shards when a sentinel beam or explosion shatters a crystal lock.
   */
  emitCrystalBreak(x: number, y: number, count = 28): void {
    const up = this.upSign();
    const total = Math.max(6, Math.min(96, Math.round(count)));

    for (let i = 0; i < total; i++) {
      const ang = (i / total) * Math.PI * 2 + this.randRange(-0.22, 0.22);
      const spd = this.randRange(95, 340);
      const pick = this.nextRand();
      if (pick < 0.52) {
        _color.copy(pick < 0.26 ? PALETTE.crystalClear : PALETTE.sunbeamCrown);
      } else {
        samplePrismSpectrum(this.nextRand(), _color);
      }

      const sz = this.randRange(3.4, 7.6);
      this.spawnSpark(
        x + this.randRange(-12, 12),
        y + this.randRange(-12, 12),
        this.randRange(7, 18),
        Math.cos(ang) * spd,
        Math.sin(ang) * spd + up * this.randRange(35, 110),
        this.randRange(25, 85),
        sz * 0.78,
        sz * 1.65,
        this.randRange(0.42, 0.88),
        0.82,
        2.0,
        _color,
        SPARK_BEHAVIOR_BALLISTIC,
      );
    }
  }

  // -------------------------------------------------------------------------
  // 6. Amber Explosion Fireball & Shockwave Ring
  // -------------------------------------------------------------------------

  /**
   * Spawns an expanding refractive fireball & double shockwave using `createAmberExplosionMaterial`,
   * supporting `0.08x` Baltic amber temporal stasis when `isAmberFrozen` is `true`.
   */
  emitExplosionWave(x: number, y: number, radius = 140, isAmberFrozen = false): void {
    const safeRadius = Math.max(32, radius);
    const up = this.upSign();

    const slot = this.wavePool[this.waveCursor];
    this.waveCursor = (this.waveCursor + 1) % WAVE_POOL_SIZE;

    slot.active = true;
    slot.age = 0;
    slot.maxRadius = safeRadius;
    slot.isFrozen = isAmberFrozen;
    slot.duration = isAmberFrozen ? 2.6 : 0.46;
    slot.x = x;
    slot.y = y;

    const initScale = safeRadius * (isAmberFrozen ? 0.45 : 0.22);
    slot.mesh.position.set(x, y, 9.0);
    slot.mesh.scale.set(initScale, initScale, 1);
    slot.mesh.visible = true;

    slot.material.uniforms.uFrozen.value = isAmberFrozen ? 1.0 : 0.0;
    slot.material.uniforms.uTimeScale.value = isAmberFrozen ? 0.08 : 1.0;
    slot.material.uniforms.uProgress.value = isAmberFrozen ? 0.28 : 0.05;
    slot.material.uniforms.uIntensity.value = isAmberFrozen ? 1.15 : 1.45;
    slot.material.uniforms.uOpacity.value = 0.96;
    updateVitreumMaterial(slot.material, {
      time: this.simTime,
      phase: this.visualPhase,
    });

    const emberTotal = isAmberFrozen ? 28 : 54;
    for (let i = 0; i < emberTotal; i++) {
      const ang = (i / emberTotal) * Math.PI * 2 + this.randRange(-0.18, 0.18);
      const spd = isAmberFrozen
        ? this.randRange(14, 52)
        : this.randRange(140, Math.max(240, safeRadius * 3.1));

      const pick = this.nextRand();
      const col =
        pick < 0.34
          ? PALETTE.incandescentGoldCore
          : pick < 0.68
            ? PALETTE.amberHoneyGlow
            : PALETTE.rubyEmber;

      const sz = this.randRange(3.2, 7.2);
      this.spawnSpark(
        x + Math.cos(ang) * this.randRange(2, 14),
        y + Math.sin(ang) * this.randRange(2, 14),
        this.randRange(8, 18),
        Math.cos(ang) * spd,
        Math.sin(ang) * spd + (isAmberFrozen ? 0 : up * 60),
        this.randRange(10, 60),
        sz,
        sz * 1.4,
        isAmberFrozen ? this.randRange(1.4, 2.4) : this.randRange(0.35, 0.78),
        isAmberFrozen ? 0.04 : 0.65,
        isAmberFrozen ? 1.1 : 2.7,
        col,
        isAmberFrozen ? SPARK_BEHAVIOR_AMBER_STASIS : SPARK_BEHAVIOR_BALLISTIC,
      );
    }
  }

  // -------------------------------------------------------------------------
  // 7. Cathedral Victory Gold-Leaf & Sunbeam Rain
  // -------------------------------------------------------------------------

  /**
   * Celebratory ascending 24k gold-leaf motes & volumetric cathedral sunbeam shafts
   * triggered when the Golden Chalice awakens or The Glass Sovereign falls.
   */
  emitVictoryBurst(x: number, y: number, count = 76): void {
    const up = this.upSign();
    const total = Math.max(16, Math.min(180, Math.round(count)));

    // Ascending volumetric cathedral sunbeam shafts
    const beamCount = 10;
    for (let b = 0; b < beamCount; b++) {
      const spreadX = ((b / (beamCount - 1)) - 0.5) * 150 + this.randRange(-10, 10);
      _color.copy(PALETTE.sunbeamCrown).lerp(PALETTE.kintsugiGlint, this.randRange(0.25, 0.65));
      this.spawnPlume(
        x + spreadX * 0.45,
        y + up * this.randRange(10, 45),
        4.5,
        spreadX * 0.22,
        up * this.randRange(75, 145),
        this.randRange(10, 18),
        this.randRange(20, 34),
        this.randRange(55, 95),
        this.randRange(140, 220),
        this.randRange(1.1, 1.85),
        this.randRange(0.26, 0.44),
        _color,
        PLUME_BEHAVIOR_SUNBEAM,
      );
    }

    // Fluttering 24k gold leaf & prismatic rose-window sparkles
    for (let i = 0; i < total; i++) {
      const spreadAngle = this.randRange(-1.05, 1.05);
      const riseSpeed = this.randRange(85, 255);
      const vx = Math.sin(spreadAngle) * riseSpeed * 0.62;
      const vy = up * Math.cos(spreadAngle * 0.55) * riseSpeed;

      const pick = this.nextRand();
      if (pick < 0.42) {
        _color.copy(PALETTE.kintsugiGold);
      } else if (pick < 0.74) {
        _color.copy(PALETTE.kintsugiGlint);
      } else if (pick < 0.9) {
        _color.copy(PALETTE.sunbeamCrown);
      } else {
        samplePrismSpectrum(this.nextRand(), _color);
      }

      const sz = this.randRange(4.0, 8.5);
      this.spawnSpark(
        x + this.randRange(-38, 38),
        y + this.randRange(-18, 18),
        this.randRange(8, 24),
        vx,
        vy,
        this.randRange(-25, 45),
        sz * 1.15,
        sz * 1.45,
        this.randRange(1.25, 2.25),
        -0.18,
        1.15,
        _color,
        SPARK_BEHAVIOR_LEAF_FLUTTER,
      );
    }
  }

  // -------------------------------------------------------------------------
  // Convenience SimState VfxEvent Router (Deterministic via event.seed)
  // -------------------------------------------------------------------------

  /**
   * Optional high-level dispatcher translating `SimState` `VfxEvent`s directly into
   * world-space particle / ribbon / Voronoi emissions seeded by `event.seed`.
   */
  handleEvent(event: VfxEvent): void {
    this.setSeed(event.seed);
    const mapY = (simY: number) => (this.yDown ? simY : WORLD_H - simY);

    switch (event.type) {
      case 'cutDone': {
        const cx = event.rect.x + event.rect.w * 0.5;
        const cy = mapY(event.rect.y + event.rect.h * 0.5);
        this.emitScribeSparks(cx - event.rect.w * 0.5, cy, 8);
        this.emitScribeSparks(cx + event.rect.w * 0.5, cy, 8);
        this.emitScribeSparks(cx, cy + event.rect.h * 0.5, 8);
        this.emitScribeSparks(cx, cy - event.rect.h * 0.5, 8);
        break;
      }
      case 'solder': {
        const cx = event.rect.x + event.rect.w * 0.5;
        const cy = mapY(event.rect.y + event.rect.h * 0.5);
        this.emitKintsugiWeld(cx, cy, event.rect.w, event.rect.h);
        if (event.merged) {
          this.emitCrystalBreak(cx, cy, 24);
        }
        break;
      }
      case 'shatter': {
        const cx = event.rect.x + event.rect.w * 0.5;
        const cy = mapY(event.rect.y + event.rect.h * 0.5);
        this.emitVoronoiShatter(
          cx,
          cy,
          event.rect.w,
          event.rect.h,
          undefined,
          matToDefaultHex(event.mainMat),
        );
        break;
      }
      case 'quench': {
        const px = event.cx * CELL + CELL * 0.5;
        const py = mapY(event.cy * CELL + CELL * 0.5);
        this.emitSteam(px, py, event.to === 'basalt' ? 12 : 8);
        break;
      }
      case 'iceMelt': {
        const px = event.cx * CELL + CELL * 0.5;
        const py = mapY(event.cy * CELL + CELL * 0.5);
        this.emitIceMelt(px, py, 14);
        break;
      }
      case 'lockBreak': {
        const cx = event.rect.x + event.rect.w * 0.5;
        const cy = mapY(event.rect.y + event.rect.h * 0.5);
        this.emitCrystalBreak(cx, cy, 30);
        break;
      }
      case 'safeBreak': {
        const cx = event.rect.x + event.rect.w * 0.5;
        const cy = mapY(event.rect.y + event.rect.h * 0.5);
        this.emitVoronoiShatter(
          cx,
          cy,
          event.rect.w,
          event.rect.h,
          undefined,
          PALETTE_HEX.leadPewterBevel,
        );
        this.emitVictoryBurst(cx, cy, 40);
        break;
      }
      case 'lensFocus':
        this.emitCrystalBreak(event.x, mapY(event.y), 26);
        break;
      case 'beamHit':
      case 'armorClink':
        this.emitScribeSparks(event.x, mapY(event.y), 6);
        break;
      case 'explosionStart':
        this.emitExplosionWave(
          event.x,
          mapY(event.y),
          event.kind === 'mega' ? 160 : 110,
          event.slow,
        );
        break;
      case 'explosionRelease':
        this.emitExplosionWave(
          event.x,
          mapY(event.y),
          event.kind === 'megaReleased' ? 190 : 140,
          false,
        );
        break;
      case 'shock':
        this.emitExplosionWave(event.x, mapY(event.y), event.radius, false);
        break;
      case 'chaliceAwake':
        this.emitVictoryBurst(event.x, mapY(event.y), 80);
        break;
      case 'bossDeath':
        this.emitVoronoiShatter(
          975,
          mapY(325),
          260,
          440,
          undefined,
          PALETTE_HEX.kintsugiGold,
        );
        this.emitVictoryBurst(975, mapY(325), 140);
        break;
      default:
        break;
    }
  }

  // -------------------------------------------------------------------------
  // Per-Frame Zero-GC Update Loop
  // -------------------------------------------------------------------------

  update(dt: number, time?: number, visualPhase?: VisualPhase): void {
    if (visualPhase !== undefined && visualPhase !== this.visualPhase) {
      this.visualPhase = visualPhase;
      this.applyPhaseStyling(visualPhase);
    }

    const safeDt = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.1) : 0;
    if (time !== undefined && Number.isFinite(time)) {
      this.simTime = time;
    } else {
      this.simTime += safeDt;
    }

    const phaseCfg = VISUAL_PHASE_CONFIGS[this.visualPhase];
    const isGreybox = this.visualPhase === 'greybox';
    const up = this.upSign();
    const gravAccel = -up * GRAVITY;

    // Sync instanced particle shader uniforms
    this.sparkMaterial.uniforms.uTime.value = this.simTime;
    this.sparkMaterial.uniforms.uPhase.value = phaseCfg.uPhase;
    this.sparkMaterial.uniforms.uGreybox.value = phaseCfg.uGreybox;

    this.plumeMaterial.uniforms.uTime.value = this.simTime;
    this.plumeMaterial.uniforms.uPhase.value = phaseCfg.uPhase;
    this.plumeMaterial.uniforms.uGreybox.value = phaseCfg.uGreybox;

    // 1. Update Faceted Diamond/Crystal Sparks
    let sIdx = 0;
    while (sIdx < this.sparkCount) {
      const nextAge = this.spAge[sIdx] + safeDt;
      const maxLife = this.spMaxLife[sIdx];
      if (nextAge >= maxLife) {
        this.removeSparkAt(sIdx);
        continue;
      }
      this.spAge[sIdx] = nextAge;
      const progress = nextAge / maxLife;
      const behavior = this.spBehavior[sIdx];

      if (safeDt > 0) {
        const damp = Math.exp(-this.spDrag[sIdx] * safeDt);
        let vx = this.spVx[sIdx] * damp;
        let vy = this.spVy[sIdx] * damp + gravAccel * this.spGravScale[sIdx] * safeDt;
        const vz = this.spVz[sIdx] * damp;

        if (behavior === SPARK_BEHAVIOR_LEAF_FLUTTER) {
          const flutter = Math.sin(this.simTime * 6.5 + this.spSeed[sIdx] * 12.56) * 145;
          vx += flutter * safeDt;
        } else if (behavior === SPARK_BEHAVIOR_BUOYANT_GOLD) {
          vx += Math.cos(this.simTime * 8.0 + this.spSeed[sIdx] * 6.28) * 60 * safeDt;
        }

        this.spVx[sIdx] = vx;
        this.spVy[sIdx] = vy;
        this.spVz[sIdx] = vz;

        this.spX[sIdx] += vx * safeDt;
        this.spY[sIdx] += vy * safeDt;
        this.spZ[sIdx] += vz * safeDt;

        const spinRate = behavior === SPARK_BEHAVIOR_AMBER_STASIS ? 0.12 : 1.0;
        this.spRx[sIdx] += this.spWx[sIdx] * safeDt * spinRate;
        this.spRy[sIdx] += this.spWy[sIdx] * safeDt * spinRate;
        this.spRz[sIdx] += this.spWz[sIdx] * safeDt * spinRate;
      }

      const fadeIn = Math.min(1, progress * 9.0);
      const fadeOut = 1 - Math.max(0, (progress - 0.55) / 0.45);
      const shrink = 0.35 + 0.65 * fadeOut;
      const greyScale = isGreybox ? 0.75 : 1.0;

      _pos.set(this.spX[sIdx], this.spY[sIdx], this.spZ[sIdx]);
      _euler.set(this.spRx[sIdx], this.spRy[sIdx], this.spRz[sIdx]);
      _quat.setFromEuler(_euler);
      _scale.set(
        this.spSizeX[sIdx] * shrink * greyScale,
        this.spSizeY[sIdx] * shrink * greyScale,
        this.spSizeX[sIdx] * shrink * greyScale,
      );
      _mat4.compose(_pos, _quat, _scale);
      this.sparkMesh.setMatrixAt(sIdx, _mat4);

      _color.setRGB(this.spR[sIdx], this.spG[sIdx], this.spB[sIdx]);
      this.sparkMesh.setColorAt(sIdx, _color);

      this.sparkAlphas[sIdx] = fadeIn * fadeOut;
      this.sparkSeeds[sIdx] = this.spSeed[sIdx];
      sIdx++;
    }

    this.sparkMesh.count = this.sparkCount;
    if (this.sparkCount > 0) {
      this.sparkMesh.instanceMatrix.clearUpdateRanges();
      this.sparkMesh.instanceMatrix.addUpdateRange(0, this.sparkCount * 16);
      this.sparkMesh.instanceMatrix.needsUpdate = true;

      if (this.sparkMesh.instanceColor) {
        this.sparkMesh.instanceColor.clearUpdateRanges();
        this.sparkMesh.instanceColor.addUpdateRange(0, this.sparkCount * 3);
        this.sparkMesh.instanceColor.needsUpdate = true;
      }

      this.sparkAlphaAttr.clearUpdateRanges();
      this.sparkAlphaAttr.addUpdateRange(0, this.sparkCount);
      this.sparkAlphaAttr.needsUpdate = true;

      this.sparkSeedAttr.clearUpdateRanges();
      this.sparkSeedAttr.addUpdateRange(0, this.sparkCount);
      this.sparkSeedAttr.needsUpdate = true;
    }

    // 2. Update Steam & Cathedral Sunbeam Plumes
    let pIdx = 0;
    while (pIdx < this.plumeCount) {
      const nextAge = this.plAge[pIdx] + safeDt;
      const maxLife = this.plMaxLife[pIdx];
      if (nextAge >= maxLife) {
        this.removePlumeAt(pIdx);
        continue;
      }
      this.plAge[pIdx] = nextAge;
      const t = nextAge / maxLife;
      const behavior = this.plBehavior[pIdx];

      if (safeDt > 0) {
        const sway =
          behavior === PLUME_BEHAVIOR_STEAM
            ? Math.sin(this.simTime * 3.8 + this.plSeed[pIdx] * 6.283) * 22
            : 0;
        this.plX[pIdx] += (this.plVx[pIdx] + sway) * safeDt;
        this.plY[pIdx] += this.plVy[pIdx] * safeDt;
        this.plRot[pIdx] += this.plWRot[pIdx] * safeDt;
      }

      const ease = 1 - (1 - t) * (1 - t);
      const curW = this.plStartW[pIdx] + (this.plEndW[pIdx] - this.plStartW[pIdx]) * ease;
      const curH = this.plStartH[pIdx] + (this.plEndH[pIdx] - this.plStartH[pIdx]) * ease;
      const fadeIn = Math.min(1, t * 5.5);
      const fadeOut = 1 - t * t;

      _pos.set(this.plX[pIdx], this.plY[pIdx], this.plZ[pIdx]);
      _euler.set(0, 0, this.plRot[pIdx]);
      _quat.setFromEuler(_euler);
      _scale.set(curW, curH, 1);
      _mat4.compose(_pos, _quat, _scale);
      this.plumeMesh.setMatrixAt(pIdx, _mat4);

      _color.setRGB(this.plR[pIdx], this.plG[pIdx], this.plB[pIdx]);
      this.plumeMesh.setColorAt(pIdx, _color);

      this.plumeAlphas[pIdx] = fadeIn * fadeOut * this.plPeakAlpha[pIdx];
      this.plumeSeeds[pIdx] = this.plSeed[pIdx];
      pIdx++;
    }

    this.plumeMesh.count = this.plumeCount;
    if (this.plumeCount > 0) {
      this.plumeMesh.instanceMatrix.clearUpdateRanges();
      this.plumeMesh.instanceMatrix.addUpdateRange(0, this.plumeCount * 16);
      this.plumeMesh.instanceMatrix.needsUpdate = true;

      if (this.plumeMesh.instanceColor) {
        this.plumeMesh.instanceColor.clearUpdateRanges();
        this.plumeMesh.instanceColor.addUpdateRange(0, this.plumeCount * 3);
        this.plumeMesh.instanceColor.needsUpdate = true;
      }

      this.plumeAlphaAttr.clearUpdateRanges();
      this.plumeAlphaAttr.addUpdateRange(0, this.plumeCount);
      this.plumeAlphaAttr.needsUpdate = true;

      this.plumeSeedAttr.clearUpdateRanges();
      this.plumeSeedAttr.addUpdateRange(0, this.plumeCount);
      this.plumeSeedAttr.needsUpdate = true;
    }

    // 3. Update Pooled Kintsugi Molten Gold Weld Frames
    for (let i = 0; i < WELD_POOL_SIZE; i++) {
      const slot = this.weldPool[i];
      if (!slot.active) continue;

      slot.age += safeDt;
      if (slot.age >= slot.duration) {
        slot.active = false;
        slot.group.visible = false;
        continue;
      }

      const t = slot.age / slot.duration;
      // Springy 1.04 -> 1.0 settle from DESIGN_SPEC §5.1
      const settle = 1 + 0.04 * Math.exp(-12 * t) * Math.cos(18 * t);
      slot.group.scale.set(settle, settle, 1);

      const surge = 1.0 + 1.35 * (1 - Math.min(1, t * 1.6));
      const fadeOut = 1 - Math.max(0, (t - 0.52) / 0.48);

      slot.material.uniforms.uIntensity.value = surge;
      slot.material.uniforms.uOpacity.value = fadeOut;
      updateVitreumMaterial(slot.material, {
        time: this.simTime,
        phase: this.visualPhase,
      });
    }

    // 4. Update Pooled Amber / Fireball Shockwaves
    for (let i = 0; i < WAVE_POOL_SIZE; i++) {
      const slot = this.wavePool[i];
      if (!slot.active) continue;

      slot.age += safeDt;
      if (slot.age >= slot.duration) {
        slot.active = false;
        slot.mesh.visible = false;
        continue;
      }

      const t = slot.age / slot.duration;
      const cubicOut = 1 - (1 - t) * (1 - t) * (1 - t);
      const curRadius = slot.isFrozen
        ? slot.maxRadius * (0.45 + 0.35 * t)
        : slot.maxRadius * (0.18 + 0.86 * cubicOut);

      slot.mesh.scale.set(curRadius, curRadius, 1);
      slot.material.uniforms.uProgress.value = slot.isFrozen ? 0.25 + 0.45 * t : cubicOut;
      slot.material.uniforms.uOpacity.value = 1 - Math.max(0, (t - 0.72) / 0.28);
      updateVitreumMaterial(slot.material, {
        time: this.simTime,
        phase: this.visualPhase,
      });
    }

    // 5. Update Pooled 3D Tumbling Convex Voronoi Splinters
    for (let i = 0; i < SPLINTER_POOL_SIZE; i++) {
      const slot = this.splinterPool[i];
      if (!slot.active) continue;

      slot.age += safeDt;
      if (slot.age >= slot.maxLife) {
        slot.active = false;
        slot.mesh.visible = false;
        continue;
      }

      if (safeDt > 0) {
        slot.vx *= Math.exp(-0.45 * safeDt);
        slot.vy += gravAccel * safeDt;
        slot.vz -= 160 * safeDt;

        slot.x += slot.vx * safeDt;
        slot.y += slot.vy * safeDt;
        slot.z = Math.max(-40, slot.z + slot.vz * safeDt);

        slot.rx += slot.wx * safeDt;
        slot.ry += slot.wy * safeDt;
        slot.rz += slot.wz * safeDt;
      }

      // Life fade (last 0.4s per §5.3) + smooth screen-edge / bottom boundary fade
      const remaining = slot.maxLife - slot.age;
      const lifeFade = Math.min(1, remaining / 0.4);

      const dxFromSpawn = Math.abs(slot.x - slot.spawnX);
      const verticalFall = (slot.spawnY - slot.y) * up;
      const edgeFadeX = 1 - Math.max(0, (dxFromSpawn - WORLD_W * 0.85) / 180);
      const edgeFadeY = 1 - Math.max(0, (verticalFall - (WORLD_H + 60)) / 160);
      const totalFade = Math.min(lifeFade, Math.min(edgeFadeX, edgeFadeY));

      if (totalFade <= 0.005) {
        slot.active = false;
        slot.mesh.visible = false;
        continue;
      }

      slot.mesh.position.set(slot.x, slot.y, slot.z);
      slot.mesh.rotation.set(slot.rx, slot.ry, slot.rz);
      slot.wireLoop.visible = isGreybox;

      slot.material.uniforms.uFade.value = totalFade;
      updateVitreumMaterial(slot.material, {
        time: this.simTime,
        phase: this.visualPhase,
      });
    }
  }

  private applyPhaseStyling(phase: VisualPhase): void {
    const isGreybox = phase === 'greybox';
    const uPhase = phaseToUniformValue(phase);
    const uGreybox = VISUAL_PHASE_CONFIGS[phase].uGreybox;

    this.sparkMaterial.blending = isGreybox ? THREE.NormalBlending : THREE.AdditiveBlending;
    this.sparkMaterial.uniforms.uPhase.value = uPhase;
    this.sparkMaterial.uniforms.uGreybox.value = uGreybox;

    this.plumeMaterial.uniforms.uPhase.value = uPhase;
    this.plumeMaterial.uniforms.uGreybox.value = uGreybox;

    for (let i = 0; i < WELD_POOL_SIZE; i++) {
      const mat = this.weldPool[i].material;
      mat.blending = isGreybox ? THREE.NormalBlending : THREE.AdditiveBlending;
      updateVitreumMaterial(mat, { phase });
    }
    for (let i = 0; i < WAVE_POOL_SIZE; i++) {
      const mat = this.wavePool[i].material;
      mat.blending = isGreybox ? THREE.NormalBlending : THREE.AdditiveBlending;
      updateVitreumMaterial(mat, { phase });
    }
    for (let i = 0; i < SPLINTER_POOL_SIZE; i++) {
      const slot = this.splinterPool[i];
      slot.wireLoop.visible = isGreybox;
      updateVitreumMaterial(slot.material, { phase });
    }
  }

  /**
   * Immediately clears all active particles, weld ribbons, shockwaves, and Voronoi splinters
   * while keeping all pre-allocated pooled meshes attached to the group.
   */
  override clear(): this {
    this.sparkCount = 0;
    this.sparkMesh.count = 0;

    this.plumeCount = 0;
    this.plumeMesh.count = 0;

    for (let i = 0; i < WELD_POOL_SIZE; i++) {
      this.weldPool[i].active = false;
      this.weldPool[i].group.visible = false;
    }

    for (let i = 0; i < WAVE_POOL_SIZE; i++) {
      this.wavePool[i].active = false;
      this.wavePool[i].mesh.visible = false;
    }

    for (let i = 0; i < SPLINTER_POOL_SIZE; i++) {
      this.splinterPool[i].active = false;
      this.splinterPool[i].mesh.visible = false;
    }

    return this;
  }

  /**
   * Releases all GPU geometries and materials owned by this VFX system.
   */
  dispose(): void {
    this.clear();
    this.sparkMesh.geometry.dispose();
    this.sparkMaterial.dispose();
    this.plumeMesh.geometry.dispose();
    this.plumeMaterial.dispose();

    this.weldSharedEdgeGeo.dispose();
    this.weldSharedCornerGeo.dispose();
    for (const slot of this.weldPool) {
      slot.material.dispose();
    }

    this.waveSharedGeo.dispose();
    for (const slot of this.wavePool) {
      slot.material.dispose();
    }

    this.splinterWireMaterial.dispose();
    for (const slot of this.splinterPool) {
      slot.geometry.dispose();
      slot.wireGeometry.dispose();
      slot.material.dispose();
    }
  }
}
