/**
 * Drawing on the video: a canvas above the skeleton that takes taps only in
 * Draw mode, a toolbar, and marks under the scrub bar for frames that have
 * drawings. Shapes, hit-testing and drawing live in src/annotate.
 */
import { drawAnnotations, drawShape } from '../annotate/draw';
import { hitHandle, hitTest, isTiny, moved, simplifyPath, withHandle } from '../annotate/geometry';
import type { Size } from '../annotate/geometry';
import { AnnotationStore } from '../annotate/store';
import { annotatedFrames, visibleOn } from '../annotate/types';
import type { AnnotationColor, Pt, Shape } from '../annotate/types';

export type Tool = 'select' | 'line' | 'arrow' | 'angle' | 'circle' | 'box' | 'pen' | 'text';

const HINTS: Record<Tool, string> = {
  select: 'Tap a drawing to select it. Drag it to move it, or drag a white square to reshape it.',
  line: 'Drag to draw a line.',
  arrow: 'Drag from the tail to the point.',
  angle:
    'Drag (or tap twice) from the end of one arm to the corner, then tap the end of the other arm.',
  circle: 'Drag from the centre outwards.',
  box: 'Drag from one corner to the opposite corner.',
  pen: 'Draw with your finger or the mouse.',
  text: 'Tap where the note goes, then type it.',
};

/** Finger-sized reach for selecting, in CSS pixels. */
const TOUCH_REACH = 16;

export interface AnnotateElements {
  stage: HTMLElement;
  canvas: HTMLCanvasElement;
  toggle: HTMLButtonElement;
  toolbar: HTMLElement;
  toolButtons: HTMLButtonElement[];
  colorButtons: HTMLButtonElement[];
  pin: HTMLButtonElement;
  undo: HTMLButtonElement;
  remove: HTMLButtonElement;
  clearFrame: HTMLButtonElement;
  done: HTMLButtonElement;
  textRow: HTMLElement;
  textInput: HTMLInputElement;
  hint: HTMLElement;
  marks: HTMLElement;
}

type Drag =
  | { kind: 'draw' }
  | { kind: 'handle'; id: string; index: number }
  | { kind: 'move'; id: string; from: Pt; start: Shape; moved: boolean };

export class AnnotateView {
  readonly store = new AnnotationStore();
  /** Called when Draw mode turns on or off. */
  onModeChange: (drawing: boolean) => void = () => undefined;
  /** Called to show another frame (from the marks under the scrub bar). */
  onGoTo: (frame: number) => void = () => undefined;
  /** Called to pause the video when drawing starts. */
  onPause: () => void = () => undefined;
  /** Called after any drawing is added, changed or removed. */
  onDrawingsChange: () => void = () => undefined;

  private readonly el: AnnotateElements;
  private readonly ctx: CanvasRenderingContext2D;
  private drawing = false;
  private tool: Tool = 'line';
  private color: AnnotationColor = 'yellow';
  private frame = -1;
  private frameCount = 0;
  private selectedId: string | null = null;
  private draft: Shape | null = null;
  /** Angle tool: 0 = first arm end next, 1 = corner next, 2 = second arm end next. */
  private angleStep = 0;
  private drag: Drag | null = null;

