import { z } from 'zod';
import type { LevelId } from '../sim/types.ts';

const level = z.int().min(1).max(7);
const levelKey = z.string().regex(/^[1-7]$/);
const fraction = z.number().min(0).max(1);

const progressSchema = z.object({
  version: z.literal(1),
  unlockedLevel: level,
  completedLevels: z.array(level).max(7),
  bestCutsByLevel: z.record(levelKey, z.int().nonnegative()),
  starsByLevel: z.record(levelKey, z.int().min(0).max(3)),
  seenTutorials: z.array(z.string().min(1)),
});

const settingsSchema = z.object({
  lang: z.enum(['en', 'tr']),
  masterVolume: fraction,
  musicVolume: fraction,
  sfxVolume: fraction,
  muted: z.boolean(),
  shakeScale: fraction,
  reducedMotion: z.boolean(),
});

export type SaveDataV1 = z.infer<typeof progressSchema>;
export type SettingsData = z.infer<typeof settingsSchema>;

export function defaultProgress(): SaveDataV1 {
  return {
    version: 1, unlockedLevel: 1, completedLevels: [],
    bestCutsByLevel: {}, starsByLevel: {}, seenTutorials: [],
  };
}

export function defaultSettings(): SettingsData {
  return {
    lang: 'en', masterVolume: 0.85, musicVolume: 0.72, sfxVolume: 0.9, muted: false, shakeScale: 1,
    reducedMotion: typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches,
  };
}

// No active-slot pointer: a completed setItem is itself the commit. A torn or
// incompatible entry cannot take precedence over a validated older revision.
function dualSlot<T>(name: string, schema: z.ZodType<T>, defaults: () => T) {
  const keys = [`vitreum.${name}.a`, `vitreum.${name}.b`];
  const envelope = z.object({ revision: z.int().nonnegative(), data: schema });
  let pending: T | undefined;
  let lastRead: T | undefined;

  function read(key: string) {
    let raw: string | null;
    try {
      raw = window.localStorage.getItem(key);
    } catch {
      return undefined; // Access denied: this slot may still contain a good save.
    }
    if (raw === null) return null;
    try {
      const result = envelope.safeParse(JSON.parse(raw));
      return result.success ? { key, ...result.data } : null;
    } catch {
      return null;
    }
  }

  function slots() {
    const entries = keys.map(read);
    const valid = entries.filter(slot => slot != null).sort((a, b) => b.revision - a.revision);
    return { latest: valid[0], backup: valid[1], denied: entries.includes(undefined) };
  }

  function write(key: string, raw: string) {
    try {
      window.localStorage.setItem(key, raw);
      return window.localStorage.getItem(key) === raw;
    } catch {
      return false;
    }
  }

  function load(): T {
    // A private window can allow reads of an old save but deny every write.
    if (pending !== undefined) return structuredClone(pending);
    const { latest, denied } = slots();
    if (latest) lastRead = latest.data;
    else if (!denied) lastRead = undefined;
    return lastRead === undefined ? defaults() : structuredClone(lastRead);
  }

  /** False means the value was invalid or could not be persisted to disk. */
  function save(value: T): boolean {
    const result = schema.safeParse(value);
    if (!result.success) return false;
    const { latest, backup, denied } = slots();
    const revision = (latest?.revision ?? 0) + 1;
    pending = result.data;
    if (denied || !Number.isSafeInteger(revision)) return false;
    const raw = JSON.stringify({ revision, data: pending });
    const target = latest?.key === keys[0] ? keys[1] : keys[0];
    let stored = write(target, raw);
    if (!latest) {
      // Seed both slots on the first save, even if the first key is unavailable.
      stored = write(keys[1], raw) || stored;
    } else if (!stored && backup && read(backup.key)?.revision === backup.revision) {
      // Only retry on the other key if the old backup survived the failed write.
      stored = write(latest.key, raw);
    }
    if (stored) {
      lastRead = pending;
      pending = undefined;
    }
    return stored;
  }

  return { load, save };
}

const progress = dualSlot('progress', progressSchema, defaultProgress);
const settings = dualSlot('settings', settingsSchema, defaultSettings);
export const loadProgress = progress.load;
export const saveProgress = progress.save;
export const loadSettings = settings.load;
export const saveSettings = settings.save;

/** Replaying a level can improve either record independently. The workshop has no victory. */
export function recordWin(id: LevelId, cuts: number, stars: number): boolean {
  if (id === 7 || !Number.isSafeInteger(cuts) || cuts < 0 || !Number.isInteger(stars) || stars < 1 || stars > 3) {
    return false;
  }
  const data = loadProgress();
  if (!data.completedLevels.includes(id)) data.completedLevels.push(id);
  data.unlockedLevel = Math.max(data.unlockedLevel, id + 1);
  data.bestCutsByLevel[id] = Math.min(data.bestCutsByLevel[id] ?? cuts, cuts);
  data.starsByLevel[id] = Math.max(data.starsByLevel[id] ?? 0, stars);
  return saveProgress(data);
}

export type RecoveryAction = 'retry' | 'menu';

