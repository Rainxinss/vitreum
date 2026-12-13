import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CELL, Mat, type Dir } from '../sim/types.ts';
import { PALETTE, PALETTE_HEX, VITREUM_SWATCHES, type VisualPhase, getVisualPhase } from './palette.ts';
import { createWaterStreamMaterial, syncVitreumMaterials } from './shaders.ts';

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

/** Level 6 uses screen coordinates; the local relief is Y-up. */
export const BOSS_LEVEL6_ANCHOR = { x: 975, y: 325 } as const;

const clamp01 = (v: number) => Number.isFinite(v) ? THREE.MathUtils.clamp(v, 0, 1) : 0;
const TAU = Math.PI * 2;
const sides = [-1, 1] as const;
const spectrum = VITREUM_SWATCHES.prism.dispersionColors;
type XY = [number, number];
type XYZ = [number, number, number];
type Surface = THREE.MeshPhysicalMaterial;

function dirToAngleRad(dir: Dir, yDown = false): number {
  return (((dir % 4) + 4) % 4) * Math.PI * (yDown ? 0.5 : -0.5);
}

function group(parent: THREE.Group, name: string, x = 0, y = 0, z = 0) {
  const node = new THREE.Group();
  node.name = name;
  node.position.set(x, y, z);
  parent.add(node);
  return node;
}

function mesh<G extends THREE.BufferGeometry, M extends THREE.Material>(
  parent: THREE.Group, geo: G, mat: M, x = 0, y = 0, z = 0,
) {
  const node = new THREE.Mesh(geo, mat);
  node.position.set(x, y, z);
  parent.add(node);
  return node;
}

// Bake only rigid siblings. Animated pivots, separately sorted glass and moving
// pieces are added outside the batch. Each input owns its geometry.
function bake(parent: THREE.Group) {
  const sets = new Map<THREE.Material, THREE.Mesh[]>();
  for (const part of parent.children) {
    if (!(part instanceof THREE.Mesh) || part.material.transparent) continue;
    const list = sets.get(part.material) ?? [];
    list.push(part);
    sets.set(part.material, list);
  }
  for (const [mat, list] of sets) {
    if (list.length < 2) continue;
    const geometries = list.map(part => {
      part.updateMatrix();
      const geo = part.geometry.applyMatrix4(part.matrix);
      if (!geo.index) geo.setIndex(Array.from({ length: geo.attributes.position.count }, (_, i) => i));
      if (part.matrix.determinant() < 0) {
        const idx = geo.index!.array;
        for (let i = 0; i < idx.length; i += 3) [idx[i], idx[i + 1]] = [idx[i + 1], idx[i]];
      }
      return geo;
    });
    const combined = mergeGeometries(geometries);
    if (!combined) throw new Error(`Could not batch ${parent.name}/${mat.name}`);
    mesh(parent, combined, mat);
    for (const part of list) {
      parent.remove(part);
      part.geometry.dispose();
    }
  }
}

function outline(points: XY[]) {
  return new THREE.Shape(points.map(([x, y]) => new THREE.Vector2(x, y)));
}

function plate(parent: THREE.Group, mat: THREE.Material, path: THREE.Shape | XY[],
  z: number, depth: number, bevel: number) {
  const geo = new THREE.ExtrudeGeometry(Array.isArray(path) ? outline(path) : path, {
    depth, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 2, curveSegments: 8,
  });
  geo.computeVertexNormals();
  return mesh(parent, geo, mat, 0, 0, z);
}

function lathe(parent: THREE.Group, mat: THREE.Material, profile: XY[], segments = 40) {
  const geo = new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), segments);
  // LatheGeometry keeps the seam smooth by sharing the first and last normal.
  return mesh(parent, geo, mat);
}

function ring(parent: THREE.Group, mat: THREE.Material, r: number, wire: number,
  x: number, y: number, z: number, arc = TAU, segments = 40) {
  return mesh(parent, new THREE.TorusGeometry(r, wire, 8, segments, arc), mat, x, y, z);
}

function bead(parent: THREE.Group, mat: THREE.Material, x: number, y: number, z: number,
  rx: number, ry = rx, rz = rx) {
  const node = mesh(parent, new THREE.SphereGeometry(1, 12, 8), mat, x, y, z);
  node.scale.set(rx, ry, rz);
  return node;
}

function gem(parent: THREE.Group, mat: THREE.Material, x: number, y: number, z: number,
  rx: number, ry = rx, rz = rx * 0.7) {
  const geo = new THREE.OctahedronGeometry(1);
  geo.computeVertexNormals();
  const node = mesh(parent, geo, mat, x, y, z);
  node.scale.set(rx, ry, rz);
  return node;
}

function cord(parent: THREE.Group, mat: THREE.Material, r: number, points: XYZ[], steps = 16) {
  const path = new THREE.CatmullRomCurve3(points.map(p => new THREE.Vector3(...p)));
  return mesh(parent, new THREE.TubeGeometry(path, steps, r, 8), mat);
}

function gear(parent: THREE.Group, mat: THREE.Material, r: number, hole: number,
  teeth: number, z: number, depth: number) {
  const points: XY[] = [];
  for (let i = 0; i < teeth; i++) {
    for (const offset of [0, 0.15, 0.5, 0.65]) {
      const a = (i + offset) * TAU / teeth;
      const radius = offset === 0 || offset > 0.5 ? r * 0.84 : r;
      points.push([Math.cos(a) * radius, Math.sin(a) * radius]);
    }
  }
  const shape = outline(points);
  const bore = new THREE.Path();
  bore.absarc(0, 0, hole, 0, TAU, true);
  shape.holes.push(bore);
  return plate(parent, mat, shape, z, depth, r * 0.029);
}

// The folded ridge catches two different reflections even when viewed head-on.
function feather(parent: THREE.Group, mat: THREE.Material, w: number, h: number,
  bend: number, ridge: number, x: number, y: number, z: number, angle: number) {
  const geo = new THREE.PlaneGeometry(1, 1, 4, 12);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const t = pos.getY(i) + 0.5, u = pos.getX(i) * 2;
    const span = Math.pow(Math.sin(t * Math.PI), 0.78) * (1.2 - 0.5 * t) + 0.018;
    pos.setXYZ(i, bend * t * t + u * w * span, h * t, ridge * span * (1 - Math.abs(u)));
  }
  const facets = geo.toNonIndexed();
  geo.dispose();
  facets.computeVertexNormals();
  const leaf = mesh(parent, facets, mat, x, y, z);
  leaf.rotation.z = angle;
  return leaf;
}

function star(parent: THREE.Group, mat: THREE.Material, radius: number, rays: number, z: number) {
  const points: XY[] = [];
  for (let i = 0; i < 2 * rays; i++) {
    const a = Math.PI * i / rays, r = radius * (i % 2 ? 0.24 : i % 4 ? 0.62 : 1);
    points.push([Math.cos(a) * r, Math.sin(a) * r]);
  }
  return plate(parent, mat, points, z, 0.35, radius * 0.012);
}

const labelTextureCache = new Map<string, { texture: THREE.CanvasTexture; refs: number }>();

function labelTexture(label: string) {
  const cached = labelTextureCache.get(label);
  if (cached) {
    cached.refs++;
    return cached.texture;
  }
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.fillStyle = 'rgba(24,28,36,0.9)';
  ctx.fillRect(4, 8, 248, 48);
  ctx.strokeStyle = ctx.fillStyle = PALETTE_HEX.greyboxWire;
  ctx.lineWidth = 2.5;
  ctx.strokeRect(4, 8, 248, 48);
  ctx.font = '600 30px Consolas, monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, 128, 33, 232);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  labelTextureCache.set(label, { texture, refs: 1 });
  return texture;
}

function greybox(parent: THREE.Group, w: number, h: number, label: string,
  accent: THREE.Color, directional: boolean) {
  const rig = group(parent, `Greybox_${label}`);
  mesh(rig, new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({
    color: PALETTE.greyboxCanvas.clone().lerp(accent, 0.25), transparent: true, opacity: 0.92,
  }));
  const bar = mesh(rig, new THREE.PlaneGeometry(w - 6, h - 6),
    new THREE.MeshBasicMaterial({ color: accent, transparent: true, opacity: 0.45 }), 0, 0, 0.4);
  bar.visible = false;
  const x = w / 2, y = h / 2;
  const lines = [
    -x,-y,0.8, x,-y,0.8, x,-y,0.8, x,y,0.8, x,y,0.8, -x,y,0.8, -x,y,0.8, -x,-y,0.8,
    -x*0.35,0,0.8, x*0.35,0,0.8, 0,-y*0.35,0.8, 0,y*0.35,0.8,
  ];
  if (directional) {
    lines.push(0,0,0.9, x,0,0.9);
    for (const d of sides) lines.push(x*0.6,d*y*0.3,0.9, x,0,0.9);
  }
  const wire = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(lines, 3));
  rig.add(new THREE.LineSegments(wire, new THREE.LineBasicMaterial({ color: PALETTE.greyboxWire })));
  const map = labelTexture(label);
  if (map) {
    const width = THREE.MathUtils.clamp(w * 0.94, 34, 130);
    const text = mesh(rig, new THREE.PlaneGeometry(width, width / 4),
      new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false }), 0, 0, 1.2);
    text.renderOrder = 1;
  }
  return { group: rig, bar };
}

