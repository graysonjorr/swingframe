import { describe, expect, it } from 'vitest';
import type { Metric, PhaseEvents, PhaseName } from '../model/types';
import { PHASE_ORDER } from '../model/types';
import { LM } from '../pose/skeleton';
import type { PoseFrame } from '../pose/types';
import { computeMechanics } from '../metrics/mechanics';
import { fullSwingSpec, pulse, smoothstep, syntheticSwing } from '../metrics/synthetic';
import type { SwingSpec } from '../metrics/synthetic';
import {
  biggestTurn,
  detectPhases,
  orderViolations,
  peakWithin,
  riseStart,
  settleTime,
} from './detect';

/*
 * Expected event times for fullSwingSpec, worked out from its profiles
 * (src/metrics/synthetic.ts), leg length ≈ 1.0 m:
 *  - stride 0.45·smoothstep(0.35, 0.6): foot speed 10.8·x(1−x) m/s crosses
 *    0.5 leg/s at x = 0.046 → stride start 0.361 s, foot plant 0.589 s.
 *  - pelvis pulse peaking at 0.70 s, σ 30 ms: 30% of peak at
 *    0.70 − 0.03·√(2 ln(1/0.3)) = 0.653 s → launch.
 *  - hand pulse peaking at 0.78 s → contact.
 *  - hands drift back 0.08 m over smoothstep(0.25, 0.4): onset at 0.25 s; the
 *    detector reports where they've moved 20% of the 3%-of-leg threshold,
 *    x ≈ 0.16 → 0.274 s.
 *  - everything still before 0.25 s → stance at the first frame.
 * Thresholds are read on smoothed series (see detect.ts), which widens a
 * bump and moves crossings a little earlier: up to ~8 ms here. TOL allows
 * for that (about 2 frames at 240 fps).
 */
const TOL = 0.01;
const EXPECTED: Record<PhaseName, number> = {
  stance: 0,
  loadStart: 0.274,
  strideStart: 0.361,
  footPlant: 0.589,
  launch: 0.653,
  contact: 0.78,
  followThrough: 1.08,
};

function detect(spec: SwingSpec, tweak?: (frames: PoseFrame[], times: number[]) => void) {
  const s = syntheticSwing(spec);
  tweak?.(s.frames, s.realTimes);
  const d = detectPhases({
    filled: s.frames,
    realTimes: s.realTimes,
    handedness: spec.handedness,
    videoWidth: s.videoWidth,
    videoHeight: s.videoHeight,
  });
  return { ...d, s };
}

const sec = (p: PhaseEvents, n: PhaseName) => {
  const e = p.events[n];
  return e ? e.timeMs / 1000 : null;
};

function expectNear(p: PhaseEvents, tolSec: number, stanceMax: number) {
  for (const n of PHASE_ORDER) {
    const t = sec(p, n);
    expect(t, n).not.toBeNull();
    if (n === 'stance') expect(t!).toBeLessThanOrEqual(stanceMax);
    else expect(Math.abs(t! - EXPECTED[n]), `${n} at ${t}`).toBeLessThanOrEqual(tolSec);
    expect(p.events[n]!.source).toBe('auto');
  }
  expect(p.needsReview).toBe(false);
}

