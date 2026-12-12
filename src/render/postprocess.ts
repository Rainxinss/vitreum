import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { SMAAPass } from 'three/examples/jsm/postprocessing/SMAAPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { PALETTE, type VisualPhase, getVisualPhase } from './palette.ts';

/**
 * VITREUM Post-Processing Pipeline (Three.js 0.187)
 * Venetian Stained Glass x Kintsugi Gold selective bloom, warm cathedral framing,
 * amber time-dilation aura, and shockwave radial dispersion.
 *
 * Pass chain (all HDR/linear before OutputPass):
 *   RenderPass -> SMAAPass -> UnrealBloomPass -> VitreumCathedralGradePass -> OutputPass
 */

export interface PostProcessPhaseProfile {
  readonly phase: VisualPhase;
  readonly smaaEnabled: boolean;
  readonly bloomEnabled: boolean;
  readonly bloomThreshold: number;
  readonly bloomStrength: number;
  readonly bloomRadius: number;
  readonly vignetteStrength: number;
  readonly vignetteSoftness: number;
  readonly grainAmount: number;
  readonly glassWarmth: number;
  readonly amberAuraScale: number;
  readonly chromaticPulseScale: number;
}

export const POST_PROCESS_PROFILES: Readonly<Record<VisualPhase, PostProcessPhaseProfile>> = {
  greybox: {
    phase: 'greybox',
    smaaEnabled: false,
    bloomEnabled: false,
    bloomThreshold: 1.0,
    bloomStrength: 0.0,
    bloomRadius: 0.0,
    vignetteStrength: 0.0,
    vignetteSoftness: 0.5,
    grainAmount: 0.0,
    glassWarmth: 0.0,
    amberAuraScale: 0.0,
    chromaticPulseScale: 0.0,
  },
  mechanics: {
    phase: 'mechanics',
    smaaEnabled: true,
    bloomEnabled: true,
    bloomThreshold: 0.88,
    bloomStrength: 0.15,
    bloomRadius: 0.25,
    vignetteStrength: 0.0,
    vignetteSoftness: 0.55,
    grainAmount: 0.0,
    glassWarmth: 0.0,
    amberAuraScale: 0.35,
    chromaticPulseScale: 0.35,
  },
  shaders: {
    phase: 'shaders',
    smaaEnabled: true,
    bloomEnabled: true,
    bloomThreshold: 0.78,
    bloomStrength: 0.42,
    bloomRadius: 0.55,
    vignetteStrength: 0.34,
    vignetteSoftness: 0.62,
    grainAmount: 0.018,
    glassWarmth: 0.22,
    amberAuraScale: 0.75,
    chromaticPulseScale: 0.7,
  },
  final: {
    phase: 'final',
    smaaEnabled: true,
    bloomEnabled: true,
    bloomThreshold: 0.74,
    bloomStrength: 0.48,
    bloomRadius: 0.6,
    vignetteStrength: 0.42,
    vignetteSoftness: 0.66,
    grainAmount: 0.024,
    glassWarmth: 0.3,
    amberAuraScale: 1.0,
    chromaticPulseScale: 1.0,
  },
};

export interface PostProcessOptions {
  initialPhase?: VisualPhase;
  pixelRatio?: number;
  reducedMotion?: boolean;
}

interface CathedralGradeUniforms {
  tDiffuse: THREE.IUniform<THREE.Texture | null>;
  uResolution: THREE.IUniform<THREE.Vector2>;
  uTime: THREE.IUniform<number>;
  uVignetteStrength: THREE.IUniform<number>;
  uVignetteSoftness: THREE.IUniform<number>;
  uVignetteColor: THREE.IUniform<THREE.Color>;
  uGrainAmount: THREE.IUniform<number>;
  uGlassWarmth: THREE.IUniform<number>;
  uWarmTint: THREE.IUniform<THREE.Color>;
  uAmberDilation: THREE.IUniform<number>;
  uAmberInnerColor: THREE.IUniform<THREE.Color>;
  uAmberOuterColor: THREE.IUniform<THREE.Color>;
  uChromaticPulse: THREE.IUniform<number>;
  uReducedMotion: THREE.IUniform<number>;
}