// The renderer compresses Z for the board's transparent layers. Undo that
// compression for normal lighting only; leave projection and depth tests intact.
function surface(name: string, color: THREE.ColorRepresentation, metalness: number,
  roughness: number, glow: number, relief: THREE.IUniform<number>, opacity = 1) {
  const mat = new THREE.MeshPhysicalMaterial({
    name, color, metalness, roughness, emissive: color, emissiveIntensity: glow,
    clearcoat: metalness > 0.5 ? 0.34 : 1, clearcoatRoughness: roughness * 0.55,
    envMapIntensity: metalness > 0.5 ? 1.2 : 0.85, ior: 1.62,
    transparent: opacity < 1, opacity, depthWrite: opacity === 1,
  });
  mat.onBeforeCompile = shader => {
    shader.uniforms.uRelief = relief;
    shader.vertexShader = 'uniform float uRelief;\n' + shader.vertexShader.replace(
      '#include <defaultnormal_vertex>',
      '#include <defaultnormal_vertex>\n transformedNormal.z *= uRelief;',
    );
    // A small virtual studio for the unlit mechanics scene. With a PMREM
    // or direct lights the standard physical lighting path is used instead.
    shader.fragmentShader = shader.fragmentShader.replace('#include <lights_fragment_end>', /* glsl */ `
      #include <lights_fragment_end>
      #if !defined(USE_ENVMAP) && NUM_DIR_LIGHTS == 0 && NUM_POINT_LIGHTS == 0 && NUM_SPOT_LIGHTS == 0 && NUM_HEMI_LIGHTS == 0
        float key = max(0., dot(normal, normalize(vec3(-.55,.72,.54))));
        float rim = pow(1. - abs(normal.z), 2.);
        float strip = pow(max(0.,dot(normal,normalize(vec3(-.32,.48,.86)))), 28.);
        float edge = pow(max(0.,dot(normal,normalize(vec3(.74,-.22,.64)))), 16.);
        reflectedLight.indirectDiffuse += diffuseColor.rgb * (.095 + .79 * key);
        reflectedLight.indirectSpecular += mix(vec3(.68,.85,1.), diffuseColor.rgb, metalnessFactor * .7)
          * (strip * 1.15 + edge * .64 + rim * .24);
      #endif
    `);
  };
  return mat;
}

abstract class VitreumPropBase extends THREE.Group implements BasePropGroup {
  protected readonly artGroup: THREE.Group;
  protected readonly greyRig: ReturnType<typeof greybox>;
  protected readonly relief = { value: 1 };
  protected readonly gold = this.metal('Gilded edge', 0xffc95a, 0.88, 0.22, 0.12);
  protected readonly brass = this.metal('Chased brass', 0xbb7133, 0.8, 0.31);
  protected readonly iron = this.metal('Blackened bronze', 0x283044, 0.63, 0.39);
  protected localTime = 0;
  protected currentPhase: VisualPhase;
  private disposed = false;
  private readonly label: string;

  constructor(name: string, w: number, h: number, label: string, accent: THREE.Color,
    phase: VisualPhase = getVisualPhase(), directional = false) {
    super();
    this.name = name;
    this.label = label;
    this.artGroup = group(this, `${name}_Art`);
    this.greyRig = greybox(this, w, h, label, accent, directional);
    this.currentPhase = phase;
    this.setVisualPhase(phase);
  }

  get group(): this { return this; }

  protected metal(name: string, color: THREE.ColorRepresentation, metalness = 0.82,
    roughness = 0.3, glow = 0.055) {
    return surface(name, color, metalness, roughness, glow, this.relief);
  }

  protected glass(name: string, color: THREE.ColorRepresentation, glow = 0.28, opacity = 1) {
    return surface(name, color, 0.04, 0.095, glow, this.relief, opacity);
  }

  setVisualPhase(phase: VisualPhase): void {
    this.currentPhase = phase;
    this.greyRig.group.visible = phase === 'greybox';
    this.artGroup.visible = phase !== 'greybox';
  }

  update(time: number): void {
    this.localTime = time;
    this.relief.value = this.scale.z * this.artGroup.scale.z;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    const materials = new Set<THREE.Material>();
    const geometries = new Set<THREE.BufferGeometry>();
    this.traverse(obj => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.Line) {
        geometries.add(obj.geometry);
        materials.add(obj.material);
      }
    });
    for (const geo of geometries) geo.dispose();
    for (const mat of materials) mat.dispose();
    const cached = labelTextureCache.get(this.label);
    if (cached && --cached.refs === 0) {
      cached.texture.dispose();
      labelTextureCache.delete(this.label);
    }
  }
}

class ChalicePropImpl extends VitreumPropBase implements ChaliceProp {
  private readonly halo = group(this.artGroup, 'Twelve lights', 0, 5, -32);
  private readonly liquid = group(this.artGroup, 'Bowl contents');
  private readonly wave = createWaterStreamMaterial({
    flowDir: [1, 0.15], flowSpeed: 1.4, foamAmount: 0.76, opacity: 0.97, side: THREE.FrontSide,
  });
  private readonly meniscus: THREE.Mesh;
  private readonly crystal = this.glass('Blown flint', 0x8ad9fa, 0.18, 0.32);
  private fillRatio = 0;

  constructor(options: ChalicePropOptions = {}) {
    const w = options.width ?? 88, h = options.height ?? 84;
    super('VitreumChaliceProp', w, h, 'CHALICE', PALETTE.kintsugiGold, options.phase);
    this.artGroup.scale.set(w / 88, h / 84, 1);
    const azure = this.glass('Lapis enamel', 0x1262bc);
    const teal = this.glass('Turquoise enamel', 0x10a78e);
    for (let i = 0; i < 12; i++) {
      const a = TAU * i / 12, x = -Math.sin(a), y = Math.cos(a);
      feather(this.halo, this.gold, 7.8, 32, 0, 2, x * 10, y * 10, 0, a);
      feather(this.halo, i % 2 ? azure : teal, 6, 27, 0, 2, x * 12, y * 12, 1, a);
      bead(this.halo, this.gold, x * 35, y * 35, 3, 1.65);
    }
    ring(this.halo, this.brass, 33, 1, 0, 0, -1);
    bake(this.halo);

    const cup = group(this.artGroup, 'Fluted cup');
    cup.rotation.x = this.liquid.rotation.x = 0.14;
    lathe(cup, this.brass, [
      [0,-39],[23,-39],[24,-37],[23,-35],[18,-34],[16,-32],[10,-30],[6,-27],
      [4,-23],[4,-19],[8,-16],[9,-14],[8,-12],[5,-10],[6,-7],[15,-5],[18,-2],[0,0],
    ], 48);
    for (const [r,y,t] of [[23,-36,1.3],[17,-33,1],[6,-26,1],[6,-18,1.1],
      [8,-14,1.6],[6,-9,1],[13,-5,1.5],[28,28,0.8],[29.3,33,2],[29,36,0.85]]) {
      ring(cup, this.gold, r, t, 0, y, 0).rotation.x = Math.PI / 2;
    }
    for (let i = -4; i <= 4; i++) {
      const a = i * 0.34, x = Math.sin(a), z = Math.cos(a);
      cord(cup, this.gold, 0.78, [[20*x,-35,20*z],[10*x,-30,10*z],[5*x,-26,5*z],[4*x,-19,4*z]], 8);
      bead(cup, azure, 29.5*x, 30, 29.5*z, 1.3, 1.8, 1.3);
    }
    gem(cup, teal, 0,-14,10, 5,5,3);
    for (const d of sides) {
      cord(cup, this.gold, 2.2, [[11*d,-5,1],[28*d,1,3],[41*d,17,2],[40*d,31,0],
        [34*d,35,0],[31*d,29,1],[35*d,26,2],[37*d,29,3]], 32);
      cord(cup, this.brass, 1.35, [[15*d,-4,0],[29*d,5,2],[34*d,18,0],[28*d,23,0]]);
      feather(cup, this.gold, 4.3, 20, 3*d, 3, d*16,-4,7, -d*0.61);
      gem(cup, azure, 36*d,28,4, 2.4,3);
    }
    for (let i = -2; i <= 2; i++) {
      const x = i * 6;
      feather(cup, this.gold, 4.2, 11 + Math.abs(i)*2, i*1.5, 2.7, x,-5,15, -i*0.15);
    }
    bake(cup);
    this.crystal.transmission = 0.26;
    this.crystal.thickness = 2.2;
    const profile: XY[] = [];
    const fluid: XY[] = [[0,0]];
    for (let i = 0; i <= 16; i++) {
      const r = i / 16;
      profile.push([29*r, -5 + 40*r*r]);
      fluid.push([27*r, r*r]);
    }
    profile.push([28,35],[27,32]);
    lathe(cup, this.crystal, profile, 48).renderOrder = 10;
    lathe(this.liquid, this.wave, fluid, 40).renderOrder = 8;
    this.meniscus = mesh(this.liquid, new THREE.CircleGeometry(27, 40),
      this.glass('Liquid horizon', PALETTE.kintsugiGlint, 0.85), 0,1,0);
    this.meniscus.rotation.x = -Math.PI / 2;
    this.setMode(options.mode ?? 'water');
    this.setFill(0);
  }

