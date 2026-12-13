/**
 * Swing charts (uPlot, MIT): turning speeds, hip–shoulder separation and hand
 * speed against time from contact, with the phases marked and the current
 * video frame shown. Monochrome to match the rest of the UI: series are told
 * apart by tone and dash, a legend and a label at each peak. Hovering one
 * chart moves the cursor on all three; tapping a chart moves the video there.
 */
import uPlot from 'uplot';
import 'uplot/dist/uPlot.min.css';
import type { SwingAnalysis } from '../analysis/swing';
import type { MechanicsResult, Metric } from '../model/types';
import { chartData, nearestIndex, nearestValueIndex } from './chart-data';
import type { ChartData } from './chart-data';
import { formatNumber } from './format';
import type { Unit } from './format';
import { PHASE_SHORT } from './phases-view';

const INK = '#000000';
const MUTED = '#666666';
const RULE = '#e0e0e0';
const MARK = '#b0b0b0';
const FONT = "'Helvetica Neue', Helvetica, Arial, sans-serif";

interface SeriesSpec {
  label: string;
  get: (d: ChartData) => (number | null)[];
  stroke: string;
  dash?: number[];
  /**
   * The peak the metrics report (same search window and interpolation as the
   * tiles), so the chart label always matches them. No time → placed on the
   * sample nearest the value.
   */
  peak: (m: MechanicsResult) => { value: Metric; timeMs?: Metric };
}

interface ChartSpec {
  title: string;
  about: string;
  unit: Unit;
  digits?: number;
  series: SeriesSpec[];
}

const CHARTS: ChartSpec[] = [
  {
    title: 'Turning speed',
    about:
      'How fast the pelvis, torso and lead arm turn. In a good sequence each peaks after, and higher than, the one before.',
    unit: 'degps',
    series: [
      {
        label: 'Pelvis',
        get: (d) => d.pelvisDegPerSec,
        stroke: INK,
        peak: (m) => ({
          value: m.angularVelocity.pelvisPeakDegPerSec,
          timeMs: m.angularVelocity.pelvisPeakTimeMs,
        }),
      },
      {
        label: 'Torso',
        get: (d) => d.torsoDegPerSec,
        stroke: INK,
        dash: [6, 4],
        peak: (m) => ({
          value: m.angularVelocity.torsoPeakDegPerSec,
          timeMs: m.angularVelocity.torsoPeakTimeMs,
        }),
      },
      {
        label: 'Lead arm',
        get: (d) => d.armDegPerSec,
        stroke: '#8a8a8a',
        peak: (m) => ({
          value: m.angularVelocity.armPeakDegPerSec,
          timeMs: m.angularVelocity.armPeakTimeMs,
        }),
      },
    ],
  },
  {
    title: 'Hip–shoulder separation',
    about: 'How far the hips have turned ahead of the shoulders, compared with the stance.',
    unit: 'deg',
    series: [
      {
        label: 'Separation',
        get: (d) => d.separationDeg,
        stroke: INK,
        peak: (m) => ({ value: m.separation.peakDeg, timeMs: m.separation.peakTimeMs }),
      },
    ],
  },
  {
    title: 'Hand speed',
    about: 'Speed of the hands relative to the hips (not bat speed).',
    unit: 'mph',
    digits: 1,
    series: [
      {
        label: 'Hands',
        get: (d) => d.handSpeedMph,
        stroke: INK,
        peak: (m) => ({ value: m.hands.peakSpeedMph }),
      },
    ],
  },
];

const SYNC_KEY = 'swingframe-charts';

export class ChartsView {
  private readonly root: HTMLElement;
  private readonly onSeek: (frame: number) => void;
  private plots: uPlot[] = [];
  private data: ChartData | null = null;
  private mechanics: MechanicsResult | null = null;
  private frame = -1;
  private readonly resize: ResizeObserver;

  constructor(root: HTMLElement, onSeek: (frame: number) => void) {
    this.root = root;
    this.onSeek = onSeek;
    this.resize = new ResizeObserver(() => this.fit());
  }

  clear(): void {
    this.plots.forEach((p) => p.destroy());
    this.plots = [];
    this.data = null;
    this.root.replaceChildren();
    this.resize.disconnect();
  }

  /** Draw the charts for an analysis; false if there is nothing to chart. */
  render(analysis: SwingAnalysis, frame: number): boolean {
    this.clear();
    const series = analysis.mechanics.series;
    this.data = series ? chartData(series, analysis.phases) : null;
    this.mechanics = analysis.mechanics.mechanics;
    if (!this.data || this.data.x.length < 2) return false;
    this.frame = frame;
    for (const spec of CHARTS) this.root.append(this.makeChart(spec, this.data));
    this.resize.observe(this.root);
    return true;
  }

