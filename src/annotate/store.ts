/**
 * The drawings for the clip on screen, with undo. Pure (no DOM). Every change
 * goes through here; `checkpoint()` before a change makes it undoable.
 */
import { newId } from '../model/defaults';
import type { Annotation, AnnotationColor, Shape } from './types';

const MAX_UNDO = 100;

export class AnnotationStore {
  private items: Annotation[] = [];
  private undoStack: Annotation[][] = [];
  /** Called after every change. */
  onChange: () => void = () => undefined;

  get list(): readonly Annotation[] {
    return this.items;
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get(id: string | null): Annotation | undefined {
    return id ? this.items.find((a) => a.id === id) : undefined;
  }

  /** Remember the current state so the next change can be undone. */
  checkpoint(): void {
    this.undoStack.push(this.items);
    if (this.undoStack.length > MAX_UNDO) this.undoStack.shift();
  }

  add(frame: number, shape: Shape, color: AnnotationColor): Annotation {
    this.checkpoint();
    const a: Annotation = { id: newId(), frame, pinned: false, color, shape };
    this.items = [...this.items, a];
    this.onChange();
    return a;
  }

  /** Change one annotation without a checkpoint (e.g. while dragging; checkpoint at drag start). */
  update(id: string, change: Partial<Omit<Annotation, 'id'>>): void {
    this.items = this.items.map((a) => (a.id === id ? { ...a, ...change } : a));
    this.onChange();
  }

  remove(id: string): void {
    if (!this.get(id)) return;
    this.checkpoint();
    this.items = this.items.filter((a) => a.id !== id);
    this.onChange();
  }

  /** Remove a frame's own annotations (pinned ones stay). Returns how many went. */
  clearFrame(frame: number): number {
    const n = this.items.filter((a) => !a.pinned && a.frame === frame).length;
    if (n === 0) return 0;
    this.checkpoint();
    this.items = this.items.filter((a) => a.pinned || a.frame !== frame);
    this.onChange();
    return n;
  }

  undo(): boolean {
    const prev = this.undoStack.pop();
    if (!prev) return false;
    this.items = prev;
    this.onChange();
    return true;
  }

  /** Forget everything (new clip). */
  reset(): void {
    this.items = [];
    this.undoStack = [];
    this.onChange();
  }
}