  setMode(mode: 'water' | 'light'): void {
    const lit = mode === 'light', u = this.wave.uniforms;
    u.uDeepColor.value.copy(lit ? PALETTE.kintsugiHotSolder : PALETTE.cobaltWater);
    u.uShimmerColor.value.copy(lit ? PALETTE.kintsugiGlint : PALETTE.cobaltShimmer);
    u.uFoamColor.value.copy(lit ? PALETTE.sunbeamCrown : PALETTE.cobaltFoam);
    const mat = this.meniscus.material as Surface;
    mat.color.copy(lit ? PALETTE.kintsugiGlint : PALETTE.cobaltShimmer);
    mat.emissive.copy(mat.color);
  }

  setFill(fill01: number): void {
    const f = this.fillRatio = clamp01(fill01);
    this.greyRig.bar.visible = this.liquid.visible = f > 0.005;
    this.greyRig.bar.scale.y = Math.max(0.01, f);
    // A paraboloid's radius scales with the square root of the liquid height.
    this.liquid.scale.set(Math.sqrt(f), 35*f, Math.sqrt(f));
    this.liquid.position.y = -3;
    this.halo.scale.setScalar(0.54 + 0.45*f + 0.21*THREE.MathUtils.smoothstep(f, 0.72, 1));
    this.gold.emissiveIntensity = 0.12 + f*f*0.47;
  }

  override update(time: number): void {
    super.update(time);
    syncVitreumMaterials([this.wave], { time, phase: this.currentPhase });
    this.halo.rotation.z = 0.14*time + this.fillRatio*1.25;
    this.meniscus.position.y = 1 + Math.sin(time*4.2)*0.012;
    this.meniscus.rotation.y = Math.sin(time*3.3)*0.024;
  }
}

export function createChaliceMesh(options?: ChalicePropOptions): ChaliceProp {
  return new ChalicePropImpl(options);
}

class SentinelPropImpl extends VitreumPropBase implements SentinelProp {
  private readonly barrel = group(this.artGroup, 'Focusing carriage', 0, 0, 12);
  private readonly outer = group(this.artGroup, 'Escapement');
  private readonly inner = group(this.artGroup, 'Pinion');
  private readonly ruby = this.glass('Pigeon blood ruby', 0xfa1537);
  private readonly flare = group(this.barrel, 'Ignition', 26, 0, 6);
  private charge = 0;
  private firedAt = -Infinity;
  private firing = false;

  constructor(options: SentinelPropOptions = {}) {
    const size = options.size ?? 44;
    super('VitreumSentinelProp', size, size, 'SENTINEL', PALETTE.rubyLava, options.phase, true);
    this.artGroup.scale.set(size/44, size/44, 1);
    const chassis = group(this.artGroup, 'Watch case', -2);
    this.outer.position.x = this.inner.position.x = -2;
    const heat = this.glass('Hot enamel', PALETTE.rubyCore, 1.7);
    mesh(chassis, new THREE.CylinderGeometry(19,21,6,12), this.iron).rotation.x = Math.PI/2;
    ring(chassis, this.brass, 19.6, 1, 0,0,2);
    gear(this.outer, this.brass, 19, 12.6, 14, 3, 3);
    gear(this.inner, this.gold, 13, 7.7, 9, 6.8, 2.7);
    for (let i = 0; i < 7; i++) {
      const a = TAU*(i+0.16)/7;
      bead(this.outer, this.gold, 14.6*Math.cos(a),14.6*Math.sin(a),6.7,1);
    }
    bake(this.outer);
    lathe(this.barrel, this.brass, [[0,4],[7,4],[7.4,9],[6,12],[4,18],[5,20],[5,24],[4,25],[0,25]], 24)
      .rotation.z = -Math.PI/2;
    for (const [x,r] of [[12,6.3],[16,5],[21,5.4],[24,5.7]]) {
      ring(this.barrel, this.gold, r, 1, x,0,0,TAU,20).rotation.y = Math.PI/2;
    }
    bead(this.barrel, this.ruby, 25,0,0, 2,4.4,4.4);
    for (const d of sides) {
      cord(this.barrel, this.iron, 1.2, [[6,d*8,0],[13,d*8,1],[21,d*6.8,1],[23,d*5,1]], 9);
    }
    bake(this.barrel);
    ring(chassis, this.iron, 9,1.7, 0,0,16.5);
    ring(chassis, this.gold, 8,0.9, 0,0,17.5);
    const eye = mesh(chassis, new THREE.IcosahedronGeometry(8,1), this.ruby, 0,0,17);
    eye.scale.z = 0.82;
    gem(chassis, this.iron, 1,0,23.7, 2.9,6,1);
    gem(chassis, heat, 1,0,24.6, 1.2,4.7,1);
    bead(chassis, heat, -3.3,3.7,22.8, 1.35);
    bake(chassis);
    star(this.flare, heat, 9, 8, 0);
    this.setDirection(options.dir ?? 0);
    this.setCharge(0);
  }

  setDirection(dir: Dir, yDown = false): void {
    this.rotation.z = dirToAngleRad(dir, yDown);
  }

  setCharge(charge01: number): void {
    const c = clamp01(charge01);
    if (c === 1 && this.charge < 1) this.firing = true;
    if (c < 1) this.firing = false;
    this.charge = c;
    this.ruby.emissiveIntensity = 0.48 + c*c*1.7;
    this.flare.visible = c > 0.15;
    this.greyRig.bar.visible = c > 0.01;
    this.greyRig.bar.scale.x = Math.max(0.01,c);
  }

  override update(time: number): void {
    if (time < this.localTime) this.firedAt = -Infinity;
    super.update(time);
    if (this.firing) {
      this.firedAt = time;
      this.firing = false;
    }
    const c = this.charge, age = time - this.firedAt;
    const kick = age < 0.35 ? Math.exp(-age*11)*Math.cos(age*25) : 0;
    this.barrel.position.x = c < 1 ? -3.4*c*c : -5.8*kick;
    this.outer.rotation.z = time*0.58;
    this.inner.rotation.z = -time*0.58*14/9;
    this.flare.scale.setScalar(c*(0.76 + 0.12*Math.sin(time*19) + 0.5*kick));
    this.flare.rotation.z = time*1.4;
  }
}

export function createSentinelMesh(options?: SentinelPropOptions): SentinelProp {
  return new SentinelPropImpl(options);
}

function resolvePrismIsSlash(orientation: PrismOrientation): boolean {
  if (typeof orientation === 'string') {
    return !['\\', 'back', 'backslash', 'nw', 'se'].includes(orientation.trim().toLowerCase());
  }
  if (orientation === Mat.MirrorBack) return false;
  if (orientation === Mat.MirrorSlash) return true;
  return Math.round(orientation) % 2 === 0;
}

class PrismPropImpl extends VitreumPropBase implements PrismProp {
  private readonly pivotGroup = group(this.artGroup, 'Mirror plane');
  private readonly diagonal: THREE.Line;
  private readonly glint: THREE.Mesh;

  constructor(orientation: PrismOrientation = 'slash', options: PrismPropOptions = {}) {
    const size = options.size ?? CELL;
    super('VitreumPrismProp', size, size, 'PRISM', PALETTE.crystalClear, options.phase);
    this.artGroup.scale.set(size/25,size/25,1);
    const p = this.pivotGroup;
    const crystal = this.glass('Dispersive flint', 0x94eaff, 0.36, 0.58);
    crystal.ior = 1.68;
    crystal.iridescence = 0.62;
    plate(p, this.iron, [[-10,-10],[10,-10],[10,10]], -4,3,0.95);
    cord(p, this.gold, 0.75, [[-9,-10,-0.2],[4,-9,0],[9,-4,0],[10,9,0]]);
    feather(p, this.gold, 2.5,10,0,1, 8,-8,0, Math.PI/4);
    plate(p, crystal, [[-9.5,-9.5],[9.5,-9.5],[9.5,9.5]], 0,5,1.15).renderOrder = 9;
    // Dispersion stays inside the glass, leaving a single sharp reflecting edge.
    const plane = new THREE.PlaneGeometry(20, 4, 1, spectrum.length - 1);
    const colors: number[] = [];
    for (const c of spectrum) colors.push(c.r,c.g,c.b,c.r,c.g,c.b);
    plane.setAttribute('color', new THREE.Float32BufferAttribute(colors,3));
    const rainbow = mesh(p, plane, new THREE.MeshBasicMaterial({ vertexColors: true }), 2,-2,3);
    rainbow.rotation.z = Math.PI/4;
    const silver = this.glass('Silvered face', PALETTE.crystalClear, 0.94);
    cord(p, silver, 1.15, [[-10,-10,6],[0,0,6.4],[10,10,6]], 6);
    for (const [x,y] of [[-10,-10],[10,10],[10,-10]]) {
      bead(p, this.brass, x,y,5.9, 2.28);
      gem(p, this.gold, x,y,8, 1.85,2.25,1.5);
    }
    bake(p);
    this.glint = star(p, silver, 2.9,4,8);
    const r = size * 0.46;
    this.diagonal = new THREE.Line(new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(-r,-r,1.4), new THREE.Vector3(r,r,1.4),
    ]), new THREE.LineBasicMaterial({ color: PALETTE.kintsugiGlint }));
    this.greyRig.group.add(this.diagonal);
    this.setOrientation(orientation);
  }

  setOrientation(orientation: PrismOrientation): void {
    this.pivotGroup.rotation.z = this.diagonal.rotation.z = resolvePrismIsSlash(orientation) ? 0 : -Math.PI/2;
  }

  override update(time: number): void {
    super.update(time);
    const x = 7*Math.sin(time*1.4);
    this.glint.position.x = this.glint.position.y = x;
  }
}