const CATHEDRAL_GRADE_VERTEX_SHADER = /* glsl */ `
  varying vec2 vUv;

  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const CATHEDRAL_GRADE_FRAGMENT_SHADER = /* glsl */ `
  uniform sampler2D tDiffuse;
  uniform vec2 uResolution;
  uniform float uTime;
  uniform float uVignetteStrength;
  uniform float uVignetteSoftness;
  uniform vec3 uVignetteColor;
  uniform float uGrainAmount;
  uniform float uGlassWarmth;
  uniform vec3 uWarmTint;
  uniform float uAmberDilation;
  uniform vec3 uAmberInnerColor;
  uniform vec3 uAmberOuterColor;
  uniform float uChromaticPulse;
  uniform float uReducedMotion;

  varying vec2 vUv;

  float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  void main() {
    vec2 centered = vUv - 0.5;
    float aspect = uResolution.x / max(uResolution.y, 1.0);
    vec2 aspectOffset = vec2(centered.x * min(aspect, 1.85) / 1.35, centered.y);
    float radialDist = length(centered * 2.0);
    float aspectDist = length(aspectOffset * 2.0);
    float edgeMask = smoothstep(0.32, 1.28, radialDist);
    vec2 radialDir = radialDist > 0.0001 ? normalize(centered) : vec2(0.0);

    float motionScale = mix(1.0, 0.22, uReducedMotion);

    // 1. Radial chromatic dispersion (shockwave pulse + subtle amber peripheral prism)
    float pulseShift = uChromaticPulse * 0.0115 * motionScale * (0.28 + 0.72 * edgeMask);
    float amberShift = uAmberDilation * 0.0042 * motionScale * edgeMask * edgeMask;
    float totalShift = pulseShift + amberShift;

    vec4 baseSample = texture2D(tDiffuse, vUv);
    vec3 color = baseSample.rgb;

    if (totalShift > 0.00012) {
      vec2 delta = radialDir * totalShift;
      vec2 uvR = clamp(vUv + delta, vec2(0.001), vec2(0.999));
      vec2 uvB = clamp(vUv - delta * 1.15, vec2(0.001), vec2(0.999));
      float r = texture2D(tDiffuse, uvR).r;
      float b = texture2D(tDiffuse, uvB).b;
      color = vec3(r, color.g, b);
    }

    // 2. Amber time-dilation golden-honey edge aura
    if (uAmberDilation > 0.001) {
      float shimmerWave = 1.0 + (1.0 - uReducedMotion) * 0.08 * sin(uTime * 2.4 - radialDist * 3.2);
      float rimBand = pow(smoothstep(0.42, 1.36, radialDist), 1.65) * shimmerWave;
      float outerCorner = pow(smoothstep(0.74, 1.44, radialDist), 2.0);

      vec3 honeyAura = mix(uAmberInnerColor, uAmberOuterColor, outerCorner);
      // Warm suspended-time tint while preserving crisp center readability
      vec3 warmSuspended = color * vec3(1.06, 0.985, 0.85);
      color = mix(color, warmSuspended, uAmberDilation * (0.14 + 0.24 * edgeMask));
      // Additive golden-honey peripheral glow along the cathedral frame
      color += honeyAura * (rimBand * 0.24 * uAmberDilation);
    }

    // 3. Venetian Murano glass warmth (sunlit parchment highlight lift + deep obsidian shadows)
    if (uGlassWarmth > 0.001) {
      float lum = dot(color, vec3(0.2126, 0.7152, 0.0722));
      float highlightMask = smoothstep(0.22, 1.05, lum);
      vec3 sunlit = color * mix(vec3(1.0), uWarmTint * 1.12, highlightMask * 0.34);
      // Preserve rich shadow separation without synthetic neon lift
      vec3 shadowTint = mix(vec3(0.97, 0.98, 1.02), vec3(1.0), smoothstep(0.02, 0.3, lum));
      color = mix(color, sunlit * shadowTint, uGlassWarmth);
    }

    // 4. Warm cathedral vignette
    if (uVignetteStrength > 0.001) {
      float outerRadius = mix(1.48, 1.08, uVignetteSoftness);
      float innerRadius = mix(0.52, 0.28, uVignetteSoftness);
      float vigMask = 1.0 - smoothstep(outerRadius, innerRadius, aspectDist);
      float vigMix = clamp(vigMask * uVignetteStrength, 0.0, 0.85);
      color = mix(color, uVignetteColor * (0.28 + 0.72 * color), vigMix);
    }

    // 5. Micro film / Venetian hand-blown glass grain (luminance-masked, static in reducedMotion)
    if (uGrainAmount > 0.0001) {
      float grainTime = mix(fract(uTime * 17.31) * 128.0, 0.0, uReducedMotion);
      float n = hash12(gl_FragCoord.xy + grainTime) - 0.5;
      float lum = dot(color, vec3(0.2126, 0.7152, 0.0722));
      float midtoneMask = smoothstep(0.02, 0.18, lum) * (1.0 - smoothstep(0.85, 1.35, lum));
      float grainStrength = uGrainAmount * mix(1.0, 0.45, uReducedMotion);
      color += vec3(n * grainStrength * (0.45 + 0.55 * midtoneMask));
    }

    gl_FragColor = vec4(max(color, vec3(0.0)), baseSample.a);
  }
