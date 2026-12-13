import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import type { PointerVisualState } from '../input/inputController.ts';
import { CameraRig, Spring1D, Spring2D } from '../sim/spring.ts';
import {
  CELL, CellFlag, FEEL, FIXED_DT, FLUID_RADIUS, GRID_H, GRID_W, Mat, PLAY,
  WORLD_H as H, WORLD_W as W,
  type BeamKind, type CellRect, type Entity, type GridState, type PxRect, type ShardState,
  type SimState, type Vec2, type VfxEvent, type VisualPhase,
} from '../sim/types.ts';
import { PALETTE_NUM as C, VISUAL_PHASE_CONFIGS, setVisualPhase as setPalettePhase } from './palette.ts';
import { PostProcessPipeline, type PostProcessOptions } from './postprocess.ts';
import {
  BOSS_LEVEL6_ANCHOR, createBombMesh, createBossMesh, createChaliceMesh, createFountainMesh,
  createLensMesh, createPrismMesh, createSentinelMesh, createVaultMesh, type BasePropGroup,
} from './props.ts';
import {
  createAmberExplosionMaterial, createBackdropMaterial, createGlassShardMaterial,
  createKintsugiSeamMaterial, createLavaHazardMaterial, createSolarBeamMaterial,
  createWaterStreamMaterial, syncVitreumMaterials,
} from './shaders.ts';
import { createVitreumTextures, type VitreumTexturePack } from './textures.ts';
import { VfxSystem } from './vfx.ts';

export type PointerOverlayState = PointerVisualState;
type Frame = Readonly<SimState> & {
  demoCursor?: Vec2;
  previewRect?: PxRect & { valid?: boolean };
  vfxEvents?: readonly VfxEvent[];
};
type Contents = Pick<SimState, 'grid' | 'entities' | 'fluids' | 'explosions'>;
type Brush = { geometry: THREE.BufferGeometry; material: THREE.Material; z: number };
const QUARTER = Math.PI / 2;
const WHITE = 0xffffff;
const center = { x: W / 2, y: H / 2 };
const pixels = ({ cx, cy, cw, ch }: CellRect): PxRect =>
  ({ x: cx * CELL, y: cy * CELL, w: cw * CELL, h: ch * CELL });
const toWorld = (x: number, y: number, z: number, out = new THREE.Vector3()) => out.set(x, H - y, z);
const at = (grid: GridState, cols: number, p: Vec2) =>
  grid.mat[Math.floor(p.y / CELL) * cols + Math.floor(p.x / CELL)];

// A batch grows only at a new high-water mark. All dimensions and angles here are in screen space.
class Layer extends THREE.Group {
  private readonly batches = new Map<Brush, THREE.InstancedMesh>();
  private readonly transform = new THREE.Matrix4();
  private readonly tint = new THREE.Color();

  begin() {
    for (const mesh of this.batches.values()) mesh.count = 0;
  }

  stamp(brush: Brush, x: number, y: number, w: number, h: number, color = WHITE, angle = 0, gain = 1) {
    let mesh = this.batches.get(brush);
    if (!mesh || mesh.count === mesh.instanceMatrix.count) {
      const capacity = mesh ? mesh.count * 2 : 16;
      const next = new THREE.InstancedMesh(brush.geometry, brush.material, capacity);
      next.count = mesh?.count ?? 0;
      next.frustumCulled = false;
      next.renderOrder = brush.z;
      next.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      next.setColorAt(0, this.tint);
      next.instanceColor!.setUsage(THREE.DynamicDrawUsage);
      if (mesh) {
        next.instanceMatrix.array.set(mesh.instanceMatrix.array);
        next.instanceColor!.array.set(mesh.instanceColor!.array);
        mesh.removeFromParent();
        mesh.dispose();
      }
      this.batches.set(brush, next);
      this.add(next);
      mesh = next;
    }
    const c = Math.cos(angle) / CELL, s = Math.sin(angle) / CELL;
    this.transform.set(c * w, s * h, 0, x, -s * w, c * h, 0, H - y, 0, 0, 1, brush.z, 0, 0, 0, 1);
    mesh.setMatrixAt(mesh.count, this.transform);
    mesh.setColorAt(mesh.count++, this.tint.setHex(color).multiplyScalar(gain));
  }

  frame(brush: Brush, { x, y, w, h }: PxRect, size: number, color = WHITE, gain = 1) {
    for (let i = 0; i < 2; i++) {
      this.stamp(brush, x + w / 2, y + i * h, w + size, size, color, 0, gain);
      this.stamp(brush, x + i * w, y + h / 2, h + size, size, color, QUARTER, gain);
    }
  }

  finish() {
    for (const mesh of this.batches.values()) {
      mesh.visible = mesh.count > 0;
      if (!mesh.visible) continue;
      for (const attr of [mesh.instanceMatrix, mesh.instanceColor!]) {
        attr.clearUpdateRanges();
        attr.addUpdateRange(0, mesh.count * attr.itemSize);
        attr.needsUpdate = true;
      }
    }
  }

  dispose() {
    for (const mesh of this.batches.values()) mesh.dispose();
    this.batches.clear();
  }
}

const flat = (opacity = 1) => new THREE.MeshBasicMaterial({ opacity });
const beamColors = { sun: C.sunbeamCrown, focus: C.prismMarigold, gold: C.kintsugiHotSolder, ruby: 0xff243b };
const beamWidth = { sun: 4, focus: 6, gold: 10, ruby: 6 };
const blocks = [0, 0x333a4d, C.ivoryParchment, C.emeraldPrism, 0x555668, C.rubyLava,
  C.rubyEmber, C.glacierGlass, C.amberTime, C.crystalClear, C.prismViridian, C.glacierGlass, C.glacierGlass];
const draft = [0, 0x555d69, C.greyboxShard, 0x859e98, C.greyboxSolid, C.greyboxHazard,
  0xbe7166, 0x9cb8ca, C.greyboxAmber, 0x9caab8, 0xb8c9d9, C.greyboxSolid, C.greyboxSolid];

