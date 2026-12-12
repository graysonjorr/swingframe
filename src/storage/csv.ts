/**
 * CSV export: one row per swing, every layer flattened (CHAIN_MODEL.md §6.5),
 * for offline modelling in R/Python/Excel.
 *
 * Columns come from a template record with every optional field present, so
 * the header is the same for every export regardless of which fields a given
 * swing has filled in. Nested keys are joined with "_"; each Metric becomes
 * `<path>` (value) and `<path>_conf` (confidence).
 */
import { emptyMechanics, emptyPhases, emptyQuality } from '../model/defaults';
import { PHASE_ORDER } from '../model/types';
import type { Metric, Player, SwingQuality, SwingRecord } from '../model/types';

type Cell = string | number | boolean | null;
export type CsvRow = Record<string, Cell>;

/** Every field, optional ones included; values are irrelevant (only the shape is used). */
function template(): SwingRecord {
  return {
    id: '',
    playerId: '',
    createdAt: '',
    schemaVersion: 0,
    video: {
      fps: 0,
      fpsSource: 'user',
      fileFps: null,
      timeScale: 1,
      durationMs: 0,
      width: 0,
      height: 0,
      view: 'other',
      batterHandedness: 'R',
    },
    analysis: {
      appVersion: '',
      metricsVersion: 0,
      analyzedAt: '',
      model: 'full',
      delegate: 'CPU',
      sampleFps: 0,
      signal: { maxGapSec: 0, windowSec: 0, order: 0 },
      vertical: 'camera',
      athleteSeed: { frameIndex: 0, candidateIndex: 0, source: 'auto' },
    },
    phases: emptyPhases(),
    quality: emptyQuality(),
    pitch: { drillType: 'tee', pitchType: 'FB', speedMph: 0, zone: 0 },
    timing: { tag: 'unknown' },
    mechanics: emptyMechanics(),
    bat: { batSpeedMph: 0, attackAngleDeg: 0, source: 'manual' },
    contact: { result: 'unknown', exitVeloMph: 0, launchAngleDeg: 0, source: 'other' },
    outcome: { description: '' },
    notes: '',
  };
}

const isObj = (x: unknown): x is Record<string, unknown> =>
  typeof x === 'object' && x !== null && !Array.isArray(x);
const isMetric = (x: unknown): x is Metric => isObj(x) && 'confidence' in x && 'value' in x;

function walk(tpl: unknown, actual: unknown, prefix: string, out: CsvRow): void {
  if (isMetric(tpl)) {
    const m = isMetric(actual) ? actual : null;
    out[prefix] = m?.value ?? null;
    out[`${prefix}_conf`] = m?.confidence ?? null;
    return;
  }
  if (isObj(tpl)) {
    const a = isObj(actual) ? actual : {};
    for (const key of Object.keys(tpl))
      walk(tpl[key], a[key], prefix ? `${prefix}_${key}` : key, out);
    return;
  }
  out[prefix] = actual === undefined ? null : (actual as Cell);
}

/** Flatten one swing into a CSV row (player name first, if given). */
export function flattenSwing(record: SwingRecord, player?: Player): CsvRow {
  const out: CsvRow = { player_name: player?.name ?? null };
  // Phases and quality get custom columns below.
  const tpl: Partial<SwingRecord> = template();
  delete tpl.phases;
  delete tpl.quality;
  walk(tpl, record, '', out);

  // Phases: one time column and one source column per event, in chain order.
  for (const p of PHASE_ORDER) {
    const e = record.phases?.events?.[p] ?? null;
    out[`phase_${p}_ms`] = e?.timeMs ?? null;
    out[`phase_${p}_source`] = e?.source ?? null;
  }
  out.phases_needsReview = record.phases?.needsReview ?? null;

  // Quality: scalars, plus the ids of any warnings/notes as a "|"-separated list.
  const qualityScalars: Partial<SwingQuality> = emptyQuality();
  delete qualityScalars.items;
  walk(qualityScalars, record.quality, 'quality', out);
  out.quality_items = (record.quality?.items ?? []).map((i) => i.id).join('|') || null;
  return out;
}

/** Column order shared by every export. */
export const CSV_COLUMNS: readonly string[] = Object.keys(flattenSwing(template()));

/**
 * Text cells that start with = + - @ (or tab/CR) are prefixed with an
 * apostrophe so spreadsheets don't evaluate them as formulas (CSV injection).
 * Numbers are never altered.
 */
function escapeCell(v: Cell): string {
  if (v === null) return '';
  if (typeof v !== 'string') return String(v);
  let s = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  if (/[",\r\n]/.test(s)) s = `"${s.replace(/"/g, '""')}"`;
  return s;
}

/** RFC 4180 CSV (CRLF line endings) with a header row. */
export function toCsv(rows: readonly CsvRow[], columns: readonly string[] = CSV_COLUMNS): string {
  const lines = [columns.map(escapeCell).join(',')];
  for (const r of rows) lines.push(columns.map((c) => escapeCell(r[c] ?? null)).join(','));
  return lines.join('\r\n') + '\r\n';
}

export function swingsToCsv(swings: readonly SwingRecord[], players: readonly Player[]): string {
  const byId = new Map(players.map((p) => [p.id, p]));
  return toCsv(swings.map((s) => flattenSwing(s, byId.get(s.playerId))));
}