`;

function createCathedralGradeShader(): {
  name: string;
  uniforms: CathedralGradeUniforms;
  vertexShader: string;
  fragmentShader: string;
} {
  const vignetteColor = PALETTE.cathedralObsidian.clone().lerp(PALETTE.urushiBronze, 0.22);

  return {
    name: 'VitreumCathedralGradeShader',
    uniforms: {
      tDiffuse: { value: null },
      uResolution: { value: new THREE.Vector2(1, 1) },
      uTime: { value: 0 },
      uVignetteStrength: { value: 0 },
      uVignetteSoftness: { value: 0.6 },
      uVignetteColor: { value: vignetteColor },
      uGrainAmount: { value: 0 },
      uGlassWarmth: { value: 0 },
      uWarmTint: { value: PALETTE.cathedralDaylight.clone() },
      uAmberDilation: { value: 0 },
      uAmberInnerColor: { value: PALETTE.amberHoneyGlow.clone() },
      uAmberOuterColor: { value: PALETTE.amberTime.clone() },
      uChromaticPulse: { value: 0 },
      uReducedMotion: { value: 0 },
    },
    vertexShader: CATHEDRAL_GRADE_VERTEX_SHADER,
    fragmentShader: CATHEDRAL_GRADE_FRAGMENT_SHADER,
  };
}

function detectSystemReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.max(0, Math.min(1, value));
}

export class PostProcessPipeline {
  public readonly composer: EffectComposer;
  public readonly renderPass: RenderPass;
  public readonly smaaPass: SMAAPass;
  public readonly bloomPass: UnrealBloomPass;
  public readonly gradePass: ShaderPass;
  public readonly outputPass: OutputPass;

  private readonly gradeUniforms: CathedralGradeUniforms;
  private width: number;
  private height: number;
  private pixelRatio: number;
  private phase: VisualPhase;
  private profile: PostProcessPhaseProfile;
  private reducedMotion: boolean;

  private amberTarget = 0;
  private amberCurrent = 0;
  private chromaticPulse = 0;
  private disposed = false;

  constructor(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.Camera,
    width: number,
    height: number,
    options: PostProcessOptions = {},
  ) {
    this.width = Math.max(1, Math.floor(width));
    this.height = Math.max(1, Math.floor(height));
    this.pixelRatio = Math.max(0.5, options.pixelRatio ?? renderer.getPixelRatio() ?? 1);
    this.reducedMotion = options.reducedMotion ?? detectSystemReducedMotion();
    this.phase = options.initialPhase ?? getVisualPhase();
    this.profile = POST_PROCESS_PROFILES[this.phase];

    this.composer = new EffectComposer(renderer);
    this.composer.setPixelRatio(this.pixelRatio);

    this.renderPass = new RenderPass(scene, camera);
    this.smaaPass = new SMAAPass();
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(this.width * this.pixelRatio, this.height * this.pixelRatio),
      this.profile.bloomStrength,
      this.profile.bloomRadius,
      this.profile.bloomThreshold,
    );

    const gradeShader = createCathedralGradeShader();
    this.gradePass = new ShaderPass(gradeShader);
    this.gradeUniforms = this.gradePass.uniforms as unknown as CathedralGradeUniforms;

    this.outputPass = new OutputPass();

    this.composer.addPass(this.renderPass);
    this.composer.addPass(this.smaaPass);
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(this.gradePass);
    this.composer.addPass(this.outputPass);

    this.applyPhaseProfile();
    this.resize(this.width, this.height, this.pixelRatio);
  }

  public setVisualPhase(phase: VisualPhase): void {
    this.phase = phase;
    this.profile = POST_PROCESS_PROFILES[phase];
    this.applyPhaseProfile();
  }

  public getVisualPhase(): VisualPhase {
    return this.phase;
  }

  public getProfile(): PostProcessPhaseProfile {
    return this.profile;
  }

  public setAmberDilation(amount: number, immediate = false): void {
    const clamped = clamp01(amount);
    this.amberTarget = clamped;
    if (immediate) {
      this.amberCurrent = clamped;
      this.syncDynamicUniforms();
    }
  }

  public getAmberDilation(): number {
    return this.amberCurrent;
  }

  public triggerChromaticPulse(amount = 0.65): void {
    const clamped = clamp01(amount);
    if (clamped <= 0) {
      return;
    }
    const maxAllowed = this.reducedMotion ? 0.35 : 1.0;
    this.chromaticPulse = Math.min(maxAllowed, Math.max(this.chromaticPulse, clamped * maxAllowed));
    this.syncDynamicUniforms();
  }

  public setReducedMotion(enabled: boolean): void {
    this.reducedMotion = Boolean(enabled);
    if (this.reducedMotion) {
      this.chromaticPulse = Math.min(this.chromaticPulse, 0.35);
    }
    this.gradeUniforms.uReducedMotion.value = this.reducedMotion ? 1.0 : 0.0;
    this.syncDynamicUniforms();
  }

  public isReducedMotion(): boolean {
    return this.reducedMotion;
  }

  public setCamera(camera: THREE.Camera): void {
    this.renderPass.camera = camera;
  }

  public setScene(scene: THREE.Scene): void {
    this.renderPass.scene = scene;
  }

  public resize(width: number, height: number, pixelRatio?: number): void {
    if (this.disposed) {
      return;
    }
    const safeW = Math.max(1, Math.floor(width));
    const safeH = Math.max(1, Math.floor(height));
    const safePR = pixelRatio !== undefined ? Math.max(0.5, pixelRatio) : this.pixelRatio;

    const pixelRatioChanged = safePR !== this.pixelRatio;
    this.width = safeW;
    this.height = safeH;
    this.pixelRatio = safePR;

    if (pixelRatioChanged) {
      this.composer.setPixelRatio(this.pixelRatio);
    }
    this.composer.setSize(this.width, this.height);

    const effectiveW = Math.max(1, Math.round(this.width * this.pixelRatio));
    const effectiveH = Math.max(1, Math.round(this.height * this.pixelRatio));
    this.gradeUniforms.uResolution.value.set(effectiveW, effectiveH);
  }

  public update(dt: number, time: number): void {
    if (this.disposed) {
      return;
    }
    const safeDt = Number.isFinite(dt) ? Math.min(Math.max(dt, 0), 0.1) : 0;
    const safeTime = Number.isFinite(time) ? time : 0;

    // Smoothly approach amber time-dilation target (faster release than entry feels snappy)
    const amberDiff = this.amberTarget - this.amberCurrent;
    if (Math.abs(amberDiff) > 1e-4) {
      const rate = amberDiff > 0 ? 9.0 : 12.0;
      const alpha = 1 - Math.exp(-safeDt * rate);
      this.amberCurrent += amberDiff * alpha;
      if (Math.abs(this.amberTarget - this.amberCurrent) <= 1e-4) {
        this.amberCurrent = this.amberTarget;
      }
    } else {
      this.amberCurrent = this.amberTarget;
    }

    // Brief exponential decay for shockwave / shatter chromatic pulse
    if (this.chromaticPulse > 1e-4) {
      const decayRate = this.reducedMotion ? 14.0 : 9.5;
      this.chromaticPulse *= Math.exp(-safeDt * decayRate);
      if (this.chromaticPulse <= 1e-4) {
        this.chromaticPulse = 0;
      }
    } else {
      this.chromaticPulse = 0;
    }

    this.gradeUniforms.uTime.value = safeTime;
    this.syncDynamicUniforms();
  }

  public render(deltaTime?: number): void {
    if (this.disposed) {
      return;
    }
    this.composer.render(deltaTime);
  }

  public dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.renderPass.dispose();
    this.smaaPass.dispose();
    this.bloomPass.dispose();
    this.gradePass.dispose();
    this.outputPass.dispose();
    this.composer.dispose();
  }

  private applyPhaseProfile(): void {
    const p = this.profile;

    this.smaaPass.enabled = p.smaaEnabled;
    this.bloomPass.enabled = p.bloomEnabled && p.bloomStrength > 0;
    this.bloomPass.threshold = p.bloomThreshold;
    this.bloomPass.strength = p.bloomStrength;
    this.bloomPass.radius = p.bloomRadius;

    this.gradeUniforms.uVignetteStrength.value = p.vignetteStrength;
    this.gradeUniforms.uVignetteSoftness.value = p.vignetteSoftness;
    this.gradeUniforms.uGrainAmount.value = p.grainAmount;
    this.gradeUniforms.uGlassWarmth.value = p.glassWarmth;
    this.gradeUniforms.uReducedMotion.value = this.reducedMotion ? 1.0 : 0.0;

    this.syncDynamicUniforms();
  }

  private syncDynamicUniforms(): void {
    const p = this.profile;
    const effectiveAmber = this.amberCurrent * p.amberAuraScale;
    const effectivePulse = this.chromaticPulse * p.chromaticPulseScale;

    this.gradeUniforms.uAmberDilation.value = effectiveAmber;
    this.gradeUniforms.uChromaticPulse.value = effectivePulse;

    if (p.bloomEnabled && p.bloomStrength > 0) {
      const amberBloomBoost = effectiveAmber * (this.reducedMotion ? 0.03 : 0.07);
      this.bloomPass.strength = p.bloomStrength + amberBloomBoost;
    } else {
      this.bloomPass.strength = 0;
    }

    const gradeActive =
      this.phase !== 'greybox' &&
      (p.vignetteStrength > 1e-4 ||
        p.grainAmount > 1e-4 ||
        p.glassWarmth > 1e-4 ||
        effectiveAmber > 1e-4 ||
        effectivePulse > 1e-4);

    this.gradePass.enabled = gradeActive;
  }
}