class Inks {
  readonly plane = new THREE.PlaneGeometry(CELL, CELL);
  readonly disc = new THREE.CircleGeometry(CELL / 2, 16);
  readonly ring = new THREE.RingGeometry(CELL * 0.44, CELL / 2, 40);
  // Keep the front of each relief below the lead, cage and solder layers.
  readonly masonry = new RoundedBoxGeometry(CELL, CELL, 5, 1, 2.2).translate(0, 0, -2.5);
  readonly rail = new RoundedBoxGeometry(CELL, 6, 5, 2, 2.1).scale(1, CELL / 6, 1);
  readonly materials = new Set<THREE.Material>();

  private ink(z: number, material: THREE.Material, geometry: THREE.BufferGeometry = this.plane): Brush {
    material.transparent = true;
    material.depthWrite = false;
    material.side = THREE.FrontSide;
    this.materials.add(material);
    return { z, material, geometry };
  }

  readonly backdrop = createBackdropMaterial({ sunPos: [0.5, 0.71], traceryOpacity: 0.84 });
  readonly paper = this.ink(-10, flat());
  readonly grid = this.ink(-9, flat(0.82));
  readonly parchment = this.ink(-8, flat(0.65));
  readonly shard = this.ink(-7, createGlassShardMaterial({
    preset: 'crystal', opacity: 0.31, goldGlow: 0.48, bevelWidth: 0.065, prismBoost: 1.25,
  }));
  readonly block = this.ink(-6, flat());
  readonly stone: Brush;
  readonly obsidian: Brush;
  readonly frost: Brush;
  readonly emerald = this.ink(-6, createGlassShardMaterial({
    tint: WHITE, opacity: 0.98, prismBoost: 0.06, lightDir: [0.65, -0.76, 0.08],
  }));
  readonly amber = this.ink(-6, createGlassShardMaterial({ preset: 'amber', amberFactor: 1, bevelWidth: 0.04 }));
  readonly lava = this.ink(-6, createLavaHazardMaterial());
  readonly flame = this.ink(-6, createLavaHazardMaterial({ boilSpeed: 2.6, heatIntensity: 1.4, opacity: 0.94 }));
  readonly lead = this.ink(-5, flat());
  readonly cage = this.ink(-4, flat(0.46));
  readonly etch = this.ink(-3, flat(0.55));
  readonly trim = this.ink(-2, flat());
  readonly gold = this.ink(-1, createKintsugiSeamMaterial({ intensity: 0.57 }));
  readonly metal = this.ink(2, flat(), this.disc);
  readonly bezel = this.ink(3, flat(), this.ring);
  readonly spoke = this.ink(4, flat());
  readonly jewel = this.ink(5, flat(), this.disc);
  readonly water = this.ink(16, createWaterStreamMaterial({
    deepColor: 0x0454cb, shimmerColor: 0x26bfff, opacity: 0.98, foamAmount: 0.82,
  }), this.disc);
  readonly dot = this.ink(17, flat(), this.disc);
  readonly signal = this.ink(18, flat());
  readonly halo = this.ink(19, flat(), this.ring);
  readonly rays: Record<BeamKind, Brush> = {
    sun: this.ink(20, createSolarBeamMaterial({ intensity: 0.64, prismDispersion: 0, opacity: 0.78 })),
    focus: this.ink(20, createSolarBeamMaterial({ intensity: 0.58, prismDispersion: 0.45 })),
    gold: this.ink(20, createSolarBeamMaterial({ intensity: 0.68, prismDispersion: 1.2 })),
    ruby: this.ink(20, createSolarBeamMaterial({
      goldColor: C.rubyLava, coreColor: beamColors.ruby, prismDispersion: 0, intensity: 1.48,
    })),
  };
  readonly shade = this.ink(18, new THREE.ShaderMaterial({
    vertexShader: /* glsl */ `
      varying vec2 vOffset;
      varying vec2 vHalfSize;
      void main() {
        vHalfSize = 0.5 * vec2(length(instanceMatrix[0].xy), length(instanceMatrix[1].xy)) * ${CELL.toFixed(1)};
        vOffset = (2.0 * uv - 1.0) * vHalfSize;
        gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      varying vec2 vOffset;
      varying vec2 vHalfSize;
      void main() {
        vec2 q = abs(vOffset) - vHalfSize + 15.0;
        float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0);
        gl_FragColor = vec4(0.001, 0.002, 0.009, 0.74 * (1.0 - smoothstep(-9.0, 15.0, d)));
        #include <colorspace_fragment>
      }`,
  }));
  readonly veil = this.ink(26, flat(0.11));
  readonly outline = this.ink(27, flat());
  readonly edge = this.ink(28, flat());
  readonly facet = this.ink(29, flat());
  readonly glint = this.ink(30, flat());
  readonly crystalRim = this.ink(28, new THREE.MeshPhysicalMaterial({
    color: 0x85daff, emissive: 0x499acc, emissiveIntensity: 0.44, opacity: 0.94,
    roughness: 0.15, clearcoat: 1, clearcoatRoughness: 0.08, ior: 1.62,
  }), this.rail);

  constructor(textures: VitreumTexturePack) {
    const relief = (material: THREE.MeshStandardMaterial, columns = 2): Brush => {
      // The masonry atlases contain two columns and four courses. Sample the
      // ice in square patches so its fracture patterns span neighboring cells.
      material.defines = { ...material.defines, TILE_COLUMNS: columns };
      material.onBeforeCompile = shader => {
        shader.vertexShader = shader.vertexShader.replace('#include <uv_vertex>', /* glsl */ `
          #include <uv_vertex>
          vec2 tile = floor(instanceMatrix[3].xy / ${CELL.toFixed(1)});
          vec2 face = position.xy / ${CELL.toFixed(1)} + 0.5;
          vMapUv = vNormalMapUv = vRoughnessMapUv = (tile + face) / vec2(TILE_COLUMNS, 4.);
        `);
      };
      this.materials.add(material);
      return { z: -6, geometry: this.masonry, material };
    };
    this.stone = relief(new THREE.MeshStandardMaterial({ ...textures.stone, roughness: 0.95 }));
    this.obsidian = relief(new THREE.MeshStandardMaterial({
      ...textures.obsidian, metalness: 0.28, normalScale: new THREE.Vector2(0.68, 0.68),
    }));
    this.frost = relief(new THREE.MeshPhysicalMaterial({
      ...textures.ice, clearcoat: 1, clearcoatRoughness: 0.11, opacity: 0.90, ior: 1.31,
      normalScale: new THREE.Vector2(0.75, 0.75), transparent: true, depthWrite: false,
    }), 4);
  }

