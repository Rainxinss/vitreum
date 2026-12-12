import type { SoundEngine } from '../audio/soundEngine';
import { LEVELS } from '../sim/levels.ts';
import type { LevelId } from '../sim/types';

export type Lang = 'en' | 'tr';
export const DEFAULT_LANG: Lang = 'en';

type LevelTranslationKey = `${'level' | 'subtitle' | 'hint'}${LevelId}`;
const levelDictionary = {} as Record<LevelTranslationKey, Readonly<Record<Lang, string>>>;
for (const { id, titleEn, titleTr, subtitleEn, subtitleTr, hintEn, hintTr } of LEVELS) {
  levelDictionary[`level${id}`] = { en: titleEn, tr: titleTr };
  levelDictionary[`subtitle${id}`] = { en: subtitleEn, tr: subtitleTr };
  levelDictionary[`hint${id}`] = { en: hintEn, tr: hintTr };
}

export const dictionary = {
  title: { en: 'VITREUM', tr: 'VITREUM' },
  subtitle: { en: 'Cut Reality Like Stained Glass', tr: 'Gerçekliği Vitray Gibi Kes' },
  play: { en: 'Play', tr: 'Oyna' },
  level: { en: 'Level', tr: 'Bölüm' },
  levels: { en: 'Levels', tr: 'Bölümler' },
  levelSelect: { en: 'Level Select', tr: 'Bölüm Seç' },
  language: { en: 'Language', tr: 'Dil' },
  switchLanguage: { en: 'Switch to Turkish', tr: 'İngilizceye geç' },
  mainMenu: { en: 'Main menu', tr: 'Ana menü' },
  back: { en: 'Back', tr: 'Geri' },
  close: { en: 'Close', tr: 'Kapat' },
  pause: { en: 'Pause', tr: 'Duraklat' },
  paused: { en: 'Paused', tr: 'Duraklatıldı' },
  resume: { en: 'Resume', tr: 'Devam et' },
  restart: { en: 'Restart level', tr: 'Bölümü yeniden başlat' },
  reset: { en: 'Reset', tr: 'Sıfırla' },
  undo: { en: 'Undo', tr: 'Geri al' },
  victory: { en: 'Level complete', tr: 'Bölüm tamamlandı' },
  finale: { en: 'The Guardian falls', tr: 'Muhafız yenildi' },
  nextLevel: { en: 'Next Level', tr: 'Sonraki Bölüm' },
  replay: { en: 'Play again', tr: 'Yeniden oyna' },
  cuts: { en: 'Cuts', tr: 'Kesim' },
  best: { en: 'Fewest cuts', tr: 'En az kesim' },
  stars: { en: 'Kintsugi stars', tr: 'Kintsugi yıldızları' },
  objective: { en: 'Objective', tr: 'Hedef' },
  controls: { en: 'Controls', tr: 'Kontroller' },
  cut: { en: 'Cut', tr: 'Kes' },
  grab: { en: 'Grab', tr: 'Tut' },
  drag: { en: 'Drag', tr: 'Sürükle' },
  rotate: { en: 'Rotate', tr: 'Döndür' },
  weld: { en: 'Weld', tr: 'Lehimle' },
  release: { en: 'Release', tr: 'Bırak' },
  cancel: { en: 'Cancel', tr: 'İptal' },
  wheel: { en: 'Wheel', tr: 'Tekerlek' },
  leftMouse: { en: 'Left button', tr: 'Sol tuş' },
  rightMouse: { en: 'Right button', tr: 'Sağ tuş' },
  controlsIdle: { en: 'Drag across the glass to cut', tr: 'Kesmek için camın üzerinde sürükle' },
  controlsCutting: { en: 'Release to lift the cut glass', tr: 'Kestiğin camı kaldırmak için bırak' },
  controlsHolding: { en: 'Rotate the shard and fit it into place', tr: 'Parçayı döndür ve yerine oturt' },
  settings: { en: 'Settings', tr: 'Ayarlar' },
  audio: { en: 'Audio', tr: 'Ses' },
  mute: { en: 'Mute', tr: 'Sesi kapat' },
  unmute: { en: 'Unmute', tr: 'Sesi aç' },
  masterVolume: { en: 'Master volume', tr: 'Genel ses' },
  musicVolume: { en: 'Music', tr: 'Müzik' },
  sfxVolume: { en: 'Sound effects', tr: 'Ses efektleri' },
  accessibility: { en: 'Accessibility', tr: 'Erişilebilirlik' },
  screenShake: { en: 'Screen shake', tr: 'Ekran sarsıntısı' },
  reducedMotion: { en: 'Reduced motion', tr: 'Azaltılmış hareket' },
  sandbox: { en: 'Sandbox', tr: 'Serbest oyun' },
  ...levelDictionary,
} as const satisfies Record<string, Record<Lang, string>>;

