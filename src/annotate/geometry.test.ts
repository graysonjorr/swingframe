import { describe, expect, it } from 'vitest';
import { angleLabel } from './draw';
import {
  angleDeg,
  distToSegmentPx,
  distanceToShape,
  hitHandle,
  hitTest,
  isTiny,
  moved,
  simplifyPath,
  withHandle,
} from './geometry';
import { annotatedFrames, visibleOn } from './types';
import type { Annotation, Shape } from './types';

/** A 16:9 picture: fractions differ from pixels on purpose. */
const S = { w: 1600, h: 900 };
const p = (x: number, y: number) => ({ x, y });
/** The fraction point for pixel (x, y). */
const px = (x: number, y: number) => p(x / S.w, y / S.h);

describe('angles are measured on the picture', () => {
  it('reads 90° for a right angle in pixels, whatever the aspect ratio', () => {
    // 100 px right and 100 px up from the vertex: 90° in pixels, though the
    // fractions (0.0625 vs 0.111) differ.
    expect(angleDeg(px(900, 500), px(800, 500), px(800, 400), S)).toBeCloseTo(90, 6);
    expect(angleDeg(px(900, 500), px(800, 500), px(900, 400), S)).toBeCloseTo(45, 6);
    expect(angleDeg(px(900, 500), px(800, 500), px(700, 500), S)).toBeCloseTo(180, 6);
  });

  it('never exceeds 180° and ignores which arm is which', () => {
    const a = px(900, 520);
    const v = px(800, 500);
    const b = px(700, 520);
    expect(angleDeg(a, v, b, S)).toBeCloseTo(angleDeg(b, v, a, S), 9);
    expect(angleDeg(a, v, b, S)).toBeLessThanOrEqual(180);
    expect(angleLabel({ a: px(900, 500), vertex: px(800, 500), b: px(800, 400) }, S)).toBe('90°');
  });
});

describe('distances and hit-testing', () => {
  it('measures distance to a segment in pixels', () => {
    expect(distToSegmentPx(px(50, 10), px(0, 0), px(100, 0), S)).toBeCloseTo(10, 6);
    expect(distToSegmentPx(px(130, 40), px(0, 0), px(100, 0), S)).toBeCloseTo(50, 6);
  });

  it('is zero inside boxes and circles', () => {
    const box: Shape = { kind: 'box', a: px(100, 100), b: px(200, 200) };
    expect(distanceToShape(px(150, 150), box, S)).toBe(0);
    expect(distanceToShape(px(210, 150), box, S)).toBeCloseTo(10, 6);
    // A circle of radius 50 px is round in pixels on a 16:9 picture.
    const circle: Shape = { kind: 'circle', center: px(400, 400), edge: px(450, 400) };
    expect(distanceToShape(px(400, 440), circle, S)).toBe(0);
    expect(distanceToShape(px(400, 460), circle, S)).toBeCloseTo(10, 6);
  });

  it('picks the topmost shape within reach, else the nearest', () => {
    const shapes: Shape[] = [
      { kind: 'box', a: px(0, 0), b: px(500, 500) },
      { kind: 'line', a: px(100, 100), b: px(300, 100), arrow: false },
    ];
    // On the line, inside the box: both reach, the line is on top.
    expect(hitTest(px(200, 100), shapes, S, 12)).toBe(1);
    // Inside the box, far from the line.
    expect(hitTest(px(200, 300), shapes, S, 12)).toBe(0);
    expect(hitTest(px(800, 800), shapes, S, 12)).toBe(-1);
  });

  it('hits text by its approximate box', () => {
    const t: Shape = { kind: 'text', at: px(100, 100), text: 'Hands' };
    expect(hitTest(px(120, 100), [t], S, 8)).toBe(0);
    expect(hitTest(px(90, 300), [t], S, 8)).toBe(-1);
  });
});

describe('editing', () => {
  it('moves handles and whole shapes', () => {
    const line: Shape = { kind: 'line', a: p(0.1, 0.1), b: p(0.3, 0.1), arrow: true };
    expect(hitHandle(p(0.3, 0.1), line, S, 12)).toBe(1);
    expect(hitHandle(p(0.2, 0.1), line, S, 12)).toBe(-1);
    expect(withHandle(line, 1, p(0.5, 0.5))).toEqual({ ...line, b: p(0.5, 0.5) });
    const m = moved(line, 0.1, 0.2);
    expect(m).toMatchObject({ a: { x: 0.2, y: expect.closeTo(0.3) }, b: { x: 0.4 } });
  });

  it('moves a circle centre with its edge, keeping the radius', () => {
    const c: Shape = { kind: 'circle', center: p(0.5, 0.5), edge: p(0.6, 0.5) };
    const m = withHandle(c, 0, p(0.2, 0.3));
    expect(m).toEqual({
      kind: 'circle',
      center: p(0.2, 0.3),
      edge: { x: expect.closeTo(0.3), y: 0.3 },
    });
  });

  it('drops pen points that are too close together', () => {
    const pts = [px(0, 0), px(1, 0), px(2, 0), px(10, 0), px(11, 0)];
    expect(simplifyPath(pts, S, 5)).toEqual([px(0, 0), px(10, 0), px(11, 0)]);
  });

  it('ignores stray taps', () => {
    expect(isTiny({ kind: 'line', a: px(0, 0), b: px(3, 0), arrow: false }, S)).toBe(true);
    expect(isTiny({ kind: 'line', a: px(0, 0), b: px(30, 0), arrow: false }, S)).toBe(false);
    expect(isTiny({ kind: 'text', at: px(0, 0), text: '  ' }, S)).toBe(true);
  });
});

describe('which annotations show', () => {
  const ann = (id: string, frame: number, pinned = false): Annotation => ({
    id,
    frame,
    pinned,
    color: 'yellow',
    shape: { kind: 'text', at: p(0, 0), text: id },
  });
  const list = [ann('a', 5), ann('b', 9), ann('pin', 5, true), ann('c', 5)];

  it('shows a frame’s own annotations plus pinned ones', () => {
    expect(visibleOn(list, 5).map((a) => a.id)).toEqual(['a', 'pin', 'c']);
    expect(visibleOn(list, 7).map((a) => a.id)).toEqual(['pin']);
  });

  it('lists annotated frames once each, pinned ones excluded', () => {
    expect(annotatedFrames(list)).toEqual([5, 9]);
  });
});