  dispose() {
    this.plane.dispose();
    this.disc.dispose();
    this.ring.dispose();
    this.masonry.dispose();
    this.rail.dispose();
    this.backdrop.dispose();
    for (const mat of this.materials) mat.dispose();
  }
}

// Pool by construction options, not entity id: bombs get a new id on every spawn.
class Props {
  private readonly pool = new Map<string, BasePropGroup[]>();
  private readonly used = new Map<string, number>();

  begin() {
    this.used.clear();
    for (const list of this.pool.values()) for (const prop of list) prop.visible = false;
  }

  take<T extends BasePropGroup>(layer: Layer, x: number, y: number, key: string, make: () => T): T {
    let list = this.pool.get(key);
    if (!list) this.pool.set(key, list = []);
    const index = this.used.get(key) ?? 0;
    this.used.set(key, index + 1);
    const prop = (list[index] ??= make()) as T;
    if (prop.parent !== layer) {
      layer.add(prop);
      // Nested Three groups reset transparent sorting, including groups inside a prop.
      prop.traverse(child => { if (child instanceof THREE.Group) child.renderOrder = layer.renderOrder; });
    }
    prop.visible = true;
    prop.scale.z = 0.18;
    toWorld(x, y, 8, prop.position);
    return prop;
  }

  setVisualPhase(phase: VisualPhase) {
    for (const list of this.pool.values()) for (const prop of list) prop.setVisualPhase(phase);
  }

  dispose() {
    for (const list of this.pool.values()) for (const prop of list) prop.dispose();
    this.pool.clear();
  }
}

class CathedralLights extends THREE.Group {
  // One world unit is a pixel. Intensities compensate for inverse-square falloff.
  readonly chaliceLight = new THREE.PointLight(WHITE, 0, 172);
  readonly bossLight = new THREE.PointLight(WHITE, 0, 325);
  readonly actionLight = new THREE.PointLight(0xffae43, 0, 190);
  readonly shardLight = new THREE.PointLight(0xffb440, 0, 220);

  constructor() {
    super();
    const key = new THREE.DirectionalLight(0xffe8b8, 2.3);
    key.position.set(320, 780, 420);
    key.target.position.set(center.x, center.y, 0);
    const rim = new THREE.DirectionalLight(0x66b2ff, 1.15);
    rim.position.set(-280, -180, 260);
    rim.target.position.set(-560, 0, 0);
    this.add(key, key.target, rim, rim.target, new THREE.HemisphereLight(0xf6e2b8, 0x191d2a, 0.85),
      this.chaliceLight, this.bossLight, this.actionLight, this.shardLight);
  }

  begin() {
    // Keep the light count stable so pickups and impacts never recompile shaders.
    this.chaliceLight.intensity = this.bossLight.intensity = 0;
    this.actionLight.intensity = this.shardLight.intensity = 0;
  }
}

// One contiguous optical surface per rectangular pane, even after a partial cut.
function paneAt(grid: GridState, cols: number, start: number, taken: Uint8Array): PxRect {
  const cx = start % cols, cy = Math.floor(start / cols), mat = grid.mat[start];
  let cw = 1, ch = 0;
  while (cx + cw < cols && grid.mat[start + cw] === mat && !taken[start + cw]) cw++;
  rows: for (let i = start; i < grid.mat.length; i += cols) {
    for (let j = 0; j < cw; j++) if (grid.mat[i + j] !== mat || taken[i + j]) break rows;
    taken.fill(1, i, i + cw);
    ch++;
  }
  return pixels({ cx, cy, cw, ch });
}

export class SceneRenderer {
  private readonly gl: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.OrthographicCamera(0, W, H, 0, 0.1, 1800);
  private readonly post: PostProcessPipeline;
  private readonly textures: VitreumTexturePack;
  private readonly lights = new CathedralLights();
  private readonly ink: Inks;
  private readonly sky: THREE.Mesh<THREE.PlaneGeometry, Inks['backdrop']>;
  private readonly props = new Props();
  private readonly world = new Layer();
  private readonly pivot = new THREE.Group();
  private readonly carried = new Layer();
  private readonly overlay = new Layer();
  private readonly vfx = new VfxSystem();
  private readonly fireballs: THREE.Mesh<THREE.PlaneGeometry, ReturnType<typeof createAmberExplosionMaterial>>[] = [];
  private readonly taken = new Uint8Array(GRID_W * GRID_H);
  private readonly resolution = new THREE.Vector2();
  private readonly angle = new Spring1D(0, 620, 32);
  private readonly lift = new Spring2D(center, 1700, 70);
  private readonly oldCursor: string;
  private rig = new CameraRig();
  private shake = 1;
  private phase: VisualPhase = 'final';
  private rich = true;
  private time = 0;
  private flash = 0;
  private shardId = -1;
  private rotation = 0;
  private blastCount = 0;
  private scribe: Vec2 | null = null;