  /** Move the current-frame line. */
  highlight(frame: number): void {
    if (frame === this.frame) return;
    this.frame = frame;
    this.plots.forEach((p) => p.redraw(false, false));
  }

  private width(): number {
    return Math.max(200, this.root.clientWidth);
  }
  private height(): number {
    return this.root.clientWidth < 600 ? 180 : 220;
  }

  private fit(): void {
    const size = { width: this.width(), height: this.height() };
    for (const p of this.plots) {
      if (p.width !== size.width || p.height !== size.height) p.setSize(size);
    }
  }

  private makeChart(spec: ChartSpec, d: ChartData): HTMLElement {
    const fig = document.createElement('figure');
    fig.className = 'chart';
    const cap = document.createElement('figcaption');
    const title = document.createElement('span');
    title.className = 'chart-title';
    title.textContent = spec.title;
    const about = document.createElement('span');
    about.className = 'chart-about';
    about.textContent = spec.about;
    cap.append(title, about);
    const holder = document.createElement('div');
    fig.append(cap, holder);

    const fmt = (v: number | null | undefined) =>
      v == null ? '–' : formatNumber(v, spec.unit, spec.digits);
    const axis = (values: uPlot.Axis['values']): uPlot.Axis => ({
      stroke: MUTED,
      font: `11px ${FONT}`,
      grid: { stroke: RULE, width: 1 },
      ticks: { stroke: RULE, width: 1, size: 4 },
      values,
    });
    const opts: uPlot.Options = {
      width: this.width(),
      height: this.height(),
      // Room above the plot for two rows of phase labels.
      padding: [30, 12, 0, 0],
      scales: { x: { time: false } },
      cursor: {
        sync: { key: SYNC_KEY, setSeries: false },
        drag: { x: false, y: false, setScale: false },
        points: { size: 8, width: 2, fill: '#ffffff' },
      },
      legend: { show: true, live: true },
      axes: [
        {
          ...axis((_u, vals) =>
            vals.map((v) =>
              d.marks.some((m) => m.name === 'contact') ? formatNumber(v, 'ms') : `${v / 1000} s`,
            ),
          ),
          label: d.marks.some((m) => m.name === 'contact') ? 'Time from contact' : 'Time',
          labelFont: `11px ${FONT}`,
          labelSize: 16,
          labelGap: 0,
          size: 28,
        },
        {
          ...axis((_u, vals) => vals.map((v) => formatNumber(v, spec.unit, 0))),
          size: 64,
        },
      ],
      series: [
        {
          label: 'Time',
          value: (_u, v) => formatNumber(v, 'ms'),
        },
        ...spec.series.map((s): uPlot.Series => ({
          label: s.label,
          stroke: s.stroke,
          width: 2,
          dash: s.dash,
          spanGaps: false,
          points: { size: 5, fill: s.stroke, stroke: s.stroke },
          value: (_u, v) => fmt(v),
        })),
      ],
      hooks: {
        draw: [(u) => this.drawOverlay(u, spec, d)],
      },
    };
    const data: uPlot.AlignedData = [d.x, ...spec.series.map((s) => s.get(d))];
    const plot = new uPlot(opts, data, holder);
    plot.over.addEventListener('click', () => {
      const idx = plot.cursor.idx ?? nearestIndex(d.x, plot.posToVal(plot.cursor.left ?? 0, 'x'));
      const f = d.frames[idx];
      if (f !== undefined) this.onSeek(f);
    });
    plot.over.title = 'Tap to show this moment in the video';
    this.plots.push(plot);
    return fig;
  }