export function createPrismMesh(
  orientation: PrismOrientation = 'slash',
  options?: PrismPropOptions,
): PrismProp {
  return new PrismPropImpl(orientation, options);
}

class LensPropImpl extends VitreumPropBase implements LensProp {
  private readonly halo = group(this.artGroup, 'Spectrum gimbal');
  private readonly lens = this.glass('Biconvex crown glass', 0x64c9ff, 0.28, 0.54);

  constructor(options: LensPropOptions = {}) {
    const w = options.width ?? 50, h = options.height ?? 72;
    super('VitreumLensProp', w,h,'LENS', PALETTE.crystalClear, options.phase);
    this.artGroup.scale.set(w/50,h/58,1);
    const cell = group(this.artGroup, 'Engraved eye');
    const profile: XY[] = [];
    for (const d of sides) {
      for (let i = 0; i <= 14; i++) {
        const t = d < 0 ? i/14 : 1-i/14;
        profile.push([19*t, d*(1.7 + 7.7*(1-t*t))]);
      }
    }
    this.lens.specularIntensity = 1;
    this.lens.ior = 1.73;
    this.lens.iridescence = 0.35;
    const optic = lathe(cell, this.lens, profile, 48);
    optic.rotation.x = Math.PI/2;
    optic.renderOrder = 9;
    ring(cell, this.iron,20.5,2.65,0,0,0);
    ring(cell, this.gold,19,1.05,0,0,2);
    ring(cell, this.brass,22.5,1.35,0,0,0);
    const glint = this.glass('Silver glint', PALETTE.cobaltFoam, 0.78);
    ring(cell, glint,15,0.85,0,0,5.2,0.92,16).rotation.z = 1.81;
    ring(cell, glint,16,0.42,0,0,5,0.52,10).rotation.z = -1.16;
    for (let i = 0; i < 24; i++) {
      const a = i*TAU/24;
      gem(cell, this.gold, 21.1*Math.cos(a),21.1*Math.sin(a),2.75,0.74,i%3 ? 1 : 1.8)
        .rotation.z = a - Math.PI/2;
    }
    for (const d of sides) {
      gem(cell, this.gold,0,d*22,3, 5.3,6.8,2.4);
      gem(cell, this.iron,0,d*22,5, 2.7,4.2,2);
      for (const s of sides) {
        cord(cell, this.gold, 0.86, [[0,d*23,3],[s*6,d*24,2],[s*11,d*19,2],[s*9,d*18,3]], 10);
      }
    }
    bake(cell);
    for (let i = 0; i < spectrum.length; i++) {
      const mat = this.glass('Spectral arc', spectrum[i], 1.65);
      const a = TAU*i/spectrum.length;
      ring(this.halo, mat,25,1.25,0,0,0,1.15,16).rotation.z = a;
      ring(this.halo, mat,16.8,0.8,0,0,5,1.08,14).rotation.z = a+1.4;
    }
    bake(this.halo);
    this.setFocused(options.focused ?? false);
  }

  setFocused(focused: boolean): void {
    this.halo.visible = this.greyRig.bar.visible = Boolean(focused);
    this.lens.emissiveIntensity = focused ? 1.14 : 0.28;
    this.gold.emissiveIntensity = focused ? 0.7 : 0.12;
  }

  override update(time: number): void {
    super.update(time);
    this.halo.rotation.set(0.21*Math.cos(time*1.6), 0.24*Math.sin(time*1.6), time*0.9);
  }
}

export function createLensMesh(options?: LensPropOptions): LensProp {
  return new LensPropImpl(options);
}

class FountainPropImpl extends VitreumPropBase implements FountainProp {
  private readonly water = createWaterStreamMaterial({
    flowDir: [1,0], flowSpeed: 2.1, foamAmount: 0.93, opacity: 0.95, side: THREE.FrontSide,
  });
  private readonly jet: THREE.Mesh;
  private readonly drop: THREE.Mesh;

  constructor(options: FountainPropOptions = {}) {
    const size = options.size ?? 34;
    super('VitreumFountainProp', size,size,'SPOUT', PALETTE.cobaltWater, options.phase, true);
    this.artGroup.scale.set(size/34,size/34,1);
    // The usual downward stream leaves the lion upright in the workshop.
    const head = group(this.artGroup, 'San Marco');
    head.rotation.z = Math.PI/2;
    const stone = this.metal('Istrian limestone', 0xbaa888, 0.03, 0.82);
    stone.clearcoat = 0;
    const copper = this.metal('Hammered copper', 0xe1874a, 0.73,0.3);
    const turquoise = this.glass('Waterline', 0x59dfff, 1.4);
    const fan: XY[] = [[-10,-11]];
    for (let i = 0; i <= 54; i++) {
      const a = Math.PI*(1.12 - 1.24*i/54);
      const r = 15.4 + 1.5*Math.sin(Math.PI*i/6)**2;
      fan.push([r*Math.cos(a), r*Math.sin(a)]);
    }
    fan.push([10,-11]);
    plate(head, stone, fan, -4,4,0.65);
    for (let i = -4; i <= 4; i++) {
      const a = i*0.415;
      cord(head, this.brass,0.6, [[0,-6,0],[9*Math.sin(a),8*Math.cos(a),1],
        [15.8*Math.sin(a),15.8*Math.cos(a),1]],8);
    }
    bead(head, this.iron,0,1,2, 12,12,3);
    for (let i = 0; i < 15; i++) {
      const a = TAU*i/15;
      feather(head, i%2 ? copper : this.brass,3.5,10,2,3,
        -Math.sin(a)*4,1+Math.cos(a)*4,4,a);
    }
    bead(head, this.brass,0,2,6, 8,8.7,5);
    for (const d of sides) {
      bead(head, copper,d*7.1,7.4,7, 2.8,3.1,1.4);
      bead(head, this.iron,d*7.1,7.4,8.2, 1.5,1.9,0.85);
      bead(head, this.iron,d*3.5,3.1,10, 2.9,2,1.1);
      gem(head, turquoise,d*3.6,3.1,11.2, 1.9,1.1,1).rotation.z = d*0.26;
      cord(head, this.gold,1, [[d*0.8,4,11],[d*4,6,11],[d*7,5.7,10]],8);
      bead(head, this.gold,d*2.6,-2,10, 3.9,3,2.4);
    }
    gem(head, this.iron,0,0.2,12.4, 3,2.2,1.4);
    cord(head, copper,3.6, [[0,-5,8],[0,-7,12],[0,-10,14],[0,-14,14]]);
    for (const y of [-9,-13]) ring(head, this.gold,3.85,0.8,0,y,14,TAU,20).rotation.x = 1.12;
    plate(head, this.gold, [[-5,-11],[0,-14],[5,-11],[0,-17]],17.8,0.8,0.35);
    bake(head);
    this.jet = mesh(head, new THREE.CylinderGeometry(2.9,1.25,9,14), this.water, 0,-17,14);
    this.jet.renderOrder = 9;
    this.drop = bead(head, turquoise,0,-20,15, 0.95,1.8,1);
    this.setDirection(options.dir ?? 0);
  }

  setDirection(dir: Dir, yDown = false): void {
    this.rotation.z = dirToAngleRad(dir, yDown);
  }

  override update(time: number): void {
    super.update(time);
    syncVitreumMaterials([this.water], { time, phase: this.currentPhase });
    this.jet.scale.y = 1 + 0.12*Math.sin(time*9);
    const t = (time*2.8)%1;
    this.drop.position.y = -16 - t*8;
    this.drop.scale.x = Math.sin(t*Math.PI);
  }
}

export function createFountainMesh(options?: FountainPropOptions): FountainProp {
  return new FountainPropImpl(options);
}

class BombPropImpl extends VitreumPropBase implements BombProp {
  private readonly amber = this.glass('Baltic amber', 0xff8d12, 0.35, 0.48);
  private readonly ember = this.glass('Ember', 0xff5116, 1.45);
  private readonly core = group(this.artGroup, 'Ember heart');
  private readonly spark = group(this.artGroup, 'Burning tip');
  private readonly wick = new THREE.CubicBezierCurve3(
    new THREE.Vector3(0,13,1), new THREE.Vector3(0,20,1),
    new THREE.Vector3(9,15,2), new THREE.Vector3(11,21,2),
  );
  private readonly strands: THREE.TubeGeometry[] = [];
  private progress = 0;
  private defused = false;

