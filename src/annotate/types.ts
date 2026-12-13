/**
 * Coach drawings on video frames. Points are stored as fractions of the
 * picture (0–1 across, 0–1 down), so a drawing lands in the same place at any
 * screen size and in exported full-resolution images.
 */

export interface Pt {
  x: number;
  y: number;
}

export type Shape =
  | { kind: 'line'; a: Pt; b: Pt; arrow: boolean }
  /** Angle at `vertex` between the arms to `a` and `b`, measured on the picture. */
  | { kind: 'angle'; a: Pt; vertex: Pt; b: Pt }
  /** Circle through `edge`; round in pixels whatever the picture's shape. */
  | { kind: 'circle'; center: Pt; edge: Pt }
  | { kind: 'box'; a: Pt; b: Pt }
  | { kind: 'pen'; points: Pt[] }
  | { kind: 'text'; at: Pt; text: string };

export type ShapeKind = Shape['kind'];

export const ANNOTATION_COLORS = {
  yellow: '#ffd400',
  red: '#ff3b30',
  white: '#ffffff',
} as const;
export type AnnotationColor = keyof typeof ANNOTATION_COLORS;

export interface Annotation {
  id: string;
  /** The sampled frame it was drawn on. */
  frame: number;
  /** Shown on every frame (e.g. a reference line for the head's start position). */
  pinned: boolean;
  color: AnnotationColor;
  shape: Shape;
}

/** Annotations to draw on `frame`: its own, plus pinned ones. */
export const visibleOn = (list: readonly Annotation[], frame: number): Annotation[] =>
  list.filter((a) => a.pinned || a.frame === frame);

/** Frames that have their own (unpinned) annotations, ascending. */
export const annotatedFrames = (list: readonly Annotation[]): number[] =>
  [...new Set(list.filter((a) => !a.pinned).map((a) => a.frame))].sort((p, q) => p - q);
