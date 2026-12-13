/**
 * Draws annotations onto a 2D canvas of any size: the on-screen layer and the
 * exported pictures use the same code, so what the coach sees is what the
 * player gets. Every mark has a dark outline so it reads on grass, dirt or sky.
 */
import { angleDeg, fontPx, handles, radiusPx, strokePx } from './geometry';
import type { Size } from './geometry';
import { ANNOTATION_COLORS } from './types';
import type { Annotation, AnnotationColor, Pt, Shape } from './types';

const OUTLINE = 'rgba(0, 0, 0, 0.55)';
const FONT = "'Helvetica Neue', Helvetica, Arial, sans-serif";

export interface DrawOptions {
  /** Highlight this annotation and show its handles. */
  selectedId?: string | null;
}

/** "42°", the label an angle annotation shows. */
export const angleLabel = (shape: { a: Pt; vertex: Pt; b: Pt }, s: Size): string =>
  `${Math.round(angleDeg(shape.a, shape.vertex, shape.b, s))}°`;

function tracePath(ctx: CanvasRenderingContext2D, shape: Shape, s: Size): void {
  const P = (p: Pt) => [p.x * s.w, p.y * s.h] as const;
  ctx.beginPath();
  switch (shape.kind) {
    case 'line': {
      ctx.moveTo(...P(shape.a));
      ctx.lineTo(...P(shape.b));
      if (shape.arrow) {
        const [ax, ay] = P(shape.a);
        const [bx, by] = P(shape.b);
        const ang = Math.atan2(by - ay, bx - ax);
        const head = Math.max(10, strokePx(s) * 5);
        for (const side of [-1, 1]) {
          ctx.moveTo(bx, by);
          ctx.lineTo(
            bx - head * Math.cos(ang + side * 0.45),
            by - head * Math.sin(ang + side * 0.45),
          );
        }
      }
      break;
    }
    case 'angle':
      ctx.moveTo(...P(shape.a));
      ctx.lineTo(...P(shape.vertex));
      ctx.lineTo(...P(shape.b));
      break;
    case 'circle': {
      const [cx, cy] = P(shape.center);
      ctx.arc(cx, cy, radiusPx(shape, s), 0, 2 * Math.PI);
      break;
    }
    case 'box': {
      const [ax, ay] = P(shape.a);
      const [bx, by] = P(shape.b);
      ctx.rect(Math.min(ax, bx), Math.min(ay, by), Math.abs(bx - ax), Math.abs(by - ay));
      break;
    }
    case 'pen':
      shape.points.forEach((p, i) => (i === 0 ? ctx.moveTo(...P(p)) : ctx.lineTo(...P(p))));
      break;
    case 'text':
      break;
  }
}

function drawText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  color: string,
  size: number,
  align: CanvasTextAlign = 'left',
): void {
  ctx.font = `500 ${size}px ${FONT}`;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.lineWidth = Math.max(3, size * 0.18);
  ctx.strokeStyle = OUTLINE;
  ctx.strokeText(text, x, y);
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
}

/** The angle's arc and degree label at its vertex. */
function drawAngleExtras(
  ctx: CanvasRenderingContext2D,
  shape: Extract<Shape, { kind: 'angle' }>,
  s: Size,
  color: string,
): void {
  const vx = shape.vertex.x * s.w;
  const vy = shape.vertex.y * s.h;
  const u = Math.atan2(shape.a.y * s.h - vy, shape.a.x * s.w - vx);
  const v = Math.atan2(shape.b.y * s.h - vy, shape.b.x * s.w - vx);
  // Arc the short way round, between the arms.
  let d = v - u;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d < -Math.PI) d += 2 * Math.PI;
  const r = fontPx(s) * 1.1;
  ctx.beginPath();
  ctx.arc(vx, vy, r, u, u + d, d < 0);
  ctx.lineWidth = strokePx(s) + 2;
  ctx.strokeStyle = OUTLINE;
  ctx.stroke();
  ctx.lineWidth = strokePx(s);
  ctx.strokeStyle = color;
  ctx.stroke();
  // Label outside the arc, along the bisector.
  const mid = u + d / 2;
  const lr = r + fontPx(s) * 1.1;
  drawText(
    ctx,
    angleLabel(shape, s),
    vx + lr * Math.cos(mid),
    vy + lr * Math.sin(mid),
    color,
    fontPx(s),
    'center',
  );
}

export function drawShape(
  ctx: CanvasRenderingContext2D,
  shape: Shape,
  color: AnnotationColor,
  s: Size,
): void {
  const c = ANNOTATION_COLORS[color];
  ctx.save();
  if (shape.kind === 'text') {
    drawText(ctx, shape.text, shape.at.x * s.w, shape.at.y * s.h, c, fontPx(s));
    ctx.restore();
    return;
  }
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  tracePath(ctx, shape, s);
  ctx.lineWidth = strokePx(s) + 2;
  ctx.strokeStyle = OUTLINE;
  ctx.stroke();
  ctx.lineWidth = strokePx(s);
  ctx.strokeStyle = c;
  ctx.stroke();
  if (shape.kind === 'angle') drawAngleExtras(ctx, shape, s, c);
  ctx.restore();
}

/** Square handles plus a dashed outline around the selected shape. */
function drawSelection(ctx: CanvasRenderingContext2D, shape: Shape, s: Size): void {
  ctx.save();
  const size = Math.max(10, strokePx(s) * 4);
  for (const h of handles(shape)) {
    const x = h.x * s.w;
    const y = h.y * s.h;
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = '#000000';
    ctx.lineWidth = 1.5;
    ctx.fillRect(x - size / 2, y - size / 2, size, size);
    ctx.strokeRect(x - size / 2, y - size / 2, size, size);
  }
  if (shape.kind === 'pen' || shape.kind === 'text') {
    const pts = shape.kind === 'pen' ? shape.points : [shape.at, { x: shape.at.x, y: shape.at.y }];
    let x0 = Math.min(...pts.map((p) => p.x * s.w));
    let x1 = Math.max(...pts.map((p) => p.x * s.w));
    let y0 = Math.min(...pts.map((p) => p.y * s.h));
    let y1 = Math.max(...pts.map((p) => p.y * s.h));
    if (shape.kind === 'text') {
      ctx.font = `500 ${fontPx(s)}px ${FONT}`;
      x1 = x0 + ctx.measureText(shape.text).width;
      y0 -= fontPx(s) / 2;
      y1 += fontPx(s) / 2;
    }
    const pad = 6;
    x0 -= pad;
    y0 -= pad;
    x1 += pad;
    y1 += pad;
    ctx.setLineDash([5, 4]);
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = '#ffffff';
    ctx.strokeRect(x0, y0, x1 - x0, y1 - y0);
    ctx.lineDashOffset = 4.5;
    ctx.strokeStyle = '#000000';
    ctx.strokeRect(x0, y0, x1 - x0, y1 - y0);
  }
  ctx.restore();
}

/** Draw a list of annotations (in order: later on top). */
export function drawAnnotations(
  ctx: CanvasRenderingContext2D,
  list: readonly Annotation[],
  s: Size,
  { selectedId = null }: DrawOptions = {},
): void {
  for (const a of list) drawShape(ctx, a.shape, a.color, s);
  const sel = list.find((a) => a.id === selectedId);
  if (sel) drawSelection(ctx, sel.shape, s);
}