  constructor(options: BombPropOptions = {}) {
    const r = options.radius ?? (options.mega ? 16 : 12);
    super('VitreumBombProp', 2.2*r,2.2*r, options.mega ? 'MEGA BOMB' : 'BOMB',
      PALETTE.amberTime, options.phase);
    this.artGroup.scale.set(r/12,r/12,1);
    const cage = group(this.artGroup, 'Armillary cage');
    const coal = this.glass('Fossil resin', 0x9c3309);
    bead(cage, coal, 0,0,-4, 10.8,10.8,5);
    mesh(cage, new THREE.SphereGeometry(11.6,28,18), this.amber).renderOrder = 9;
    ring(cage, this.iron,11.95,1,0,0,0);
    ring(cage, this.gold,12,0.45,0,0,1);
    for (const d of sides) {
      ring(cage, this.brass,12,1.08,0,0,0).rotation.y = d*0.92;
      ring(cage, this.gold,12.65,0.55,0,0,0).rotation.y = d*0.92;
      bead(cage, this.gold, d*7.2,-2,10,1.25);
    }
    ring(cage, this.gold,12.1,0.8,0,0,0).rotation.x = 1.32;
    if (options.mega) {
      ring(cage, this.brass,12,0.76,0,0,0).rotation.x = -1.04;
      for (const d of sides) gem(cage, this.gold, d*12,0,2, 2.7,3.6,2);
    }
    lathe(cage, this.brass, [[4,10],[4.4,11],[3.1,12],[3.5,14],[0,14]],24);
    for (const y of [11,13.8]) ring(cage,this.gold,3.6,0.7,0,y,0,TAU,20).rotation.x = Math.PI/2;
    bake(cage);
    gem(this.core, this.ember,0,0,0, 6.4,8,6.4);
    gem(this.core, this.ember,0,0,0, 6.4,8,6.4).rotation.z = Math.PI/4;
    bake(this.core);
    this.core.position.z = 3;
    const steps = 32;
    for (let i = 0; i < 3; i++) {
      const path: THREE.Vector3[] = [];
      for (let j = 0; j <= steps; j++) {
        const p = this.wick.getPointAt(j/steps), tangent = this.wick.getTangentAt(j/steps);
        const a = TAU*(i/3 + 3*j/steps);
        path.push(p.addScaledVector(new THREE.Vector3(-tangent.y,tangent.x,0),0.55*Math.cos(a)));
        p.z += 0.55*Math.sin(a);
      }
      const tube = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(path),steps,0.55,6);
      mesh(this.artGroup, tube, [this.gold,this.iron,this.brass][i]);
      this.strands.push(tube);
    }
    const white = this.glass('Spark', PALETTE.incandescentGoldCore, 2.1);
    star(this.spark,white,4.2,8,0);
    for (const d of sides) gem(this.spark,this.ember,d*3.5,3,0,0.6,1.4);
    bake(this.spark);
    this.setFuseProgress(0);
  }

  setDefused(defused: boolean): void {
    this.defused = Boolean(defused);
    this.spark.visible = !this.defused;
    this.amber.color.copy(this.defused ? PALETTE.leadPewterBevel : this.amber.emissive);
    this.setFuseProgress(this.progress);
  }

  setFuseProgress(progress01: number): void {
    const p = this.progress = clamp01(progress01);
    this.wick.getPointAt(1-p, this.spark.position);
    for (const strand of this.strands) {
      strand.setDrawRange(0, Math.ceil((1-p)*32)*6*6);
    }
    this.ember.emissiveIntensity = this.defused ? 0 : 1.18 + p*1.72;
    this.amber.emissiveIntensity = this.defused ? 0 : 0.34 + p*0.52;
    this.greyRig.bar.visible = !this.defused && p > 0.01;
    this.greyRig.bar.scale.set(p,p,1);
  }

  override update(time: number): void {
    super.update(time);
    if (this.defused) return;
    const p = this.progress;
    this.core.rotation.set(time*0.7,time*1.8,time*1.15);
    this.core.scale.setScalar(0.93 + 0.13*Math.sin(time*6 + 8*p) + 0.1*p);
    this.spark.rotation.z = time*7;
    this.spark.scale.setScalar(0.89 + 0.22*Math.sin(time*23));
  }
}

export function createBombMesh(options?: BombPropOptions): BombProp {
  return new BombPropImpl(options);
}

function chamfer(x: number, y: number, c: number): XY[] {
  return [[-x+c,-y],[x-c,-y],[x,-y+c],[x,y-c],[x-c,y],[-x+c,y],[-x,y-c],[-x,-y+c]];
}

class VaultPropImpl extends VitreumPropBase implements VaultProp {
  private readonly door = group(this.artGroup, 'Reliquary');
  private readonly wheel = group(this.artGroup, 'Combination collar');
  private readonly fissures = group(this.artGroup, 'Fractures');
  private readonly relic = this.glass('Relic light', PALETTE.kintsugiHotSolder, 0.65);
  private crack = 0;

  constructor(options: VaultPropOptions = {}) {
    const w = options.width ?? 96, h = options.height ?? 96, lock = options.isCrystalLock;
    super('VitreumVaultProp', w,h, lock ? 'LOCK' : 'VAULT',
      lock ? PALETTE.crystalClear : PALETTE.leadPewterBevel, options.phase);
    // Tall shutters share the lock, but never stretch the circular dial.
    const s = Math.min(w,h)/96, x = w/(2*s)-2, y = h/(2*s)-2;
    this.artGroup.scale.set(s,s,1);
    const face = this.door;
    const stone = this.metal('Polished obsidian', 0x14192b, 0.25, 0.25);
    const enamel = this.glass('Seal enamel', lock ? 0x38bfe6 : 0x813135, 0.35);
    plate(face, this.brass, chamfer(x,y,8), -6,8,1.7);
    plate(face, this.iron, chamfer(x-4,y-4,6), 2,3,1.1);
    plate(face, stone, chamfer(x-9,y-9,6), 5,2,1);
    for (const d of sides) {
      for (const t of sides) {
        const u = x*d, v = y*t;
        const bracket: XY[] = [[22,1],[8,1],[1,8],[1,22],[7,17],[8,10],[17,7]];
        plate(face, this.gold, bracket.map(([a,b]) => [u-d*a,v-t*b]), 5,4,0.9);
        for (const [a,b] of [[13,4],[4,13]]) bead(face,this.brass,u-d*a,v-t*b,10,2.35);
        cord(face, this.brass,1.6, [[d*31,0,8],[d*29,t*(y-24),8],[0,t*(y-7),8]]);
        cord(face, enamel,1.1, [[d*22,0,8],[d*20,t*(y-26),8],[0,t*(y-12),8]]);
      }
      cord(face,this.relic,0.96, [[0,d*15,8],[0,d*25,8],[0,d*(y-7),8]],5);
      gem(face,this.gold,0,d*(y-12),9, 4.4,8,2);
    }
    ring(face,this.brass,26.7,2.7,0,0,9);
    ring(face,this.relic,21.4,1.6,0,0,10);
    gear(this.wheel,this.gold,25,14.5,14,11,3.5);
    for (let i = 0; i < 7; i++) {
      const a = (i+0.16)*TAU/7;
      bead(this.wheel,this.iron,18*Math.cos(a),18*Math.sin(a),15.2,1.55);
    }
    bead(face,enamel,0,0,12,14,14,5);
    ring(face,this.brass,13.5,1.5,0,0,14);
    bead(face,stone,0,3,17,4.6,4.6,1.7);
    plate(face,stone,[[-1.6,2],[1.6,2],[3.6,-7],[-3.6,-7]],16.7,1.2,0.4);
    bake(face);
    bake(this.wheel);
    for (let i = 0; i < 7; i++) {
      const a = i*TAU/7 + 0.2;
      const line = (r: number, b: number, z: number): XYZ =>
        [r*x*Math.cos(a+b), r*y*Math.sin(a+b),z];
      const fork = line(0.7,-0.04,14);
      cord(this.fissures,this.relic,1.13,[line(0.49,0,14),line(0.6,0.11,14),fork,
        line(0.84,0.13,14),line(0.99,0.06,14)],8);
      cord(this.fissures,this.relic,0.62,[fork,line(0.81,-0.12,14),line(0.89,-0.3,14)],5);
    }
    bake(this.fissures);
    this.setCracked(0);
  }

  setCracked(cracked01: number): void {
    const c = this.crack = clamp01(cracked01);
    this.relic.emissiveIntensity = 0.65 + 2.45*c;
    this.fissures.visible = this.greyRig.bar.visible = c > 0.01;
    this.fissures.scale.set(0.68+0.32*c, 0.68+0.32*c, 1);
    this.greyRig.bar.scale.x = Math.max(0.01,c);
  }

  override update(time: number): void {
    super.update(time);
    this.wheel.rotation.z = time*0.19 + this.crack*1.8;
  }
}

export function createVaultMesh(options?: VaultPropOptions): VaultProp {
  return new VaultPropImpl(options);
}

function normalizeBossHp(rawHp: number, maxIntHp: number) {
  return clamp01(!Number.isInteger(rawHp) && rawHp <= 1 ? rawHp : rawHp/maxIntHp);
}

