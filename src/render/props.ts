import * as THREE from 'three';
import { CELL, Mat, type Dir } from '../sim/types.ts';
import {
  PALETTE,
  PALETTE_HEX,
  VITREUM_SWATCHES,
  type VisualPhase,
  getVisualPhase,
  resolveColor,
} from './palette.ts';
import {
  type AmberExplosionUniforms,
  type GlassShardUniforms,
  type KintsugiSeamUniforms,
  type LavaHazardUniforms,
  type SolarBeamUniforms,
  type TypedShaderMaterial,
  type WaterStreamUniforms,
  createAmberExplosionMaterial,
  createGlassShardMaterial,
  createKintsugiSeamMaterial,
  createLavaHazardMaterial,
  createSolarBeamMaterial,
  createWaterStreamMaterial,
  syncVitreumMaterials,
} from './shaders.ts';

/**
 * VITREUM 2.5D Procedural Venetian Art Nouveau Workshop Scene Props
 *
 * Design Pillars:
 * - Zero generic flat boxes: every interactive object is crafted from Lathe, Extrude, Bevel,
 *   Cabochon, and Gothic-Art Nouveau filigree silhouettes recognizable within 1 second.
 * - Full `setVisualPhase(phase)` support:
 *     * 'greybox': crisp technical drafting box + wireframe + cached monospace label & state gauge.
 *     * 'mechanics' / 'shaders' / 'final': authentic Murano blown glass, dark iron lead cames,
 *       patinated Venetian bronze, and molten 24k Kintsugi gold.
 */

export interface BasePropGroup extends THREE.Group {
  readonly group: this;
  setVisualPhase(phase: VisualPhase): void;
  update(time: number): void;
  dispose(): void;
}

export interface ChalicePropOptions {
  width?: number;
  height?: number;
  mode?: 'water' | 'light';
  phase?: VisualPhase;
}

export interface ChaliceProp extends BasePropGroup {
  setFill(fill01: number): void;
  setMode(mode: 'water' | 'light'): void;
}

export interface SentinelPropOptions {
  size?: number;
  dir?: Dir;
  phase?: VisualPhase;
}

export interface SentinelProp extends BasePropGroup {
  setCharge(charge01: number): void;
  setDirection(dir: Dir, yDown?: boolean): void;
}

export type PrismOrientation =
  | 'slash'
  | 'back'
  | 'backslash'
  | '/'
  | '\\'
  | 'NE'
  | 'NW'
  | 'SE'
  | 'SW'
  | number;

export interface PrismPropOptions {
  size?: number;
  phase?: VisualPhase;
}

export interface PrismProp extends BasePropGroup {
  setOrientation(orientation: PrismOrientation): void;
}

export interface LensPropOptions {
  width?: number;
  height?: number;
  focused?: boolean;
  phase?: VisualPhase;
}

export interface LensProp extends BasePropGroup {
  setFocused(focused: boolean): void;
}

export interface FountainPropOptions {
  size?: number;
  dir?: Dir;
  phase?: VisualPhase;
}

export interface FountainProp extends BasePropGroup {
  setDirection(dir: Dir, yDown?: boolean): void;
}

export interface BombPropOptions {
  radius?: number;
  mega?: boolean;
  phase?: VisualPhase;
}

export interface BombProp extends BasePropGroup {
  setFuseProgress(progress01: number): void;
  setDefused(defused: boolean): void;
}

export interface VaultPropOptions {
  width?: number;
  height?: number;
  isCrystalLock?: boolean;
  phase?: VisualPhase;
}

export interface VaultProp extends BasePropGroup {
  setCracked(cracked01: number): void;
}

export interface BossPropOptions {
  phase?: VisualPhase;
}

export interface BossProp extends BasePropGroup {
  readonly parts: {
    readonly crown: THREE.Group;
    readonly shield: THREE.Group;
    readonly heart: THREE.Group;
    readonly scepter: THREE.Group;
    readonly hand: THREE.Group;
  };
  setBossVisualState(
    phase: number,
    hp: number,
    shieldHp: number,
    hitFlash: number,
    crackMeter: number,
    time: number,
  ): void;
}

/** Reference world center `(x, y)` in Level 6 aligning all Boss sub-parts pixel-for-pixel. */
export const BOSS_LEVEL6_ANCHOR = { x: 975, y: 325 } as const;

// ---------------------------------------------------------------------------
// Shared Procedural Metal / Lead Materials & Greybox Technical Label Cache
// ---------------------------------------------------------------------------

const clamp01 = (v: number): number => Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0));

const labelTextureCache = new Map<string, THREE.Texture>();

function getGreyboxLabelTexture(label: string): THREE.Texture | null {
  const cached = labelTextureCache.get(label);
  if (cached) return cached;

  if (typeof document === 'undefined') {
    return null;
  }

  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = 'rgba(24, 28, 36, 0.82)';
  ctx.strokeStyle = PALETTE_HEX.greyboxWire;
  ctx.lineWidth = 2.5;
  ctx.fillRect(4, 8, 248, 48);
  ctx.strokeRect(4, 8, 248, 48);

  ctx.fillStyle = PALETTE_HEX.greyboxWire;
  ctx.font = '600 22px Inter, ui-monospace, SFMono-Regular, Consolas, monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, 128, 33, 232);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  labelTextureCache.set(label, tex);
  return tex;
}

interface TechnicalBoxRig {
  group: THREE.Group;
  fillBar: THREE.Mesh;
  wireMat: THREE.LineBasicMaterial;
  plateMat: THREE.MeshBasicMaterial;
  labelMesh: THREE.Mesh | null;
}

