/**
 * What goes into the pictures sent to a player: which frames, their captions,
 * the summary card's text, file names. Pure (no DOM), so it's tested; the
 * canvas drawing is in render.ts.
 */
import { tagSummary } from '../analysis/context';
import { frameAtMs, phaseLabel } from '../analysis/swing';
import type { PhaseEvents, PhaseName, SwingRecord } from '../model/types';
import { PHASE_ORDER } from '../model/types';
import {
  HEADLINE,
  QUALITY_TEXT,
  formatRelativeToContact,
  showMetric,
  showSequence,
} from '../ui/format';

/** The phase whose (nearest) frame is `frame`, if any; later phases win ties. */
export function phaseAtFrame(
  frame: number,
  phases: PhaseEvents,
  realTimes: readonly number[],
): PhaseName | null {
  let found: PhaseName | null = null;
  for (const name of PHASE_ORDER) {
    const e = phases.events[name];
    if (e && frameAtMs(realTimes, e.timeMs) === frame) found = name;
  }
  return found;
}

/** Frame index of a phase, or null if it wasn't found. */
export function frameOfPhase(
  name: PhaseName,
  phases: PhaseEvents,
  realTimes: readonly number[],
): number | null {
  const e = phases.events[name];
  return e ? frameAtMs(realTimes, e.timeMs) : null;
}

/**
 * Frames to send by default: every frame with drawings; with none, foot plant
 * and contact (the two moments coaches most often show).
 */
export function defaultFrames(
  annotated: readonly number[],
  phases: PhaseEvents,
  realTimes: readonly number[],
): number[] {
  if (annotated.length) return [...annotated];
  const picks = (['footPlant', 'contact'] as const)
    .map((n) => frameOfPhase(n, phases, realTimes))
    .filter((f): f is number => f !== null);
  return [...new Set(picks)].sort((a, b) => a - b);
}

/** "Contact" or "Frame 102 · 50 ms before contact". */
export function frameCaption(
  frame: number,
  phases: PhaseEvents,
  realTimes: readonly number[],
): string {
  const phase = phaseAtFrame(frame, phases, realTimes);
  if (phase) return phaseLabel(phase);
  const t = realTimes[frame];
  const contact = phases.events.contact?.timeMs ?? null;
  return (
    `Frame ${frame + 1}` + (t == null ? '' : ` · ${formatRelativeToContact(t * 1000, contact)}`)
  );
}

export interface CardMetric {
  label: string;
  value: string;
  low: boolean;
}

export interface CardContent {
  name: string;
  /** Date · bats · tags. */
  subtitle: string;
  metrics: CardMetric[];
  note: string | null;
  /** Data quality and how far apart frames were. */
  quality: string;
  disclaimer: string;
}

const formatDate = (d: Date) =>
  d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

/** The summary card's text, from a swing record (saved or not). */
export function cardContent(record: SwingRecord, name: string): CardContent {
  const m = record.mechanics;
  const contactMs = record.phases.events.contact?.timeMs ?? null;
  const metrics: CardMetric[] = HEADLINE.map((spec) => {
    const shown = showMetric(spec, m, contactMs);
    return { label: spec.label, value: shown.text, low: shown.confidence === 'low' };
  });
  const seq = showSequence(m);
  // Sequence goes third, after the two turning speeds it is about.
  metrics.splice(3, 0, {
    label: 'Kinematic sequence',
    value: seq.text,
    low: seq.confidence === 'low',
  });

  const bats = record.video.batterHandedness === 'R' ? 'Bats right' : 'Bats left';
  const tags = tagSummary(record);
  const fps = Math.round(record.video.fps);
  return {
    name,
    subtitle: [formatDate(new Date(record.createdAt)), bats, tags].filter(Boolean).join(' · '),
    metrics,
    note: record.notes?.trim() || null,
    quality: `${QUALITY_TEXT[record.quality.overall]} · ${fps} frames per second`,
    disclaimer:
      'Measured from one camera by SwingFrame — estimates, not lab numbers. “Low” values are less certain.',
  };
}

/**
 * Split text into lines no wider than `maxWidth`, using `measure` for widths.
 * A single word wider than the line is kept whole on its own line.
 */
export function wrapText(text: string, maxWidth: number, measure: (s: string) => number): string[] {
  const lines: string[] = [];
  for (const para of text.split(/\r?\n/)) {
    let line = '';
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word;
      if (line && measure(next) > maxWidth) {
        lines.push(line);
        line = word;
      } else {
        line = next;
      }
    }
    lines.push(line);
  }
  // Drop blank lines at the end.
  while (lines.length > 1 && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

/** A safe, readable file-name part: "Ana María" → "ana-maria". */
export function slug(text: string): string {
  return (
    text
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'player'
  );
}

/** "swingframe-ana-2026-12-13-2-contact.jpg" */
export function pictureName(name: string, date: Date, index: number, caption: string): string {
  const day = date.toISOString().slice(0, 10);
  return `swingframe-${slug(name)}-${day}-${index}-${slug(caption)}.jpg`;
}

export function cardName(name: string, date: Date): string {
  return `swingframe-${slug(name)}-${date.toISOString().slice(0, 10)}-summary.jpg`;
}
