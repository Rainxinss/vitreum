import { defaultSettings, loadProgress, recordWin, type SettingsData } from '../app/storage.ts';
import type { SoundEngine } from '../audio/soundEngine.ts';
import { getLevelById, LEVELS, type VitreumLevel } from '../sim/levels.ts';
import type { BossState, LevelId, ShardState, SimState } from '../sim/types.ts';
import { DEFAULT_LANG, t, type Lang } from './i18n.ts';

export type HudSettings = SettingsData;

export interface HudBridgeOptions {
  sound?: Pick<SoundEngine, 'play' | 'setMasterVolume' | 'setMusicVolume' | 'setSfxVolume'
    | 'setMuted' | 'setPaused' | 'setMenuMode'>;
  settings?: Partial<HudSettings>;
  muted?: boolean;
  onPlay: (id: LevelId) => void;
  onSelectLevel: (id: LevelId) => void;
  onUndo: () => void;
  onReset: () => void;
  onTogglePause: (paused: boolean) => void;
  onToggleMute: (muted: boolean) => void;
  onSettingsChange: (settings: Readonly<HudSettings>) => void;
  onNextLevel: (id: LevelId) => void;
}

type RangeSetting = 'masterVolume' | 'musicVolume' | 'sfxVolume' | 'shakeScale';
type ControlState = 'idle' | 'cutting' | 'holding';
type Stars = 0 | 1 | 2 | 3;

const rangeIds: Record<RangeSetting, string> = {
  masterVolume: 'master-volume', musicVolume: 'music-volume',
  sfxVolume: 'sfx-volume', shakeScale: 'screen-shake',
};
const hudText = {
  en: {
    controlsIdle: 'Drag to Cut Glass',
    controlsHolding: 'Q/E Rotate 90° · Click to Weld · Space/Right-Click to Shatter',
    phase: 'Phase', shield: 'Shield', heart: 'Heart', crown: 'Crown',
    par: 'Par', kintsugi: 'Kintsugi cuts',
  },
  tr: {
    controlsIdle: 'Camı kesmek için sürükle',
    controlsHolding: 'Q/E ile 90° döndür · Tıklayıp lehimle · Boşluk/Sağ tık ile parçala',
    phase: 'Aşama', shield: 'Kalkan', heart: 'Kalp', crown: 'Taç',
    par: 'Hedef', kintsugi: 'Kintsugi kesimleri',
  },
} as const;
const phaseNames = { 1: 'shield', 2: 'heart', 3: 'crown' } as const;

function byId<E extends HTMLElement = HTMLElement>(id: string) {
  return document.getElementById(id) as E;
}

function setText(node: Node, text: string) {
  if (node.textContent !== text) node.textContent = text;
}

function setAttr(node: Element, name: string, value: string) {
  if (node.getAttribute(name) !== value) node.setAttribute(name, value);
}

function setHidden(node: HTMLElement, hidden: boolean) {
  if (node.hidden !== hidden) node.hidden = hidden;
}