function buildGreyboxRig(
  w: number,
  h: number,
  label: string,
  accentColor: THREE.Color,
  showDirTick = false,
): TechnicalBoxRig {
  const group = new THREE.Group();
  group.name = `Greybox_${label}`;

  const plateGeo = new THREE.PlaneGeometry(w, h);
  const plateMat = new THREE.MeshBasicMaterial({
    color: PALETTE.greyboxCanvas.clone().lerp(accentColor, 0.25),
    transparent: true,
    opacity: 0.92,
    side: THREE.DoubleSide,
  });
  const plate = new THREE.Mesh(plateGeo, plateMat);
  group.add(plate);

  // Fill/state progress bar inside greybox technical frame
  const barGeo = new THREE.PlaneGeometry(w - 6, h - 6);
  const barMat = new THREE.MeshBasicMaterial({
    color: accentColor,
    transparent: true,
    opacity: 0.45,
    side: THREE.DoubleSide,
  });
  const fillBar = new THREE.Mesh(barGeo, barMat);
  fillBar.position.z = 0.4;
  fillBar.scale.set(1, 0.001, 1);
  fillBar.visible = false;
  group.add(fillBar);

  // Crisp technical border + corner crosshairs
  const hw = w * 0.5;
  const hh = h * 0.5;
  const verts: number[] = [
    -hw, -hh, 0.8, hw, -hh, 0.8,
    hw, -hh, 0.8, hw, hh, 0.8,
    hw, hh, 0.8, -hw, hh, 0.8,
    -hw, hh, 0.8, -hw, -hh, 0.8,
    -hw * 0.35, 0, 0.8, hw * 0.35, 0, 0.8,
    0, -hh * 0.35, 0.8, 0, hh * 0.35, 0.8,
  ];
  if (showDirTick) {
    verts.push(0, 0, 0.9, hw * 0.96, 0, 0.9);
    verts.push(hw * 0.65, hh * 0.24, 0.9, hw * 0.96, 0, 0.9);
    verts.push(hw * 0.65, -hh * 0.24, 0.9, hw * 0.96, 0, 0.9);
  }

  const wireGeo = new THREE.BufferGeometry();
  wireGeo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  const wireMat = new THREE.LineBasicMaterial({
    color: PALETTE.greyboxWire,
    transparent: true,
    opacity: 0.92,
  });
  const wire = new THREE.LineSegments(wireGeo, wireMat);
  group.add(wire);

  let labelMesh: THREE.Mesh | null = null;
  const tex = getGreyboxLabelTexture(label);
  if (tex) {
    const lw = Math.min(Math.max(w * 0.94, 34), 130);
    const lh = lw * 0.25;
    const lGeo = new THREE.PlaneGeometry(lw, lh);
    const lMat = new THREE.MeshBasicMaterial({
      map: tex,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    labelMesh = new THREE.Mesh(lGeo, lMat);
    labelMesh.position.set(0, 0, 1.2);
    group.add(labelMesh);
  }

  return { group, fillBar, wireMat, plateMat, labelMesh };
}

/**
 * Unlit-safe 2.5D bevelled metallic material so props look sculpted & dimensional even without
 * Three.js scene lights (uses custom directional + rim shading directly in GLSL).
 */
function createVenetianMetalMaterial(
  baseColor: THREE.ColorRepresentation,
  highlightColor: THREE.ColorRepresentation,
  phase: VisualPhase,
): THREE.ShaderMaterial {
  const base = resolveColor(baseColor, PALETTE.urushiBronze);
  const hi = resolveColor(highlightColor, PALETTE.kintsugiGold);
  return new THREE.ShaderMaterial({
    name: 'VitreumVenetianMetalMaterial',
    uniforms: {
      uTime: { value: 0 },
      uPhase: { value: phase === 'greybox' ? 0 : phase === 'mechanics' ? 1 : phase === 'shaders' ? 2 : 3 },
      uGreybox: { value: phase === 'greybox' ? 1 : 0 },
      uBaseColor: { value: base },
      uHighlightColor: { value: hi },
      uShadowColor: { value: PALETTE.cathedralObsidian.clone() },
      uFlash: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vNormal;
      varying vec2 vUv;
      void main() {
        vUv = uv;
        vec3 wn = mat3(modelMatrix) * normal;
        float nl = length(wn);
        vNormal = nl > 1e-5 ? wn / nl : vec3(0.0, 0.0, 1.0);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uPhase;
      uniform float uGreybox;
      uniform vec3 uBaseColor;
      uniform vec3 uHighlightColor;
      uniform vec3 uShadowColor;
      uniform float uFlash;
      varying vec3 vNormal;
      varying vec2 vUv;
      void main() {
        vec3 N = normalize(vNormal);
        vec3 L = normalize(vec3(-0.42, 0.78, 0.52));
        vec3 V = vec3(0.0, 0.0, 1.0);
        vec3 H = normalize(L + V);

        float diff = clamp(dot(N, L) * 0.5 + 0.5, 0.0, 1.0);
        float spec = pow(max(dot(N, H), 1e-4), 24.0);
        float rim = pow(max(1.0 - abs(dot(N, V)), 1e-4), 2.1);

        float richness = clamp(smoothstep(0.75, 1.95, uPhase) * (1.0 - uGreybox), 0.0, 1.0);
        vec3 col = mix(uShadowColor * 0.85, uBaseColor, smoothstep(0.1, 0.75, diff));
        col = mix(col, uHighlightColor, (spec * 0.75 + rim * 0.32) * richness + diff * 0.25);
        col = mix(col, vec3(1.0, 0.96, 0.84), clamp(uFlash, 0.0, 1.0) * 0.75);

        gl_FragColor = vec4(max(col, vec3(0.0)), 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
    side: THREE.DoubleSide,
  });
}

function createToothedGearShape(
  outerR: number,
  innerR: number,
  holeR: number,
  teeth: number,
): THREE.Shape {
  const shape = new THREE.Shape();
  const step = (Math.PI * 2) / teeth;
  for (let i = 0; i < teeth; i++) {
    const a0 = i * step;
    const a1 = a0 + step * 0.22;
    const a2 = a0 + step * 0.5;
    const a3 = a0 + step * 0.72;
    const x0 = Math.cos(a0) * innerR;
    const y0 = Math.sin(a0) * innerR;
    if (i === 0) shape.moveTo(x0, y0);
    else shape.lineTo(x0, y0);
    shape.lineTo(Math.cos(a1) * outerR, Math.sin(a1) * outerR);
    shape.lineTo(Math.cos(a2) * outerR, Math.sin(a2) * outerR);
    shape.lineTo(Math.cos(a3) * innerR, Math.sin(a3) * innerR);
  }
  shape.closePath();

  if (holeR > 0.5) {
    const hole = new THREE.Path();
    hole.absarc(0, 0, holeR, 0, Math.PI * 2, true);
    shape.holes.push(hole);
  }
  return shape;
}

function dirToAngleRad(dir: Dir, yDown = false): number {
  // Dir: 0 = right (+X), 1 = down, 2 = left (-X), 3 = up
  const sign = yDown ? 1 : -1;
  return (((dir % 4) + 4) % 4) * (Math.PI * 0.5) * sign;
}

abstract class VitreumPropBase extends THREE.Group implements BasePropGroup {
  protected currentPhase: VisualPhase;
  protected readonly artGroup = new THREE.Group();
  protected readonly greyRig: TechnicalBoxRig;
  protected readonly trackedMaterials: THREE.Material[] = [];
  protected readonly trackedGeometries: THREE.BufferGeometry[] = [];
  protected localTime = 0;

  constructor(
    name: string,
    w: number,
    h: number,
    greyLabel: string,
    greyAccent: THREE.Color,
    phase: VisualPhase = getVisualPhase(),
    showDirTick = false,
  ) {
    super();
    this.name = name;
    this.currentPhase = phase;
    this.artGroup.name = `${name}_Art`;
    this.greyRig = buildGreyboxRig(w, h, greyLabel, greyAccent, showDirTick);

    this.add(this.artGroup);
    this.add(this.greyRig.group);
    this.syncPhaseVisibility();
  }

  get group(): this {
    return this;
  }

  protected trackGeo<T extends THREE.BufferGeometry>(geo: T): T {
    this.trackedGeometries.push(geo);
    return geo;
  }

  protected trackMat<T extends THREE.Material>(mat: T): T {
    this.trackedMaterials.push(mat);
    return mat;
  }

  private syncPhaseVisibility(): void {
    const isGrey = this.currentPhase === 'greybox';
    this.greyRig.group.visible = isGrey;
    this.artGroup.visible = !isGrey;
    syncVitreumMaterials(this.trackedMaterials, {
      phase: this.currentPhase,
      time: this.localTime,
    });
  }

  setVisualPhase(phase: VisualPhase): void {
    this.currentPhase = phase;
    this.syncPhaseVisibility();
  }

  update(time: number): void {
    this.localTime = time;
    syncVitreumMaterials(this.trackedMaterials, {
      time,
      phase: this.currentPhase,
    });
  }

  dispose(): void {
    for (const geo of this.trackedGeometries) {
      geo.dispose();
    }
    for (const mat of this.trackedMaterials) {
      mat.dispose();
    }
    this.greyRig.group.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.LineSegments) {
        obj.geometry.dispose();
        if (obj.material instanceof THREE.Material) {
          // Do not dispose shared cached label textures
          obj.material.dispose();
        }
      }
    });
  }
}

// ===========================================================================
// 1. GOLDEN CHALICE / ROSE WINDOW TARGET (createChaliceMesh)
// ===========================================================================

class ChalicePropImpl extends VitreumPropBase implements ChaliceProp {
  private fillRatio = 0;
  private mode: 'water' | 'light';
  private readonly bowlHeight: number;
  private readonly bowlBottomY: number;

  private readonly liquidMesh: THREE.Mesh;
  private readonly meniscusMesh: THREE.Mesh;
  private readonly haloGroup: THREE.Group;
  private readonly liquidMat: TypedShaderMaterial<WaterStreamUniforms>;
  private readonly leafSeamMat: TypedShaderMaterial<KintsugiSeamUniforms>;
  private readonly haloBeamMat: TypedShaderMaterial<SolarBeamUniforms>;
  private readonly bowlGlassMat: TypedShaderMaterial<GlassShardUniforms>;

  constructor(options: ChalicePropOptions = {}) {
    const w = options.width ?? 88;
    const h = options.height ?? 84;
    const phase = options.phase ?? getVisualPhase();
    super('VitreumChaliceProp', w, h, 'CHALICE', PALETTE.kintsugiGold, phase);

    this.mode = options.mode ?? 'water';
    const scaleX = w / 88;
    const scaleY = h / 84;

    const brassMat = this.trackMat(
      createVenetianMetalMaterial(PALETTE.urushiBronze, PALETTE.kintsugiGold, phase),
    );
    const darkLeadMat = this.trackMat(
      createVenetianMetalMaterial(PALETTE.leadCameFrame, PALETTE.leadPewterBevel, phase),
    );
    this.leafSeamMat = this.trackMat(
      createKintsugiSeamMaterial({ phase, intensity: 1.05, flowSpeed: 1.1 }),
    );
    this.bowlGlassMat = this.trackMat(
      createGlassShardMaterial({
        phase,
        preset: 'crystal',
        goldGlow: 0.3,
        prismBoost: 0.45,
        opacity: 0.72,
      }),
    );
    this.liquidMat = this.trackMat(
      createWaterStreamMaterial({
        phase,
        flowDir: [0.3, 1.0],
        flowSpeed: 1.35,
        foamAmount: 0.85,
        opacity: 0.94,
      }),
    );
    this.haloBeamMat = this.trackMat(
      createSolarBeamMaterial({
        phase,
        intensity: 0.4,
        prismDispersion: 0.85,
        opacity: 0.55,
      }),
    );

    // 1. Rose-Window Halo Medallion behind the Chalice
    this.haloGroup = new THREE.Group();
    this.haloGroup.position.set(0, 8 * scaleY, -4);

    const haloRingGeo = this.trackGeo(new THREE.RingGeometry(24 * scaleX, 39 * scaleX, 24));
    const haloRing = new THREE.Mesh(haloRingGeo, this.haloBeamMat);
    this.haloGroup.add(haloRing);

    const petalShape = new THREE.Shape();
    const petals = 12;
    for (let i = 0; i <= petals * 4; i++) {
      const a = (i / (petals * 4)) * Math.PI * 2;
      const r = (30 + 9 * Math.abs(Math.cos(a * (petals * 0.5)))) * scaleX;
      const px = Math.cos(a) * r;
      const py = Math.sin(a) * r;
      if (i === 0) petalShape.moveTo(px, py);
      else petalShape.lineTo(px, py);
    }
    const rosetteGeo = this.trackGeo(new THREE.ShapeGeometry(petalShape));
    const rosetteMesh = new THREE.Mesh(rosetteGeo, this.haloBeamMat);
    rosetteMesh.position.z = -0.5;
    this.haloGroup.add(rosetteMesh);
    this.artGroup.add(this.haloGroup);

    // 2. Carved Brass Pedestal Foot, Stem & Jewel Knop (LatheGeometry)
    const lathePts: THREE.Vector2[] = [
      new THREE.Vector2(0, -40 * scaleY),
      new THREE.Vector2(27 * scaleX, -40 * scaleY),
      new THREE.Vector2(24 * scaleX, -35 * scaleY),
      new THREE.Vector2(11 * scaleX, -29 * scaleY),
      new THREE.Vector2(5.5 * scaleX, -20 * scaleY),
      new THREE.Vector2(10 * scaleX, -14 * scaleY),
      new THREE.Vector2(5.5 * scaleX, -8 * scaleY),
      new THREE.Vector2(16 * scaleX, -2 * scaleY),
      new THREE.Vector2(0, -2 * scaleY),
    ];
    const stemGeo = this.trackGeo(new THREE.LatheGeometry(lathePts, 20));
    const stemMesh = new THREE.Mesh(stemGeo, brassMat);
    this.artGroup.add(stemMesh);

    // Faceted knop jewel on stem
    const knopGeo = this.trackGeo(new THREE.OctahedronGeometry(6.5 * scaleX, 0));
    const knopMesh = new THREE.Mesh(knopGeo, this.leafSeamMat);
    knopMesh.position.set(0, -14 * scaleY, 3);
    this.artGroup.add(knopMesh);

    // 3. Parabolic Translucent Blown-Glass Goblet Bowl
    this.bowlBottomY = -1 * scaleY;
    this.bowlHeight = 36 * scaleY;
    const bowlPts: THREE.Vector2[] = [
      new THREE.Vector2(4 * scaleX, this.bowlBottomY),
      new THREE.Vector2(22 * scaleX, this.bowlBottomY + this.bowlHeight * 0.25),
      new THREE.Vector2(33 * scaleX, this.bowlBottomY + this.bowlHeight * 0.68),
      new THREE.Vector2(38 * scaleX, this.bowlBottomY + this.bowlHeight),
    ];
    const bowlGeo = this.trackGeo(new THREE.LatheGeometry(bowlPts, 24));
    const bowlMesh = new THREE.Mesh(bowlGeo, this.bowlGlassMat);
    bowlMesh.position.z = 1.5;
    this.artGroup.add(bowlMesh);

    // Golden Kintsugi lip torus around top of goblet
    const lipGeo = this.trackGeo(new THREE.TorusGeometry(37.5 * scaleX, 2.2, 10, 28));
    const lipMesh = new THREE.Mesh(lipGeo, this.leafSeamMat);
    lipMesh.rotation.x = Math.PI * 0.5;
    lipMesh.position.set(0, this.bowlBottomY + this.bowlHeight, 1.5);
    this.artGroup.add(lipMesh);

    // 4. Rising Cobalt / Gold Liquid Core inside Goblet
    const liqPts: THREE.Vector2[] = [
      new THREE.Vector2(0, 0),
      new THREE.Vector2(20 * scaleX, 0.26),
      new THREE.Vector2(31 * scaleX, 0.7),
      new THREE.Vector2(35.5 * scaleX, 1.0),
      new THREE.Vector2(0, 1.0),
    ];
    const liqGeo = this.trackGeo(new THREE.LatheGeometry(liqPts, 22));
    this.liquidMesh = new THREE.Mesh(liqGeo, this.liquidMat);
    this.liquidMesh.position.set(0, this.bowlBottomY + 1, 1.0);
    this.artGroup.add(this.liquidMesh);

    const menGeo = this.trackGeo(new THREE.CircleGeometry(35 * scaleX, 22));
    this.meniscusMesh = new THREE.Mesh(menGeo, this.leafSeamMat);
    this.meniscusMesh.scale.set(1, 0.16, 1);
    this.meniscusMesh.position.set(0, this.bowlBottomY + 1, 3.2);
    this.artGroup.add(this.meniscusMesh);

    // 5. Symmetrical Art Nouveau Botanical Acanthus Leaf Frame (Alfons Mucha whiplash curves)
    for (const side of [-1, 1] as const) {
      const leaf = new THREE.Shape();
      leaf.moveTo(side * 12 * scaleX, -5 * scaleY);
      leaf.bezierCurveTo(
        side * 34 * scaleX,
        -2 * scaleY,
        side * 45 * scaleX,
        18 * scaleY,
        side * 39 * scaleX,
        37 * scaleY,
      );
      leaf.bezierCurveTo(
        side * 35 * scaleX,
        42 * scaleY,
        side * 30 * scaleX,
        36 * scaleY,
        side * 33 * scaleX,
        29 * scaleY,
      );
      leaf.bezierCurveTo(
        side * 37 * scaleX,
        15 * scaleY,
        side * 27 * scaleX,
        2 * scaleY,
        side * 9 * scaleX,
        -2 * scaleY,
      );
      leaf.closePath();

      const leafGeo = this.trackGeo(
        new THREE.ExtrudeGeometry(leaf, {
          depth: 3.5,
          bevelEnabled: true,
          bevelThickness: 0.9,
          bevelSize: 0.8,
          bevelSegments: 2,
        }),
      );
      const leafMesh = new THREE.Mesh(leafGeo, brassMat);
      leafMesh.position.z = 2.0;
      this.artGroup.add(leafMesh);

      const leadTrim = new THREE.Mesh(leafGeo, darkLeadMat);
      leadTrim.scale.set(1.03, 1.03, 0.5);
      leadTrim.position.z = 1.1;
      this.artGroup.add(leadTrim);
    }

    this.setMode(this.mode);
    this.setFill(0);
  }

  setMode(mode: 'water' | 'light'): void {
    this.mode = mode;
    if (mode === 'light') {
      this.liquidMat.uniforms.uDeepColor.value.copy(PALETTE.kintsugiGold);
      this.liquidMat.uniforms.uShimmerColor.value.copy(PALETTE.kintsugiGlint);
      this.liquidMat.uniforms.uFoamColor.value.copy(PALETTE.sunbeamCrown);
    } else {
      this.liquidMat.uniforms.uDeepColor.value.copy(PALETTE.cobaltWater);
      this.liquidMat.uniforms.uShimmerColor.value.copy(PALETTE.cobaltShimmer);
      this.liquidMat.uniforms.uFoamColor.value.copy(PALETTE.cobaltFoam);
    }
    this.setFill(this.fillRatio);
  }

  setFill(fill01: number): void {
    this.fillRatio = clamp01(fill01);
    const f = this.fillRatio;

    const showLiquid = f > 0.008;
    this.liquidMesh.visible = showLiquid;
    this.meniscusMesh.visible = showLiquid;

    if (showLiquid) {
      const curH = Math.max(0.8, (this.bowlHeight - 2.5) * f);
      const radiusFactor = 0.42 + 0.58 * Math.sqrt(f);
      this.liquidMesh.scale.set(radiusFactor, curH, radiusFactor);
      this.meniscusMesh.position.y = this.bowlBottomY + 1 + curH;
      this.meniscusMesh.scale.set(radiusFactor * 0.96, 0.14, 1);
    }

    // Golden Kintsugi & Rose Halo awakening as chalice approaches full
    const awaken = Math.max(0, (f - 0.72) / 0.28);
    const haloScale = 0.72 + 0.22 * f + 0.28 * awaken;
    this.haloGroup.scale.set(haloScale, haloScale, 1);

    this.haloBeamMat.uniforms.uIntensity.value = 0.32 + 0.55 * f + 1.15 * awaken;
    this.haloBeamMat.uniforms.uOpacity.value = 0.26 + 0.35 * f + 0.39 * awaken;
    this.leafSeamMat.uniforms.uIntensity.value = 0.9 + 0.95 * f + 0.75 * awaken;
    this.bowlGlassMat.uniforms.uGoldGlow.value = 0.22 + 0.78 * f;

    // Update greybox gauge bar
    this.greyRig.fillBar.visible = showLiquid;
    this.greyRig.fillBar.scale.set(1, Math.max(0.01, f), 1);
  }

  override update(time: number): void {
    super.update(time);
    const breath = 1 + 0.035 * Math.sin(time * 2.4);
    const spinRate = this.fillRatio >= 0.99 ? 0.55 : 0.16;
    this.haloGroup.rotation.z = time * spinRate;
    const baseScale = 0.72 + 0.22 * this.fillRatio + 0.28 * Math.max(0, (this.fillRatio - 0.72) / 0.28);
    this.haloGroup.scale.set(baseScale * breath, baseScale * breath, 1);
  }
}

export function createChaliceMesh(options?: ChalicePropOptions): ChaliceProp {
  return new ChalicePropImpl(options);
}

// ===========================================================================
// 2. RUBY SENTINEL CLOCKWORK TURRET (createSentinelMesh)
// ===========================================================================

class SentinelPropImpl extends VitreumPropBase implements SentinelProp {
  private chargeRatio = 0;
  private readonly outerGear: THREE.Mesh;
  private readonly innerGear: THREE.Mesh;
  private readonly eyeGroup: THREE.Group;
  private readonly chargeCorona: THREE.Mesh;
  private readonly rubyEyeMat: TypedShaderMaterial<LavaHazardUniforms>;
  private readonly rubyLensMat: TypedShaderMaterial<GlassShardUniforms>;
  private readonly goldTrimMat: TypedShaderMaterial<KintsugiSeamUniforms>;

  constructor(options: SentinelPropOptions = {}) {
    const size = options.size ?? 44;
    const phase = options.phase ?? getVisualPhase();
    super('VitreumSentinelProp', size, size, 'SENTINEL', PALETTE.rubyLava, phase, true);

    const s = size / 44;
    const leadMat = this.trackMat(
      createVenetianMetalMaterial(PALETTE.leadCameFrame, PALETTE.leadPewterBevel, phase),
    );
    const brassMat = this.trackMat(
      createVenetianMetalMaterial(PALETTE.urushiBronze, PALETTE.kintsugiGold, phase),
    );
    this.goldTrimMat = this.trackMat(
      createKintsugiSeamMaterial({ phase, intensity: 0.95, flowSpeed: 1.2 }),
    );
    this.rubyEyeMat = this.trackMat(
      createLavaHazardMaterial({ phase, boilSpeed: 1.3, heatIntensity: 1.0 }),
    );
    this.rubyLensMat = this.trackMat(
      createGlassShardMaterial({
        phase,
        preset: 'ruby',
        prismBoost: 0.38,
        bevelWidth: 0.12,
        opacity: 0.86,
      }),
    );

    // 1. Octagonal Lead-Iron Clockmaker Chassis
    const chassisGeo = this.trackGeo(new THREE.CylinderGeometry(20 * s, 22 * s, 8, 8));
    chassisGeo.rotateX(Math.PI * 0.5);
    const chassisMesh = new THREE.Mesh(chassisGeo, leadMat);
    this.artGroup.add(chassisMesh);

    // 2. Counter-Rotating Venetian Brass Clockwork Gears
    const gearShapeA = createToothedGearShape(18.5 * s, 15.5 * s, 11.5 * s, 12);
    const gearGeoA = this.trackGeo(
      new THREE.ExtrudeGeometry(gearShapeA, { depth: 2.5, bevelEnabled: false }),
    );
    this.outerGear = new THREE.Mesh(gearGeoA, brassMat);
    this.outerGear.position.z = 3.2;
    this.artGroup.add(this.outerGear);

    const gearShapeB = createToothedGearShape(13.5 * s, 11.2 * s, 7.5 * s, 8);
    const gearGeoB = this.trackGeo(
      new THREE.ExtrudeGeometry(gearShapeB, { depth: 2.0, bevelEnabled: false }),
    );
    this.innerGear = new THREE.Mesh(gearGeoB, this.goldTrimMat);
    this.innerGear.position.z = 4.6;
    this.artGroup.add(this.innerGear);

    // 3. Directional Focuser Barrel / Prongs pointing +X (canonical dir = 0)
    for (const side of [-1, 1] as const) {
      const prong = new THREE.Shape();
      prong.moveTo(8 * s, side * 7 * s);
      prong.lineTo(25 * s, side * 4.2 * s);
      prong.lineTo(22 * s, side * 9.5 * s);
      prong.lineTo(6 * s, side * 12 * s);
      prong.closePath();

      const prongGeo = this.trackGeo(
        new THREE.ExtrudeGeometry(prong, {
          depth: 4,
          bevelEnabled: true,
          bevelSize: 0.6,
          bevelThickness: 0.6,
          bevelSegments: 1,
        }),
      );
      const prongMesh = new THREE.Mesh(prongGeo, brassMat);
      prongMesh.position.z = 2.0;
      this.artGroup.add(prongMesh);
    }

    // 4. Rotating Ruby Cabochon Lens Eye + Muzzle Charge Corona
    this.eyeGroup = new THREE.Group();
    this.eyeGroup.position.set(3 * s, 0, 6.2);

    const coreGeo = this.trackGeo(new THREE.SphereGeometry(8.8 * s, 16, 12));
    coreGeo.scale(1, 1, 0.55);
    const coreMesh = new THREE.Mesh(coreGeo, this.rubyEyeMat);
    this.eyeGroup.add(coreMesh);

    const facetLensGeo = this.trackGeo(new THREE.OctahedronGeometry(7.6 * s, 1));
    facetLensGeo.scale(1.05, 0.85, 0.5);
    const facetLens = new THREE.Mesh(facetLensGeo, this.rubyLensMat);
    facetLens.position.z = 1.6;
    this.eyeGroup.add(facetLens);

    // Slit pupil ring
    const pupilGeo = this.trackGeo(new THREE.RingGeometry(2.6 * s, 4.2 * s, 6));
    const pupilMesh = new THREE.Mesh(pupilGeo, this.goldTrimMat);
    pupilMesh.position.set(2.2 * s, 0, 4.8);
    this.eyeGroup.add(pupilMesh);

    this.artGroup.add(this.eyeGroup);

    // Pre-fire incandescent ruby charge halo at muzzle (+X)
    const coronaGeo = this.trackGeo(new THREE.CircleGeometry(11 * s, 16));
    const coronaMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: PALETTE.rubyCore,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    this.chargeCorona = new THREE.Mesh(coronaGeo, coronaMat);
    this.chargeCorona.position.set(17 * s, 0, 8.5);
    this.artGroup.add(this.chargeCorona);

    if (options.dir !== undefined) {
      this.setDirection(options.dir);
    }
    this.setCharge(0);
  }

  setDirection(dir: Dir, yDown = false): void {
    this.rotation.z = dirToAngleRad(dir, yDown);
  }

  setCharge(charge01: number): void {
    this.chargeRatio = clamp01(charge01);
    const c = this.chargeRatio;

    this.rubyEyeMat.uniforms.uHeatIntensity.value = 0.95 + 1.55 * c;
    this.rubyEyeMat.uniforms.uBoilSpeed.value = 1.2 + 3.2 * c;
    this.rubyLensMat.uniforms.uGoldGlow.value = 0.15 + 0.85 * c;

    const coronaMat = this.chargeCorona.material as THREE.MeshBasicMaterial;
    coronaMat.opacity = c * c * 0.88;
    const sc = 0.35 + 1.1 * c;
    this.chargeCorona.scale.set(sc, sc, 1);

    const eyeScale = 1 + 0.14 * c;
    this.eyeGroup.scale.set(eyeScale, eyeScale, 1);

    this.greyRig.fillBar.visible = c > 0.01;
    this.greyRig.fillBar.scale.set(Math.max(0.01, c), 1, 1);
  }

  override update(time: number): void {
    super.update(time);
    const speedMult = 1 + this.chargeRatio * 4.5;
    this.outerGear.rotation.z = time * 0.65 * speedMult;
    this.innerGear.rotation.z = -time * 1.15 * speedMult;
    this.eyeGroup.rotation.z = Math.sin(time * 2.2) * 0.12;
  }
}

export function createSentinelMesh(options?: SentinelPropOptions): SentinelProp {
  return new SentinelPropImpl(options);
}

// ===========================================================================
// 3. 45° CUT-CRYSTAL PRISM MIRROR (createPrismMesh)
// ===========================================================================

function resolvePrismIsSlash(orientation: PrismOrientation): boolean {
  if (typeof orientation === 'string') {
    const norm = orientation.trim().toLowerCase();
    if (norm === '\\' || norm === 'back' || norm === 'backslash' || norm === 'nw' || norm === 'se') {
      return false;
    }
    return true;
  }
  if (orientation === Mat.MirrorBack) return false;
  if (orientation === Mat.MirrorSlash) return true;
  // Quarter turns: 0, 2 -> '/', 1, 3 -> '\'
  const mod = ((Math.round(orientation) % 4) + 4) % 4;
  return mod % 2 === 0;
}

class PrismPropImpl extends VitreumPropBase implements PrismProp {
  private readonly pivotGroup = new THREE.Group();
  private readonly greyDiagLine: THREE.Line;

  constructor(
    orientation: PrismOrientation = 'slash',
    options: PrismPropOptions = {},
  ) {
    const size = options.size ?? CELL;
    const phase = options.phase ?? getVisualPhase();
    super('VitreumPrismProp', size, size, 'PRISM', PALETTE.crystalClear, phase);

    const half = size * 0.46;

    const crystalMat = this.trackMat(
      createGlassShardMaterial({
        phase,
        preset: 'crystal',
        prismBoost: 1.25,
        ior: 1.62,
        bevelWidth: 0.11,
        opacity: 0.82,
      }),
    );
    const goldFrameMat = this.trackMat(
      createKintsugiSeamMaterial({ phase, intensity: 1.2, flowSpeed: 0.9 }),
    );
    const causticLineMat = this.trackMat(
      createSolarBeamMaterial({
        phase,
        intensity: 1.15,
        prismDispersion: 1.35,
        dustDensity: 0.4,
      }),
    );
    const pewterMat = this.trackMat(
      createVenetianMetalMaterial(PALETTE.leadPewterBevel, PALETTE.kintsugiGold, phase),
    );

    // Right-isosceles cut crystal wedge with hypotenuse along y = +x ('/' canonical orientation)
    const wedgeShape = new THREE.Shape();
    wedgeShape.moveTo(-half, -half);
    wedgeShape.lineTo(half, -half);
    wedgeShape.lineTo(half, half);
    wedgeShape.closePath();

    const wedgeGeo = this.trackGeo(
      new THREE.ExtrudeGeometry(wedgeShape, {
        depth: 7,
        bevelEnabled: true,
        bevelThickness: 1.4,
        bevelSize: 1.1,
        bevelSegments: 2,
      }),
    );
    wedgeGeo.translate(0, 0, -3.5);
    const wedgeMesh = new THREE.Mesh(wedgeGeo, crystalMat);
    this.pivotGroup.add(wedgeMesh);

    // Secondary upper-left ghost bevel facet so full 45° diamond frame feels jewel-mounted
    const upperFacetShape = new THREE.Shape();
    upperFacetShape.moveTo(-half, -half);
    upperFacetShape.lineTo(-half, half);
    upperFacetShape.lineTo(half, half);
    upperFacetShape.closePath();
    const upperFacetGeo = this.trackGeo(new THREE.ShapeGeometry(upperFacetShape));
    const upperFacetMat = this.trackMat(
      createGlassShardMaterial({
        phase,
        preset: 'crystal',
        prismBoost: 0.55,
        opacity: 0.28,
      }),
    );
    const upperFacetMesh = new THREE.Mesh(upperFacetGeo, upperFacetMat);
    upperFacetMesh.position.z = -1.5;
    this.pivotGroup.add(upperFacetMesh);

    // Fine 24k Gold Bezel Spine + Internal Caustic Dispersion Mirror Plane along 45° diagonal
    const diagLen = Math.hypot(half * 2, half * 2);
    const mirrorSpineGeo = this.trackGeo(new THREE.PlaneGeometry(diagLen, 3.2));
    const mirrorSpine = new THREE.Mesh(mirrorSpineGeo, goldFrameMat);
    mirrorSpine.rotation.z = Math.PI * 0.25;
    mirrorSpine.position.z = 4.6;
    this.pivotGroup.add(mirrorSpine);

    const internalReflectGeo = this.trackGeo(new THREE.PlaneGeometry(diagLen * 0.94, 5.8));
    const internalReflect = new THREE.Mesh(internalReflectGeo, causticLineMat);
    internalReflect.rotation.z = Math.PI * 0.25;
    internalReflect.position.z = 5.2;
    this.pivotGroup.add(internalReflect);

    // Art Nouveau Trefoil Gold/Pewter Corner Clasps at diagonal endpoints & right-angle corner
    const claspGeo = this.trackGeo(new THREE.OctahedronGeometry(2.6, 0));
    const corners: [number, number][] = [
      [-half, -half],
      [half, half],
      [half, -half],
    ];
    for (const [cx, cy] of corners) {
      const clasp = new THREE.Mesh(claspGeo, pewterMat);
      clasp.position.set(cx, cy, 4.8);
      this.pivotGroup.add(clasp);
    }

    this.artGroup.add(this.pivotGroup);

    // Greybox 45° technical mirror vector line
    const gGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(-half, -half, 1.4),
      new THREE.Vector3(half, half, 1.4),
    ]);
    this.greyDiagLine = new THREE.Line(
      gGeo,
      new THREE.LineBasicMaterial({ color: PALETTE.kintsugiGlint }),
    );
    this.greyRig.group.add(this.greyDiagLine);

    this.setOrientation(orientation);
  }

  setOrientation(orientation: PrismOrientation): void {
    const isSlash = resolvePrismIsSlash(orientation);
    const rotZ = isSlash ? 0 : -Math.PI * 0.5;
    this.pivotGroup.rotation.z = rotZ;
    this.greyDiagLine.rotation.z = rotZ;
  }
}

export function createPrismMesh(
  orientation: PrismOrientation = 'slash',
  options?: PrismPropOptions,
): PrismProp {
  return new PrismPropImpl(orientation, options);
}

// ===========================================================================
// 4. CIRCULAR FACETED CRYSTAL LENS (createLensMesh)
// ===========================================================================

class LensPropImpl extends VitreumPropBase implements LensProp {
  private isFocused = false;
  private readonly rainbowHaloGroup = new THREE.Group();
  private readonly lensCrystalMat: TypedShaderMaterial<GlassShardUniforms>;
  private readonly rainbowBeamMat: TypedShaderMaterial<SolarBeamUniforms>;
  private readonly goldRimMat: TypedShaderMaterial<KintsugiSeamUniforms>;

  constructor(options: LensPropOptions = {}) {
    const w = options.width ?? 50;
    const h = options.height ?? 72;
    const phase = options.phase ?? getVisualPhase();
    super('VitreumLensProp', w, h, 'LENS', PALETTE.crystalClear, phase);

    const rx = w * 0.44;
    const ry = h * 0.44;

    const frameMat = this.trackMat(
      createVenetianMetalMaterial(PALETTE.leadPewterBevel, PALETTE.kintsugiGold, phase),
    );
    this.lensCrystalMat = this.trackMat(
      createGlassShardMaterial({
        phase,
        preset: 'crystal',
        prismBoost: 0.9,
        ior: 1.63,
        bevelWidth: 0.14,
        opacity: 0.78,
      }),
    );
    this.goldRimMat = this.trackMat(
      createKintsugiSeamMaterial({ phase, intensity: 0.95, flowSpeed: 1.1 }),
    );
    this.rainbowBeamMat = this.trackMat(
      createSolarBeamMaterial({
        phase,
        intensity: 1.45,
        prismDispersion: 1.6,
        dustDensity: 1.1,
      }),
    );

    // 1. Biconvex Step-Cut Fresnel Crystal Jewel Disc
    const outerDomeGeo = this.trackGeo(new THREE.SphereGeometry(1, 24, 14));
    outerDomeGeo.scale(rx, ry, 7.5);
    const outerDome = new THREE.Mesh(outerDomeGeo, this.lensCrystalMat);
    this.artGroup.add(outerDome);

    // Inner faceted rose-cut optical ring
    const innerRingGeo = this.trackGeo(new THREE.RingGeometry(0.45, 0.76, 12));
    innerRingGeo.scale(rx, ry, 1);
    const innerRing = new THREE.Mesh(innerRingGeo, this.lensCrystalMat);
    innerRing.position.z = 7.6;
    this.artGroup.add(innerRing);

    // 2. Slender Art Nouveau Brass & Pewter Gimbal Frame + Top/Bottom Finials
    const bezelGeo = this.trackGeo(new THREE.TorusGeometry(1, 0.075, 10, 32));
    bezelGeo.scale(rx, ry, 28);
    const bezelMesh = new THREE.Mesh(bezelGeo, frameMat);
    bezelMesh.position.z = 2.0;
    this.artGroup.add(bezelMesh);

    const finialGeo = this.trackGeo(new THREE.OctahedronGeometry(4.2, 0));
    for (const sign of [-1, 1] as const) {
      const finial = new THREE.Mesh(finialGeo, this.goldRimMat);
      finial.scale.set(0.85, 1.35, 0.7);
      finial.position.set(0, sign * (ry + 3.5), 3.0);
      this.artGroup.add(finial);
    }

    // 3. Cauchy Prismatic Rainbow Dispersion Halo (ignites on setFocused(true)!)
    this.rainbowHaloGroup.position.z = -2.0;
    const coronaRingGeo = this.trackGeo(new THREE.RingGeometry(0.95, 1.42, 32));
    coronaRingGeo.scale(rx, ry, 1);
    const coronaRing = new THREE.Mesh(coronaRingGeo, this.rainbowBeamMat);
    this.rainbowHaloGroup.add(coronaRing);

    const dispersionSwatches = VITREUM_SWATCHES.prism.dispersionColors;
    for (let i = 0; i < dispersionSwatches.length; i++) {
      const arcStart = (i / dispersionSwatches.length) * Math.PI * 2;
      const arcLen = (Math.PI * 2) / dispersionSwatches.length;
      const arcGeo = this.trackGeo(new THREE.RingGeometry(1.06, 1.34, 10, 1, arcStart, arcLen * 0.88));
      arcGeo.scale(rx, ry, 1);
      const arcMat = this.trackMat(
        new THREE.MeshBasicMaterial({
          color: dispersionSwatches[i],
          transparent: true,
          opacity: 0.72,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          side: THREE.DoubleSide,
        }),
      );
      const arcMesh = new THREE.Mesh(arcGeo, arcMat);
      arcMesh.position.z = 0.5;
      this.rainbowHaloGroup.add(arcMesh);
    }

    const goldFocusRingGeo = this.trackGeo(new THREE.RingGeometry(0.86, 0.96, 28));
    goldFocusRingGeo.scale(rx, ry, 1);
    const goldFocusRing = new THREE.Mesh(goldFocusRingGeo, this.goldRimMat);
    goldFocusRing.position.z = 4.5;
    this.rainbowHaloGroup.add(goldFocusRing);

    this.artGroup.add(this.rainbowHaloGroup);

    this.setFocused(options.focused ?? false);
  }

  setFocused(focused: boolean): void {
    this.isFocused = Boolean(focused);
    this.rainbowHaloGroup.visible = this.isFocused;

    this.lensCrystalMat.uniforms.uPrismBoost.value = this.isFocused ? 1.85 : 0.85;
    this.lensCrystalMat.uniforms.uGoldGlow.value = this.isFocused ? 0.85 : 0.12;
    this.goldRimMat.uniforms.uIntensity.value = this.isFocused ? 1.9 : 0.95;

    this.greyRig.fillBar.visible = this.isFocused;
    this.greyRig.fillBar.scale.set(1, 1, 1);
  }

  override update(time: number): void {
    super.update(time);
    if (this.isFocused) {
      this.rainbowHaloGroup.rotation.z = time * 0.48;
      const pulse = 1 + 0.055 * Math.sin(time * 5.2);
      this.rainbowHaloGroup.scale.set(pulse, pulse, 1);
    }
  }
}

export function createLensMesh(options?: LensPropOptions): LensProp {
  return new LensPropImpl(options);
}

// ===========================================================================
// 5. VENETIAN LION / SCALLOP-SHELL COPPER-COBALT FOUNTAIN (createFountainMesh)
// ===========================================================================

class FountainPropImpl extends VitreumPropBase implements FountainProp {
  private readonly waterTongue: THREE.Mesh;
  private readonly spoutWaterMat: TypedShaderMaterial<WaterStreamUniforms>;

  constructor(options: FountainPropOptions = {}) {
    const size = options.size ?? 34;
    const phase = options.phase ?? getVisualPhase();
    super('VitreumFountainProp', size, size, 'SPOUT', PALETTE.cobaltWater, phase, true);

    const s = size / 34;
    const copperMat = this.trackMat(
      createVenetianMetalMaterial(PALETTE.urushiBronze, PALETTE.amberHoneyGlow, phase),
    );
    const cobaltGlassMat = this.trackMat(
      createGlassShardMaterial({
        phase,
        preset: 'cobalt',
        bevelWidth: 0.1,
        opacity: 0.9,
      }),
    );
    const goldAccentMat = this.trackMat(
      createKintsugiSeamMaterial({ phase, intensity: 1.05, flowSpeed: 1.0 }),
    );
    this.spoutWaterMat = this.trackMat(
      createWaterStreamMaterial({
        phase,
        flowDir: [1.0, 0.0],
        flowSpeed: 2.1,
        foamAmount: 0.9,
        opacity: 0.94,
      }),
    );

    // 1. 7-Ribbed Venetian Scallop Shell (Istiridye) Cobalt-Copper Backplate
    const shellShape = new THREE.Shape();
    const ribs = 7;
    shellShape.moveTo(-14 * s, -6 * s);
    for (let i = 0; i <= ribs * 4; i++) {
      const t = i / (ribs * 4);
      const ang = Math.PI * 0.58 + t * Math.PI * 0.84; // Fanned rear crest
      const scallop = 15.5 + 2.8 * Math.abs(Math.sin(t * ribs * Math.PI));
      shellShape.lineTo(Math.cos(ang) * scallop * s, Math.sin(ang) * scallop * s);
    }
    shellShape.lineTo(9 * s, 9 * s);
    shellShape.lineTo(9 * s, -9 * s);
    shellShape.closePath();

    const shellGeo = this.trackGeo(
      new THREE.ExtrudeGeometry(shellShape, {
        depth: 4,
        bevelEnabled: true,
        bevelSize: 0.9,
        bevelThickness: 0.9,
        bevelSegments: 2,
      }),
    );
    const shellMesh = new THREE.Mesh(shellGeo, cobaltGlassMat);
    shellMesh.position.z = -1.5;
    this.artGroup.add(shellMesh);

    // Copper radial ribs across the scallop shell
    for (let r = -2; r <= 2; r++) {
      const ribGeo = this.trackGeo(new THREE.BoxGeometry(12 * s, 1.4 * s, 2.2));
      const rib = new THREE.Mesh(ribGeo, copperMat);
      const a = Math.PI + r * 0.34;
      rib.position.set(Math.cos(a) * 7 * s, Math.sin(a) * 7 * s, 3.2);
      rib.rotation.z = a;
      this.artGroup.add(rib);
    }

    // 2. Sculpted Venetian Lion-Mask Boss & Mane Relief
    const maneGeo = this.trackGeo(new THREE.CylinderGeometry(9.5 * s, 11.2 * s, 6, 8));
    maneGeo.rotateX(Math.PI * 0.5);
    const maneMesh = new THREE.Mesh(maneGeo, copperMat);
    maneMesh.position.set(-1.5 * s, 0, 3.8);
    this.artGroup.add(maneMesh);

    // Lion brow & cheek plates
    for (const side of [-1, 1] as const) {
      const browGeo = this.trackGeo(new THREE.SphereGeometry(4.0 * s, 10, 8));
      browGeo.scale(1.2, 0.75, 0.65);
      const brow = new THREE.Mesh(browGeo, copperMat);
      brow.position.set(1.5 * s, side * 5.2 * s, 6.2);
      this.artGroup.add(brow);
    }

    // 3. Fluted Copper Pouring Mouth & Graceful Directional Chevron Lip (+X)
    const nozzleGeo = this.trackGeo(new THREE.CylinderGeometry(3.8 * s, 5.4 * s, 13 * s, 12));
    nozzleGeo.rotateZ(-Math.PI * 0.5);
    const nozzleMesh = new THREE.Mesh(nozzleGeo, copperMat);
    nozzleMesh.position.set(8.5 * s, 0, 5.2);
    this.artGroup.add(nozzleMesh);

    // Elegant gilded directional chevron crest on nozzle mouth so jet direction is unmistakable
    const chevronShape = new THREE.Shape();
    chevronShape.moveTo(9 * s, 5.6 * s);
    chevronShape.lineTo(18.5 * s, 0);
    chevronShape.lineTo(9 * s, -5.6 * s);
    chevronShape.lineTo(12.2 * s, 0);
    chevronShape.closePath();
    const chevronGeo = this.trackGeo(new THREE.ShapeGeometry(chevronShape));
    const chevronMesh = new THREE.Mesh(chevronGeo, goldAccentMat);
    chevronMesh.position.z = 8.8;
    this.artGroup.add(chevronMesh);

    // Glistening Cobalt Water Jet Tongue emerging from the lion's mouth
    const tongueGeo = this.trackGeo(new THREE.ConeGeometry(3.6 * s, 11 * s, 12));
    tongueGeo.rotateZ(-Math.PI * 0.5);
    this.waterTongue = new THREE.Mesh(tongueGeo, this.spoutWaterMat);
    this.waterTongue.position.set(15.5 * s, 0, 5.4);
    this.artGroup.add(this.waterTongue);

    if (options.dir !== undefined) {
      this.setDirection(options.dir);
    }
  }

  setDirection(dir: Dir, yDown = false): void {
    this.rotation.z = dirToAngleRad(dir, yDown);
  }

  override update(time: number): void {
    super.update(time);
    const surge = 1 + 0.08 * Math.sin(time * 9.0);
    this.waterTongue.scale.set(surge, 0.94 + 0.08 * Math.cos(time * 9.0), 1);
  }
}

export function createFountainMesh(options?: FountainPropOptions): FountainProp {
  return new FountainPropImpl(options);
}

// ===========================================================================
// 6. AMBER-CRYSTAL ALCHEMIST BOMB WITH PULSING EMBER HEART (createBombMesh)
// ===========================================================================

class BombPropImpl extends VitreumPropBase implements BombProp {
  private fuseProgress = 0;
  private isDefused = false;
  private readonly fuseCurve: THREE.CubicBezierCurve3;
  private readonly sparkStar: THREE.Mesh;
  private readonly emberCore: THREE.Mesh;
  private readonly emberHalo: THREE.Mesh;
  private readonly shellGlassMat: TypedShaderMaterial<GlassShardUniforms>;
  private readonly coreFireMat: TypedShaderMaterial<AmberExplosionUniforms>;
  private readonly innerMagmaMat: TypedShaderMaterial<LavaHazardUniforms>;

  constructor(options: BombPropOptions = {}) {
    const r = options.radius ?? (options.mega ? 16 : 12);
    const size = r * 2.2;
    const phase = options.phase ?? getVisualPhase();
    super('VitreumBombProp', size, size, options.mega ? 'MEGA BOMB' : 'BOMB', PALETTE.amberTime, phase);

    const brassMat = this.trackMat(
      createVenetianMetalMaterial(PALETTE.urushiBronze, PALETTE.kintsugiGold, phase),
    );
    const ironMat = this.trackMat(
      createVenetianMetalMaterial(PALETTE.leadCameFrame, PALETTE.leadPewterBevel, phase),
    );
    this.shellGlassMat = this.trackMat(
      createGlassShardMaterial({
        phase,
        preset: 'amber',
        prismBoost: 0.42,
        opacity: 0.72,
      }),
    );
    this.coreFireMat = this.trackMat(
      createAmberExplosionMaterial({
        phase,
        progress: 0.25,
        intensity: 1.25,
      }),
    );
    this.innerMagmaMat = this.trackMat(
      createLavaHazardMaterial({
        phase,
        boilSpeed: 1.8,
        heatIntensity: 1.15,
      }),
    );

    // 1. Pulsing Ember Heart suspended inside the glass orb
    const coreGeo = this.trackGeo(new THREE.OctahedronGeometry(r * 0.46, 1));
    this.emberCore = new THREE.Mesh(coreGeo, this.innerMagmaMat);
    this.artGroup.add(this.emberCore);

    const haloGeo = this.trackGeo(new THREE.CircleGeometry(r * 0.78, 18));
    this.emberHalo = new THREE.Mesh(haloGeo, this.coreFireMat);
    this.emberHalo.position.z = 1.5;
    this.artGroup.add(this.emberHalo);

    // 2. Faceted Blown Amber-Crystal Outer Sphere + Crossed Meridian Iron Straps
    const orbGeo = this.trackGeo(new THREE.IcosahedronGeometry(r, 2));
    orbGeo.scale(1, 1, 0.65);
    const orbMesh = new THREE.Mesh(orbGeo, this.shellGlassMat);
    orbMesh.position.z = 2.0;
    this.artGroup.add(orbMesh);

    const strapGeo = this.trackGeo(new THREE.TorusGeometry(r * 1.02, Math.max(1.1, r * 0.085), 8, 24));
    const strapA = new THREE.Mesh(strapGeo, ironMat);
    strapA.rotation.z = Math.PI * 0.25;
    strapA.position.z = 2.5;
    this.artGroup.add(strapA);

    const strapB = new THREE.Mesh(strapGeo, ironMat);
    strapB.rotation.z = -Math.PI * 0.25;
    strapB.position.z = 2.5;
    this.artGroup.add(strapB);

    // 3. Top Braided Brass Collar & S-Curved Fuse Cord + Spark Star
    const collarGeo = this.trackGeo(
      new THREE.CylinderGeometry(r * 0.28, r * 0.36, r * 0.35, 10),
    );
    const collarMesh = new THREE.Mesh(collarGeo, brassMat);
    collarMesh.position.set(0, r * 0.98, 3.0);
    this.artGroup.add(collarMesh);

    this.fuseCurve = new THREE.CubicBezierCurve3(
      new THREE.Vector3(0, r * 1.12, 3.5),
      new THREE.Vector3(r * 0.35, r * 1.55, 3.5),
      new THREE.Vector3(r * 0.85, r * 1.35, 3.5),
      new THREE.Vector3(r * 0.98, r * 1.72, 3.5),
    );
    const fuseGeo = this.trackGeo(new THREE.TubeGeometry(this.fuseCurve, 14, Math.max(0.9, r * 0.075), 6, false));
    const fuseMesh = new THREE.Mesh(fuseGeo, brassMat);
    this.artGroup.add(fuseMesh);

    const sparkGeo = this.trackGeo(new THREE.OctahedronGeometry(Math.max(2.6, r * 0.24), 0));
    const sparkMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: PALETTE.incandescentGoldCore,
        transparent: true,
        opacity: 0.95,
      }),
    );
    this.sparkStar = new THREE.Mesh(sparkGeo, sparkMat);
    this.artGroup.add(this.sparkStar);

    this.setFuseProgress(0);
  }

  setDefused(defused: boolean): void {
    this.isDefused = Boolean(defused);
    this.sparkStar.visible = !this.isDefused;
    this.emberHalo.visible = !this.isDefused;
    this.innerMagmaMat.uniforms.uHeatIntensity.value = this.isDefused ? 0.25 : 1.1 + this.fuseProgress * 1.4;
  }

  setFuseProgress(progress01: number): void {
    this.fuseProgress = clamp01(progress01);
    const p = this.fuseProgress;

    // Spark travels from fuse tip (t = 1) down into the brass collar (t = 0)
    const tipPos = this.fuseCurve.getPoint(1 - p);
    this.sparkStar.position.copy(tipPos);

    if (!this.isDefused) {
      this.innerMagmaMat.uniforms.uHeatIntensity.value = 1.05 + 1.65 * p;
      this.innerMagmaMat.uniforms.uBoilSpeed.value = 1.6 + 4.5 * p;
      this.coreFireMat.uniforms.uIntensity.value = 1.1 + 1.35 * p;
      this.coreFireMat.uniforms.uProgress.value = 0.22 + 0.58 * p;
      this.shellGlassMat.uniforms.uCrackAmount.value = Math.max(0, (p - 0.35) / 0.65) * 0.85;
      this.shellGlassMat.uniforms.uGoldGlow.value = p * 0.75;
    }

    this.greyRig.fillBar.visible = p > 0.01 && !this.isDefused;
    this.greyRig.fillBar.scale.set(Math.max(0.01, p), Math.max(0.01, p), 1);
  }

  override update(time: number): void {
    super.update(time);
    if (this.isDefused) return;

    const p = this.fuseProgress;
    const heartFreq = 3.2 + p * 14.0;
    const beat = 1 + (0.12 + 0.24 * p) * (0.5 + 0.5 * Math.sin(time * heartFreq));
    this.emberCore.scale.set(beat, beat, beat);
    this.emberCore.rotation.y = time * 1.8;
    this.emberCore.rotation.z = time * 1.2;

    const haloBeat = 0.85 + 0.3 * p + 0.14 * Math.sin(time * heartFreq);
    this.emberHalo.scale.set(haloBeat, haloBeat, 1);

    this.sparkStar.rotation.z = time * 9.5;
    const sparkFlicker = 0.8 + 0.35 * Math.sin(time * 28.0);
    this.sparkStar.scale.set(sparkFlicker, sparkFlicker, sparkFlicker);
  }
}

