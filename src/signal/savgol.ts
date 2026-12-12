/**
 * Confidence-weighted Savitzky–Golay smoothing and differentiation.
 *
 * For every sample we fit a low-order polynomial, by weighted least squares,
 * to the samples in a window around it, and take the fitted value (and its
 * slope, for velocity) at that sample. With equal weights this is exactly the
 * classic Savitzky–Golay filter.
 *
 * Why Savitzky–Golay: we have the whole clip before analysing, so we can use
 * a zero-lag (centred) filter; and a local polynomial preserves peak height
 * and timing much better than a moving average or a causal filter such as One
 * Euro — peaks (peak separation, peak rotation speed) are what the metrics
 * report. The fitted polynomial also gives derivatives directly.
 *
 * Weights: samples the model was unsure about (low visibility, e.g. blurred
 * hands at contact) or interpolated across a gap get less say in the fit.
 *
 * Edges: near the ends of a run the window is shifted inwards (asymmetric)
 * rather than padded, and the polynomial is evaluated off-centre.
 */

export interface SmoothOptions {
  /** Window length in seconds (converted to an odd number of frames). */
  windowSec: number;
  /** Polynomial order (2 = quadratic). */
  order: number;
}

export interface SmoothedSeries {
  value: (number | null)[];
  /** First derivative, units per second. */
  d1: (number | null)[];
}

/**
 * Window length in frames for `windowSec` at frame interval `dt`: the nearest
 * odd number, and at least order + 1 (rounded up to odd). When that minimum
 * is all the frame rate allows, the fit passes through every point — i.e. no
 * smoothing — which is the honest outcome at low frame rates.
 */
export function windowFrames(windowSec: number, dt: number, order: number): number {
  const minimum = order + 1 + ((order + 1) % 2 === 0 ? 1 : 0);
  if (!(dt > 0)) return minimum;
  let n = Math.round(windowSec / dt);
  if (n % 2 === 0) n += 1;
  return Math.max(n, minimum);
}

/**
 * Solve the (p+1)×(p+1) system M x = rhs in place, where M is given row-major
 * in `M` (overwritten) and `rhs` is overwritten with the solution. Gaussian
 * elimination with partial pivoting. Returns false if singular.
 */
function solveInPlace(M: Float64Array, rhs: Float64Array, n: number): boolean {
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r * n + c]!) > Math.abs(M[p * n + c]!)) p = r;
    if (Math.abs(M[p * n + c]!) < 1e-12) return false;
    if (p !== c) {
      for (let k = 0; k < n; k++) {
        const t = M[c * n + k]!;
        M[c * n + k] = M[p * n + k]!;
        M[p * n + k] = t;
      }
      const t = rhs[c]!;
      rhs[c] = rhs[p]!;
      rhs[p] = t;
    }
    for (let r = c + 1; r < n; r++) {
      const f = M[r * n + c]! / M[c * n + c]!;
      for (let k = c; k < n; k++) M[r * n + k] = M[r * n + k]! - f * M[c * n + k]!;
      rhs[r] = rhs[r]! - f * rhs[c]!;
    }
  }
  for (let r = n - 1; r >= 0; r--) {
    let acc = rhs[r]!;
    for (let k = r + 1; k < n; k++) acc -= M[r * n + k]! * rhs[k]!;
    rhs[r] = acc / M[r * n + r]!;
  }
  return true;
}

export interface RunResult {
  value: number[];
  d1: number[];
}

/**
 * Smooth several series that share sample times and weights (e.g. the x, y, z
 * of one landmark) in one pass: the weighted normal matrix depends only on the
 * weights, so it is built once per sample and applied to every series.
 */