  constructor(canvas: HTMLCanvasElement, options: PostProcessOptions = {}) {
    this.gl = new THREE.WebGLRenderer({ canvas, preserveDrawingBuffer: true, alpha: false, antialias: false });
    this.textures = createVitreumTextures(this.gl);
    this.ink = new Inks(this.textures);
    this.sky = new THREE.Mesh(this.ink.plane, this.ink.backdrop);
    this.oldCursor = canvas.style.cursor;
    canvas.style.cursor = 'none';
    this.camera.position.z = 900;
    toWorld(center.x, center.y, -12, this.sky.position);
    this.sky.scale.set(GRID_W + 2, GRID_H + 2, 1);
    this.sky.renderOrder = -20;
    const glass = this.sky.material.uniforms;
    glass.uAmberColor.value.setHex(0x593268);
    glass.uDaylightColor.value.setHex(0x6487b8);
    glass.uCobaltColor.value.setHex(0x1753bd);
    glass.uEmeraldColor.value.setHex(0x008688);
    glass.uRubyColor.value.setHex(0x981d55);
    this.pivot.add(this.carried);
    this.carried.renderOrder = 100;
    this.overlay.renderOrder = 200;
    this.overlay.position.z = 400;
    this.vfx.position.z = 21;
    this.scene.add(this.sky, this.world, this.pivot, this.overlay, this.vfx, this.lights);
    this.post = new PostProcessPipeline(this.gl, this.scene, this.camera, W, H, options);
    this.setReducedMotion(this.post.isReducedMotion());
    this.setVisualPhase(options.initialPhase ?? 'final');
    this.resize(canvas.width || W, canvas.height || H, options.pixelRatio ?? 1);
  }

  resize(width: number, height: number, pixelRatio = 1) {
    const w = Math.max(1, Math.round(width * pixelRatio)), h = Math.max(1, Math.round(height * pixelRatio));
    const scale = Math.min(w / W, h / H);
    const rw = Math.max(1, Math.round(W * scale)), rh = Math.max(1, Math.round(H * scale));
    this.gl.setSize(w, h, false);
    this.gl.setViewport(Math.floor((w - rw) / 2), Math.floor((h - rh) / 2), rw, rh);
    this.resolution.set(rw, rh);
    this.post.resize(rw, rh, 1);
  }

  getVisualPhase() { return this.phase; }

  setVisualPhase(phase: VisualPhase) {
    const config = setPalettePhase(phase);
    this.phase = phase;
    this.rich = phase === 'shaders' || phase === 'final';
    this.scene.environment = this.rich ? this.textures.envMap : null;
    this.scene.environmentIntensity = this.rich ? 1.15 : 0;
    this.lights.visible = this.rich;
    this.sky.visible = this.rich;
    this.sky.material.uniforms.uGodRayIntensity.value = config.godRaysIntensity * 0.68;
    this.gl.setClearColor(config.clearColorHex);
    this.props.setVisualPhase(phase);
    this.vfx.setVisualPhase(phase);
    this.vfx.visible = this.rich;
    this.post.setVisualPhase(phase);
    this.setShakeScale(this.shake);
  }

  setShakeScale(scale: number) {
    this.shake = THREE.MathUtils.clamp(scale, 0, 1);
    this.rig.shakeScale = this.shake * VISUAL_PHASE_CONFIGS[this.phase].screenShakeScale;
  }

  setReducedMotion(on: boolean) {
    this.rig.reducedMotion = on;
    this.post.setReducedMotion(on);
  }

  clearTransient() {
    this.vfx.clear();
    this.rig = new CameraRig({ reducedMotion: this.rig.reducedMotion, shakeScale: this.rig.shakeScale });
    this.shardId = -1;
    this.scribe = null;
    this.flash = 0;
    this.post.setAmberDilation(0, true);
    // Drain the grade pass's exponential shock tail before the first frame of a new take.
    for (let i = 0; i < 10; i++) this.post.update(0.1, 0);
  }

  syncAndRender(state: Frame, pointer: PointerOverlayState, dt: number, alpha: number) {
    const cursor = state.demoCursor ?? pointer?.cursor ?? state.cursor;
    const lag = state.hitstop ? 0 : (1 - THREE.MathUtils.clamp(alpha, 0, 1)) * FIXED_DT;
    this.time = Math.max(0, state.simStep * FIXED_DT - lag);
    const frame = { phase: this.phase, time: this.time, resolution: this.resolution };
    syncVitreumMaterials(this.ink.materials, frame);
    syncVitreumMaterials([this.sky.material], frame);
    this.props.begin();
    this.lights.begin();
    this.world.begin();
    this.carried.begin();
    this.overlay.begin();
    this.blastCount = 0;
    this.flash = Math.max(0, this.flash - dt * 5);
    for (const event of state.vfxEvents ?? state.vfx) this.effect(event, state);
    this.vfx.update(dt, state.tick * FIXED_DT);
    this.view(dt);
    this.board(state);
    const amber = this.contents(this.world, state, GRID_W, lag);
    this.boss(state);
    this.beams(state);
    this.hold(state.held, cursor, dt);
    this.pointer(state, pointer, cursor);
    for (let i = this.blastCount; i < this.fireballs.length; i++) this.fireballs[i].visible = false;
    this.world.finish();
    this.carried.finish();
    this.overlay.finish();
    this.post.setAmberDilation(state.held?.explosions.length ? 1 : amber ? 0.65 : 0);
    this.post.update(dt, state.tick * FIXED_DT);
    this.post.render(dt);
  }

  private view(dt: number) {
    const { offset, rotation, zoom } = this.rig.update(dt);
    const c = Math.cos(rotation), s = Math.sin(rotation);
    // The off-centre frustum rolls about its lower left unless the camera orbits the board centre.
    this.camera.position.set(center.x * (1 - c) + center.y * s + offset.x,
      center.y * (1 - c) - center.x * s - offset.y, 900);
    this.camera.rotation.z = rotation;
    this.camera.zoom = zoom;
    this.camera.updateProjectionMatrix();
  }

  private effect(e: VfxEvent, state: Frame) {
    if (!this.rich) return;
    // The slow fireball belongs to the simulation; a second world-space wave would survive capture.
    if (e.type === 'explosionStart' && e.slow) {
      this.vfx.setSeed(e.seed);
      this.vfx.emitScribeSparks(e.x, H - e.y, 18);
    } else this.vfx.handleEvent(e);
    if (e.type === 'sentinelDeath') this.vfx.emitCrystalBreak(e.x, H - e.y);
    if (e.type === 'win') this.vfx.emitVictoryBurst(center.x, H * 0.25, 64);
    if (e.type === 'bossHit' || e.type === 'bossPhase') this.flash = this.rig.reducedMotion ? 0.25 : 1;
    const power = FEEL[e.type]?.trauma ?? 0;
    if (!power) return;
    this.rig.addTrauma(power);
    if (power < 0.18) return;
    const p = 'x' in e ? e : 'rect' in e ? { x: e.rect.x + e.rect.w / 2, y: e.rect.y + e.rect.h / 2 }
      : e.type.startsWith('boss') ? BOSS_LEVEL6_ANCHOR : state.cursor;
    this.rig.kick({ x: center.x - p.x, y: center.y - p.y }, power * 8);
    this.rig.zoomPunch(power * 0.055);
    this.post.triggerChromaticPulse(power * 0.8);
  }