export function createBombMesh(options?: BombPropOptions): BombProp {
  return new BombPropImpl(options);
}

// ===========================================================================
// 7. ARMORED CATHEDRAL VAULT / CRYSTAL LOCK (createVaultMesh)
// ===========================================================================

class VaultPropImpl extends VitreumPropBase implements VaultProp {
  private crackRatio = 0;
  private readonly oculusGlassMat: TypedShaderMaterial<GlassShardUniforms>;
  private readonly relicSeamMat: TypedShaderMaterial<KintsugiSeamUniforms>;
  private readonly crackLinesGroup = new THREE.Group();
  private readonly crackLineMat: THREE.LineBasicMaterial;
  private readonly strapsGroup = new THREE.Group();

  constructor(options: VaultPropOptions = {}) {
    const w = options.width ?? 96;
    const h = options.height ?? 96;
    const isLock = options.isCrystalLock ?? false;
    const phase = options.phase ?? getVisualPhase();
    super(
      'VitreumVaultProp',
      w,
      h,
      isLock ? 'LOCK' : 'VAULT',
      isLock ? PALETTE.crystalClear : PALETTE.leadPewterBevel,
      phase,
    );

    const hw = w * 0.48;
    const hh = h * 0.48;
    const minDim = Math.min(w, h);

    const armorMat = this.trackMat(
      createVenetianMetalMaterial(PALETTE.leadCameFrame, PALETTE.leadPewterBevel, phase),
    );
    const bronzeMat = this.trackMat(
      createVenetianMetalMaterial(PALETTE.urushiBronze, PALETTE.kintsugiGold, phase),
    );
    this.oculusGlassMat = this.trackMat(
      createGlassShardMaterial({
        phase,
        preset: isLock ? 'crystal' : 'obsidian',
        prismBoost: isLock ? 0.95 : 0.25,
        opacity: isLock ? 0.86 : 0.94,
      }),
    );
    this.relicSeamMat = this.trackMat(
      createKintsugiSeamMaterial({ phase, intensity: 1.15, flowSpeed: 0.9 }),
    );

    // 1. Chamfered Gothic Coffer Body
    const cofferShape = new THREE.Shape();
    const ch = Math.min(8, minDim * 0.12);
    cofferShape.moveTo(-hw + ch, -hh);
    cofferShape.lineTo(hw - ch, -hh);
    cofferShape.lineTo(hw, -hh + ch);
    cofferShape.lineTo(hw, hh - ch);
    cofferShape.lineTo(hw - ch, hh);
    cofferShape.lineTo(-hw + ch, hh);
    cofferShape.lineTo(-hw, hh - ch);
    cofferShape.lineTo(-hw, -hh + ch);
    cofferShape.closePath();

    const cofferGeo = this.trackGeo(
      new THREE.ExtrudeGeometry(cofferShape, {
        depth: 8,
        bevelEnabled: true,
        bevelSize: 1.4,
        bevelThickness: 1.4,
        bevelSegments: 2,
      }),
    );
    cofferGeo.translate(0, 0, -4);
    const cofferMesh = new THREE.Mesh(cofferGeo, this.oculusGlassMat);
    this.artGroup.add(cofferMesh);

    // 2. Central Crystal Rose Oculus Window revealing a captive Golden Chalice silhouette
    const windowR = minDim * 0.29;
    const windowGlassMat = this.trackMat(
      createGlassShardMaterial({
        phase,
        preset: 'crystal',
        prismBoost: 0.85,
        opacity: 0.72,
      }),
    );
    const windowGeo = this.trackGeo(new THREE.CircleGeometry(windowR, 20));
    const windowMesh = new THREE.Mesh(windowGeo, windowGlassMat);
    windowMesh.position.z = 4.6;
    this.artGroup.add(windowMesh);

    // Captive golden relic gleam behind the leaded glass oculus
    const relicGeo = this.trackGeo(new THREE.OctahedronGeometry(windowR * 0.48, 0));
    relicGeo.scale(0.85, 1.3, 0.4);
    const relicMesh = new THREE.Mesh(relicGeo, this.relicSeamMat);
    relicMesh.position.z = 5.0;
    this.artGroup.add(relicMesh);

    // 3. Riveted Iron Cross-Straps, Corner Buttresses & Ruby/Crystal Keystone Seal
    const hStrapGeo = this.trackGeo(new THREE.BoxGeometry(w * 0.94, Math.max(5, minDim * 0.09), 3));
    const vStrapGeo = this.trackGeo(new THREE.BoxGeometry(Math.max(5, minDim * 0.09), h * 0.94, 3));
    const hStrap = new THREE.Mesh(hStrapGeo, armorMat);
    const vStrap = new THREE.Mesh(vStrapGeo, armorMat);
    hStrap.position.z = 5.8;
    vStrap.position.z = 5.8;
    this.strapsGroup.add(hStrap, vStrap);

    const oculusRimGeo = this.trackGeo(new THREE.TorusGeometry(windowR, Math.max(2, minDim * 0.035), 8, 24));
    const oculusRim = new THREE.Mesh(oculusRimGeo, bronzeMat);
    oculusRim.position.z = 6.4;
    this.strapsGroup.add(oculusRim);

    const keystoneMat = this.trackMat(
      createGlassShardMaterial({
        phase,
        preset: isLock ? 'ruby' : 'gold',
        goldGlow: 0.45,
      }),
    );
    const keystoneGeo = this.trackGeo(new THREE.OctahedronGeometry(Math.max(5, minDim * 0.11), 0));
    const keystone = new THREE.Mesh(keystoneGeo, keystoneMat);
    keystone.position.z = 8.2;
    this.strapsGroup.add(keystone);

    this.artGroup.add(this.strapsGroup);

    // 4. Branching 3D Stress Fracture Overlay (grows outward with setCracked(0..1))
    this.crackLineMat = this.trackMat(
      new THREE.LineBasicMaterial({
        color: PALETTE.kintsugiGlint,
        transparent: true,
        opacity: 0,
      }),
    );
    const crackSegments: number[] = [];
    const rays = 8;
    for (let i = 0; i < rays; i++) {
      const a = (i / rays) * Math.PI * 2 + 0.24;
      const midX = Math.cos(a + 0.14) * hw * 0.48;
      const midY = Math.sin(a + 0.14) * hh * 0.48;
      const tipX = Math.cos(a - 0.08) * hw * 0.92;
      const tipY = Math.sin(a - 0.08) * hh * 0.92;
      crackSegments.push(0, 0, 9.2, midX, midY, 9.2);
      crackSegments.push(midX, midY, 9.2, tipX, tipY, 9.2);
      // Secondary fork
      crackSegments.push(
        midX,
        midY,
        9.2,
        midX + Math.cos(a + 0.65) * hw * 0.34,
        midY + Math.sin(a + 0.65) * hh * 0.34,
        9.2,
      );
    }
    const crackGeo = this.trackGeo(new THREE.BufferGeometry());
    crackGeo.setAttribute('position', new THREE.Float32BufferAttribute(crackSegments, 3));
    const crackLines = new THREE.LineSegments(crackGeo, this.crackLineMat);
    this.crackLinesGroup.add(crackLines);
    this.artGroup.add(this.crackLinesGroup);

    this.setCracked(0);
  }