describe('detectPhases on a synthetic swing', () => {
  for (const h of ['R', 'L'] as const) {
    it(`finds every phase at 240 fps (${h === 'R' ? 'right' : 'left'}-handed)`, () => {
      const { phases, notes } = detect(fullSwingSpec({ handedness: h }));
      expectNear(phases, TOL, 0.1);
      expect(notes).toEqual([]);
    });
  }

  it('stays within a frame or so at 30 fps', () => {
    const { phases } = detect(fullSwingSpec({ fps: 30 }));
    expectNear(phases, 1 / 30, 0.1);
  });

  it('anchors on the real swing, not a smaller earlier hip turn', () => {
    // A 20° hip waggle at 0.15 s (≈ 200 deg/s) before the 1,300 deg/s swing.
    const base = fullSwingSpec();
    const { phases, swing } = detect(
      fullSwingSpec({ pelvisDeg: (t) => base.pelvisDeg(t) + pulse(20, 0.15, 0.04)(t) }),
    );
    expect(swing!.pelvisPeakSec).toBeCloseTo(0.7, 2);
    expect(Math.abs(sec(phases, 'launch')! - EXPECTED.launch)).toBeLessThanOrEqual(TOL);
  });

  it('anchors on a real turn, not on fast back-and-forth noise', () => {
    // After the swing, the hips flick ±25° every frame for 50 ms: very fast,
    // but no net turn (like labels flickering when the hitter turns away).
    const base = fullSwingSpec();
    const { phases, swing } = detect(
      fullSwingSpec({
        pelvisDeg: (t) =>
          base.pelvisDeg(t) + (t > 1.0 && t < 1.05 ? 25 * (Math.round(t * 240) % 2) : 0),
      }),
    );
    expect(swing!.pelvisPeakSec).toBeCloseTo(0.7, 2);
    expect(Math.abs(sec(phases, 'launch')! - EXPECTED.launch)).toBeLessThanOrEqual(TOL);
  });

  it('estimates foot plant from the dip when the back foot pivots right after it', () => {
    // The feet keep moving apart from 0.61 s (back foot turning), so they're
    // never still together for 50 ms before the swing.
    const { phases, notes } = detect(
      fullSwingSpec({
        strideM: (t) => 0.45 * smoothstep(0.35, 0.6)(t) + 0.1 * smoothstep(0.61, 0.75)(t),
      }),
    );
    expect(Math.abs(sec(phases, 'footPlant')! - 0.6)).toBeLessThanOrEqual(0.02);
    expect(phases.needsReview).toBe(false);
    expect(notes.join(' ')).toMatch(/Foot plant estimated/);
  });

  it('ignores frames whose left/right labels are uncertain', () => {
    // Exchange left and right for 20 ms before foot plant: read as-is, the
    // pelvis would jump 180° there, faster than the real swing.
    const { phases } = detect(fullSwingSpec(), (frames, times) => {
      frames.forEach((f, i) => {
        if (times[i]! < 0.5 || times[i]! > 0.52) return;
        const w = [...f.worldLandmarks!];
        [w[LM.left_hip], w[LM.right_hip]] = [w[LM.right_hip]!, w[LM.left_hip]!];
        frames[i] = { ...f, worldLandmarks: w, labelsUncertain: true };
      });
    });
    expectNear(phases, TOL, 0.1);
  });
});

describe('when a phase is missing', () => {
  it('finds no swing when the hips never turn fast', () => {
    const { phases, notes, swing } = detect(fullSwingSpec({ pelvisDeg: () => 0 }));
    for (const n of PHASE_ORDER) expect(phases.events[n], n).toBeNull();
    expect(phases.needsReview).toBe(true);
    expect(swing).toBeNull();
    expect(notes.join(' ')).toMatch(/No swing found/);
  });

  it('flags review with no stride, but still finds launch and contact', () => {
    const { phases, notes } = detect(fullSwingSpec({ strideM: () => 0 }));
    expect(phases.events.strideStart).toBeNull();
    expect(phases.events.footPlant).toBeNull();
    expect(Math.abs(sec(phases, 'launch')! - EXPECTED.launch)).toBeLessThanOrEqual(TOL);
    expect(Math.abs(sec(phases, 'contact')! - EXPECTED.contact)).toBeLessThanOrEqual(TOL);
    expect(phases.needsReview).toBe(true);
    expect(notes.join(' ')).toMatch(/No stride/);
  });

  it('leaves out load start, without flagging, when the hands never load', () => {
    const { phases, notes } = detect(fullSwingSpec({ handLoadM: () => 0 }));
    expect(phases.events.loadStart).toBeNull();
    expect(phases.needsReview).toBe(false);
    expect(notes.join(' ')).toMatch(/No load/);
  });

  it('flags review when the athlete is never still before the stride', () => {
    // Hands bobbing at up to 1 m/s throughout: never still for 150 ms.
    const base = fullSwingSpec();
    const { phases, notes } = detect(
      fullSwingSpec({ handLoadM: (t) => base.handLoadM(t) + 0.1 * Math.sin(10 * t) }),
    );
    expect(phases.events.stance).toBeNull();
    expect(phases.needsReview).toBe(true);
    expect(notes.join(' ')).toMatch(/No stance/);
  });
});