  private board(state: Frame) {
    const l = this.world, k = this.ink;
    if (!this.rich) {
      const pixel = W / this.resolution.x;
      l.stamp(k.paper, W / 2, H / 2, W, H, this.phase === 'greybox' ? C.greyboxCanvas : C.sanctuaryShadow);
      for (let x = 0; x <= GRID_W; x++) l.stamp(k.grid, x * CELL + pixel / 2, H / 2, pixel, H, x % 4 ? C.greyboxGrid : 0x464e5a);
      for (let y = 0; y <= GRID_H; y++) l.stamp(k.grid, W / 2, y * CELL + pixel / 2, W, pixel, y % 4 ? C.greyboxGrid : 0x464e5a);
    } else {
      const field = pixels({ cx: PLAY.cx0, cy: PLAY.cy0, cw: PLAY.cx1 - PLAY.cx0 + 1, ch: PLAY.cy1 - PLAY.cy0 + 1 });
      l.frame(k.lead, field, 6, C.cathedralObsidian);
      l.frame(k.etch, field, 1.7, C.agedVellum);
      for (let i = 0; i < 12; i++) for (const y of [25, H - 12.5]) {
        const x = (i + 0.5) * 100;
        l.stamp(k.trim, x, y, 9, 9, C.urushiBronze, QUARTER / 2);
        l.stamp(k.trim, x, y, 5, 5, C.agedVellum, QUARTER / 2);
        for (const d of [-1, 1]) l.stamp(k.etch, x + 25 * d, y, 31, 1, C.agedVellum);
      }
    }
    for (const seam of state.seams) {
      const r = pixels(seam.rect);
      if (seam.kind === 'scar') {
        if (this.rich) l.stamp(k.parchment, r.x + r.w / 2, r.y + r.h / 2, r.w, r.h, C.cathedralDaylight);
        l.frame(k.etch, r, 1.6, this.rich ? C.leadCameFrame : C.greyboxShard);
      } else if (!this.rich || seam.kind === 'pane') {
        l.frame(k.trim, r, 2, this.phase === 'greybox' ? C.greyboxWire : C.kintsugiGold);
      } else {
        const age = (state.tick - seam.frame) * FIXED_DT;
        const light = this.lights.shardLight;
        const heat = 8500 * Math.exp(-age * 5);
        if (age < 1 && heat > light.intensity) {
          toWorld(r.x + r.w / 2, r.y + r.h / 2, 62, light.position);
          light.intensity = heat;
        }
        const pulse = Math.max(0, Math.cos((age + seam.id) * Math.PI / 3)) ** 48;
        l.frame(k.trim, r, 5, C.urushiBronze);
        l.frame(k.gold, r, 5, WHITE, 1 + 0.45 * pulse + Math.exp(-age * 5));
      }
    }
  }

  private cells(l: Layer, g: GridState, cols: number) {
    const k = this.ink, grey = this.phase === 'greybox';
    this.taken.fill(0);
    for (let i = 0; i < g.mat.length; i++) {
      const m = g.mat[i], col = i % cols, row = Math.floor(i / cols);
      const x = (col + 0.5) * CELL, y = (row + 0.5) * CELL;
      if (g.flags[i] & CellFlag.Locked) {
        const angle = ((col + row) % 2 ? 1 : -1) * QUARTER / 2;
        l.stamp(k.cage, x, y, CELL * Math.SQRT2, 2, this.rich ? C.cathedralObsidian : C.greyboxSolid, angle);
        if (this.rich) l.stamp(k.cage, x, y - 1, CELL * Math.SQRT2, 0.7, C.agedVellum, angle);
      }
      if (m === Mat.Clear) {
        if (g.grain[i] && !grey && (col + row) % 2 === 0)
          this.arrow(l, x, y, (1 + g.grain[i]) * QUARTER, C.crystalClear, k.etch);
        continue;
      }
      if (this.taken[i]) continue;
      if (m === Mat.Crystal || m === Mat.CrystalDouble || m === Mat.Amber) {
        const r = paneAt(g, cols, i, this.taken);
        const cx = r.x + r.w / 2, cy = r.y + r.h / 2;
        if (m === Mat.Amber) {
          l.stamp(this.rich ? k.amber : k.block, cx, cy, r.w, r.h, grey ? C.greyboxAmber : this.rich ? WHITE : C.amberTime);
          l.frame(k.trim, r, 2.5, grey ? C.greyboxWire : C.amberHoneyGlow);
        } else {
          const lens = this.props.take(l, cx, cy, `lens:${r.w}:${r.h}`, () => createLensMesh({ width: r.w, height: r.h }));
          lens.setFocused(m === Mat.CrystalDouble);
          lens.update(this.time);
        }
        continue;
      }
      if (m === Mat.MirrorSlash || m === Mat.MirrorBack) {
        const prism = this.props.take(l, x, y, 'prism', () => createPrismMesh());
        prism.setOrientation(m);
        prism.update(this.time);
        continue;
      }
      if (!this.rich) {
        l.stamp(k.block, x, y, CELL - 1, CELL - 1, (grey ? draft : blocks)[m]);
        continue;
      }
      const brush = m === Mat.Flame ? k.flame : m === Mat.Lava ? k.lava : m === Mat.Ice ? k.frost
        : m === Mat.Obsidian ? k.obsidian : m === Mat.Emerald ? k.emerald : k.stone;
      const color = m === Mat.Emerald || m === Mat.Basalt ? blocks[m] : WHITE;
      const vitality = g.hp[i] / (m === Mat.Ice ? 30 : m === Mat.Flame ? 4 : 8);
      l.stamp(brush, x, y, CELL, CELL, color, g.grain[i] * QUARTER, g.hp[i] ? 0.55 + 0.45 * vitality : 1);
      for (const d of [-1, 1]) {
        if (col + d < 0 || col + d >= cols || g.mat[i + d] !== m)
          l.stamp(k.lead, x + d * CELL / 2, y, 2.6, CELL, C.cathedralObsidian);
        if (g.mat[i + d * cols] !== m)
          l.stamp(k.lead, x, y + d * CELL / 2, CELL, 2.6, C.cathedralObsidian);
      }
    }
  }