class BossPropImpl extends VitreumPropBase implements BossProp {
  readonly parts: BossProp['parts'] = {
    crown: group(this.artGroup, 'Five cathedral spires', 25,212.5,24),
    shield: group(this.artGroup, 'Seraph tower', -125,-62.5,33),
    heart: group(this.artGroup, 'Solar orrery', -25,-62.5,34),
    scepter: group(this.artGroup, 'Lunar crozier', -112.5,137.5,22),
    hand: group(this.artGroup, 'Alchemist gauntlet', -100,25,28),
  };
  private readonly armor = group(this.artGroup, 'Cuirass');
  private readonly halo = group(this.artGroup, 'Celestial dial', 22,132,-23);
  private readonly skirt = group(this.armor, 'Pleated train', 9,-109,-4);
  private readonly mask = group(this.armor, 'Moretta', 19,134,12);
  private readonly wings: THREE.Group[] = [];
  private readonly shieldPlates: THREE.Group[] = [];
  private readonly socket = group(this.parts.heart, 'Recess');
  private readonly gyro = group(this.socket, 'Armillary');
  private readonly sun = group(this.parts.heart, 'Solar prism');
  private readonly burst = group(this.parts.heart, 'Sunburst', 0,0,20);
  private readonly crescent = group(this.parts.scepter, 'Crescent');
  private readonly ember = group(this.parts.scepter, 'Suspended fire');
  private readonly seams = group(this.armor, 'Kintsugi');
  private readonly crownFault = group(this.parts.crown, 'Broken enamel');
  private readonly cobalt = this.glass('Cobalt vitreous enamel',0x174386,0.19);
  private readonly emerald = this.glass('Malachite glass',0x109883,0.26);
  private readonly indigo = this.glass('Midnight glass',0x202452,0.15);
  private readonly pale = this.glass('Mother of pearl',0xffebbc,0.24);
  private readonly ruby = this.glass('Spinel',0xd31144,0.37);
  private readonly eyes = this.glass('Garnet eyes',0xff5427,1.35);
  private readonly shieldRuby = this.glass('Flashed ruby',0xed103c,0.36,0.7);
  private readonly seal = this.glass('Wing seal',0xff3631,1.05);
  private readonly heartLight = this.glass('Heliodor',0xffbb32,0.7);
  private readonly ice = this.glass('Diamond',0x91edff,0.6);
  private readonly fire = this.glass('Living fire',0xff5827,1.3);
  private readonly diadem = this.metal('Royal gold',0xffcf64,0.88,0.2,0.2);
  private readonly fracture = this.glass('Molten fracture',0xffbc61,1.6);
  private stage = 1;
  private hp = 1;
  private shieldHp = 1;
  private flash = 0;
  private stress = 0;
  private brokenAt = -Infinity;

  constructor(options: BossPropOptions = {}) {
    super('VitreumGlassSovereignBoss',310,510,'BOSS · SOVEREIGN', PALETTE.kintsugiGold, options.phase);
    this.buildHalo();
    this.buildMantle();
    this.buildMask();
    this.buildCrown();
    this.buildHeart();
    this.buildShield();
    this.buildCrozier();
    this.setBossVisualState(1,6,3,0,0,0);
  }

  private buildHalo() {
    const p = this.halo;
    for (const [radius, wire] of [[124,1.4],[116,2.8],[108,1],[90,1.5],[78,3]]) {
      ring(p, radius === 116 ? this.brass : this.gold,radius,wire,0,0,0,TAU,96);
    }
    for (let i = 0; i < 48; i++) {
      const a = i*TAU/48, x = -Math.sin(a), y = Math.cos(a);
      gem(p,this.gold,116*x,116*y,2, i%4 ? 1.7 : 4,i%4 ? 5 : 14,2).rotation.z = a;
      if (i%4) continue;
      gem(p,this.pale,116*x,116*y,5, 2.3,4,1.7).rotation.z = a;
      const arc = ring(p,this.brass,23.6,1.45,85*x,85*y,0,Math.PI,24);
      arc.rotation.z = a;
      feather(p,this.gold,5.3,28,0,3,78*x,78*y,1,a);
    }
    bake(p);
    const meridian = group(p,'Ecliptic',0,0,-13);
    meridian.scale.z = 0.11;
    ring(meridian,this.gold,111,1.65,0,0,0,TAU,80).rotation.set(0.22,0.82,-0.44);
  }

  private buildMantle() {
    const p = this.armor;
    const cape = new THREE.Shape();
    cape.moveTo(-39,99);
    cape.bezierCurveTo(-98,63,-60,-116,-111,-232);
    cape.quadraticCurveTo(-34,-267,36,-246);
    cape.quadraticCurveTo(98,-249,141,-224);
    cape.bezierCurveTo(92,-93,129,66,68,99);
    cape.closePath();
    plate(p,this.iron,cape,-14,9,3);
    for (const d of sides) {
      const shoulder = group(this.artGroup,d < 0 ? 'West wing' : 'East wing', 12+60*d,55,-13);
      shoulder.scale.set(d,1,0.28);
      const wing = group(shoulder,'Flight feathers');
      this.wings.push(wing);
      // Broad, asymmetric upper primaries turn into pendant flight feathers.
      const plumes = [
        [145,0.34,17],[148,0.57,18],[139,0.84,18],[127,1.12,17],
        [116,1.43,17],[115,1.8,18],[123,2.12,17],[132,2.4,15],
      ];
      for (let i = 0; i < plumes.length; i++) {
        const [h,a,w] = plumes[i], z = i*0.72;
        const bend = -0.12*h;
        feather(wing,this.iron,w+2,h,bend,6,0,0,z,-a);
        feather(wing,this.gold,w,h-3,bend,6,0,0,z+1,-a);
        feather(wing,i%2 ? this.cobalt : this.emerald,w-3,h-11,bend+1,7,0,0,z+2,-a);
        feather(wing,i%2 ? this.ice : this.pale,1.6,h-17,bend+3,7.5,0,0,z+2.8,-a);
      }
      for (let i = 0; i < 6; i++) {
        const a = -0.62-i*0.32;
        feather(wing,this.brass,14,87,-7,7,0,0,10,a);
        feather(wing,i%2 ? this.emerald : this.indigo,11,81,-6,8,0,0,11,a);
      }
      bake(wing);
      const x = 12 + d*65;
      bead(p,this.indigo,x,33,1,33,65,13).rotation.z = d*0.27;
      for (let i = 0; i < 3; i++) {
        const y = 92 - i*13, span = 48 - i*3;
        const pauldron = new THREE.Shape();
        pauldron.moveTo(x-d*span,y-9);
        pauldron.quadraticCurveTo(x,y+37,x+d*span,y-11);
        pauldron.lineTo(x+d*(span+3),y-32);
        pauldron.quadraticCurveTo(x,y-6,x-d*span,y-25);
        pauldron.closePath();
        plate(p,i===0 ? this.brass : i===1 ? this.indigo : this.emerald,
          pauldron,2+i*3,4,1.8);
        cord(p,this.gold,2.35,[[x-d*span,y-9,8+i*3],[x,y+13,12+i*3],[x+d*span,y-11,8+i*3]]);
      }
      gem(p,this.gold,x,71,19,14,20,6);
      gem(p,this.ruby,x,71,23,8,13,5);
      for (let j = 0; j < 5; j++) {
        bead(p,this.pale,x+d*(j-2)*8,52-Math.abs(j-2)*2,17,2.1);
      }
      cord(p,this.brass,3.6,[[d*41+12,83,5],[d*76+12,-18,6],[d*48+12,-107,6],[d*95+12,-218,4]]);
      cord(p,this.gold,1.6,[[d*41+12,83,9],[d*76+12,-18,10],[d*48+12,-107,10],[d*95+12,-218,8]]);
      cord(p,this.brass,2.2,[[12+d*78,-77,0],[12+d*85,-152,0],[12+d*116,-226,0],[12+d*60,-241,0]]);
      for (let i = 0; i < 4; i++) {
        const x = 12+d*(64+i*9), y = -124-i*28;
        gem(p,this.brass,x,y,3,5,11,3).rotation.z = d*0.28;
        gem(p,this.emerald,x,y,6,3,7,2).rotation.z = d*0.28;
      }
    }

    // Overlapping flutes fan out from a narrow cincture rather than a flat hem.
    for (let i = -4; i <= 4; i++) {
      const x = i*10, tip = i*23, y = -145 + 9*Math.abs(i), z = 8 - Math.abs(i);
      const fold = new THREE.Shape();
      fold.moveTo(x-8,8);
      fold.quadraticCurveTo(x-9,-62,tip-17,y+13);
      fold.lineTo(tip,y);
      fold.lineTo(tip+17,y+13);
      fold.quadraticCurveTo(x+9,-62,x+8,8);
      fold.closePath();
      plate(this.skirt,i%2 ? this.indigo : this.cobalt,fold,z,3,1.8);
      cord(this.skirt,this.gold,1.55,[[x,0,z+6],[x*1.3,-66,z+7],[tip,y+4,z+6]]);
      gem(this.skirt,this.gold,tip,y+16,z+7,7,12,3);
      gem(this.skirt,i%2 ? this.ruby : this.emerald,tip,y+16,z+9,4,8,2);
    }
    bake(this.skirt);
    plate(p,this.indigo,[[-49,71],[12,105],[69,71],[78,16],[55,-105],[-41,-105],[-63,12]],0,8,3);
    for (let i = 0; i < 12; i++) {
      const a = TAU*i/12, dx = -Math.sin(a), dy = Math.cos(a);
      feather(p,this.brass,13,53,0,5, 10+dx*9,25+dy*9,10,a);
      feather(p,i%2 ? this.cobalt : this.emerald,10.5,48,0,6,10+dx*11,25+dy*11,11,a);
    }
    ring(p,this.gold,47,2.2,10,25,16);
    ring(p,this.iron,25,4,10,25,16);
    ring(p,this.gold,21,1.8,10,25,19);
    gem(p,this.brass,10,25,19,19,24,7);
    gem(p,this.ruby,10,25,23,13,18,7);
    for (const d of sides) {
      cord(p,this.gold,3,[[12+d*64,87,17],[12+d*56,17,18],[12+d*45,-45,15],[10+d*40,-108,13]]);
      cord(p,this.brass,4.5,[[10+d*46,0,13],[10+d*28,-35,15],[10+d*13,-98,13]]);
      cord(p,this.gold,2,[[10+d*46,0,18],[10+d*28,-35,20],[10+d*13,-98,18]]);
      cord(p,this.gold,3,[[17+d*48,105,16],[17+d*33,79,19],[12,59,19]]);
      for (let i = 0; i < 4; i++) {
        const y = -22-i*21;
        gem(p,this.emerald,10+d*(51-i*2),y,19,4,7,3);
      }
      cord(this.seams,this.fracture,1.35,[[d*39+11,56,20],[d*36+11,21,22],[d*50+11,8,22],
        [d*42+11,-8,22],[d*46+11,-21,22],[d*40+11,-43,22]],9);
    }
    bake(this.seams);
    cord(p,this.brass,9,[[-46,-97,12],[-10,-105,14],[34,-104,14],[64,-96,12]]);
    for (const t of sides) cord(p,this.gold,2,[[-46,-97+t*8,18],[8,-106+t*8,20],[64,-96+t*8,18]]);
    for (let i = -3; i <= 3; i++) {
      gem(p,this.gold,9+15*i,-105+i*i,22, i ? 6 : 16,i ? 7 : 18,4);
      gem(p,i ? this.emerald : this.ruby,9+15*i,-105+i*i,25,i ? 3 : 10,i ? 4 : 13,4);
    }
    // The far sleeve returns towards the waist; the near hand holds the staff.
    cord(p,this.indigo,16,[[89,43,2],[106,-8,7],[92,-40,9],[69,-62,10]]);
    for (let i = 0; i < 4; i++) {
      const x = 100-i*7, y = -28-i*9;
      bead(p,i%2 ? this.brass : this.iron,x,y,23+i,22,10,7).rotation.z = -0.67;
      cord(p,this.gold,1.6,[[x-16,y+12,26+i],[x,y-5,30+i],[x+17,y-14,26+i]],10);
      gem(p,this.emerald,x,y,31+i,3,5,2).rotation.z = -0.67;
    }
    bead(p,this.iron,66,-66,25,19,16,7);
    for (let i = 0; i < 4; i++) {
      bead(p,this.brass,51+i*8,-71+Math.abs(i-1)*2,31,4.6,12,4).rotation.z = -0.27;
      bead(p,this.gold,51+i*8,-66+Math.abs(i-1)*2,34,4,4,2);
    }
    bake(p);
  }