export class HudBridge {
  private readonly listeners = new AbortController();
  private readonly hud = byId('hud');
  private readonly title = byId('title-screen');
  private readonly canvas = byId<HTMLCanvasElement>('app');
  private readonly levels = byId<HTMLDialogElement>('level-select');
  private readonly settingsDialog = byId<HTMLDialogElement>('settings');
  private readonly pauseMenu = byId<HTMLDialogElement>('pause-menu');
  private readonly victory = byId<HTMLDialogElement>('victory-card');
  private readonly dialogs = [this.levels, this.settingsDialog, this.pauseMenu, this.victory];
  private readonly levelName = byId('level-name');
  private readonly levelHint = byId('level-hint');
  private readonly levelNumber = byId('level-number');
  private readonly cuts = byId('cut-count');
  private readonly strip = byId('control-strip');
  private readonly bossIndicator = document.createElement('span');
  private readonly stars = byId('stars');
  private readonly victoryTitle = byId('victory-title');
  private readonly victoryCuts = byId('victory-cuts');
  private readonly victoryCutsLabel = this.victoryCuts.parentElement!.querySelector('[data-i18n="cuts"]')!;
  private readonly nextButton = byId<HTMLButtonElement>('next-btn');
  private readonly muteButton = byId<HTMLButtonElement>('mute-btn');
  private readonly reducedMotion = byId<HTMLInputElement>('reduced-motion');
  private readonly translated = document.querySelectorAll<HTMLElement>(
    '[data-i18n]:not(#level-name, #level-hint, #victory-title, .score [data-i18n="cuts"])',
  );
  private readonly labelled = document.querySelectorAll<HTMLElement>('[data-label]:not(#mute-btn, #stars)');
  private readonly ranges = new Map<HTMLInputElement, { key: RangeSetting; output: HTMLOutputElement }>();
  private readonly levelButtons = new Map<number, {
    level: VitreumLevel; button: HTMLButtonElement; rating: HTMLElement | null;
  }>();
  private readonly options: HudBridgeOptions;
  private best = loadProgress().starsByLevel;
  private readonly preferences: HudSettings;
  private level = getLevelById(1);
  private captureHidden = false;
  private pausedState = !this.title.hidden;
  private cutsUsed = 0;
  private controlState: ControlState = 'idle';
  private bossPhase: BossState['phase'] | undefined;
  private won = false;
  private victoryStars: Stars = 0;

  constructor(options: HudBridgeOptions) {
    this.options = options;
    const defaults = defaultSettings();
    const settings = options.settings;
    this.preferences = {
      lang: settings?.lang ?? (document.documentElement.lang === 'tr' ? 'tr' : DEFAULT_LANG),
      masterVolume: settings?.masterVolume ?? defaults.masterVolume,
      musicVolume: settings?.musicVolume ?? defaults.musicVolume,
      sfxVolume: settings?.sfxVolume ?? defaults.sfxVolume,
      muted: options.muted ?? settings?.muted ?? defaults.muted,
      shakeScale: settings?.shakeScale ?? defaults.shakeScale,
      reducedMotion: settings?.reducedMotion ?? defaults.reducedMotion,
    };
    const { signal } = this.listeners;
    if (!this.canvas.hasAttribute('tabindex')) this.canvas.tabIndex = 0;
    this.bossIndicator.hidden = true;
    this.strip.append(this.bossIndicator);

    for (const level of LEVELS) {
      const button = this.levels.querySelector<HTMLButtonElement>(`[data-level="${level.id}"]`)!;
      const rating = level.win.type === 'none' ? null : document.createElement('small');
      if (rating) button.append(rating);
      this.levelButtons.set(level.id, { level, button, rating });
    }

    for (const key of Object.keys(rangeIds) as RangeSetting[]) {
      const input = byId<HTMLInputElement>(rangeIds[key]);
      const output = input.parentElement!.querySelector('output')!;
      this.ranges.set(input, { key, output });
      const percent = Math.round(this.preferences[key] * 100);
      if (input.valueAsNumber !== percent) input.value = String(percent);
      this.preferences[key] = input.valueAsNumber / 100;
    }
    const { sound } = options;
    sound?.setMasterVolume(this.preferences.masterVolume);
    sound?.setMusicVolume(this.preferences.musicVolume);
    sound?.setSfxVolume(this.preferences.sfxVolume);
    sound?.setMenuMode(!this.title.hidden);
    sound?.setPaused(this.paused);
    sound?.setMuted(this.muted);
    this.renderMotion();
    this.renderLanguage();

    for (const dialog of this.dialogs) {
      dialog.addEventListener('close', () => this.syncPause(), { signal });
      dialog.addEventListener('cancel', event => {
        event.preventDefault();
        if (dialog === this.victory) this.showTitle();
        else this.closeDialog(dialog);
      }, { signal });
    }
    this.settingsDialog.addEventListener('input', this.onInput, { signal });
    document.addEventListener('click', this.onClick, { signal });
    document.addEventListener('pointerover', this.onPointerOver, { signal });
  }