export type TranslationKey = keyof typeof dictionary;

export function t(key: string, lang: Lang = DEFAULT_LANG): string {
  if (!Object.hasOwn(dictionary, key)) return key;
  const entry = dictionary[key as TranslationKey];
  return entry[lang] ?? entry.en;
}

export const levelName = (id: number, lang: Lang = DEFAULT_LANG) => t(`level${id}`, lang);
export const levelSubtitle = (id: number, lang: Lang = DEFAULT_LANG) => t(`subtitle${id}`, lang);
export const levelHint = (id: number, lang: Lang = DEFAULT_LANG) => t(`hint${id}`, lang);

export function applyLanguage(lang: Lang = DEFAULT_LANG) {
  document.documentElement.lang = lang;
  document.title = `VITREUM · ${t('subtitle', lang)}`;
  document.querySelectorAll<HTMLElement>('[data-i18n]').forEach(el => {
    el.textContent = t(el.dataset.i18n!, lang);
  });
  document.querySelectorAll<HTMLElement>('[data-label]').forEach(el => {
    const label = t(el.dataset.label!, lang);
    el.setAttribute('aria-label', label);
    if (el instanceof HTMLButtonElement) el.title = label;
  });
  document.querySelectorAll<HTMLInputElement>('#settings input[type="range"]').forEach(setPercent);
}

function setPercent(input: HTMLInputElement) {
  const text = document.documentElement.lang === 'tr' ? `%${input.value}` : `${input.value}%`;
  input.setAttribute('aria-valuetext', text);
  input.parentElement!.querySelector('output')!.value = text;
}

interface UIHooks {
  sound: SoundEngine;
  loadLevel: (id: LevelId) => void;
  undo: () => void;
  reset: () => void;
  setPaused: (paused: boolean) => void;
  setMotion?: (shake: number, reduced: boolean) => void;
  language?: Lang;
}

