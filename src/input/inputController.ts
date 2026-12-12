import type { VitreumEngine } from '../sim/engine.ts';
import { clamp } from '../sim/math.ts';
import {
  CELL, GRID_H, GRID_W, MIN_CUT, WORLD_H, WORLD_W,
  type CellRect, type InputCommand, type LevelId, type PxRect, type SimState, type Vec2,
} from '../sim/types.ts';

type Command = {
  [T in InputCommand['type']]: Omit<Extract<InputCommand, { type: T }>, 'frame'>;
}[InputCommand['type']];

const directions: Readonly<Partial<Record<string, readonly [number, number]>>> = {
  ArrowLeft: [-1, 0], KeyA: [-1, 0],
  ArrowRight: [1, 0], KeyD: [1, 0],
  ArrowUp: [0, -1], KeyW: [0, -1],
  ArrowDown: [0, 1], KeyS: [0, 1],
};
const shortcuts = new Set(['Enter', 'NumpadEnter', 'Space', 'Escape', 'KeyP', 'KeyM', 'KeyZ', 'KeyR', 'KeyQ', 'KeyE']);
const clickSlop = 8;
const deniedTicks = 12;
const toPixels = ({ cx, cy, cw, ch }: CellRect): PxRect => ({
  x: cx * CELL, y: cy * CELL, w: cw * CELL, h: ch * CELL,
});

export type DragPreview = PxRect & {
  valid: boolean;
  reason: 'size' | 'budget' | 'blocked' | null;
};

export interface PointerVisualState {
  cursor: Vec2;
  cell: { cx: number; cy: number };
  dragPreview: DragPreview | null;
  weldPreview: (PxRect & { valid: boolean; invalidCells: readonly number[] }) | null;
  denied: { rect: PxRect; shakeX: number } | null;
}

export interface InputControllerOptions {
  captureMode?: boolean;
  isPaused?: () => boolean;
  togglePause?: () => void;
  toggleMute?: () => void;
  loadLevel?: (id: LevelId) => void;
  getShakeScale?: () => number;
}

interface Gesture {
  id: number;
  state: Readonly<SimState>;
  start: Vec2;
  mode: 'cutStart' | 'cutEnd' | 'weld';
  dragged: boolean;
}

export class InputController {
  private readonly canvas: HTMLCanvasElement;
  private readonly engine: VitreumEngine;
  private readonly options: InputControllerOptions;
  private readonly listeners = new AbortController();
  private readonly document: Document;
  private readonly view: Window;
  private readonly releaseVfx: () => void;
  private readonly keys = new Set<string>();
  private capturing = false;
  private gesture: Gesture | null = null;
  private selection: Readonly<SimState> | null = null;
  private pendingCursor: { state: Readonly<SimState>; tick: number; point: Vec2 } | null = null;
  private denial: { state: Readonly<SimState>; frame: number; rect: PxRect } | null = null;

  constructor(canvas: HTMLCanvasElement, engine: VitreumEngine, options: InputControllerOptions = {}) {
    this.canvas = canvas;
    this.engine = engine;
    this.options = options;
    this.document = canvas.ownerDocument;
    this.view = this.document.defaultView!;
    this.capturing = options.captureMode ?? false;
    if (!canvas.hasAttribute('tabindex')) canvas.tabIndex = 0;

    const { signal } = this.listeners;
    canvas.addEventListener('pointerdown', this.onPointerDown, { signal });
    canvas.addEventListener('pointermove', this.onPointerMove, { signal });
    canvas.addEventListener('pointerup', this.onPointerUp, { signal });
    canvas.addEventListener('pointercancel', this.onPointerCancel, { signal });
    canvas.addEventListener('lostpointercapture', this.onPointerCancel, { signal });
    canvas.addEventListener('contextmenu', this.onContextMenu, { signal });
    canvas.addEventListener('wheel', this.onWheel, { signal, passive: false });
    this.document.addEventListener('keydown', this.onKeyDown, { signal, capture: true });
    this.document.addEventListener('keyup', this.onKeyUp, { signal, capture: true });
    this.view.addEventListener('blur', this.clearInput, { signal });
    this.releaseVfx = engine.on('vfx', event => {
      if ((event.type === 'cutInvalid' || event.type === 'placeInvalid') && 'rect' in event) {
        this.denial = { state: engine.getState(), frame: event.frame, rect: event.rect };
      }
    });
  }

  get captureMode() { return this.capturing; }
  set captureMode(on: boolean) { this.setCaptureMode(on); }

  setCaptureMode(on: boolean) {
    if (this.capturing === on) return;
    this.clearInput();
    this.capturing = on;
  }

  dispose() {
    this.clearInput();
    this.listeners.abort();
    this.releaseVfx();
  }

  get dragPreview(): DragPreview | null {
    const { cut, cutsUsed, cutBudget } = this.engine.getState();
    if (!cut) return null;
    let reason: DragPreview['reason'] = null;
    if (!cut.valid) {
      if (cut.rect.cw < MIN_CUT || cut.rect.ch < MIN_CUT) reason = 'size';
      else reason = cutsUsed >= cutBudget ? 'budget' : 'blocked';
    }
    return { ...toPixels(cut.rect), valid: cut.valid, reason };
  }

