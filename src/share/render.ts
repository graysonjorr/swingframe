/**
 * Draws the pictures sent to a player: a video frame with the coach's
 * drawings (and optionally the skeleton) plus a caption strip, and a summary
 * card in the app's black-and-white style. Everything happens on this device.
 */
import { drawAnnotations } from '../annotate/draw';
import type { Annotation } from '../annotate/types';
import type { NormalizedPoint } from '../pose/types';
import { drawSkeleton } from '../ui/overlay';
import { wrapText } from './content';
import type { CardContent } from './content';

const FONT = "'Helvetica Neue', Helvetica, Arial, sans-serif";
/** Longest side of an exported frame, in pixels: sharp on phones, small enough to send. */
export const MAX_PICTURE_SIDE = 1920;
const JPEG_QUALITY = 0.9;

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D is not supported in this browser');
  return [c, ctx];
}

function toJpeg(c: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) =>
    c.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('Could not make the picture'))),
      'image/jpeg',
      JPEG_QUALITY,
    ),
  );
}

/** Letter-spaced uppercase text (canvas has no letter-spacing everywhere yet). */
function spaced(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  spacing: number,
  align: 'left' | 'right' = 'left',
): void {
  const chars = [...text.toUpperCase()];
  const width = chars.reduce((w, ch) => w + ctx.measureText(ch).width + spacing, -spacing);
  let cx = align === 'right' ? x - width : x;
  ctx.textAlign = 'left';
  for (const ch of chars) {
    ctx.fillText(ch, cx, y);
    cx += ctx.measureText(ch).width + spacing;
  }
}

export interface FramePictureInput {
  /** The video, already seeked to the frame. */
  video: HTMLVideoElement;
  frame: number;
  annotations: readonly Annotation[];
  skeleton: NormalizedPoint[] | null;
  /** Left of the caption strip, e.g. "Ana · Dec 13, 2026". */
  who: string;
  /** Right of the caption strip, e.g. "Contact". */
  caption: string;
}

/** The current video frame with drawings and a caption strip, as a JPEG. */
export async function renderFramePicture(input: FramePictureInput): Promise<Blob> {
  const { video } = input;
  const scale = Math.min(1, MAX_PICTURE_SIDE / Math.max(video.videoWidth, video.videoHeight));
  const w = Math.round(video.videoWidth * scale);
  const h = Math.round(video.videoHeight * scale);
  const [c, ctx] = canvas(w, h);
  ctx.drawImage(video, 0, 0, w, h);
  if (input.skeleton) drawSkeleton(ctx, input.skeleton, w, h);
  drawAnnotations(ctx, input.annotations, { w, h });

  // Caption strip along the bottom.
  const band = Math.round(Math.max(44, Math.min(w, h) * 0.075));
  ctx.fillStyle = 'rgba(0, 0, 0, 0.72)';
  ctx.fillRect(0, h - band, w, band);
  const size = Math.round(band * 0.34);
  ctx.font = `400 ${size}px ${FONT}`;
  ctx.fillStyle = '#ffffff';
  ctx.textBaseline = 'middle';
  const pad = band * 0.45;
  const y = h - band / 2;
  spaced(ctx, input.caption, w - pad, y, size * 0.12, 'right');
  ctx.fillStyle = 'rgba(255, 255, 255, 0.8)';
  ctx.font = `300 ${size}px ${FONT}`;
  const captionWidth = ctx.measureText(input.caption.toUpperCase()).width * 1.2;
  // Who/when only if it fits beside the caption.
  if (ctx.measureText(input.who).width + captionWidth + pad * 3 < w) {
    ctx.textAlign = 'left';
    ctx.fillText(input.who, pad, y);
  }
  return toJpeg(c);
}