describe('helpers', () => {
  const ev = (t: Partial<Record<PhaseName, number>>): PhaseEvents['events'] =>
    Object.fromEntries(
      PHASE_ORDER.map((n) => [n, t[n] == null ? null : { timeMs: t[n]!, source: 'auto' }]),
    ) as PhaseEvents['events'];

  it('orderViolations names events earlier than one before them', () => {
    expect(orderViolations(ev({ stance: 0, footPlant: 500, launch: 600, contact: 700 }))).toEqual(
      [],
    );
    expect(orderViolations(ev({ stance: 0, footPlant: 650, launch: 600, contact: 700 }))).toEqual([
      'launch',
    ]);
    // Missing events are skipped; equal times are in order.
    expect(orderViolations(ev({ stance: 0, launch: 600, contact: 600 }))).toEqual([]);
  });

  const t = [0, 1, 2, 3, 4, 5, 6, 7];
  it('riseStart interpolates the crossing on the way back from a peak', () => {
    expect(riseStart([0, 0, 1, 3, 5, 3, 1, 0], t, 4, 2)).toBeCloseTo(2.5);
    expect(riseStart([3, 3, 5], [0, 1, 2], 2, 2)).toBeNull();
    expect(riseStart([0, null, 3, 5], [0, 1, 2, 3], 3, 2)).toBeNull();
  });

  it('peakWithin treats a local peak on the window edge as a real peak', () => {
    const v = [0, 1, 6, 4, 2, 9];
    const tt = [0, 1, 2, 3, 4, 5];
    // 6 at t=2 is the first sample of [2, 4] but higher than the 1 before it.
    const p = peakWithin(v, tt, 2, 4)!;
    expect(p.atWindowEdge).toBe(false);
    expect(p.timeSec).toBeCloseTo(2 + (1 - 4) / (2 * (1 - 12 + 4)) / 1);
    // A peak inside the window is found as usual.
    expect(peakWithin(v, tt, 0, 3)!.index).toBe(2);
    // Rising into the edge: the value outside is higher, so it stays "at edge".
    expect(peakWithin(v, tt, 3, 4)!.atWindowEdge).toBe(true);
  });

  it('biggestTurn finds the largest net rise within the window', () => {
    const tt = [0, 1, 2, 3, 4, 5, 6];
    // A 40-high spike at t=1 nets nothing; the steady climb from t=3 nets 30.
    const d = [0, 40, 0, 0, 10, 20, 30];
    expect(biggestTurn(d, tt, 3)).toEqual({ deg: 30, fromSec: 3, toSec: 6 });
    expect(biggestTurn([null, null], [0, 1], 1)).toBeNull();
  });

  it('settleTime needs the value to stay low for the hold time', () => {
    const v = [5, 1, 5, 4, 1, 1, 1, 1];
    expect(settleTime(v, t, 0, 7, 2, 0)).toBeCloseTo(0.75);
    expect(settleTime(v, t, 0, 7, 2, 2)).toBeCloseTo(3 + 2 / 3);
    expect(settleTime(v, t, 0, 7, 2, 10)).toBeNull();
  });
});

describe('detected phases feed the mechanics', () => {
  it('gives every metric "ok" end to end', () => {
    const spec = fullSwingSpec();
    const { phases, s } = detect(spec);
    const { mechanics } = computeMechanics({
      filled: s.frames,
      smoothed: s.frames,
      realTimes: s.realTimes,
      handedness: spec.handedness,
      phases,
      videoWidth: s.videoWidth,
      videoHeight: s.videoHeight,
      view: 'open_side',
    });
    const all: Metric[] = Object.values(mechanics).flatMap((g) =>
      Object.values(g as Record<string, unknown>).filter(
        (x): x is Metric => typeof x === 'object' && x !== null,
      ),
    );
    for (const x of all) expect(x.confidence, JSON.stringify(x)).toBe('ok');
  });
});
