import { installGlobalErrorBoundary, loadSettings, recordWin, saveSettings, type RecoveryAction } from './app/storage.ts';
import { SoundEngine } from './audio/soundEngine.ts';
import { InputController } from './input/inputController.ts';
import { SceneRenderer, type PointerOverlayState } from './render/sceneRenderer.ts';
import { VitreumEngine, type EngineOptions } from './sim/engine.ts';
import { getLevelById } from './sim/levels.ts';
import {
  AMBER_TIME_SCALE, FIXED_DT, WORLD_H, WORLD_W,
  type AudioEvent, type VfxEvent, type VitreumAPI,
} from './sim/types.ts';
import { HudBridge } from './ui/hudBridge.ts';
import type { Lang } from './ui/i18n.ts';

let recover: (action: RecoveryAction) => void = () => location.reload();
const removeBoundary = installGlobalErrorBoundary(action => recover(action));

function start(canvas: HTMLCanvasElement) {
  const settings = loadSettings();
  const engine = new VitreumEngine(1);
  const renderer = new SceneRenderer(canvas, { initialPhase: 'final', reducedMotion: settings.reducedMotion });
  renderer.setShakeScale(settings.shakeScale);

  // SoundEngine owns gesture unlock and suspends its AudioContext on visibilitychange.
  const sound = new SoundEngine();
  let captureMode = false;
  let frameId: number | null = null;
  let lastTime = 0;
  let accumulator = 0;
  const pendingVfx: VfxEvent[] = [];

  const hud = new HudBridge({
    sound, settings,
    onPlay: loadLevel,
    onSelectLevel: loadLevel,
    onNextLevel: loadLevel,
    onUndo: () => engine.queueCommand({ frame: engine.state.tick, type: 'undo' }),
    onReset: () => loadLevel(engine.state.levelId, { seed: engine.state.seed }),
    onTogglePause: syncClock,
    onToggleMute: () => saveSettings(hud.settings),
    onSettingsChange(next) {
      renderer.setReducedMotion(next.reducedMotion);
      renderer.setShakeScale(next.shakeScale);
      saveSettings(next);
    },
  });
  const input = new InputController(canvas, engine, {
    isPaused: () => hud.paused || document.hidden || !!document.getElementById('vitreum-recovery'),
    togglePause: () => hud.togglePause(),
    toggleMute: () => hud.toggleMute(),
    loadLevel,
    getShakeScale: () => {
      const { reducedMotion, shakeScale } = hud.settings;
      return reducedMotion ? 0 : shakeScale;
    },
  });

  function resetPresentation() {
    const level = getLevelById(engine.state.levelId);
    hud.setLevel(level.id === 7 ? { ...level, titleEn: 'The Workshop', titleTr: 'Atölye' } : level);
    pendingVfx.length = 0;
    renderer.clearTransient();
    sound.clearRecordedAudioEvents();
    sound.setAmberDilation(1);
  }

  function loadLevel(id: number, options: EngineOptions = {}) {
    engine.loadLevel(getLevelById(id), options);
    resetPresentation();
    draw(0, 1);
    syncClock();
  }

  // SimState and the capture log use semitones; SoundEngine expects frequency ratios.
  function toVoice(event: AudioEvent): AudioEvent {
    return event.type === 'loops' ? event : { ...event, pitch: 2 ** (event.pitch / 12) };
  }

  function step() {
    const before = engine.state;
    const wasWon = before.status === 'won';
    const state = engine.step();
    if (state !== before) resetPresentation(); // Queued reset or level change.
    else if (state.vfx.some(e => e.type === 'reset' || e.type === 'undo')) {
      pendingVfx.length = 0;
      renderer.clearTransient();
    }
    pendingVfx.push(...state.vfx);
    for (const event of state.audio) {
      // Slow cues start immediately; the six-tick loop mix tracks the remaining amber.
      if (event.type !== 'loops' && event.slow) sound.setAmberDilation(AMBER_TIME_SCALE);
      sound.onAudio(toVoice(event));
    }
    // The win cue precedes the card by 60 ticks. Stars are final only at 'won'.
    if (!captureMode && !wasWon && state.status === 'won') {
      recordWin(state.levelId, state.cutsUsed, engine.stars);
    }
  }

  function draw(dt: number, alpha: number) {
    const state = engine.getState();
    const pointer: PointerOverlayState = input.getPointerVisualState();
    // A display frame may span several ticks, or none on a high-refresh display.
    renderer.syncAndRender({ ...state, vfx: pendingVfx }, pointer, dt, alpha);
    pendingVfx.length = 0;
    hud.update(state);
  }

  function schedule() {
    if (frameId === null && !captureMode && !document.hidden && !hud.paused) {
      frameId = requestAnimationFrame(frame);
    }
  }

  function syncClock() {
    if (frameId !== null) cancelAnimationFrame(frameId);
    frameId = null;
    accumulator = 0;
    lastTime = performance.now();
    schedule();
  }

  function frame(now: number) {
    frameId = null;
    if (captureMode || document.hidden || hud.paused || document.getElementById('vitreum-recovery')) return;
    const elapsed = Math.max(0, (now - lastTime) / 1000);
    lastTime = now;
    const dt = Math.min(elapsed, 0.1);
    accumulator += dt;
    for (let i = 0; i < 5 && accumulator >= FIXED_DT; i++) {
      accumulator -= FIXED_DT;
      step();
    }
    if (accumulator >= FIXED_DT) accumulator %= FIXED_DT;
    draw(dt, accumulator / FIXED_DT);
    schedule();
  }

  function stepFrame(count = 1) {
    if (!Number.isSafeInteger(count) || count < 0) throw new RangeError('Expected a non-negative frame count');
    if (count === 0) return engine.state.tick;
    for (let i = 0; i < count; i++) {
      step();
    }
    draw(FIXED_DT * count, 1);
    return engine.state.tick;
  }

  function resize(width: number, height: number) {
    if (!(width > 0 && height > 0 && Number.isFinite(width) && Number.isFinite(height))) return;
    renderer.resize(width, height, captureMode ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    draw(0, 1);
  }

  function fitCanvas() {
    if (captureMode) return resize(1920, 1080);
    const scale = Math.min(canvas.clientWidth / WORLD_W, canvas.clientHeight / WORLD_H);
    resize(Math.round(WORLD_W * scale), Math.round(WORLD_H * scale));
  }

  function setHudHidden(hidden: boolean) {
    hud.setCaptureHudHidden(hidden);
  }

  function setCaptureMode(enabled: boolean) {
    if (captureMode === enabled) return;
    captureMode = enabled;
    input.setCaptureMode(enabled);
    sound.setCaptureMode(enabled);
    if (enabled) engine.recordedAudioEvents.length = 0;
    setHudHidden(enabled);
    fitCanvas();
    syncClock();
  }

  recover = action => {
    setCaptureMode(false);
    setHudHidden(false);
    loadLevel(engine.state.levelId, { seed: engine.state.seed });
    if (action === 'menu') hud.showTitle();
  };
  document.addEventListener('visibilitychange', syncClock);
  window.addEventListener('resize', fitCanvas);
  window.addEventListener('pagehide', event => {
    if (event.persisted) return;
    if (frameId !== null) cancelAnimationFrame(frameId);
    document.removeEventListener('visibilitychange', syncClock);
    window.removeEventListener('resize', fitCanvas);
    input.dispose();
    hud.dispose();
    sound.dispose();
    renderer.dispose();
    removeBoundary();
  });

  fitCanvas();
  syncClock();

  const api = {
    version: '1.0.0',
    async setCaptureMode(enabled) { setCaptureMode(enabled); },
    async setVisualPhase(phase) {
      renderer.setVisualPhase(phase);
      sound.setVisualPhase(renderer.getVisualPhase());
      draw(0, 1);
    },
    getVisualPhase: () => renderer.getVisualPhase(),
    setHudVisible: visible => setHudHidden(!visible),
    async loadLevel(id: number, options?: EngineOptions) { loadLevel(id, options); },
    stepFrame,
    runDemoScript: (commands, options) => engine.runDemoScript(commands, options),
    compileDemo: actions => engine.compileDemo(actions),
    isDemoDone: () => engine.isDemoDone(),
    getState() {
      const visualPhase = renderer.getVisualPhase();
      return {
        ...engine.getState(), ...engine.getSummary(visualPhase),
        cuts: engine.state.cutsUsed, par: engine.level.par, visualPhase, lang: hud.language,
      };
    },
    getSummary: () => engine.getSummary(renderer.getVisualPhase()),
    getStateHash: () => engine.getStateHash(),
    getRecording: () => engine.getRecording(),
    getRecordedAudioEvents: () => engine.getRecordedAudioEvents(),
    renderAudioOffline: () => sound.renderOffline(engine.recordedAudioEvents.map(toVoice), engine.state.tick),
    on: (type, callback) => engine.on(type, callback),
  } satisfies Omit<VitreumAPI, 'ready'>;

  // Publish only after the first draw. Both capture scripts await this synchronous flag.
  Object.assign(window, {
    __VITREUM__: {
      ...api, ready: true, setHudHidden, setHideHud: setHudHidden, resize,
      setLanguage: (lang: Lang) => hud.setLanguage(lang),
      clearRecordedAudioEvents() {
        engine.recordedAudioEvents.length = 0;
        sound.clearRecordedAudioEvents();
      },
    },
  });
}

const canvas = document.querySelector<HTMLCanvasElement>('canvas#app');
if (!canvas) throw new Error('VITREUM: canvas#app missing');
start(canvas);