  /** Phase lines and labels, the current frame, and a label at each series' peak. */
  private drawOverlay(u: uPlot, spec: ChartSpec, d: ChartData): void {
    const ctx = u.ctx;
    const pr = uPlot.pxRatio;
    const { left, top, width, height } = u.bbox;
    ctx.save();
    ctx.font = `${10 * pr}px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';

    // Phase marks: recessive hairlines; labels staggered on two rows when close.
    let lastRow0 = -Infinity;
    for (const m of d.marks) {
      const x = Math.round(u.valToPos(m.x, 'x', true)) + 0.5;
      ctx.strokeStyle = MARK;
      ctx.lineWidth = pr;
      ctx.beginPath();
      ctx.moveTo(x, top);
      ctx.lineTo(x, top + height);
      ctx.stroke();
      const row = x - lastRow0 < 22 * pr ? 1 : 0;
      if (row === 0) lastRow0 = x;
      ctx.fillStyle = MUTED;
      ctx.font = `${m.source === 'user' ? '500 ' : ''}${10 * pr}px ${FONT}`;
      ctx.fillText(PHASE_SHORT[m.name], x, top - (row === 0 ? 16 : 3) * pr);
    }

    // Current video frame.
    const fi = d.frames.indexOf(this.frame);
    if (fi >= 0) {
      const x = Math.round(u.valToPos(d.x[fi]!, 'x', true)) + 0.5;
      ctx.strokeStyle = INK;
      ctx.lineWidth = 1.5 * pr;
      ctx.beginPath();
      ctx.moveTo(x, top);
      ctx.lineTo(x, top + height);
      ctx.stroke();
    }

    // Peak markers and labels: name (if several series) and the value the
    // tiles report. All markers are drawn first and count as obstacles, so a
    // label never sits under another series' marker.
    if (!this.mechanics) {
      ctx.restore();
      return;
    }
    const m = this.mechanics;
    const peaks = spec.series.flatMap((s, si) => {
      if (!u.series[si + 1]?.show) return [];
      const { value, timeMs } = s.peak(m);
      if (value.value == null) return [];
      let at: number | null = timeMs?.value != null ? timeMs.value - d.zeroMs : null;
      if (at === null) {
        const i = nearestValueIndex(s.get(d), value.value);
        if (i < 0) return [];
        at = d.x[i]!;
      }
      if (at < d.x[0]! || at > d.x[d.x.length - 1]!) return [];
      const text =
        (spec.series.length > 1 ? `${s.label} ` : '') +
        formatNumber(value.value, spec.unit, spec.digits) +
        (value.confidence === 'low' ? ' (low)' : '');
      return [{ s, text, px: u.valToPos(at, 'x', true), py: u.valToPos(value.value, 'y', true) }];
    });
    type Box = { x0: number; x1: number; y0: number; y1: number };
    const placed: Box[] = [];
    for (const p of peaks) {
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(p.px, p.py, 6 * pr, 0, 2 * Math.PI);
      ctx.fill();
      ctx.fillStyle = p.s.stroke;
      ctx.beginPath();
      ctx.arc(p.px, p.py, 4 * pr, 0, 2 * Math.PI);
      ctx.fill();
      const r = 6 * pr;
      placed.push({ x0: p.px - r, x1: p.px + r, y0: p.py - r, y1: p.py + r });
    }
    ctx.font = `${11 * pr}px ${FONT}`;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    const h = 15 * pr;
    for (const p of peaks) {
      const w = ctx.measureText(p.text).width;
      const hits = (x0: number, y: number) =>
        placed.some((b) => x0 < b.x1 && x0 + w > b.x0 && y - h / 2 < b.y1 && y + h / 2 > b.y0);
      // Right of the marker, else left; moving down a line at a time until clear.
      const right = p.px + 9 * pr;
      const leftX = p.px - 9 * pr - w;
      const sides = [right, leftX].filter((x) => x >= left && x + w <= left + width);
      if (sides.length === 0) sides.push(Math.max(left, Math.min(right, left + width - w)));
      // Nearest clear spot: same height, then a line above, a line below, …
      const y0 = Math.min(Math.max(top + h / 2, p.py), top + height - h / 2);
      let best: { x0: number; y: number } | null = null;
      for (let k = 0; k < 16 && !best; k++) {
        const y = y0 + (k % 2 ? -1 : 1) * Math.ceil(k / 2) * h;
        if (y < top + h / 2 || y > top + height - h / 2) continue;
        const x0 = sides.find((x) => !hits(x, y));
        if (x0 !== undefined) best = { x0, y };
      }
      const { x0, y } = best ?? { x0: sides[0]!, y: y0 };
      placed.push({ x0, x1: x0 + w, y0: y - h / 2, y1: y + h / 2 });
      if (Math.abs(y - p.py) > h / 2) {
        // Moved away from its marker: a hairline leader keeps them together.
        const lx = x0 > p.px ? x0 - 2 * pr : x0 + w + 2 * pr;
        ctx.strokeStyle = MUTED;
        ctx.lineWidth = pr;
        ctx.beginPath();
        ctx.moveTo(p.px, p.py);
        ctx.lineTo(lx, y);
        ctx.stroke();
      }
      ctx.fillStyle = 'rgba(255,255,255,0.85)';
      ctx.fillRect(x0 - 2 * pr, y - h / 2, w + 4 * pr, h);
      ctx.fillStyle = INK;
      ctx.fillText(p.text, x0, y);
    }
    ctx.restore();
  }
}
