import { POSE_CONNECTIONS, connectionSide, isFaceLandmark, landmarkSide } from '../pose/skeleton';
import type { Side } from '../pose/skeleton';
import type { NormalizedPoint } from '../pose/types';

const COLORS: Record<Side, string> = { left: '#ff7a00', right: '#00a3e0', center: '#ffffff' };
/** Below this visibility a bone is drawn dashed, signalling "the model is guessing". */
const LOW_CONFIDENCE = 0.5;

/** Map visibility (0–1) to opacity, keeping even poor estimates faintly visible. */
const alphaFor = (visibility: number): number => 0.2 + 0.8 * Math.min(Math.max(visibility, 0), 1);

/**
 * Draw a pose skeleton onto `ctx`, whose canvas covers exactly the displayed
 * video area (`width` × `height` in canvas pixels). The athlete is drawn in
 * side colours with confidence shading; other people (shown while choosing the
 * athlete) as plain grey outlines.
 */
export function drawSkeleton(
  ctx: CanvasRenderingContext2D,
  landmarks: NormalizedPoint[],
  width: number,
  height: number,
  variant: 'athlete' | 'other' = 'athlete',
): void {
  if (variant === 'other') {
    drawOther(ctx, landmarks, width, height);
    return;
  }
  const scale = Math.max(1, Math.min(width, height) / 360);
  const px = (p: NormalizedPoint) => [p.x * width, p.y * height] as const;

  ctx.lineCap = 'round';
  for (const conn of POSE_CONNECTIONS) {
    const a = landmarks[conn[0]];
    const b = landmarks[conn[1]];
    if (!a || !b) continue;
    const vis = Math.min(a.visibility, b.visibility);
    const face = isFaceLandmark(conn[0]) && isFaceLandmark(conn[1]);
    const [ax, ay] = px(a);
    const [bx, by] = px(b);

    ctx.globalAlpha = alphaFor(vis);
    ctx.setLineDash(vis < LOW_CONFIDENCE ? [6 * scale, 5 * scale] : []);
    // Dark outline first so the bone reads against any background.
    for (const [color, w] of [
      ['rgba(0,0,0,0.75)', (face ? 2.5 : 5) * scale],
      [COLORS[connectionSide(conn)], (face ? 1.25 : 3) * scale],
    ] as const) {
      ctx.strokeStyle = color;
      ctx.lineWidth = w;
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(bx, by);
      ctx.stroke();
    }
  }
  ctx.setLineDash([]);

  landmarks.forEach((p, i) => {
    const [x, y] = px(p);
    const r = (isFaceLandmark(i) ? 2 : 4) * scale;
    ctx.globalAlpha = alphaFor(p.visibility);
    ctx.fillStyle = COLORS[landmarkSide(i)];
    ctx.strokeStyle = 'rgba(0,0,0,0.8)';
    ctx.lineWidth = 1.5 * scale;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  });
  ctx.globalAlpha = 1;
}

/** Grey, uniform skeleton for people who aren't the athlete. */
function drawOther(
  ctx: CanvasRenderingContext2D,
  landmarks: NormalizedPoint[],
  width: number,
  height: number,
): void {
  const scale = Math.max(1, Math.min(width, height) / 360);
  ctx.lineCap = 'round';
  ctx.globalAlpha = 0.85;
  for (const [color, w] of [
    ['rgba(0,0,0,0.6)', 4 * scale],
    ['#d9dde3', 2 * scale],
  ] as const) {
    ctx.strokeStyle = color;
    ctx.lineWidth = w;
    ctx.beginPath();
    for (const [i, j] of POSE_CONNECTIONS) {
      if (isFaceLandmark(i) && isFaceLandmark(j)) continue;
      const a = landmarks[i];
      const b = landmarks[j];
      if (!a || !b) continue;
      ctx.moveTo(a.x * width, a.y * height);
      ctx.lineTo(b.x * width, b.y * height);
    }
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
}