  setCracked(cracked01: number): void {
    this.crackRatio = clamp01(cracked01);
    const c = this.crackRatio;

    this.oculusGlassMat.uniforms.uCrackAmount.value = c;
    this.oculusGlassMat.uniforms.uGoldGlow.value = c * 0.85;
    this.relicSeamMat.uniforms.uIntensity.value = 1.0 + c * 1.45;

    this.crackLinesGroup.visible = c > 0.02;
    const reach = 0.2 + 0.8 * c;
    this.crackLinesGroup.scale.set(reach, reach, 1);
    this.crackLineMat.opacity = Math.min(1, c * 1.25);

    this.strapsGroup.rotation.z = c * 0.045;

    this.greyRig.fillBar.visible = c > 0.01;
    this.greyRig.fillBar.scale.set(Math.max(0.01, c), 1, 1);
  }
}

export function createVaultMesh(options?: VaultPropOptions): VaultProp {
  return new VaultPropImpl(options);
}

// ===========================================================================
// 8. THE GLASS SOVEREIGN / KATEDRAL MUHAFIZI (createBossMesh)
// ===========================================================================

function normalizeBossHp(rawHp: number, maxIntHp: number): number {
  if (!Number.isFinite(rawHp) || rawHp <= 0) return 0;
  if (!Number.isInteger(rawHp) && rawHp <= 1) return clamp01(rawHp);
  return clamp01(rawHp / maxIntHp);
}

