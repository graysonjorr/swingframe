/**
 * Geometry for annotations. Points are picture fractions; anything about
 * distance or angle is worked out in pixels (`w` × `h`), so a 45° line looks
 * and measures 45° on a 16:9 picture.
 */
import type { Pt, Shape } from './types';

/** Picture size in pixels used to turn fractions into distances. */
export interface Size {
  w: number;
  h: number;
}

const px = (p: Pt, s: Size) => ({ x: p.x * s.w, y: p.y * s.h });

export function distPx(a: Pt, b: Pt, s: Size): number {
  const p = px(a, s);
  const q = px(b, s);
  return Math.hypot(p.x - q.x, p.y - q.y);
}

/** Pixel distance from `p` to the segment a–b. */
export function distToSegmentPx(p: Pt, a: Pt, b: Pt, s: Size): number {
  const P = px(p, s);
  const A = px(a, s);
  const B = px(b, s);
  const dx = B.x - A.x;
  const dy = B.y - A.y;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((P.x - A.x) * dx + (P.y - A.y) * dy) / len2));
  return Math.hypot(P.x - (A.x + t * dx), P.y - (A.y + t * dy));
}

/** The angle at `vertex` between the arms to `a` and `b`, 0–180°, on the picture. */
export function angleDeg(a: Pt, vertex: Pt, b: Pt, s: Size): number {
  const V = px(vertex, s);
  const A = px(a, s);
  const B = px(b, s);
  const u = Math.atan2(A.y - V.y, A.x - V.x);
  const v = Math.atan2(B.y - V.y, B.x - V.x);
  let d = Math.abs(u - v) * (180 / Math.PI);
  if (d > 180) d = 360 - d;
  return d;
}

/** Circle radius in pixels. */
export const radiusPx = (shape: { center: Pt; edge: Pt }, s: Size): number =>
  distPx(shape.center, shape.edge, s);

/** Line thickness, text size etc. scale with the picture so exports look like the screen. */
export const strokePx = (s: Size): number => Math.max(2, s.h * 0.005);
export const fontPx = (s: Size): number => Math.max(12, s.h * 0.04);
/** Rough text width (no canvas needed), for hit-testing. */
export const textWidthPx = (text: string, s: Size): number => text.length * fontPx(s) * 0.58;

/** Draggable points of a shape (endpoints, corners, vertex), in order. */
export function handles(shape: Shape): Pt[] {
  switch (shape.kind) {
    case 'line':
    case 'box':
      return [shape.a, shape.b];
    case 'angle':
      return [shape.a, shape.vertex, shape.b];
    case 'circle':
      return [shape.center, shape.edge];
    case 'text':
    case 'pen':
      return [];
  }
}

/** A copy of `shape` with handle `i` moved to `p`. */
export function withHandle(shape: Shape, i: number, p: Pt): Shape {
  switch (shape.kind) {
    case 'line':
    case 'box':
      return i === 0 ? { ...shape, a: p } : { ...shape, b: p };
    case 'angle':
      return i === 0 ? { ...shape, a: p } : i === 1 ? { ...shape, vertex: p } : { ...shape, b: p };
    case 'circle': {
      if (i === 1) return { ...shape, edge: p };
      // Moving the centre keeps the radius: the edge moves with it.
      const dx = p.x - shape.center.x;
      const dy = p.y - shape.center.y;
      return { ...shape, center: p, edge: { x: shape.edge.x + dx, y: shape.edge.y + dy } };
    }
    default:
      return shape;
  }
}

/** A copy of `shape` moved by (dx, dy) picture fractions. */
export function moved(shape: Shape, dx: number, dy: number): Shape {
  const m = (p: Pt): Pt => ({ x: p.x + dx, y: p.y + dy });
  switch (shape.kind) {
    case 'line':
    case 'box':
      return { ...shape, a: m(shape.a), b: m(shape.b) };
    case 'angle':
      return { ...shape, a: m(shape.a), vertex: m(shape.vertex), b: m(shape.b) };
    case 'circle':
      return { ...shape, center: m(shape.center), edge: m(shape.edge) };
    case 'pen':
      return { ...shape, points: shape.points.map(m) };
    case 'text':
      return { ...shape, at: m(shape.at) };
  }
}