  constructor(el: AnnotateElements) {
    this.el = el;
    const ctx = el.canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D is not supported in this browser');
    this.ctx = ctx;
    this.store.onChange = () => {
      this.render();
      this.renderMarks();
      this.syncToolbar();
      this.onDrawingsChange();
    };

    new ResizeObserver(() => this.resize()).observe(el.stage);
    el.toggle.addEventListener('click', () => this.setDrawing(!this.drawing));
    el.done.addEventListener('click', () => this.setDrawing(false));
    for (const b of el.toolButtons) {
      b.addEventListener('click', () => this.setTool(b.dataset.tool as Tool));
    }
    for (const b of el.colorButtons) {
      b.addEventListener('click', () => this.setColor(b.dataset.color as AnnotationColor));
    }
    el.pin.addEventListener('click', () => {
      const a = this.store.get(this.selectedId);
      if (!a) return;
      this.store.checkpoint();
      this.store.update(a.id, { pinned: !a.pinned, frame: this.frame });
    });
    el.undo.addEventListener('click', () => {
      this.cancelDraft();
      this.store.undo();
      if (!this.store.get(this.selectedId)) this.select(null);
    });
    el.remove.addEventListener('click', () => this.deleteSelected());
    el.clearFrame.addEventListener('click', () => {
      this.cancelDraft();
      this.store.clearFrame(this.frame);
      this.select(null);
    });

    el.textInput.addEventListener('focus', () => this.store.checkpoint());
    el.textInput.addEventListener('input', () => {
      const a = this.store.get(this.selectedId);
      if (a?.shape.kind === 'text') {
        this.store.update(a.id, { shape: { ...a.shape, text: el.textInput.value } });
      }
    });
    el.textInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') el.textInput.blur();
    });

    el.canvas.addEventListener('pointerdown', (e) => this.down(e));
    el.canvas.addEventListener('pointermove', (e) => this.move(e));
    el.canvas.addEventListener('pointerup', (e) => this.up(e));
    el.canvas.addEventListener('pointercancel', () => this.cancelDraft());
    document.addEventListener('keydown', (e) => this.key(e));

    this.setTool(this.tool);
    this.setColor(this.color);
  }

  get isDrawing(): boolean {
    return this.drawing;
  }

  /** New clip or analysis: forget drawings. */
  reset(frameCount: number): void {
    this.frameCount = frameCount;
    this.select(null);
    this.cancelDraft();
    this.store.reset();
    if (frameCount === 0) this.setDrawing(false);
    this.el.toggle.disabled = frameCount === 0;
  }

  /** Show the drawings for another frame. */
  setFrame(frame: number): void {
    if (frame === this.frame) return;
    this.frame = frame;
    this.cancelDraft();
    const sel = this.store.get(this.selectedId);
    if (sel && !sel.pinned && sel.frame !== frame) this.select(null);
    this.render();
    this.syncToolbar();
  }

  setDrawing(on: boolean): void {
    if (on && this.frameCount === 0) return;
    this.drawing = on;
    if (on) this.onPause();
    else {
      this.cancelDraft();
      this.select(null);
    }
    this.el.stage.classList.toggle('drawing', on);
    this.el.toolbar.hidden = !on;
    this.el.toggle.classList.toggle('active', on);
    this.el.toggle.setAttribute('aria-pressed', String(on));
    this.el.toggle.textContent = on ? 'Drawing' : 'Draw';
    this.onModeChange(on);
    this.render();
  }

  // ——— toolbar ———

  private setTool(tool: Tool): void {
    this.tool = tool;
    this.cancelDraft();
    if (tool !== 'select') this.select(null);
    for (const b of this.el.toolButtons) {
      const on = b.dataset.tool === tool;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', String(on));
    }
    this.syncToolbar();
  }

  private setColor(color: AnnotationColor): void {
    this.color = color;
    for (const b of this.el.colorButtons) {
      const on = b.dataset.color === color;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', String(on));
    }
    // With Select, a colour recolours the selected drawing. With a drawing
    // tool it's the colour for the next drawing, even though the last one is
    // still selected for adjusting its ends.
    const a = this.store.get(this.selectedId);
    if (this.tool === 'select' && a && a.color !== color) {
      this.store.checkpoint();
      this.store.update(a.id, { color });
    }
  }

  private syncToolbar(): void {
    const sel = this.store.get(this.selectedId);
    this.el.pin.disabled = !sel;
    this.el.pin.classList.toggle('active', !!sel?.pinned);
    this.el.pin.setAttribute('aria-pressed', String(!!sel?.pinned));
    this.el.remove.disabled = !sel;
    this.el.undo.disabled = !this.store.canUndo;
    const own = this.store.list.filter((a) => !a.pinned && a.frame === this.frame).length;
    this.el.clearFrame.disabled = own === 0;
    this.el.textRow.hidden = sel?.shape.kind !== 'text';
    const pinned = this.store.list.filter((a) => a.pinned).length;
    const count =
      `Frame ${this.frame + 1}: ${own} ${own === 1 ? 'drawing' : 'drawings'}` +
      (pinned ? ` · ${pinned} pinned to every frame` : '');
    this.el.hint.textContent = `${HINTS[this.tool]} ${count}.`;
  }

  private select(id: string | null): void {
    const prev = this.store.get(this.selectedId);
    // An empty text note is dropped when it loses the selection.
    if (prev && prev.id !== id && prev.shape.kind === 'text' && !prev.shape.text.trim()) {
      this.store.remove(prev.id);
    }
    this.selectedId = id;
    const a = this.store.get(id);
    if (a && this.tool === 'select') this.setColorSilently(a.color);
    if (a?.shape.kind === 'text') this.el.textInput.value = a.shape.text;
    this.syncToolbar();
    this.render();
  }

  private setColorSilently(color: AnnotationColor): void {
    this.color = color;
    for (const b of this.el.colorButtons) {
      b.classList.toggle('active', b.dataset.color === color);
      b.setAttribute('aria-pressed', String(b.dataset.color === color));
    }
  }

  private deleteSelected(): void {
    if (!this.selectedId) return;
    this.store.remove(this.selectedId);
    this.select(null);
  }

  // ——— pointer ———

  private size(): Size {
    return { w: this.el.canvas.width, h: this.el.canvas.height };
  }

  private reach(): number {
    return TOUCH_REACH * (window.devicePixelRatio || 1);
  }

  private point(e: PointerEvent): Pt {
    const r = this.el.canvas.getBoundingClientRect();
    return {
      x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)),
      y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)),
    };
  }

  private down(e: PointerEvent): void {
    if (!this.drawing || this.frame < 0) return;
    e.preventDefault();
    this.el.canvas.setPointerCapture(e.pointerId);
    const p = this.point(e);
    const s = this.size();

    // A handle of the selected drawing can be dragged with any tool.
    const sel = this.store.get(this.selectedId);
    if (sel) {
      const h = hitHandle(p, sel.shape, s, this.reach());
      if (h >= 0) {
        this.store.checkpoint();
        this.drag = { kind: 'handle', id: sel.id, index: h };
        return;
      }
    }

    switch (this.tool) {
      case 'select': {
        const visible = visibleOn(this.store.list, this.frame);
        const i = hitTest(
          p,
          visible.map((a) => a.shape),
          s,
          this.reach(),
        );
        const hit = visible[i];
        this.select(hit?.id ?? null);
        if (hit) this.drag = { kind: 'move', id: hit.id, from: p, start: hit.shape, moved: false };
        return;
      }
      case 'line':
      case 'arrow':
        this.draft = { kind: 'line', a: p, b: p, arrow: this.tool === 'arrow' };
        break;
      case 'box':
        this.draft = { kind: 'box', a: p, b: p };
        break;
      case 'circle':
        this.draft = { kind: 'circle', center: p, edge: p };
        break;
      case 'pen':
        this.draft = { kind: 'pen', points: [p] };
        break;
      case 'angle':
        if (this.angleStep === 0 || this.draft?.kind !== 'angle') {
          this.draft = { kind: 'angle', a: p, vertex: p, b: p };
          this.angleStep = 0;
        } else if (this.angleStep === 1) {
          this.draft = { ...this.draft, vertex: p, b: p };
        } else {
          this.draft = { ...this.draft, b: p };
        }
        break;
      case 'text': {
        // Tapping an existing note edits it; anywhere else starts a new one.
        const notes = visibleOn(this.store.list, this.frame).filter((a) => a.shape.kind === 'text');
        const hit =
          notes[
            hitTest(
              p,
              notes.map((a) => a.shape),
              s,
              this.reach(),
            )
          ];
        if (hit) {
          this.select(hit.id);
          this.el.textInput.focus();
          return;
        }
        const a = this.store.add(this.frame, { kind: 'text', at: p, text: '' }, this.color);
        this.select(a.id);
        this.el.textInput.value = '';
        this.el.textInput.focus();
        return;
      }
    }
    this.drag = { kind: 'draw' };
    this.render();
  }

  private move(e: PointerEvent): void {
    if (!this.drag) return;
    e.preventDefault();
    const p = this.point(e);
    const d = this.drag;
    if (d.kind === 'handle') {
      const a = this.store.get(d.id);
      if (a) this.store.update(a.id, { shape: withHandle(a.shape, d.index, p) });
      return;
    }
    if (d.kind === 'move') {
      if (!d.moved) {
        this.store.checkpoint();
        d.moved = true;
      }
      this.store.update(d.id, { shape: moved(d.start, p.x - d.from.x, p.y - d.from.y) });
      return;
    }
    const dr = this.draft;
    if (!dr) return;
    switch (dr.kind) {
      case 'line':
      case 'box':
        this.draft = { ...dr, b: p };
        break;
      case 'circle':
        this.draft = { ...dr, edge: p };
        break;
      case 'pen':
        this.draft = { ...dr, points: [...dr.points, p] };
        break;
      case 'angle':
        this.draft =
          this.angleStep === 0
            ? { ...dr, vertex: p, b: p }
            : this.angleStep === 1
              ? { ...dr, vertex: p, b: p }
              : { ...dr, b: p };
        break;
      default:
        break;
    }
    this.render();
  }

  private up(e: PointerEvent): void {
    if (!this.drag) return;
    const d = this.drag;
    this.drag = null;
    if (this.el.canvas.hasPointerCapture(e.pointerId)) {
      this.el.canvas.releasePointerCapture(e.pointerId);
    }
    if (d.kind !== 'draw' || !this.draft) return;
    const s = this.size();
    let shape = this.draft;

    if (shape.kind === 'angle') {
      // First press: dragged to the corner (step 2 next) or just tapped (corner next).
      if (this.angleStep === 0) {
        this.angleStep = isTiny({ kind: 'line', a: shape.a, b: shape.vertex, arrow: false }, s)
          ? 1
          : 2;
        this.render();
        return;
      }
      if (this.angleStep === 1) {
        this.angleStep = 2;
        this.render();
        return;
      }
      this.angleStep = 0;
    }
    if (shape.kind === 'pen') shape = { ...shape, points: simplifyPath(shape.points, s, 2) };
    this.draft = null;
    if (isTiny(shape, s)) {
      this.render();
      return;
    }
    const a = this.store.add(this.frame, shape, this.color);
    // Lines, angles, circles and boxes stay selected so their ends can be adjusted.
    this.select(shape.kind === 'pen' ? null : a.id);
  }

  private cancelDraft(): void {
    this.draft = null;
    this.angleStep = 0;
    this.drag = null;
    this.render();
  }

  private key(e: KeyboardEvent): void {
    if (!this.drawing) return;
    const target = e.target as HTMLElement | null;
    if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
    if ((e.key === 'Delete' || e.key === 'Backspace') && this.selectedId) {
      e.preventDefault();
      this.deleteSelected();
    } else if (e.key === 'z' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      this.el.undo.click();
    } else if (e.key === 'Escape') {
      this.cancelDraft();
      this.select(null);
    }
  }

  // ——— drawing ———

  private resize(): void {
    const dpr = window.devicePixelRatio || 1;
    this.el.canvas.width = Math.round(this.el.stage.clientWidth * dpr);
    this.el.canvas.height = Math.round(this.el.stage.clientHeight * dpr);
    this.render();
  }

  private render(): void {
    const { canvas } = this.el;
    const s = this.size();
    this.ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (this.frame < 0) return;
    drawAnnotations(this.ctx, visibleOn(this.store.list, this.frame), s, {
      selectedId: this.drawing ? this.selectedId : null,
    });
    if (this.draft) {
      if (this.draft.kind === 'angle' && this.angleStep === 1) {
        // Only the first arm end so far: mark it.
        const { a } = this.draft;
        this.ctx.save();
        this.ctx.fillStyle = '#000000';
        this.ctx.beginPath();
        this.ctx.arc(a.x * s.w, a.y * s.h, this.reach() / 2.5, 0, 2 * Math.PI);
        this.ctx.fill();
        this.ctx.restore();
      }
      drawShape(this.ctx, this.draft, this.color, s);
    }
  }

  private renderMarks(): void {
    const frames = annotatedFrames(this.store.list);
    const n = Math.max(this.frameCount - 1, 1);
    this.el.marks.replaceChildren(
      ...frames.map((f) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'annotation-mark';
        b.style.setProperty('--at', String(f / n));
        b.title = `Drawings on frame ${f + 1}`;
        b.setAttribute('aria-label', `Go to drawings on frame ${f + 1}`);
        b.addEventListener('click', () => this.onGoTo(f));
        return b;
      }),
    );
    this.el.marks.hidden = frames.length === 0;
  }
}