class BossPropImpl extends VitreumPropBase implements BossProp {
  readonly parts: {
    readonly crown: THREE.Group;
    readonly shield: THREE.Group;
    readonly heart: THREE.Group;
    readonly scepter: THREE.Group;
    readonly hand: THREE.Group;
  };

  private readonly mantleGroup = new THREE.Group();
  private readonly roseHaloGroup = new THREE.Group();
  private readonly crownGroup = new THREE.Group();
  private readonly shieldGroup = new THREE.Group();
  private readonly heartGroup = new THREE.Group();
  private readonly scepterGroup = new THREE.Group();
  private readonly handGroup = new THREE.Group();

  private readonly mantleGlassMat: TypedShaderMaterial<GlassShardUniforms>;
  private readonly roseHaloMat: TypedShaderMaterial<SolarBeamUniforms>;
  private readonly shieldRubyMat: TypedShaderMaterial<GlassShardUniforms>;
  private readonly shieldLavaMat: TypedShaderMaterial<LavaHazardUniforms>;
  private readonly heartCrystalMat: TypedShaderMaterial<GlassShardUniforms>;
  private readonly heartSolarMat: TypedShaderMaterial<SolarBeamUniforms>;
  private readonly crownGoldMat: TypedShaderMaterial<GlassShardUniforms>;
  private readonly kintsugiFiligreeMat: TypedShaderMaterial<KintsugiSeamUniforms>;
  private readonly handAmberMat: TypedShaderMaterial<AmberExplosionUniforms>;