  private contents(l: Layer, data: Contents, cols: number, lag: number) {
    this.cells(l, data.grid, cols);
    const k = this.ink;
    let amber = false;
    for (const e of data.entities) {
      if (!e.alive) continue;
      if (e.kind === 'bomb' && e.inAmber) amber = true;
      this.entity(l, e);
    }
    for (const p of data.fluids) {
      const slow = at(data.grid, cols, p) === Mat.Amber;
      const t = slow ? 0 : lag;
      const x = p.x - p.vx * t, y = p.y - p.vy * t;
      const d = 2 * FLUID_RADIUS;
      if (this.rich) {
        const stretch = Math.min(6, Math.hypot(p.vx, p.vy) * 0.012);
        l.stamp(k.water, x, y, d + 2 + stretch, d + 1, WHITE, Math.atan2(p.vy, p.vx), slow ? 0.5 : 0.69);
        if (p.id % 3 === 0) l.stamp(k.dot, x - 1.7, y - 2, 2, 1.5, C.cobaltFoam);
      } else l.stamp(k.dot, x, y, d, d, this.phase === 'greybox' ? C.greyboxWater : C.cobaltShimmer);
    }
    for (const e of data.explosions) {
      const frozen = e.captured || at(data.grid, cols, e) === Mat.Amber;
      amber ||= frozen;
      const mesh = this.fireballs[this.blastCount++] ??= new THREE.Mesh(k.plane, createAmberExplosionMaterial());
      if (mesh.parent !== l) l.add(mesh);
      mesh.visible = true;
      mesh.renderOrder = 22;
      toWorld(e.x, e.y, 22, mesh.position);
      const progress = Math.min(1, e.age / e.duration);
      const radius = Math.max(22, e.radius / (0.34 + 0.58 * progress));
      const size = e.captured ? Math.min(radius, cols * CELL * 0.68, data.grid.mat.length / cols * CELL * 0.68) : radius;
      mesh.scale.set(2 * size / CELL, 2 * size / CELL, 1);
      const u = mesh.material.uniforms;
      syncVitreumMaterials([mesh.material], { time: e.captured ? e.age : this.time, phase: this.phase });
      u.uProgress.value = progress;
      u.uFrozen.value = Number(frozen);
      u.uIntensity.value = e.perfect ? 1.35 : e.flat ? 0.72 : 1;
      const light = this.lights.actionLight;
      const heat = 14500 * (1 - progress) * u.uIntensity.value;
      if (this.rich && heat > light.intensity) {
        // Captured fireballs inherit the shard's spring translation and rotation.
        mesh.getWorldPosition(light.position);
        light.position.z += 42;
        light.intensity = heat;
      }
    }
    return amber;
  }

  private entity(l: Layer, e: Entity) {
    const { x, y, w: width, h: height, kind } = e;
    const k = this.ink, grey = this.phase === 'greybox', t = e.clock * FIXED_DT;
    const key = `${kind}:${width}:${height}`;
    let prop: BasePropGroup;
    switch (e.kind) {
      case 'chalice': {
        const water = e.need === 'water' && e.bowl.y === y;
        const cup = this.props.take(l, x, water ? y + 28 : y, key + e.need,
          () => createChaliceMesh({ width, height: water ? 68 : height, mode: e.need }));
        const fill = THREE.MathUtils.clamp(e.fill / e.target, 0, 1);
        cup.setFill(fill);
        const light = this.lights.chaliceLight;
        const glow = 1050 + 8200 * fill;
        if (this.rich && glow > light.intensity) {
          cup.getWorldPosition(light.position);
          light.position.y += 22 * fill;
          light.position.z += 55;
          light.color.setHex(e.need === 'water' ? 0x428eff : 0xffca56);
          light.intensity = glow;
        }
        prop = cup;
        break;
      }
      case 'sentinel': {
        const eye = this.props.take(l, x, y, key, () => createSentinelMesh({ size: width }));
        const remaining = ((e.offset - e.clock) % e.period + e.period) % e.period;
        eye.setCharge(e.firing ? 1 : Math.max(0, 1 - remaining / 20));
        eye.setDirection(e.dir);
        prop = eye;
        break;
      }
      case 'spout': {
        const source = this.props.take(l, x, y, key, () => createFountainMesh({ size: 35 }));
        source.setDirection(e.dir);
        prop = source;
        break;
      }
      case 'bomb': {
        const bomb = this.props.take(l, x, y, key, () => createBombMesh({ radius: e.radius, mega: e.mega }));
        bomb.setDefused(e.defused);
        bomb.setFuseProgress(e.defused ? 0 : Math.min(0.95, e.clock / 65));
        bomb.rotation.z = -e.dir * QUARTER;
        prop = bomb;
        break;
      }
      case 'safe': case 'lock': {
        const vault = this.props.take(l, x, y, key, () => createVaultMesh({ width, height, isCrystalLock: kind === 'lock' }));
        vault.setCracked(1 - e.hp / 3);
        prop = vault;
        break;
      }
      case 'drain':
        l.stamp(k.metal, x, y, width, height * 0.5, C.cathedralObsidian);
        l.stamp(k.bezel, x, y, width, height * 0.5, C.greyboxSolid);
        for (let i = -2; i <= 2; i++) l.stamp(k.spoke, x + i * 10, y, 3, 22 - i * i, C.leadPewterBevel);
        return;
      case 'wheel': case 'oculus': case 'dispenser': {
        const wheel = e.kind === 'wheel', open = e.kind !== 'oculus' || e.active;
        const tint = grey ? C.greyboxShard : wheel ? C.cobaltShimmer : open ? C.kintsugiGlint : C.leadPewterBevel;
        const size = wheel ? width : 32;
        l.stamp(k.metal, x, y, size, size, C.cathedralObsidian);
        l.stamp(k.bezel, x, y, size, size, grey ? C.greyboxWire : C.agedVellum);
        const spin = wheel ? e.spin / e.target * Math.PI : t * 0.25;
        for (let i = 0; i < 6; i++) l.stamp(k.spoke, x, y, size * 0.84, 2, tint, spin + i * Math.PI / 6);
        l.stamp(k.jewel, x, y, size * 0.4, size * 0.4, tint);
        if (e.kind === 'dispenser') this.arrow(l, x, y + 17, QUARTER, tint);
        return;
      }
      default: return;
    }
    prop.update(t);
    if (this.phase === 'mechanics' && (kind === 'spout' || kind === 'sentinel')) {
      const a = e.dir * QUARTER;
      this.arrow(l, x + 32 * Math.cos(a), y + 32 * Math.sin(a), a, kind === 'spout' ? C.cobaltShimmer : C.rubyEmber);
    }
    if ('weak' in e && e.weak) l.frame(k.signal, e.weak, 2, grey ? C.greyboxWire : C.rubyEmber);
  }