/** Keep the recovery controls independent of the canvas, render loop and game UI. */
export function installGlobalErrorBoundary(
  onRecover: (action: RecoveryAction) => void | Promise<void>,
): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return () => {};
  let card: HTMLDialogElement | null = null;
  let timeout: number | undefined;

  function dismiss() {
    window.clearTimeout(timeout);
    card?.close?.();
    card?.remove();
    card = null;
  }

  function show(reason: unknown) {
    if (card?.isConnected) return;
    console.error('[VITREUM]', reason);
    const tr = loadSettings().lang === 'tr';
    const dialog = document.createElement('dialog');
    card = dialog;
    dialog.id = 'vitreum-recovery';
    dialog.lang = tr ? 'tr' : 'en';
    dialog.setAttribute('role', 'alertdialog');
    dialog.setAttribute('aria-labelledby', 'recovery-title');
    dialog.setAttribute('aria-describedby', 'recovery-message');
    const style = document.createElement('style');
    style.textContent = `
      #vitreum-recovery {
        position:fixed; inset:0; z-index:2147483647; margin:auto; box-sizing:border-box;
        width:min(28rem,94vw); max-height:92vh; overflow:auto; padding:clamp(16px,5vmin,36px);
        background:#122930; color:#f6efe2; border:4px double #d4af37; text-align:center;
        font:1rem/1.5 "Segoe UI",system-ui,sans-serif; overflow-wrap:anywhere;
      }
      #vitreum-recovery::backdrop { background:rgb(11 15 23 / 82%); }
      #vitreum-recovery svg { width:100%; height:clamp(36px,10vh,76px); display:block; }
      #recovery-title { margin:12px 0; color:#efcf88; font:normal 1.6rem/1.2 Georgia,serif; }
      #recovery-message { margin:0 0 20px; }
      #vitreum-recovery footer { display:flex; flex-wrap:wrap; justify-content:center; gap:12px; }
      #vitreum-recovery button {
        min-height:44px; max-width:100%; padding:8px 20px; font:inherit; cursor:pointer;
        border:1px solid #efcf88; background:#0b0f17; color:#f6efe2;
      }
      #vitreum-recovery button:first-child { background:#efcf88; color:#0b0f17; font-weight:600; }
      #vitreum-recovery button:enabled:hover { text-decoration:underline; }
      #vitreum-recovery button:enabled:active { box-shadow:inset 0 0 0 2px currentColor; }
      #vitreum-recovery button:focus-visible { outline:2px solid #f6efe2; outline-offset:3px; }
      #vitreum-recovery button:disabled { opacity:.65; cursor:wait; }
    `;
    const rose = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    rose.setAttribute('aria-hidden', 'true');
    const motif = document.createElementNS(rose.namespaceURI, 'use');
    motif.setAttribute('href', '#rose');
    rose.append(motif);
    const heading = document.createElement('h2');
    heading.id = 'recovery-title';
    heading.textContent = tr ? 'Oyun durdu' : 'The game stopped';
    const message = document.createElement('p');
    message.id = 'recovery-message';
    message.setAttribute('aria-live', 'polite');
    message.textContent = tr ? 'Tekrar dene veya ana menüye dön.' : 'Try again or return to the main menu.';
    const buttons = document.createElement('footer');
    const retry = document.createElement('button');
    const menu = document.createElement('button');
    retry.textContent = tr ? 'Tekrar Dene' : 'Try Again';
    menu.textContent = tr ? 'Menü' : 'Menu';
    buttons.append(retry, menu);
    dialog.append(style, rose, heading, message, buttons);

    async function recover(action: RecoveryAction) {
      if (retry.disabled || card !== dialog) return;
      retry.disabled = menu.disabled = true;
      message.textContent = tr ? 'Oyun yeniden açılıyor…' : 'Restoring the game…';
      try {
        await Promise.race([
          onRecover(action),
          new Promise<never>((_, reject) => {
            timeout = window.setTimeout(() => reject(new Error('Recovery timed out')), 10000);
          }),
        ]);
        if (card === dialog) dismiss();
      } catch (error) {
        if (card !== dialog) return;
        window.clearTimeout(timeout);
        console.error('[VITREUM recovery]', error);
        message.textContent = tr ? 'Oyun açılamadı. Tekrar dene veya sayfayı yenile.'
          : 'Recovery failed. Try again or reload the page.';
        retry.disabled = menu.disabled = false;
        retry.focus();
      }
    }

    retry.onclick = () => void recover('retry');
    menu.onclick = () => void recover('menu');
    dialog.onkeydown = event => event.stopPropagation();
    dialog.oncancel = event => {
      event.preventDefault();
      void recover('menu');
    };
    (document.body ?? document.documentElement).append(dialog);
    try {
      dialog.showModal();
    } catch {
      dialog.setAttribute('open', '');
    }
    retry.focus();
  }

  // Listen alongside window.onerror so existing diagnostic handlers stay installed.
  const onError = (event: ErrorEvent) => show(event.error ?? event.message);
  const onRejection = (event: PromiseRejectionEvent) => show(event.reason);
  window.addEventListener('error', onError);
  window.addEventListener('unhandledrejection', onRejection);
  return () => {
    window.removeEventListener('error', onError);
    window.removeEventListener('unhandledrejection', onRejection);
    dismiss();
  };
}