  constructor(options: BossPropOptions = {}) {
    const phase = options.phase ?? getVisualPhase();
    super('VitreumGlassSovereignBoss', 310, 510, 'BOSS · SOVEREIGN', PALETTE.kintsugiGold, phase);

    const leadMat = this.trackMat(
      createVenetianMetalMaterial(PALETTE.leadCameFrame, PALETTE.leadPewterBevel, phase),
    );
    const bronzeMat = this.trackMat(
      createVenetianMetalMaterial(PALETTE.urushiBronze, PALETTE.kintsugiGold, phase),
    );

    this.mantleGlassMat = this.trackMat(
      createGlassShardMaterial({
        phase,
        preset: 'cobalt',
        prismBoost: 0.35,
        opacity: 0.9,
      }),
    );
    this.roseHaloMat = this.trackMat(
      createSolarBeamMaterial({
        phase,
        intensity: 0.9,
        prismDispersion: 0.95,
        opacity: 0.72,
      }),
    );
    this.shieldRubyMat = this.trackMat(
      createGlassShardMaterial({
        phase,
        preset: 'ruby',
        prismBoost: 0.3,
        bevelWidth: 0.09,
        opacity: 0.93,
      }),
    );
    this.shieldLavaMat = this.trackMat(
      createLavaHazardMaterial({
        phase,
        boilSpeed: 1.15,
        heatIntensity: 1.2,
      }),
    );
    this.heartCrystalMat = this.trackMat(
      createGlassShardMaterial({
        phase,
        preset: 'crystal',
        prismBoost: 1.4,
        ior: 1.64,
        opacity: 0.88,
      }),
    );
    this.heartSolarMat = this.trackMat(
      createSolarBeamMaterial({
        phase,
        intensity: 1.35,
        prismDispersion: 1.25,
      }),
    );
    this.crownGoldMat = this.trackMat(
      createGlassShardMaterial({
        phase,
        preset: 'gold',
        goldGlow: 0.65,
        prismBoost: 0.55,
        opacity: 0.95,
      }),
    );
    this.kintsugiFiligreeMat = this.trackMat(
      createKintsugiSeamMaterial({
        phase,
        intensity: 1.35,
        flowSpeed: 1.3,
      }),
    );
    this.handAmberMat = this.trackMat(
      createAmberExplosionMaterial({
        phase,
        progress: 0.3,
        intensity: 1.1,
      }),
    );

    // -----------------------------------------------------------------------
    // A. Cathedral Rose-Window Halo & Towering Art Nouveau Mantle Robes
    // -----------------------------------------------------------------------
    this.roseHaloGroup.position.set(15, 75, -14);
    const outerRoseGeo = this.trackGeo(new THREE.RingGeometry(95, 142, 24));
    const innerRoseGeo = this.trackGeo(new THREE.RingGeometry(48, 82, 16));
    this.roseHaloGroup.add(
      new THREE.Mesh(outerRoseGeo, this.roseHaloMat),
      new THREE.Mesh(innerRoseGeo, this.kintsugiFiligreeMat),
    );
    for (let s = 0; s < 12; s++) {
      const spokeGeo = this.trackGeo(new THREE.PlaneGeometry(138, 3.5));
      const spoke = new THREE.Mesh(spokeGeo, leadMat);
      spoke.rotation.z = (s / 12) * Math.PI;
      spoke.position.z = 0.5;
      this.roseHaloGroup.add(spoke);
    }
    this.artGroup.add(this.roseHaloGroup);

    // Gothic-Art Nouveau Sovereign Lancet Torso & Flowing Stained-Glass Cloak
    const cloakShape = new THREE.Shape();
    cloakShape.moveTo(0, 175);
    cloakShape.bezierCurveTo(68, 150, 98, 45, 112, -235);
    cloakShape.lineTo(-92, -235);
    cloakShape.bezierCurveTo(-78, 45, -52, 150, 0, 175);
    cloakShape.closePath();

    const cloakGeo = this.trackGeo(
      new THREE.ExtrudeGeometry(cloakShape, {
        depth: 10,
        bevelEnabled: true,
        bevelSize: 2.2,
        bevelThickness: 2.2,
        bevelSegments: 2,
      }),
    );
    const cloakMesh = new THREE.Mesh(cloakGeo, this.mantleGlassMat);
    cloakMesh.position.set(10, 0, -8);
    this.mantleGroup.add(cloakMesh);

    // Emerald & Ivory shoulder pauldrons
    const emeraldMat = this.trackMat(
      createGlassShardMaterial({ phase, preset: 'emerald', opacity: 0.88 }),
    );
    for (const side of [-1, 1] as const) {
      const pauldronShape = new THREE.Shape();
      pauldronShape.moveTo(side * 12, 115);
      pauldronShape.bezierCurveTo(side * 75, 130, side * 110, 82, side * 88, 35);
      pauldronShape.bezierCurveTo(side * 55, 52, side * 32, 74, side * 12, 85);
      pauldronShape.closePath();
      const pGeo = this.trackGeo(
        new THREE.ExtrudeGeometry(pauldronShape, { depth: 7, bevelEnabled: true, bevelSize: 1, bevelThickness: 1 }),
      );
      const pMesh = new THREE.Mesh(pGeo, emeraldMat);
      pMesh.position.set(10, 0, 2);
      this.mantleGroup.add(pMesh);
    }
    this.artGroup.add(this.mantleGroup);

    // -----------------------------------------------------------------------
    // B. Phase 1 Target: Ruby Seraph Shield Wings + Weak Seal Socket
    //    Level 6 offset from (975, 325) in +Y-up: dx = -125, dy = -62.5 (50 x 325)
    //    Weak ruby seal at row 9: local y = +150 inside shield!
    // -----------------------------------------------------------------------
    this.shieldGroup.position.set(-125, -62.5, 8);

    const wingShape = new THREE.Shape();
    wingShape.moveTo(-24, 162);
    wingShape.lineTo(24, 162);
    wingShape.bezierCurveTo(30, 65, 28, -75, 18, -162);
    wingShape.lineTo(-10, -162);
    wingShape.bezierCurveTo(-28, -80, -30, 65, -24, 162);
    wingShape.closePath();

    const wingGeo = this.trackGeo(
      new THREE.ExtrudeGeometry(wingShape, {
        depth: 9,
        bevelEnabled: true,
        bevelSize: 1.6,
        bevelThickness: 1.6,
        bevelSegments: 2,
      }),
    );
    const wingMesh = new THREE.Mesh(wingGeo, this.shieldRubyMat);
    this.shieldGroup.add(wingMesh);

    // Feathered lead-came ribs across the tall Ruby Shield Wing
    for (let r = -120; r <= 110; r += 46) {
      const ribGeo = this.trackGeo(new THREE.BoxGeometry(50, 3.2, 11));
      const rib = new THREE.Mesh(ribGeo, leadMat);
      rib.position.set(0, r, 4.5);
      rib.rotation.z = -0.18;
      this.shieldGroup.add(rib);
    }

    // Glowing Octagonal Ruby Seal Socket at top of shield (row 9 weak point!)
    const sealFrameGeo = this.trackGeo(new THREE.TorusGeometry(16, 2.6, 8, 8));
    const sealFrame = new THREE.Mesh(sealFrameGeo, bronzeMat);
    sealFrame.position.set(0, 148, 10.5);
    this.shieldGroup.add(sealFrame);

    const sealGemGeo = this.trackGeo(new THREE.OctahedronGeometry(13.5, 1));
    sealGemGeo.scale(1.1, 0.85, 0.55);
    const sealGem = new THREE.Mesh(sealGemGeo, this.shieldLavaMat);
    sealGem.position.set(0, 148, 10.5);
    this.shieldGroup.add(sealGem);

    this.artGroup.add(this.shieldGroup);

    // -----------------------------------------------------------------------
    // C. Phase 1 Weapon: Ruby Oculus Scepter
    //    Level 6 offset from (975, 325): dx = -112.5, dy = +137.5
    // -----------------------------------------------------------------------
    this.scepterGroup.position.set(-112.5, 137.5, 10);

    const staffGeo = this.trackGeo(new THREE.CylinderGeometry(3.2, 4.5, 165, 10));
    const staffMesh = new THREE.Mesh(staffGeo, bronzeMat);
    staffMesh.position.set(0, -58, -2);
    this.scepterGroup.add(staffMesh);

    const crescentGeo = this.trackGeo(new THREE.TorusGeometry(20, 3.2, 8, 20, Math.PI * 1.45));
    const crescent = new THREE.Mesh(crescentGeo, this.kintsugiFiligreeMat);
    crescent.rotation.z = Math.PI * 0.28;
    this.scepterGroup.add(crescent);

    const scepterEyeGeo = this.trackGeo(new THREE.SphereGeometry(11.5, 14, 12));
    const scepterEye = new THREE.Mesh(scepterEyeGeo, this.shieldLavaMat);
    this.scepterGroup.add(scepterEye);

    this.artGroup.add(this.scepterGroup);

    // -----------------------------------------------------------------------
    // D. Phase 2 Target: Solar Prism Heart
    //    Level 6 offset from (975, 325): dx = -25, dy = -62.5 (50 x 50)
    // -----------------------------------------------------------------------
    this.heartGroup.position.set(-25, -62.5, 9);

    const heartHaloGeo = this.trackGeo(new THREE.CircleGeometry(34, 24));
    const heartHalo = new THREE.Mesh(heartHaloGeo, this.heartSolarMat);
    heartHalo.position.z = -1;
    this.heartGroup.add(heartHalo);

    // 8-pointed sacred Sun-Prism Star
    const starA = new THREE.Mesh(
      this.trackGeo(new THREE.OctahedronGeometry(24, 0)),
      this.heartCrystalMat,
    );
    starA.scale.set(1, 1, 0.5);
    const starB = new THREE.Mesh(
      this.trackGeo(new THREE.OctahedronGeometry(24, 0)),
      this.heartCrystalMat,
    );
    starB.scale.set(1, 1, 0.5);
    starB.rotation.z = Math.PI * 0.25;
    this.heartGroup.add(starA, starB);

    const heartRimGeo = this.trackGeo(new THREE.TorusGeometry(26, 2.4, 8, 24));
    const heartRim = new THREE.Mesh(heartRimGeo, this.kintsugiFiligreeMat);
    heartRim.position.z = 4;
    this.heartGroup.add(heartRim);

    this.artGroup.add(this.heartGroup);

    // -----------------------------------------------------------------------
    // E. Phase 3 Weapon: Articulated Stained-Glass Alchemist Hand
    //    Level 6 offset from (975, 325): dx = -100, dy = +25
    // -----------------------------------------------------------------------
    this.handGroup.position.set(-100, 25, 11);

    const palmGeo = this.trackGeo(new THREE.OctahedronGeometry(18, 1));
    palmGeo.scale(1.1, 0.85, 0.55);
    const palmMesh = new THREE.Mesh(palmGeo, bronzeMat);
    this.handGroup.add(palmMesh);

    for (let f = -1; f <= 1; f++) {
      const fingerGeo = this.trackGeo(new THREE.ConeGeometry(3.8, 17, 6));
      const finger = new THREE.Mesh(fingerGeo, this.kintsugiFiligreeMat);
      finger.position.set(-12 + Math.abs(f) * 3, f * 10, 3);
      finger.rotation.z = Math.PI * 0.5 - f * 0.25;
      this.handGroup.add(finger);
    }

    const handOrbGeo = this.trackGeo(new THREE.CircleGeometry(15, 16));
    const handOrb = new THREE.Mesh(handOrbGeo, this.handAmberMat);
    handOrb.position.set(-10, 4, 5);
    this.handGroup.add(handOrb);

    this.artGroup.add(this.handGroup);

    // -----------------------------------------------------------------------
    // F. Phase 3 Target: Grand 5-Spire Stained-Glass Cathedral Crown
    //    Level 6 offset from (975, 325): dx = +25, dy = +212.5 (150 x 75)
    // -----------------------------------------------------------------------
    this.crownGroup.position.set(25, 212.5, 10);

    const crownShape = new THREE.Shape();
    crownShape.moveTo(-72, -34);
    crownShape.lineTo(72, -34);
    crownShape.lineTo(76, 12);
    crownShape.lineTo(50, -6);
    crownShape.lineTo(36, 26);
    crownShape.lineTo(16, -2);
    crownShape.lineTo(0, 38); // Tall central gothic spire
    crownShape.lineTo(-16, -2);
    crownShape.lineTo(-36, 26);
    crownShape.lineTo(-50, -6);
    crownShape.lineTo(-76, 12);
    crownShape.closePath();

    const crownGeo = this.trackGeo(
      new THREE.ExtrudeGeometry(crownShape, {
        depth: 10,
        bevelEnabled: true,
        bevelSize: 2.0,
        bevelThickness: 2.0,
        bevelSegments: 2,
      }),
    );
    const crownMesh = new THREE.Mesh(crownGeo, this.crownGoldMat);
    this.crownGroup.add(crownMesh);

    // Crown band filigree + 5 inlaid spire jewels
    const bandGeo = this.trackGeo(new THREE.BoxGeometry(148, 8, 13));
    const bandMesh = new THREE.Mesh(bandGeo, this.kintsugiFiligreeMat);
    bandMesh.position.set(0, -28, 5);
    this.crownGroup.add(bandMesh);

    const spirePositions: [number, number][] = [
      [-68, 6],
      [-35, 18],
      [0, 28],
      [35, 18],
      [68, 6],
    ];
    const jewelGeo = this.trackGeo(new THREE.OctahedronGeometry(6.5, 0));
    for (let j = 0; j < spirePositions.length; j++) {
      const mat = j === 2 ? this.heartCrystalMat : j % 2 === 0 ? this.shieldRubyMat : emeraldMat;
      const jewel = new THREE.Mesh(jewelGeo, mat);
      jewel.position.set(spirePositions[j][0], spirePositions[j][1], 12);
      this.crownGroup.add(jewel);
    }

    this.artGroup.add(this.crownGroup);

    this.parts = {
      crown: this.crownGroup,
      shield: this.shieldGroup,
      heart: this.heartGroup,
      scepter: this.scepterGroup,
      hand: this.handGroup,
    };

    this.setBossVisualState(1, 6, 3, 0, 0, 0);
  }