  private boss(s: Frame) {
    if (!s.boss || s.winFrame >= 0) return;
    const { phase, crack, telegraph } = s.boss;
    const shield = s.entities.find(e => e.kind === 'bossShield');
    const target = s.entities.find(e => e.kind === (phase === 2 ? 'bossHeart' : 'bossCrown'));
    const staff = s.entities.find(e => e.kind === 'bossScepter');
    const boss = this.props.take(this.world, BOSS_LEVEL6_ANCHOR.x, BOSS_LEVEL6_ANCHOR.y, 'boss', createBossMesh);
    boss.setBossVisualState(phase, target?.hp ?? 0, shield?.hp ?? 0, this.flash, crack, this.time);
    if (this.rich) {
      this.regalia(phase);
      const light = this.lights.bossLight;
      (phase === 3 ? boss.parts.crown : boss.parts.heart).getWorldPosition(light.position);
      light.position.y += phase === 1 ? 90 : 18;
      light.position.z += 108;
      light.color.setHex(phase === 1 ? 0xff2146 : phase === 2 ? 0xffd16a : 0xff941c);
      light.intensity = (phase === 3 ? 35500 : 27500) * (1 + 0.6 * this.flash + 0.2 * telegraph);
    }
    const ruby = this.phase === 'greybox' ? C.greyboxWire : C.rubyEmber;
    if (phase === 1 && shield && 'weak' in shield && shield.weak) this.world.frame(this.ink.signal, shield.weak, 3, ruby);
    if (staff && telegraph) {
      const d = 62 - 39 * telegraph;
      this.world.stamp(this.ink.halo, staff.x, staff.y, d, d, ruby, 0, 1 + telegraph);
    }
  }

  private regalia(phase: number) {
    const l = this.world, k = this.ink;
    const x = BOSS_LEVEL6_ANCHOR.x + 10 + this.flash * 6.5;
    const y = BOSS_LEVEL6_ANCHOR.y - 135 - 4 * Math.sin(this.time * 1.45);
    const gem = phase === 1 ? C.rubyEmber : phase === 2 ? C.crystalClear : C.amberHoneyGlow;
    l.stamp(k.halo, x, y, 76, 92, C.urushiBronze);
    l.stamp(k.signal, x, y, 59, 59, C.kintsugiGold, QUARTER / 2);
    l.stamp(k.signal, x, y, 53, 53, C.cathedralObsidian, QUARTER / 2);
    for (const d of [-1, 1]) {
      l.stamp(k.signal, x + d * 15, y, 23, 4, gem, -d * 0.34, 1.8);
      l.stamp(k.signal, x + d * 11, y + 17, 26, 2, C.agedVellum, -d * 0.87);
      l.stamp(k.signal, x + d * 42, y + 79, 121, 3, C.kintsugiGold, -d * 0.75);
      l.stamp(k.signal, x + d * 57, y + 225, 268, 3, C.urushiBronze, QUARTER - d * 0.17);
      l.stamp(k.signal, x + d * 47, y + 225, 268, 1.5, C.agedVellum, QUARTER - d * 0.17);
      for (let j = 0; j < 6; j++)
        l.stamp(k.signal, x + d * (38 + j * 8), y + 114 + j * 46, 8, 8, C.kintsugiGold, QUARTER / 2);
    }
    l.stamp(k.signal, x, y - 16, 11, 11, C.kintsugiGlint, QUARTER / 2);
    l.stamp(k.signal, x, y + 122, 23, 23, C.kintsugiGold, QUARTER / 2);
    l.stamp(k.signal, x, y + 122, 16, 16, gem, QUARTER / 2);
  }

  private beams(s: Frame) {
    for (const { kind, a, b, intensity, end } of s.beams) {
      if (this.rich && (kind === 'gold' || kind === 'focus') && (end === 'cell' || end === 'entity')) {
        const light = this.lights.actionLight;
        const heat = (kind === 'gold' ? 7200 : 3800) * intensity;
        if (heat > light.intensity) {
          toWorld(b.x, b.y, 55, light.position);
          light.intensity = heat;
        }
      }
      const dx = b.x - a.x, dy = b.y - a.y, angle = Math.atan2(dy, dx);
      const length = Math.hypot(dx, dy), w = beamWidth[kind], grey = this.phase === 'greybox';
      const color = grey ? C.greyboxWire : beamColors[kind];
      this.world.stamp(this.rich ? this.ink.rays[kind] : this.ink.signal, a.x + dx / 2, a.y + dy / 2,
        length, grey ? 2 : this.rich ? w * 3 : w, this.rich ? WHITE : color, angle, intensity);
      if (this.phase === 'mechanics' && length > 60)
        this.arrow(this.world, a.x + dx * 0.65, a.y + dy * 0.65, angle, C.crystalClear);
    }
  }