  get language() { return this.preferences.lang; }
  get settings(): Readonly<HudSettings> { return { ...this.preferences }; }
  get paused() { return this.pausedState; }
  get muted() { return this.preferences.muted; }

  update(state: Readonly<SimState>, heldShard: Readonly<ShardState> | null = state.held) {
    if (state.levelId !== this.level.id) this.setLevel(state.levelId);
    if (this.cutsUsed !== state.cutsUsed) {
      this.cutsUsed = state.cutsUsed;
      setText(this.cuts, String(this.cutsUsed));
    }

    const controlState = heldShard ? 'holding' : state.cut ? 'cutting' : 'idle';
    if (this.controlState !== controlState) {
      this.controlState = controlState;
      setAttr(this.strip, 'data-state', controlState);
    }
    const phase = state.levelId === 6 && state.status !== 'won' ? state.boss?.phase : undefined;
    if (this.bossPhase !== phase) {
      this.bossPhase = phase;
      this.renderBossPhase();
    }

    if (state.status !== 'won') {
      if (this.won && this.victory.open) this.closeDialog(this.victory);
      this.won = false;
    } else if (!this.won) {
      this.won = true;
      if (!this.captureHidden && this.title.hidden) this.showVictory(state);
    }
  }

  setLevel(level: LevelId | VitreumLevel) {
    const next = typeof level === 'number' ? getLevelById(level) : level;
    if (this.level.id !== next.id) this.won = false;
    this.level = next;
    this.cutsUsed = 0;
    this.controlState = 'idle';
    this.bossPhase = undefined;
    setText(this.cuts, '0');
    setAttr(this.strip, 'data-state', 'idle');
    this.renderBossPhase();
    this.renderLevel();
    this.closeDialogs();
    this.setTitleVisible(false);
  }

  showTitle() {
    if (this.captureHidden) return;
    this.closeDialogs();
    this.setTitleVisible(true);
    byId('play-btn').focus({ preventScroll: true });
  }

  togglePause() { this.setPaused(!this.pauseMenu.open); }

  setPaused(paused: boolean) {
    if (paused) {
      if (this.title.hidden && !this.paused) this.showDialog(this.pauseMenu);
    } else {
      this.closeDialog(this.pauseMenu);
    }
  }

  toggleMute() { this.setMuted(!this.muted, true); }

  setMuted(muted: boolean, notify = false) {
    if (this.muted === muted) return;
    this.preferences.muted = muted;
    this.options.sound?.setMuted(muted);
    this.renderMute();
    if (notify) this.options.onToggleMute(muted);
  }

  setLanguage(language: Lang) {
    if (this.language === language) return;
    this.preferences.lang = language;
    this.renderLanguage();
    this.options.onSettingsChange(this.settings);
  }

  setCaptureHudHidden(hidden: boolean) {
    if (this.captureHidden === hidden) return;
    this.captureHidden = hidden;
    document.body.classList.toggle('capture-hide-hud', hidden);
    if (hidden) {
      // A CSS-hidden modal still sits in the top layer and blocks the canvas.
      this.closeDialogs();
      this.setTitleVisible(false);
    }
  }

  dispose() {
    this.listeners.abort();
    this.closeDialogs();
    this.bossIndicator.remove();
    for (const { rating } of this.levelButtons.values()) rating?.remove();
    if (this.captureHidden) document.body.classList.toggle('capture-hide-hud', false);
  }

  private setTitleVisible(visible: boolean) {
    const changed = this.title.hidden === visible;
    setHidden(this.title, !visible);
    setHidden(this.hud, visible);
    if (changed) this.options.sound?.setMenuMode(visible);
    this.syncPause();
  }

  private syncPause() {
    const paused = !this.captureHidden && (!this.title.hidden || this.dialogs.some(dialog => dialog.open));
    if (this.paused === paused) return;
    this.pausedState = paused;
    this.options.sound?.setPaused(paused);
    this.options.onTogglePause(paused);
  }

  private showDialog(dialog: HTMLDialogElement) {
    if (this.captureHidden || dialog.open) return;
    dialog.showModal();
    this.syncPause();
  }