  private buildMask() {
    const p = this.mask;
    const shadow = this.metal('Visor recess',0x080812,0.3,0.64,0);
    shadow.clearcoat = 0;
    bead(p,this.iron,0,2,0,50,57,16);
    bead(p,this.brass,0,9,3,46,49,16);
    plate(p,shadow,[[-41,17],[0,27],[41,17],[35,-13],[0,-45],[-35,-13]],15,4,2);
    for (const d of sides) {
      const cheek: XY[] = [[8,-14],[28,-9],[44,1],[38,-24],[12,-50],[4,-40]];
      plate(p,this.brass,cheek.map(([x,y])=>[x*d,y]),18,4,1.6);
      feather(p,this.gold,9,50,3*d,7,9*d,-46,23,-d*0.62);
      feather(p,this.iron,5.2,38,3*d,5,13*d,-40,27,-d*0.62);
      cord(p,this.gold,2.4,[[d*7,-12,26],[d*24,-8,26],[d*40,1,24]]);
      for (let i = 0; i < 3; i++) {
        feather(p,i===1 ? this.emerald : this.brass,7,51-i*6,-5*d,4,
          (32+i*4)*d,-26+i*7,9+i*2, -d*(0.48+i*0.22));
      }
      bead(p,this.iron,d*43,3,16,9,17,7);
      gem(p,this.gold,d*43,2,22,7,13,4);
      gem(p,this.emerald,d*43,2,25,4,8,3);
      cord(p,this.brass,5.5,[[0,6,21],[d*11,12,22],[d*31,21,21],[d*43,17,19]]);
      cord(p,this.gold,2.1,[[0,3,26],[d*14,10,27],[d*32,17,26],[d*43,16,23]]);
      gem(p,this.eyes,18*d,0,22,12,5.3,3.5).rotation.z = d*0.35;
      gem(p,this.pale,17*d,0,25,1.5,3,1.1);
      feather(p,this.gold,9,41,d*6,6,d*8,10,19,-d*0.42);
      cord(p,this.iron,1.25,[[d*5,-25,28],[d*7,-34,28],[d*5,-41,27]],6);
    }
    gem(p,this.brass,0,0,25,9,34,9);
    gem(p,this.gold,0,0,30,4,30,6);
    gem(p,this.gold,0,27,25,12,20,6);
    gem(p,this.ruby,0,27,30,7.5,13,5);
    gem(p,this.brass,0,-41,21,10,12,7);
    bake(p);
  }

  private buildCrown() {
    const p = this.parts.crown;
    const band = new THREE.Shape();
    band.moveTo(-68,-13);
    band.quadraticCurveTo(0,-28,68,-13);
    band.lineTo(60,-31);
    band.quadraticCurveTo(0,-45,-60,-31);
    band.closePath();
    plate(p,this.brass,band,0,11,2.3);
    for (const y of [-14,-30]) {
      const r = y === -14 ? 67 : 60;
      cord(p,this.diadem,2.7,[[-r,y,13],[-34,y-5,15],[0,y-7,16],[34,y-5,15],[r,y,13]]);
    }
    for (let i = -11; i <= 11; i++) {
      const k = i/11;
      bead(p,i%2 ? this.pale : this.gold,58*k,-29+6*k*k,15-2*k*k,2.25);
    }
    for (let i = -2; i <= 2; i++) {
      const x = 30*i, h = 35 - 9*Math.abs(i), z = 12 - Math.abs(i)*2;
      const spire = new THREE.Shape();
      spire.moveTo(-15,-15);
      spire.bezierCurveTo(-15,0,-6,h-10,0,h);
      spire.bezierCurveTo(6,h-10,15,0,15,-15);
      spire.lineTo(0,-23);
      spire.closePath();
      const arch = plate(p,this.diadem,spire,z,5,1.4);
      arch.position.x = x;
      const pane = plate(p,this.indigo,spire,z+6,1,0.65);
      pane.scale.set(0.69,0.73,1);
      pane.position.x = x;
      const jewel = i === 0 ? this.ice : i%2 ? this.emerald : this.ruby;
      gem(p,jewel,x,(h-18)/2,z+9,7.4,(h+6)/2,5);
      gem(p,this.diadem,x,h-1,z+6,7,10,4);
      gem(p,jewel,x,h,z+10,4.7,7,4);
      gem(p,this.diadem,x,-22+Math.abs(i)*2,18,7.8,9.5,4);
      gem(p,jewel,x,-22+Math.abs(i)*2,21,4,6,3.5);
      if (i < 2) {
        cord(p,this.diadem,2.2,[[x+5,5,z+7],[x+15,-7,z+8],[x+25,5,z+7]]);
        bead(p,this.pale,x+15,-6,z+9,2.7);
      }
    }
    for (const d of sides) {
      cord(this.crownFault,this.fracture,1.1,[[0,-31,26],[d*12,-24,26],[d*9,-18,26],
        [d*24,-13,26],[d*29,1,26],[d*37,5,26]],9);
    }
    bake(this.crownFault);
    bake(p);
  }

  private buildHeart() {
    const p = this.parts.heart;
    bead(p,this.iron,0,0,-16,34,34,6);
    ring(p,this.brass,32,4.2,0,0,-10);
    ring(p,this.gold,30,1.5,0,0,-6);
    for (let i = 0; i < 12; i++) {
      const a = TAU*i/12;
      gem(p,this.gold,-Math.sin(a)*32,Math.cos(a)*32,-5,2.4,5.7,2).rotation.z = a;
    }
    bake(p);
    for (let i = 0; i < 3; i++) {
      const orbit = ring(this.gyro,i===1 ? this.heartLight : this.gold,22+i*2.3,1.28,0,0,0);
      if (i===1) orbit.rotation.x = Math.PI/2;
      if (i===2) orbit.rotation.y = Math.PI/2;
    }
    this.socket.scale.z = 0.34;
    gem(this.sun,this.heartLight,0,0,0,16,21,15);
    gem(this.sun,this.ice,0,0,0,12,17,17).rotation.z = Math.PI/2;
    star(this.burst,this.heartLight,37,12,0);
  }