  private hold(h: ShardState | null, cursor: Vec2, dt: number) {
    this.pivot.visible = !!h;
    if (!h) { this.shardId = -1; return; }
    const w = h.cw * CELL, height = h.ch * CELL;
    const fresh = this.shardId !== h.id;
    if (fresh) {
      this.shardId = h.id;
      this.rotation = 0;
      this.angle.snap(0);
      const r = pixels(h.origin);
      this.lift.snap({ x: r.x + r.w / 2, y: r.y + r.h / 2 });
    }
    // Simulation has already rotated the payload. Undo that step visually, then spring back to zero.
    const turns = (h.rot - this.rotation + 4) % 4;
    if (turns) this.angle.value += (h.rotDir < 0 ? turns - 4 : turns) * QUARTER;
    this.rotation = h.rot;
    if (!this.rich || this.rig.reducedMotion) { this.angle.snap(0); this.lift.snap(cursor); }
    const p = this.lift.update(dt, cursor), a = this.angle.update(dt, 0);
    toWorld(p.x, p.y, 36, this.pivot.position);
    this.pivot.rotation.z = a;
    this.carried.position.set(-w / 2, height / 2 - H, 0);
    if (this.rich) {
      const dx = 8 + THREE.MathUtils.clamp((p.x - cursor.x) * 0.15, -5, 5);
      this.world.stamp(this.ink.shade, p.x + dx, p.y + 12, w + 30, height + 30, WHITE, -a);
      const light = this.lights.shardLight;
      toWorld(p.x, p.y, 95, light.position);
      light.intensity = 7900;
      this.carried.stamp(this.ink.shard, w / 2, height / 2, w, height);
    } else this.carried.stamp(this.ink.parchment, w / 2, height / 2, w, height, C.greyboxSolid);
    this.contents(this.carried, h, h.cw, 0);
    const r = { x: 0, y: 0, w, h: height };
    this.carried.frame(this.ink.outline, r, this.rich ? 8 : 3, C.leadCameFrame);
    if (this.rich) {
      this.carried.frame(this.ink.crystalRim, r, 6);
      this.carried.frame(this.ink.glint, r, 1.2, C.crystalClear, 1.1);
    } else this.carried.frame(this.ink.edge, r, 1.5, C.crystalClear);
  }

  private arrow(l: Layer, x: number, y: number, a: number, color: number, brush = this.ink.signal) {
    for (const d of [-1, 1]) {
      const theta = a + d * 0.65;
      l.stamp(brush, x - 4 * Math.cos(theta), y - 4 * Math.sin(theta), 10, 2.4, color, theta);
    }
  }

  private pointer(s: Frame, pointer: PointerOverlayState, cursor: Vec2) {
    const k = this.ink, l = this.overlay, grey = this.phase === 'greybox', h = s.held;
    const denied = pointer?.denied;
    const rect = denied ? { ...denied.rect, x: denied.rect.x + denied.shakeX }
      : s.previewRect ?? pointer?.weldPreview ?? pointer?.dragPreview ??
        (h ? pixels({ ...h.snap, cw: h.cw, ch: h.ch }) : s.cut && pixels(s.cut.rect));
    const valid = !denied && (s.previewRect?.valid ?? pointer?.weldPreview?.valid ?? pointer?.dragPreview?.valid ??
      h?.canPlace ?? s.cut?.valid ?? true);
    const color = valid ? grey ? C.greyboxWire : C.kintsugiGlint : 0xff4052;
    if (rect) {
      l.stamp(k.veil, rect.x + rect.w / 2, rect.y + rect.h / 2, rect.w, rect.h, color);
      l.frame(k.outline, rect, 4, C.cathedralObsidian);
      l.frame(k.edge, rect, 2, color);
      for (const x of [rect.x, rect.x + rect.w]) for (const y of [rect.y, rect.y + rect.h])
        l.stamp(k.facet, x, y, 7, 7, color, QUARTER / 2);
      if (!valid) for (const i of pointer?.weldPreview?.invalidCells ?? h?.invalidCells ?? s.cut?.invalidCells ?? []) {
        const x = h ? rect.x + (i % h.cw) * CELL : (i % GRID_W) * CELL;
        const y = h ? rect.y + Math.floor(i / h.cw) * CELL : Math.floor(i / GRID_W) * CELL;
        for (const d of [-1, 1]) l.stamp(k.edge, x + CELL / 2, y + CELL / 2, 14, 2, color, d * QUARTER / 2);
      }
    }
    const { x, y } = cursor;
    if (s.cut && this.rich && !this.rig.reducedMotion) {
      if (this.scribe && Math.hypot(x - this.scribe.x, y - this.scribe.y) > 3) {
        this.vfx.setSeed(s.seed ^ s.tick);
        this.vfx.emitScribeSparks(x, H - y, 3);
      }
      this.scribe = { x, y };
    } else this.scribe = null;
    if (s.winFrame >= 0) return;
    l.stamp(k.outline, x, y, 12, 12, C.cathedralObsidian, QUARTER / 2);
    l.stamp(k.edge, x, y, 9, 9, color, QUARTER / 2);
    l.stamp(k.facet, x, y, 6, 6, C.abyssalCobalt, QUARTER / 2);
    l.stamp(k.glint, x, y, 3, 3, WHITE, QUARTER / 2);
    if (grey) return;
    const a = -0.98, dx = Math.cos(a), dy = Math.sin(a);
    l.stamp(k.outline, x + dx * 19, y + dy * 19, 25, 8, C.cathedralObsidian, a);
    l.stamp(k.edge, x + dx * 19, y + dy * 19, 23, 5, color, a);
    l.stamp(k.facet, x + dx * 20, y + dy * 20, 13, 3, C.urushiBronze, a);
    l.stamp(k.glint, x + dx * 10, y + dy * 10, 2, 9, C.crystalClear, a);
  }

  dispose() {
    this.gl.domElement.style.cursor = this.oldCursor;
    this.post.dispose();
    this.vfx.dispose();
    this.props.dispose();
    for (const blast of this.fireballs) blast.material.dispose();
    for (const layer of [this.world, this.carried, this.overlay]) layer.dispose();
    this.ink.dispose();
    this.textures.dispose();
    this.scene.clear();
    this.gl.dispose();
  }
}