  private closeDialog(dialog: HTMLDialogElement) {
    if (dialog.open) dialog.close();
    this.syncPause();
  }

  private closeDialogs() {
    for (const dialog of this.dialogs) {
      if (dialog.open) dialog.close();
    }
  }

  private showVictory(state: Readonly<SimState>) {
    this.victoryStars = state.cutsUsed > this.level.par ? 1 : state.undosUsed ? 2 : 3;
    const id = this.level.id;
    const progress = loadProgress();
    if (this.victoryStars > (progress.starsByLevel[id] ?? 0) ||
        state.cutsUsed < (progress.bestCutsByLevel[id] ?? Infinity)) {
      recordWin(id, state.cutsUsed, this.victoryStars);
    }
    this.refreshRatings();
    this.renderVictory();
    this.showDialog(this.victory);
  }

  private refreshRatings() {
    this.best = loadProgress().starsByLevel;
    for (const id of this.levelButtons.keys()) this.renderRating(id);
  }

  private renderLanguage() {
    const lang = this.language;
    setAttr(document.documentElement, 'lang', lang);
    const title = `VITREUM · ${t('subtitle', lang)}`;
    if (document.title !== title) document.title = title;
    for (const node of this.translated) {
      const key = node.dataset.i18n!;
      const text = key === 'controlsIdle' || key === 'controlsHolding' ? hudText[lang][key] : t(key, lang);
      setText(node, text);
    }
    for (const node of this.labelled) {
      const label = t(node.dataset.label!, lang);
      setAttr(node, 'aria-label', label);
      if (node instanceof HTMLButtonElement) setAttr(node, 'title', label);
    }
    for (const [input, { output }] of this.ranges) this.renderPercent(input, output);
    for (const id of this.levelButtons.keys()) this.renderRating(id);
    this.renderLevel();
    this.renderMute();
    this.renderBossPhase();
    this.renderVictory();
  }

  private renderLevel() {
    const { id, roman, titleEn, titleTr, hintEn, hintTr } = this.level;
    setText(this.levelNumber, roman);
    setAttr(this.levelName, 'data-i18n', `level${id}`);
    setAttr(this.levelHint, 'data-i18n', `hint${id}`);
    setText(this.levelName, this.language === 'tr' ? titleTr : titleEn);
    setText(this.levelHint, this.language === 'tr' ? hintTr : hintEn);
    for (const [levelId, { button }] of this.levelButtons) {
      setAttr(button, 'aria-current', String(levelId === id));
    }
  }

  private renderRating(id: number) {
    const entry = this.levelButtons.get(id)!;
    if (!entry.rating) return;
    const { level, button, rating } = entry;
    const score = this.best[level.id] ?? 0;
    const name = this.language === 'tr' ? level.titleTr : level.titleEn;
    setText(rating, '★'.repeat(score) + '☆'.repeat(3 - score));
    setAttr(button, 'aria-label', `${t('level', this.language)} ${id}: ${name}, ${this.starLabel(score)}`);
  }

  private starLabel(score: number) {
    return `${t('stars', this.language)}: ${score}/3`;
  }

  private renderVictory() {
    const lang = this.language;
    const copy = hudText[lang];
    const heading = this.level.id === 6 ? 'finale' : 'victory';
    setAttr(this.victoryTitle, 'data-i18n', heading);
    setText(this.victoryTitle, t(heading, lang));
    setAttr(this.stars, 'data-stars', String(this.victoryStars));
    setAttr(this.stars, 'aria-label', this.starLabel(this.victoryStars));
    setText(this.victoryCuts, `${this.cutsUsed} / ${copy.par} ${this.level.par}`);
    setText(this.victoryCutsLabel, copy.kintsugi);
    setHidden(this.nextButton, !LEVELS.some(level => level.id === this.level.id + 1));
  }

  private renderBossPhase() {
    const phase = this.bossPhase;
    setHidden(this.bossIndicator, phase === undefined);
    if (phase === undefined) return;
    const copy = hudText[this.language];
    setText(this.bossIndicator, `${copy.phase} ${phase}/3: ${copy[phaseNames[phase]]}`);
  }