/** Summary card: 1080 wide (a phone-friendly 4:5 or taller), as a JPEG. */
export async function renderSummaryCard(content: CardContent): Promise<Blob> {
  const W = 1080;
  const M = 72; // margin
  const inner = W - 2 * M;
  // Measure the note first: the card grows to fit it.
  const [, probe] = canvas(1, 1);
  probe.font = `300 34px ${FONT}`;
  const noteLines = content.note
    ? wrapText(content.note, inner, (s) => probe.measureText(s).width)
    : [];
  probe.font = `300 28px ${FONT}`;
  const subLines = wrapText(content.subtitle, inner, (s) => probe.measureText(s).width);
  probe.font = `300 24px ${FONT}`;
  const discLines = wrapText(content.disclaimer, inner, (s) => probe.measureText(s).width);

  const HEADER = 120;
  const tileH = 180;
  const rows = Math.ceil(content.metrics.length / 2);
  const titleBlock = 80 + 40 * subLines.length + 50;
  const noteBlock = noteLines.length ? 70 + noteLines.length * 48 + 30 : 0;
  const footer = 40 + 36 + discLines.length * 34 + M;
  const H = Math.max(1350, HEADER + M + titleBlock + rows * tileH + 50 + noteBlock + footer);

  const [c, ctx] = canvas(W, H);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, W, H);
  ctx.textBaseline = 'alphabetic';

  // Black bar, as in the app.
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, W, HEADER);
  ctx.fillStyle = '#ffffff';
  ctx.font = `300 34px ${FONT}`;
  spaced(ctx, 'SwingFrame', M, HEADER / 2 + 12, 8);
  ctx.font = `300 22px ${FONT}`;
  spaced(ctx, 'Swing report', W - M, HEADER / 2 + 8, 4, 'right');

  // Name and subtitle.
  let y = HEADER + M + 56;
  ctx.fillStyle = '#000000';
  ctx.font = `300 64px ${FONT}`;
  spaced(ctx, content.name, M, y, 6);
  y += 50;
  ctx.fillStyle = '#666666';
  ctx.font = `300 28px ${FONT}`;
  ctx.textAlign = 'left';
  for (const line of subLines) {
    ctx.fillText(line, M, y);
    y += 40;
  }
  y += 10;
  ctx.fillStyle = '#000000';
  ctx.fillRect(M, y, inner, 2);
  y += 2;

  // Metric tiles: two columns, hairline dividers.
  const colW = inner / 2;
  content.metrics.forEach((m, i) => {
    const col = i % 2;
    const row = Math.floor(i / 2);
    const x = M + col * colW + (col ? 32 : 0);
    const top = y + row * tileH;
    ctx.fillStyle = '#666666';
    ctx.font = `400 22px ${FONT}`;
    spaced(ctx, m.label, x, top + 52, 3);
    ctx.fillStyle = '#000000';
    ctx.font = `300 ${m.value.length > 12 ? 44 : 64}px ${FONT}`;
    ctx.textAlign = 'left';
    ctx.fillText(m.value, x, top + 128);
    if (m.low) {
      const vw = ctx.measureText(m.value).width;
      ctx.font = `500 20px ${FONT}`;
      const spacing = 3;
      const tw = [...'LOW'].reduce((w, ch) => w + ctx.measureText(ch).width + spacing, -spacing);
      const padX = 10;
      const tx = x + vw + 16;
      ctx.strokeStyle = '#000000';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(tx, top + 98, tw + 2 * padX, 32);
      spaced(ctx, 'low', tx + padX, top + 121, spacing);
    }
    ctx.fillStyle = '#e0e0e0';
    if (row < rows - 1) ctx.fillRect(M + col * colW, top + tileH - 1, colW, 1);
    if (col === 0) ctx.fillRect(M + colW, top + 24, 1, tileH - 48);
  });
  y += rows * tileH + 20;

  // Coach's note.
  if (noteLines.length) {
    ctx.fillStyle = '#000000';
    ctx.fillRect(M, y, inner, 2);
    y += 60;
    ctx.font = `400 22px ${FONT}`;
    ctx.fillStyle = '#666666';
    spaced(ctx, 'Coach’s note', M, y, 3);
    y += 54;
    ctx.fillStyle = '#000000';
    ctx.font = `300 34px ${FONT}`;
    ctx.textAlign = 'left';
    for (const line of noteLines) {
      ctx.fillText(line, M, y);
      y += 48;
    }
  }

  // Footer, pinned to the bottom.
  let fy = H - M - discLines.length * 34 - 36;
  ctx.fillStyle = '#e0e0e0';
  ctx.fillRect(M, fy - 40, inner, 1);
  ctx.fillStyle = '#000000';
  ctx.font = `400 24px ${FONT}`;
  ctx.textAlign = 'left';
  ctx.fillText(content.quality, M, fy);
  fy += 40;
  ctx.fillStyle = '#666666';
  ctx.font = `300 24px ${FONT}`;
  for (const line of discLines) {
    ctx.fillText(line, M, fy);
    fy += 34;
  }
  return toJpeg(c);
}