  private buildShield() {
    // The irregular edges are shared by adjoining plates, so each segment
    // can separate without a second unbroken shield showing beneath it.
    const cuts: XY[][] = [
      [[-5,-163],[-2,-166],[2,-166],[5,-163]],
      [[-22,-108],[-8,-101],[3,-114],[22,-105]],
      [[-24,-43],[-10,-51],[8,-33],[24,-39]],
      [[-24,23],[-6,34],[5,18],[24,30]],
      [[-24,91],[-8,83],[6,94],[24,86]],
      [[-23,151],[-10,161],[10,161],[23,151]],
    ];
    const p = this.parts.shield;
    for (let i = 0; i < 5; i++) {
      const y = -135 + i*65;
      const part = group(p,`Ruby lancet ${i+1}`,0,y,0);
      this.shieldPlates.push(part);
      const path: XY[] = [...cuts[i], ...cuts[i+1].slice().reverse()].map(([x,h])=>[x,h-y]);
      plate(part,this.brass,path,-4,7,1.35);
      const enamel = plate(part,this.ruby,path,3,1.5,0.7);
      enamel.scale.set(0.84,0.95,1);
      const glass = plate(part,this.shieldRuby,path,5,2.1,1.35);
      glass.scale.set(0.8,0.91,1);
      glass.renderOrder = 10;
      for (const d of sides) {
        const x = d*(i===0 ? 12 : 19);
        cord(part,this.gold,1.85,[[x,-15,9],[x*0.85,1,10],[0,19,11]]);
        cord(part,this.iron,1.5,[[x,-13,9],[x*0.6,-4,10],[0,7,11]]);
        for (const t of sides) {
          bead(part,this.gold,i===0 ? d*(t===1 ? 17 : 9) : d*22,18*t,5.7,2.2);
        }
      }
      gem(part,this.gold,0,-4,10,8.5,15,4);
      gem(part,this.ruby,0,-4,13,5.7,11,4);
      bake(part);
    }
    const top = this.shieldPlates[4];
    // y = 125 + 25 = 150 in shield space, the exact centre of the weak row.
    ring(top,this.iron,15,4,0,25,12,TAU,12);
    ring(top,this.gold,14,2,0,25,16,TAU,12);
    mesh(top,new THREE.IcosahedronGeometry(12,1),this.seal,0,25,15);
    gem(top,this.pale,0,25,27,4,9,2);
  }

  private buildCrozier() {
    const { scepter, hand } = this.parts;
    cord(scepter,this.brass,4.6,[[0,-18,0],[22,-52,0],[13,-107,0],[14,-151,0],[26,-186,0]],28);
    cord(scepter,this.gold,1.55,[[0,-18,4],[22,-52,4],[13,-107,4],[14,-151,4],[26,-186,4]],28);
    for (const [x,y] of [[0,-22],[20,-44],[15,-94],[14,-131],[22,-177]]) {
      ring(scepter,this.gold,5.6,1.6,x,y,0,TAU,20).rotation.x = 1.37;
    }
    gem(scepter,this.emerald,26,-186,0,6,13,5);
    ring(this.crescent,this.gold,21,3.3,0,0,0,Math.PI*1.48).rotation.z = Math.PI*0.76;
    ring(this.crescent,this.brass,16.7,1.8,0,-2,1,Math.PI*1.48).rotation.z = Math.PI*0.76;
    for (const d of sides) gem(this.crescent,this.pale,d*15,14,1,3,6,3);
    mesh(this.ember,new THREE.IcosahedronGeometry(11,1),this.fire);
    gem(this.ember,this.pale,0,0,10,4,7,3);
    bake(scepter);
    bake(this.crescent);
    bead(hand,this.iron,6,0,0,20,21,9);
    gem(hand,this.brass,13,1,7,13,20,6);
    gem(hand,this.emerald,13,1,12,7,11,4);
    for (let j = 0; j < 4; j++) {
      const y = 12 - j*8.2, x = j===3 ? -4 : -7;
      bead(hand,this.brass,x,y,9,11,4.3,5).rotation.z = -0.13;
      bead(hand,this.gold,x-6,y,12,5,3.7,3);
      bead(hand,this.iron,x+2,y,13,1.2,3.2,1);
    }
    bead(hand,this.gold,2,12,15,5.4,12,4).rotation.z = 0.88;
    bake(hand);
  }

  setBossVisualState(
    phase: number,
    hp: number,
    shieldHp: number,
    hitFlash: number,
    crackMeter: number,
    time: number,
  ): void {
    const stage = phase <= 1 ? 1 : phase === 2 ? 2 : 3;
    const remaining = stage === 1 ? normalizeBossHp(shieldHp,3) : 0;
    if (time < this.localTime || remaining > 0) this.brokenAt = -Infinity;
    else if (this.shieldHp > 0) this.brokenAt = time;
    this.stage = stage;
    this.hp = normalizeBossHp(hp,6);
    this.shieldHp = remaining;
    this.flash = clamp01(hitFlash);
    this.stress = clamp01(crackMeter);
    this.greyRig.bar.visible = true;
    this.greyRig.bar.scale.y = Math.max(0.02, stage===1 ? remaining : this.hp);
    this.update(time);
  }

  override update(time: number): void {
    // Reserve the gap above the board's flat regalia (18) and below its beams
    // (20). Standalone viewers keep the full sculpted depth.
    const board = this.scale.z > 0 && this.scale.z < 0.5;
    this.artGroup.position.z = board ? 10.5/this.scale.z : 0;
    this.artGroup.scale.z = board ? 0.021/this.scale.z : 1;
    super.update(time);
    const { crown, heart, shield, scepter, hand } = this.parts;
    const f = this.flash, phase = this.stage, breath = Math.sin(time*1.45);
    const recoil = 5*f + Math.max(0,this.stress-0.65)*5*Math.sin(time*40);
    this.armor.position.set(recoil,3*breath,0);
    this.skirt.rotation.z = Math.sin(time*1.45-0.7)*0.027;
    this.skirt.position.y = -109 + Math.sin(time*1.45-0.8)*2;
    this.mask.rotation.z = -0.047 + Math.sin(time*1.45-0.25)*0.024;
    this.halo.rotation.z = time*0.095;
    this.halo.rotation.x = Math.sin(time*0.37)*0.14;
    this.halo.position.y = 132+breath*3;
    this.gold.emissiveIntensity = 0.14+0.38*f;
    this.eyes.emissive.setHex(phase===1 ? 0xff5916 : phase===2 ? 0xff2e15 : 0xff0711);
    this.eyes.emissiveIntensity = 1.25 + 0.48*phase + f;
    this.seams.visible = this.stress > 0.28;
    this.seams.scale.y = 0.4+this.stress*0.6;
    for (let i = 0; i < this.wings.length; i++) {
      const wing = this.wings[i];
      wing.rotation.set(0.08*breath,0.28+0.14*breath,0.08*breath-0.05*(phase-1)-0.1*f);
      wing.position.y = breath*3;
    }
    crown.position.set(25+recoil,212.5+3*breath,24);
    crown.scale.setScalar(phase===3 ? 1.03 + 0.026*Math.sin(time*4) + 0.05*f : 1);
    this.diadem.emissiveIntensity = phase===3 ? 0.58 + 0.72*f + 0.35*(1-this.hp) : 0.16;
    this.crownFault.visible = phase===3 && this.hp < 1;
    this.crownFault.scale.x = 1.2-this.hp;

    heart.position.set(-25+recoil,-62.5+breath*3,34);
    const active = phase===2, damage = active ? 1-this.hp : 0;
    this.sun.visible = phase !== 3;
    this.sun.rotation.set(0.23*Math.sin(time*2),time*1.1,time*0.36);
    this.sun.scale.setScalar(active ? 1+0.08*Math.sin(time*5)+0.18*f : 0.78);
    this.gyro.rotation.set(time*0.87,time*0.53,time*0.38);
    this.burst.visible = active && damage+f > 0;
    this.burst.rotation.z = time*0.29;
    this.burst.scale.setScalar(0.32 + damage*0.5 + 0.44*f);
    this.heartLight.emissiveIntensity = active ? 1.15+1.5*damage+f : phase===1 ? 0.34 : 0.03;
    this.ice.emissiveIntensity = active ? 1.1+0.9*f : 0.34;

    shield.position.set(-125+recoil*0.4,-62.5,33);
    const fall = this.shieldHp > 0 ? 0 : clamp01((time-this.brokenAt)/0.62);
    shield.visible = this.shieldHp > 0 || (Number.isFinite(this.brokenAt) && fall < 1);
    this.seal.emissiveIntensity = 1.2+0.27*Math.sin(time*5)+1.4*f;
    this.shieldRuby.emissiveIntensity = 0.33 + 0.55*f;
    for (let i = 0; i < this.shieldPlates.length; i++) {
      const panel = this.shieldPlates[i], sign = i%2 ? -1 : 1;
      const split = 1-this.shieldHp + f*0.42;
      panel.rotation.set(sign*fall*3.2,sign*(0.14*split+fall*2.9),sign*(0.062*split+fall*1.42));
      panel.position.set(sign*(split*2.5+fall*(16+i*5)),
        -135+i*65-(4-i)*split*1.7-155*fall*fall,sign*(split*2+9*fall));
      panel.scale.setScalar(1-0.98*fall*fall);
    }
    scepter.position.set(-112.5+recoil*0.5,137.5+2*breath,22);
    scepter.rotation.z = 0.023*Math.sin(time*1.7);
    this.crescent.rotation.set(0.3,0.46*Math.sin(time),time*0.6);
    this.ember.position.y = 2.1*Math.sin(time*2.3);
    this.ember.rotation.y = time*0.8;
    this.fire.emissiveIntensity = phase===1 ? 1.3+f : 0.27;
    hand.position.set(-100+2.5*Math.sin(time*1.7),25+2*breath,28);
    hand.rotation.z = phase===3 ? 0.17*Math.sin(time*2.8) : -0.08;
  }
}

export function createBossMesh(options?: BossPropOptions): BossProp {
  return new BossPropImpl(options);
}