// The simulation supplies cuts, tool state and stars. Only the overlay owns navigation.
export function bindUI(hooks: UIHooks) {
  const byId = <E extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as E;
  const title = byId('title-screen');
  const hud = byId('hud');
  const levels = byId<HTMLDialogElement>('level-select');
  const settings = byId<HTMLDialogElement>('settings');
  const pause = byId<HTMLDialogElement>('pause-menu');
  const victory = byId<HTMLDialogElement>('victory-card');
  const dialogs = [levels, settings, pause, victory];
  const sound = hooks.sound;
  const listeners = new AbortController();
  const { signal } = listeners;
  let lang = hooks.language ?? DEFAULT_LANG;
  let level = 1;
  let muted = false;
  let paused = false;

  function syncPause() {
    const next = !title.hidden || dialogs.some(d => d.open);
    sound.setMenuMode(!title.hidden);
    if (next !== paused) {
      paused = next;
      sound.setPaused(paused);
      hooks.setPaused(paused);
    }
  }

  function show(dialog: HTMLDialogElement) {
    if (!dialog.open) dialog.showModal();
    syncPause();
  }

  function setLevel(id: number) {
    level = id;
    dialogs.forEach(dialog => dialog.close());
    title.hidden = true;
    hud.hidden = false;
    byId('level-number').textContent = LEVELS.find(entry => entry.id === level)?.roman ?? '';
    byId('level-name').dataset.i18n = `level${level}`;
    byId('level-hint').dataset.i18n = `hint${level}`;
    byId('control-strip').dataset.state = 'idle';
    byId('cut-count').textContent = '0';
    levels.querySelectorAll<HTMLElement>('[data-level]').forEach(button =>
      button.setAttribute('aria-current', String(Number(button.dataset.level) === level)));
    applyLanguage(lang);
    syncPause();
  }

  function start(id: number) {
    if (!Number.isInteger(id) || id < 1 || id > 7) return;
    setLevel(id);
    hooks.loadLevel(id as LevelId);
  }

  function setMuted(value: boolean) {
    muted = value;
    sound.setMuted(value);
    const button = byId('mute-btn');
    button.setAttribute('aria-pressed', String(value));
    button.dataset.label = value ? 'unmute' : 'mute';
    button.title = t(button.dataset.label, lang);
    button.setAttribute('aria-label', button.title);
  }

  function showTitle() {
    dialogs.forEach(dialog => dialog.close());
    hud.hidden = true;
    title.hidden = false;
    syncPause();
    byId('play-btn').focus({ preventScroll: true });
  }

  function win(stars: number, cuts: number) {
    const score = Math.max(0, Math.min(3, Math.round(stars)));
    byId('stars').dataset.stars = String(score);
    byId('stars').setAttribute('aria-label', `${t('stars', lang)}: ${score}/3`);
    byId('victory-title').textContent = t(level === 6 ? 'finale' : 'victory', lang);
    byId('victory-cuts').textContent = String(cuts);
    byId('next-btn').hidden = level >= 7;
    show(victory);
  }

  const reduced = byId<HTMLInputElement>('reduced-motion');
  const shake = byId<HTMLInputElement>('screen-shake');
  reduced.checked = matchMedia('(prefers-reduced-motion: reduce)').matches;
  function motion() {
    document.body.classList.toggle('reduced-motion', reduced.checked);
    hooks.setMotion?.(shake.valueAsNumber / 100, reduced.checked);
  }
  settings.addEventListener('input', e => {
    const input = e.target;
    if (!(input instanceof HTMLInputElement)) return;
    if (input.type === 'range') setPercent(input);
    const fraction = input.valueAsNumber / 100;
    switch (input.id) {
      case 'master-volume': sound.setMasterVolume(fraction); break;
      case 'music-volume': sound.setMusicVolume(fraction); break;
      case 'sfx-volume': sound.setSfxVolume(fraction); break;
      default: motion();
    }
  }, { signal });
  dialogs.forEach(dialog => dialog.addEventListener('close', syncPause, { signal }));
  victory.addEventListener('cancel', e => { e.preventDefault(); showTitle(); }, { signal });
  document.addEventListener('pointerover', e => {
    if (e.pointerType === 'mouse' && e.target instanceof Element && e.target.matches('button:enabled')) {
      sound.play('ui_hover');
    }
  }, { signal });
  document.addEventListener('click', e => {
    const button = e.target instanceof Element ? e.target.closest<HTMLButtonElement>('[data-hud] button') : null;
    if (!button) return;
    sound.play('ui_click');
    if (button.dataset.level) return start(Number(button.dataset.level));
    switch (button.dataset.action) {
      case 'play': start(1); break;
      case 'next': start(level + 1); break;
      case 'levels': show(levels); break;
      case 'settings': show(settings); break;
      case 'pause': show(pause); break;
      case 'resume': pause.close(); syncPause(); break;
      case 'close': button.closest('dialog')?.close(); syncPause(); break;
      case 'language': lang = lang === 'en' ? 'tr' : 'en'; applyLanguage(lang); break;
      case 'menu': showTitle(); break;
      case 'mute': setMuted(!muted); break;
      case 'undo': hooks.undo(); break;
      case 'reset': setLevel(level); hooks.reset(); break;
    }
  }, { signal });
  document.addEventListener('keydown', e => {
    if (e.defaultPrevented || e.repeat || e.ctrlKey || e.metaKey || e.altKey || paused ||
        document.body.classList.contains('capture-hide-hud')) return;
    const id = { Escape: 'pause-btn', KeyZ: 'undo-btn', KeyR: 'reset-btn', KeyM: 'mute-btn' }[e.code];
    if (!id) return;
    e.preventDefault();
    byId(id).click();
  }, { signal });

  applyLanguage(lang);
  motion();
  syncPause();
  return {
    setLevel, showTitle, win, setMuted,
    get language() { return lang; },
    setCuts(cuts: number) { byId('cut-count').textContent = String(cuts); },
    setControlState(state: 'idle' | 'cutting' | 'holding') { byId('control-strip').dataset.state = state; },
    setHudVisible(visible: boolean) { document.body.classList.toggle('capture-hide-hud', !visible); },
    dispose() { listeners.abort(); },
  };
}