  getPointerVisualState(): PointerVisualState {
    const state = this.engine.getState();
    const cursor = this.currentCursor(state);
    const { held } = state;
    const denial = this.denial;
    const age = denial?.state === state ? state.tick - denial.frame - 1 : deniedTicks;
    const scale = age < deniedTicks
      ? this.options.getShakeScale?.() ?? Number(!this.view.matchMedia('(prefers-reduced-motion: reduce)').matches)
      : 0;
    return {
      cursor: { ...cursor },
      cell: { cx: Math.floor(cursor.x / CELL), cy: Math.floor(cursor.y / CELL) },
      dragPreview: this.dragPreview,
      weldPreview: held && {
        ...toPixels({ ...held.snap, cw: held.cw, ch: held.ch }),
        valid: held.canPlace,
        invalidCells: held.invalidCells,
      },
      denied: denial && age >= 0 && age < deniedTicks ? {
        rect: denial.rect,
        shakeX: 4 * scale * (1 - age / deniedTicks) * Math.sin(age * Math.PI / 2),
      } : null,
    };
  }

  private clientToWorld(event: MouseEvent): Vec2 | null {
    const { left, top, width, height } = this.canvas.getBoundingClientRect();
    const scale = Math.min(width / WORLD_W, height / WORLD_H);
    if (scale <= 0) return null;
    const x = (event.clientX - left - (width - WORLD_W * scale) / 2) / scale;
    const y = (event.clientY - top - (height - WORLD_H * scale) / 2) / scale;
    return x >= 0 && x < WORLD_W && y >= 0 && y < WORLD_H ? { x, y } : null;
  }

  private currentCursor(state: Readonly<SimState>) {
    const pending = this.pendingCursor;
    if (pending?.state !== state) return state.cursor;
    if (state.tick !== pending.tick && state.cursor.x === pending.point.x && state.cursor.y === pending.point.y) {
      this.pendingCursor = null;
      return state.cursor;
    }
    return pending.point;
  }

  private paused() {
    return this.options.isPaused?.()
      ?? this.document.querySelector('#title-screen:not([hidden]), dialog[open]') !== null;
  }

  private togglePause() {
    if (this.options.togglePause) {
      this.options.togglePause();
    } else {
      const menu = this.document.querySelector<HTMLDialogElement>('#pause-menu[open]');
      if (menu) menu.close();
      else this.document.getElementById('pause-btn')?.click();
    }
  }

  private queue(command: Command) {
    this.engine.queueCommand({ ...command, frame: this.engine.getState().tick });
  }

  private aim(point: Vec2, type: 'cursor' | 'cutBegin' | 'cutEnd' = 'cursor') {
    const state = this.engine.getState();
    this.pendingCursor = { state, tick: state.tick, point };
    this.queue({ type, ...point });
  }

  private beginCut(point: Vec2) {
    this.selection = this.engine.getState();
    this.aim(point, 'cutBegin');
  }

  private endCut(point: Vec2) {
    this.selection = null;
    // The engine validates again on release and emits cutInvalid with its rejection sound.
    this.aim(point, 'cutEnd');
  }

  private releaseGesture() {
    const gesture = this.gesture;
    this.gesture = null;
    if (gesture && this.canvas.hasPointerCapture(gesture.id)) this.canvas.releasePointerCapture(gesture.id);
  }

  private cancelSelection() {
    this.releaseGesture();
    if (this.selection === this.engine.getState()) this.queue({ type: 'cutCancel' });
    this.selection = null;
  }

  private clearInput = () => {
    this.keys.clear();
    this.pendingCursor = null;
    this.cancelSelection();
  };

  private onPointerDown = (event: PointerEvent) => {
    if (this.capturing || this.paused() || !event.isPrimary || this.gesture) return;
    const point = this.clientToWorld(event);
    if (!point || (event.button !== 0 && event.button !== 2)) return;
    const state = this.engine.getState();
    if (state.status !== 'playing' || state.winFrame >= 0) return;

    event.preventDefault();
    this.canvas.focus({ preventScroll: true });
    if (event.button === 2) {
      if (state.held) {
        this.aim(point);
        this.queue({ type: 'shatter' });
      } else this.cancelSelection();
      return;
    }
    if (state.held && event.pointerType !== 'touch') {
      this.aim(point);
      this.queue({ type: 'place' });
      return;
    }

    const mode = state.held ? 'weld' : this.selection === state ? 'cutEnd' : 'cutStart';
    this.gesture = { id: event.pointerId, state, start: point, mode, dragged: false };
    this.canvas.setPointerCapture(event.pointerId);
    if (mode === 'cutStart') this.beginCut(point);
    else this.aim(point);
  };

  private onPointerMove = (event: PointerEvent) => {
    const gesture = this.gesture;
    if (this.capturing || this.paused() || !event.isPrimary
      || (gesture && event.pointerId !== gesture.id)) return;
    const point = this.clientToWorld(event);
    if (!point) return;
    if (gesture) gesture.dragged ||= Math.hypot(point.x - gesture.start.x, point.y - gesture.start.y) >= clickSlop;
    this.aim(point);
  };