/** Pixel distance from `p` to the shape (0 inside boxes, circles and text). */
export function distanceToShape(p: Pt, shape: Shape, s: Size): number {
  switch (shape.kind) {
    case 'line':
      return distToSegmentPx(p, shape.a, shape.b, s);
    case 'angle':
      return Math.min(
        distToSegmentPx(p, shape.a, shape.vertex, s),
        distToSegmentPx(p, shape.vertex, shape.b, s),
      );
    case 'circle': {
      const d = distPx(p, shape.center, s) - radiusPx(shape, s);
      return Math.max(0, d);
    }
    case 'box': {
      const P = px(p, s);
      const A = px(shape.a, s);
      const B = px(shape.b, s);
      const dx = Math.max(Math.min(A.x, B.x) - P.x, 0, P.x - Math.max(A.x, B.x));
      const dy = Math.max(Math.min(A.y, B.y) - P.y, 0, P.y - Math.max(A.y, B.y));
      return Math.hypot(dx, dy);
    }
    case 'pen': {
      if (shape.points.length === 1) return distPx(p, shape.points[0]!, s);
      let best = Infinity;
      for (let i = 1; i < shape.points.length; i++) {
        best = Math.min(best, distToSegmentPx(p, shape.points[i - 1]!, shape.points[i]!, s));
      }
      return best;
    }
    case 'text': {
      // Text is drawn with its left end at `at`, vertically centred.
      const P = px(p, s);
      const A = px(shape.at, s);
      const w = textWidthPx(shape.text, s);
      const h = fontPx(s);
      const dx = Math.max(A.x - P.x, 0, P.x - (A.x + w));
      const dy = Math.max(A.y - h / 2 - P.y, 0, P.y - (A.y + h / 2));
      return Math.hypot(dx, dy);
    }
  }
}

/**
 * Index of the shape under `p` (topmost = last), within `tolerancePx`; -1 if
 * none. Among several within reach, the nearest wins.
 */
export function hitTest(p: Pt, shapes: readonly Shape[], s: Size, tolerancePx: number): number {
  let best = -1;
  let bestD = tolerancePx;
  for (let i = shapes.length - 1; i >= 0; i--) {
    const d = distanceToShape(p, shapes[i]!, s);
    // Strictly nearer only: on a tie the topmost (checked first) keeps it.
    if (d < bestD) {
      best = i;
      bestD = d;
    }
  }
  return best;
}

/** Index of the handle of `shape` under `p`, or -1. */
export function hitHandle(p: Pt, shape: Shape, s: Size, tolerancePx: number): number {
  let best = -1;
  let bestD = tolerancePx;
  handles(shape).forEach((h, i) => {
    const d = distPx(p, h, s);
    if (d <= bestD) {
      best = i;
      bestD = d;
    }
  });
  return best;
}

/** Drop pen points closer than `minPx` to the previous kept point (keeps the last). */
export function simplifyPath(points: readonly Pt[], s: Size, minPx: number): Pt[] {
  if (points.length <= 2) return [...points];
  const out = [points[0]!];
  for (let i = 1; i < points.length - 1; i++) {
    if (distPx(points[i]!, out[out.length - 1]!, s) >= minPx) out.push(points[i]!);
  }
  out.push(points[points.length - 1]!);
  return out;
}

/** True if a drawn shape is too small to be intentional (a stray tap). */
export function isTiny(shape: Shape, s: Size, minPx = 6): boolean {
  switch (shape.kind) {
    case 'line':
    case 'box':
      return distPx(shape.a, shape.b, s) < minPx;
    case 'circle':
      return radiusPx(shape, s) < minPx;
    case 'pen':
      return shape.points.length < 2;
    case 'angle':
      return distPx(shape.a, shape.vertex, s) < minPx || distPx(shape.b, shape.vertex, s) < minPx;
    case 'text':
      return shape.text.trim() === '';
  }
}