  private renderMute() {
    const key = this.muted ? 'unmute' : 'mute';
    const label = t(key, this.language);
    setAttr(this.muteButton, 'aria-pressed', String(this.muted));
    setAttr(this.muteButton, 'data-label', key);
    setAttr(this.muteButton, 'aria-label', label);
    setAttr(this.muteButton, 'title', label);
  }

  private renderMotion() {
    const { reducedMotion } = this.preferences;
    if (this.reducedMotion.checked !== reducedMotion) this.reducedMotion.checked = reducedMotion;
    if (document.body.classList.contains('reduced-motion') !== reducedMotion) {
      document.body.classList.toggle('reduced-motion', reducedMotion);
    }
  }

  private renderPercent(input: HTMLInputElement, output: HTMLOutputElement) {
    const text = this.language === 'tr' ? `%${input.value}` : `${input.value}%`;
    setAttr(input, 'aria-valuetext', text);
    if (output.value !== text) output.value = text;
  }

  private onInput = (event: Event) => {
    const input = event.target;
    if (!(input instanceof HTMLInputElement) || this.captureHidden) return;
    const range = this.ranges.get(input);
    if (range) {
      const value = input.valueAsNumber / 100;
      if (value === this.preferences[range.key]) return;
      this.preferences[range.key] = value;
      this.renderPercent(input, range.output);
      const { sound } = this.options;
      if (range.key === 'masterVolume') sound?.setMasterVolume(value);
      if (range.key === 'musicVolume') sound?.setMusicVolume(value);
      if (range.key === 'sfxVolume') sound?.setSfxVolume(value);
    } else {
      if (input !== this.reducedMotion || input.checked === this.preferences.reducedMotion) return;
      this.preferences.reducedMotion = input.checked;
      this.renderMotion();
    }
    this.options.onSettingsChange(this.settings);
  };

  private onPointerOver = (event: PointerEvent) => {
    if (this.captureHidden || event.pointerType !== 'mouse' || !(event.target instanceof Element)) return;
    const button = event.target.closest('[data-hud] button:enabled');
    if (button && !(event.relatedTarget instanceof Node && button.contains(event.relatedTarget))) {
      this.options.sound?.play('ui_hover');
    }
  };

  private onClick = (event: MouseEvent) => {
    if (this.captureHidden || !(event.target instanceof Element)) return;
    const button = event.target.closest<HTMLButtonElement>('[data-hud] button:enabled');
    if (!button || button.closest('[hidden], dialog:not([open])')) return;
    this.options.sound?.play('ui_click');

    const selected = this.levelButtons.get(Number(button.dataset.level));
    if (selected) {
      this.setLevel(selected.level);
      this.options.onSelectLevel(selected.level.id);
      this.canvas.focus({ preventScroll: true });
      return;
    }
    switch (button.dataset.action) {
      case 'play':
        this.setLevel(1);
        this.options.onPlay(1);
        this.canvas.focus({ preventScroll: true });
        break;
      case 'next': {
        const next = LEVELS.find(level => level.id === this.level.id + 1);
        if (!next) break;
        this.setLevel(next);
        this.options.onNextLevel(next.id);
        this.canvas.focus({ preventScroll: true });
        break;
      }
      case 'levels':
        this.refreshRatings();
        this.showDialog(this.levels);
        break;
      case 'settings': this.showDialog(this.settingsDialog); break;
      case 'pause': this.setPaused(true); break;
      case 'resume': this.setPaused(false); break;
      case 'close': {
        const dialog = button.closest('dialog');
        if (dialog) this.closeDialog(dialog);
        break;
      }
      case 'menu': this.showTitle(); break;
      case 'language': this.setLanguage(this.language === 'en' ? 'tr' : 'en'); break;
      case 'mute': this.toggleMute(); break;
      case 'undo': this.options.onUndo(); break;
      case 'reset':
        this.closeDialogs();
        this.syncPause();
        this.options.onReset();
        this.canvas.focus({ preventScroll: true });
        break;
    }
  };
}