export function smoothRuns(
  series: readonly (readonly number[])[],
  weights: readonly number[],
  dt: number,
  { windowSec, order }: SmoothOptions,
): RunResult[] {
  const n = weights.length;
  // Largest odd window that fits in the run.
  const w = Math.min(windowFrames(windowSec, dt, order), n % 2 ? n : n - 1);
  const p = Math.min(order, w - 1);
  const out = series.map((v) => ({ value: [...v], d1: new Array<number>(n).fill(Number.NaN) }));

  // Runs of 1–2 samples: nothing to fit; keep values, slope by difference if possible.
  if (w < 3) {
    out.forEach((o, si) => {
      for (let i = 0; i < n; i++) o.d1[i] = finiteDiff(series[si]!, i, dt);
    });
    return out;
  }

  const m = p + 1;
  const half = (w - 1) / 2;
  const scale = Math.max(half, 1); // offsets scaled to about [-1, 1] for conditioning
  const moments = new Float64Array(2 * p + 1);
  const M = new Float64Array(m * m);
  const rhs = series.map(() => new Float64Array(m));
  const pow = new Float64Array(2 * p + 1);

  for (let i = 0; i < n; i++) {
    const start = Math.min(Math.max(i - half, 0), n - w);
    moments.fill(0);
    for (const r of rhs) r.fill(0);
    // Weighted least squares in u = (j - i) / scale: M[r][c] = Σ w·u^(r+c), rhs[r] = Σ w·u^r·y.
    for (let j = start; j < start + w; j++) {
      const u = (j - i) / scale;
      const wt = weights[j]!;
      pow[0] = wt;
      for (let k = 1; k <= 2 * p; k++) pow[k] = pow[k - 1]! * u;
      for (let k = 0; k <= 2 * p; k++) moments[k] = moments[k]! + pow[k]!;
      for (let si = 0; si < series.length; si++) {
        const y = series[si]![j]!;
        const r = rhs[si]!;
        for (let k = 0; k < m; k++) r[k] = r[k]! + pow[k]! * y;
      }
    }
    for (let si = 0; si < series.length; si++) {
      for (let r = 0; r < m; r++) for (let c = 0; c < m; c++) M[r * m + c] = moments[r + c]!;
      const beta = rhs[si]!;
      const o = out[si]!;
      if (!solveInPlace(M, beta, m)) {
        o.d1[i] = finiteDiff(series[si]!, i, dt);
        continue;
      }
      o.value[i] = beta[0]!;
      o.d1[i] = p >= 1 ? beta[1]! / (scale * dt) : finiteDiff(series[si]!, i, dt);
    }
  }
  return out;
}

/** Smooth one contiguous run of samples (no nulls) taken every `dt` seconds. */
export function smoothRun(
  values: readonly number[],
  weights: readonly number[],
  dt: number,
  options: SmoothOptions,
): RunResult {
  return smoothRuns([values], weights, dt, options)[0]!;
}

/** Central difference (one-sided at the ends). */
function finiteDiff(v: readonly number[], i: number, dt: number): number {
  if (v.length < 2) return Number.NaN;
  if (i === 0) return (v[1]! - v[0]!) / dt;
  if (i === v.length - 1) return (v[i]! - v[i - 1]!) / dt;
  return (v[i + 1]! - v[i - 1]!) / (2 * dt);
}

/**
 * Smooth series that may contain nulls. Each contiguous non-null run is
 * smoothed on its own — data is never smoothed across a gap. All series must
 * share the null pattern of the first one (e.g. x, y, z of one landmark).
 * Assumes roughly uniform sampling (true for our deterministic frame sampling).
 */
export function smoothSeriesMulti(
  series: readonly (readonly (number | null)[])[],
  times: readonly number[],
  options: SmoothOptions,
  weights?: readonly number[],
): SmoothedSeries[] {
  const first = series[0] ?? [];
  const out: SmoothedSeries[] = series.map(() => ({
    value: new Array<number | null>(first.length).fill(null),
    d1: new Array<number | null>(first.length).fill(null),
  }));
  let i = 0;
  while (i < first.length) {
    if (first[i] == null) {
      i++;
      continue;
    }
    const start = i;
    while (i < first.length && first[i] != null) i++;
    const runTimes = times.slice(start, i);
    const dt = runTimes.length > 1 ? (runTimes.at(-1)! - runTimes[0]!) / (runTimes.length - 1) : 1;
    const wts = weights ? weights.slice(start, i) : runTimes.map(() => 1);
    const runs = smoothRuns(
      series.map((v) => v.slice(start, i) as number[]),
      wts,
      dt,
      options,
    );
    runs.forEach((r, si) => {
      for (let k = 0; k < r.value.length; k++) {
        out[si]!.value[start + k] = r.value[k]!;
        out[si]!.d1[start + k] = Number.isFinite(r.d1[k]) ? r.d1[k]! : null;
      }
    });
  }
  return out;
}

/** Single-series convenience wrapper around smoothSeriesMulti. */
export function smoothSeries(
  values: readonly (number | null)[],
  times: readonly number[],
  options: SmoothOptions,
  weights?: readonly number[],
): SmoothedSeries {
  return smoothSeriesMulti([values], times, options, weights)[0]!;
}