  private onPointerUp = (event: PointerEvent) => {
    const gesture = this.gesture;
    if (!gesture || event.pointerId !== gesture.id || event.button !== 0) return;
    const point = this.clientToWorld(event);
    if (!point || this.capturing || this.paused() || gesture.state !== this.engine.getState()) {
      this.cancelSelection();
      return;
    }

    this.releaseGesture();
    if (gesture.mode === 'weld') {
      this.aim(point);
      this.queue({ type: 'place' });
    } else if (gesture.mode === 'cutEnd' || gesture.dragged
      || Math.hypot(point.x - gesture.start.x, point.y - gesture.start.y) >= clickSlop) {
      this.endCut(point);
    } else this.aim(point);
  };

  private onPointerCancel = (event: PointerEvent) => {
    if (event.pointerId === this.gesture?.id) this.cancelSelection();
  };

  private onContextMenu = (event: MouseEvent) => {
    if (this.capturing || this.paused() || !this.clientToWorld(event)) return;
    event.preventDefault();
    if (this.gesture && this.gesture.mode !== 'weld') this.cancelSelection();
  };

  private onWheel = (event: WheelEvent) => {
    const state = this.engine.getState();
    if (this.capturing || this.paused() || !state.held || event.ctrlKey || !event.deltaY) return;
    const point = this.clientToWorld(event);
    if (!point) return;
    event.preventDefault();
    this.aim(point);
    this.queue({ type: 'rotate', dir: event.deltaY > 0 ? 1 : -1 });
  };

  private onKeyUp = (event: KeyboardEvent) => { this.keys.delete(event.code); };

  private onKeyDown = (event: KeyboardEvent) => {
    if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
    const target = event.target instanceof Element ? event.target : null;
    if (target?.closest('input, select, textarea, [contenteditable]:not([contenteditable="false"])')) return;
    const code = event.code;
    const direction = directions[code];
    const levelId = /^(?:Digit|Numpad)[1-7]$/.test(code) ? Number(code.at(-1)) as LevelId : null;
    if (!direction && !levelId && !shortcuts.has(code)) return;
    const confirm = code === 'Enter' || code === 'NumpadEnter';
    if ((direction || confirm || code === 'Space') && target?.closest('button, a[href], summary')) return;
    if (this.capturing) {
      event.preventDefault();
      return;
    }

    const pauseKey = code === 'KeyP' || code === 'Escape';
    const modal = this.document.querySelector('dialog[open]');
    if (this.paused() && (!pauseKey || (modal && (modal.id !== 'pause-menu' || code === 'Escape'))
      || (!modal && !this.options.togglePause))) return;

    event.preventDefault();
    const pressed = this.keys.has(code);
    if (!event.repeat) this.keys.add(code);
    if (event.repeat ? !direction || !pressed : pressed) return;

    const state = this.engine.getState();
    const selecting = this.selection === state;
    if (pauseKey) {
      if (code === 'Escape' && selecting) this.cancelSelection();
      else if (code === 'Escape' && state.held && !this.paused()) {
        // Undo is the engine's reversible return to the pre-cut state.
        this.clearInput();
        this.queue({ type: 'undo' });
      } else {
        this.cancelSelection();
        this.togglePause();
      }
      return;
    }

    if (direction) {
      if (this.gesture) return;
      const cursor = this.currentCursor(state);
      const cx = clamp(Math.floor(cursor.x / CELL) + direction[0], 0, GRID_W - 1);
      const cy = clamp(Math.floor(cursor.y / CELL) + direction[1], 0, GRID_H - 1);
      this.aim({ x: (cx + 0.5) * CELL, y: (cy + 0.5) * CELL });
    } else if (confirm && !this.gesture && state.status === 'playing' && state.winFrame < 0) {
      const cursor = this.currentCursor(state);
      if (state.held) this.queue({ type: 'place' });
      else if (selecting) this.endCut(cursor);
      else this.beginCut(cursor);
    } else if (code === 'KeyM') {
      if (this.options.toggleMute) this.options.toggleMute();
      else this.document.getElementById('mute-btn')?.click();
    } else if (state.held) {
      if (code === 'Space') {
        this.releaseGesture();
        this.queue({ type: 'shatter' });
      } else if (code === 'KeyQ' || code === 'KeyE' || code === 'KeyR') {
        this.queue({ type: 'rotate', dir: code === 'KeyQ' ? -1 : 1 });
      }
    } else if (code === 'KeyZ' || code === 'KeyR' || levelId) {
      this.cancelSelection();
      this.pendingCursor = null;
      if (code === 'KeyZ') this.queue({ type: 'undo' });
      else if (code === 'KeyR') this.queue({ type: 'reset' });
      else if (levelId && this.options.loadLevel) this.options.loadLevel(levelId);
      else if (levelId) this.queue({ type: 'loadLevel', level: levelId });
    }
  };
}
