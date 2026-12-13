import { describe, expect, it } from 'vitest';
import { AnnotationStore } from './store';
import type { Shape } from './types';

const line: Shape = { kind: 'line', a: { x: 0, y: 0 }, b: { x: 0.5, y: 0.5 }, arrow: false };

describe('AnnotationStore', () => {
  it('adds, edits, removes and undoes each step', () => {
    const s = new AnnotationStore();
    let changes = 0;
    s.onChange = () => changes++;
    const a = s.add(3, line, 'yellow');
    const b = s.add(3, line, 'red');
    expect(s.list.map((x) => x.id)).toEqual([a.id, b.id]);

    // A drag: one checkpoint, many updates, one undo step.
    s.checkpoint();
    s.update(a.id, { color: 'white' });
    s.update(a.id, { pinned: true });
    expect(s.get(a.id)).toMatchObject({ color: 'white', pinned: true });
    s.remove(b.id);
    expect(s.list).toHaveLength(1);

    expect(s.undo()).toBe(true); // remove
    expect(s.list).toHaveLength(2);
    expect(s.undo()).toBe(true); // drag
    expect(s.get(a.id)).toMatchObject({ color: 'yellow', pinned: false });
    s.undo();
    s.undo();
    expect(s.list).toHaveLength(0);
    expect(s.undo()).toBe(false);
    expect(changes).toBeGreaterThan(5);
  });

  it('clears a frame but keeps pinned drawings and other frames', () => {
    const s = new AnnotationStore();
    const pin = s.add(3, line, 'yellow');
    s.update(pin.id, { pinned: true });
    s.add(3, line, 'yellow');
    const other = s.add(4, line, 'yellow');
    expect(s.clearFrame(3)).toBe(1);
    expect(s.list.map((a) => a.id)).toEqual([pin.id, other.id]);
    expect(s.clearFrame(3)).toBe(0);
    s.undo();
    expect(s.list).toHaveLength(3);
  });

  it('forgets everything on reset', () => {
    const s = new AnnotationStore();
    s.add(1, line, 'red');
    s.reset();
    expect(s.list).toEqual([]);
    expect(s.canUndo).toBe(false);
  });
});