  setBossVisualState(
    phase: number,
    hp: number,
    shieldHp: number,
    hitFlash: number,
    crackMeter: number,
    time: number,
  ): void {
    this.update(time);

    const bossPhase = phase <= 1 ? 1 : phase === 2 ? 2 : 3;
    const flash = clamp01(hitFlash);
    const crack = clamp01(crackMeter);

    const shieldRatio = bossPhase >= 2 ? 0 : normalizeBossHp(shieldHp, 3);
    const activeHpRatio = normalizeBossHp(hp, 6);
    const heartRatio = bossPhase === 1 ? 1 : bossPhase === 2 ? activeHpRatio : 0;
    const crownRatio = bossPhase < 3 ? 1 : activeHpRatio;

    // Cathedral breathing & harmonic floating motion + crackMeter stress tremor
    const tremor = crack > 0.65 ? Math.sin(time * 44.0) * (crack - 0.65) * 7.5 : 0;
    const recoilX = flash * 6.5;
    const breath = Math.sin(time * 1.45);

    this.mantleGroup.position.set(recoilX + tremor, breath * 4.0, 0);
    this.roseHaloGroup.rotation.z = time * (0.09 + 0.08 * bossPhase);
    const haloBreath = 1 + 0.03 * breath + flash * 0.06;
    this.roseHaloGroup.scale.set(haloBreath, haloBreath, 1);

    // Global crackMeter spreads fractures across the Sovereign's mantle
    this.mantleGlassMat.uniforms.uCrackAmount.value = clamp01(crack * 0.92 + flash * 0.25);
    this.mantleGlassMat.uniforms.uGoldGlow.value = 0.15 + flash * 0.85 + (bossPhase - 1) * 0.2;

    // Phase 1: Ruby Shield Wings & Scepter
    const shieldAlive = bossPhase === 1 && shieldRatio > 0.001;
    this.shieldGroup.visible = shieldAlive || bossPhase >= 2;
    if (shieldAlive) {
      this.shieldGroup.position.set(-125 + recoilX, -62.5 + Math.sin(time * 1.8) * 3.5, 8);
      this.shieldGroup.rotation.z = 0;
      this.shieldGroup.scale.set(1, 1, 1);
      this.shieldRubyMat.uniforms.uCrackAmount.value = clamp01(1 - shieldRatio + flash * 0.3);
      this.shieldRubyMat.uniforms.uOpacity.value = 0.94;
      this.shieldRubyMat.uniforms.uGoldGlow.value = flash * 0.95;
      this.shieldLavaMat.uniforms.uHeatIntensity.value = 1.25 + flash * 1.4;
    } else {
      // Broken parted wing remnant in Phases 2 & 3
      this.shieldGroup.position.set(-142, -88, -3);
      this.shieldGroup.rotation.z = 0.26;
      this.shieldGroup.scale.set(0.75, 0.65, 1);
      this.shieldRubyMat.uniforms.uCrackAmount.value = 1.0;
      this.shieldRubyMat.uniforms.uOpacity.value = 0.26;
      this.shieldLavaMat.uniforms.uHeatIntensity.value = 0.25;
    }

    this.scepterGroup.position.set(
      -112.5 + recoilX * 0.5,
      137.5 + Math.cos(time * 2.1) * (bossPhase === 1 ? 6.0 : 2.0),
      10,
    );
    this.scepterGroup.rotation.z = bossPhase === 1 ? Math.sin(time * 1.7) * 0.08 : 0.22;

    // Phase 2: Solar Prism Heart
    const heartPulse =
      bossPhase === 2
        ? 1 + 0.12 * Math.sin(time * 5.2) + flash * 0.16
        : 0.92 + 0.04 * Math.sin(time * 2.4);
    this.heartGroup.position.set(-25 + recoilX, -62.5 + breath * 3.0, 9);
    this.heartGroup.scale.set(heartPulse, heartPulse, 1);
    this.heartGroup.rotation.z = time * (bossPhase === 2 ? 0.65 : 0.18);
    this.heartCrystalMat.uniforms.uCrackAmount.value =
      bossPhase === 1 ? 0 : bossPhase === 2 ? clamp01(1 - heartRatio + flash * 0.3) : 1.0;
    this.heartCrystalMat.uniforms.uGoldGlow.value =
      bossPhase === 2 ? 0.45 + flash * 0.9 : bossPhase === 3 ? 0.85 : 0.15;
    this.heartSolarMat.uniforms.uIntensity.value =
      bossPhase === 2 ? 1.65 + flash * 1.1 : bossPhase === 1 ? 0.75 : 0.45;

    // Phase 3: Alchemist Hand & Grand Stained-Glass Cathedral Crown
    const handActive = bossPhase === 3;
    this.handGroup.position.set(
      -100 + (handActive ? Math.sin(time * 2.8) * 6 : 0),
      25 + Math.cos(time * 2.3) * (handActive ? 7.5 : 3.0),
      11,
    );
    this.handAmberMat.uniforms.uIntensity.value = handActive ? 1.55 : 0.35;
    this.handAmberMat.uniforms.uOpacity.value = handActive ? 0.92 : 0.25;

    const crownActive = bossPhase === 3;
    const crownScale = crownActive ? 1.05 + 0.05 * Math.sin(time * 4.2) + flash * 0.12 : 1.0;
    this.crownGroup.position.set(25 + recoilX, 212.5 + breath * 4.5, 10);
    this.crownGroup.scale.set(crownScale, crownScale, 1);
    this.crownGoldMat.uniforms.uCrackAmount.value = crownActive
      ? clamp01(1 - crownRatio + flash * 0.35)
      : crack * 0.35;
    this.crownGoldMat.uniforms.uGoldGlow.value = crownActive
      ? 1.15 + flash * 0.95
      : 0.55 + flash * 0.4;

    this.kintsugiFiligreeMat.uniforms.uIntensity.value = 1.2 + (bossPhase - 1) * 0.35 + flash * 1.2;

    // Greybox technical status bar shows remaining active phase health
    const activePhaseGauge =
      bossPhase === 1 ? shieldRatio : bossPhase === 2 ? heartRatio : crownRatio;
    this.greyRig.fillBar.visible = true;
    this.greyRig.fillBar.scale.set(1, Math.max(0.02, activePhaseGauge), 1);
  }
}

export function createBossMesh(options?: BossPropOptions): BossProp {
  return new BossPropImpl(options);
}
