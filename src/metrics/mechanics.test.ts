import { describe, expect, it } from 'vitest';
import type { MechanicsResult, Metric } from '../model/types';
import { LM } from '../pose/skeleton';
import type { PoseFrame } from '../pose/types';
import { computeMechanics, valueAt } from './mechanics';
import type { MechanicsInput, MetricsOptions } from './mechanics';
import { side } from './sides';
import {
  DEFAULT_EVENTS,
  fullSwingSpec,
  pulse,
  pulsePeakRate,
  smoothstep,
  swingSpec,
  syntheticSwing,
} from './synthetic';
import type { SwingSpec } from './synthetic';

function run(
  spec: SwingSpec,
  options: Partial<MetricsOptions> = {},
  tweak?: (i: MechanicsInput) => void,
) {
  const s = syntheticSwing(spec);
  const input: MechanicsInput = {
    filled: s.frames,
    smoothed: s.frames,
    realTimes: s.realTimes,
    handedness: spec.handedness,
    phases: s.phases,
    videoWidth: s.videoWidth,
    videoHeight: s.videoHeight,
    view: 'open_side',
  };
  tweak?.(input);
  return computeMechanics(input, options);
}
const val = (m: Metric) => m.value!;

describe('side()', () => {
  it('maps lead/back to left/right by handedness', () => {
    expect(side('R', 'lead', 'hip')).toBe(LM.left_hip);
    expect(side('R', 'back', 'ankle')).toBe(LM.right_ankle);
    expect(side('L', 'lead', 'knee')).toBe(LM.right_knee);
    expect(side('L', 'back', 'shoulder')).toBe(LM.left_shoulder);
  });
});

describe('rotation and angular velocity (§3.1, §3.3)', () => {
  // Pelvis still until 0.5 s, then turning toward the pitcher at a constant
  // 600 deg/s: 180° at contact (0.8 s), past 180° after it.
  const spec = (h: 'R' | 'L') =>
    swingSpec({ handedness: h, pelvisDeg: (t) => (t < 0.5 ? 0 : 600 * (t - 0.5)) });

  for (const h of ['R', 'L'] as const) {
    it(`measures 600 deg/s and unwraps past 180° (${h === 'R' ? 'right' : 'left'}-handed)`, () => {
      const { mechanics: m, series } = run(spec(h));
      expect(val(m.angularVelocity.pelvisPeakDegPerSec)).toBeCloseTo(600, 0);
      expect(val(m.pelvisRotation.atFootPlantDeg)).toBeCloseTo(60, 1);
      expect(val(m.pelvisRotation.atContactDeg)).toBeCloseTo(180, 1);
      // No 360° jump anywhere in the series.
      const deg = series!.pelvisDeg;
      for (let i = 1; i < deg.length; i++) expect(Math.abs(deg[i]! - deg[i - 1]!)).toBeLessThan(5);
      expect(valueAt(deg, series!.timeSec, 0.84)).toBeCloseTo(204, 0);
    });
  }

  it('counts rotation toward the pitcher as positive', () => {
    const { mechanics: m } = run(swingSpec({ pelvisDeg: (t) => 45 * smoothstep(0.6, 0.7)(t) }));
    expect(val(m.pelvisRotation.atContactDeg)).toBeCloseTo(45, 1);
  });
});

describe('separation (§3.2)', () => {
  it('a fixed 30° hip–shoulder offset is 30° absolute and 0° change from stance', () => {
    const turn = (t: number) => 90 * smoothstep(0.62, 0.78)(t);
    const { mechanics: m, series } = run(
      swingSpec({ pelvisDeg: turn, torsoDeg: (t) => turn(t) - 30 }),
    );
    for (const v of series!.separationAbsDeg) expect(v).toBeCloseTo(30, 6);
    for (const v of series!.separationDeg) expect(v).toBeCloseTo(0, 6);
    expect(val(m.separation.absoluteAtFootPlantDeg)).toBeCloseTo(30, 6);
    expect(val(m.separation.atFootPlantDeg)).toBeCloseTo(0, 6);
  });

  it('hips leading the shoulders by 30° at foot plant', () => {
    const { mechanics: m } = run(
      swingSpec({
        pelvisDeg: (t) => 40 * smoothstep(0.35, 0.55)(t),
        torsoDeg: (t) => 10 * smoothstep(0.35, 0.55)(t),
      }),
    );
    expect(val(m.separation.atFootPlantDeg)).toBeCloseTo(30, 3);
    // The smoothing overshoots a sharp corner in the motion by a fraction of a degree.
    expect(val(m.separation.peakDeg)).toBeCloseTo(30, 0);
  });

  it('finds the peak and its time between stride start and contact', () => {
    // Separation rises to 25° at 0.6 s, then closes as the shoulders catch up.
    const { mechanics: m } = run(
      swingSpec({
        pelvisDeg: (t) => 25 * smoothstep(0.4, 0.6)(t) + 60 * smoothstep(0.6, 0.8)(t),
        torsoDeg: (t) => 85 * smoothstep(0.6, 0.8)(t),
      }),
    );
    expect(val(m.separation.peakDeg)).toBeGreaterThan(24);
    expect(val(m.separation.peakDeg)).toBeLessThan(26.5);
    expect(Math.abs(val(m.separation.peakTimeMs) - 610)).toBeLessThan(25);
  });
});

describe('kinematic sequence (§3.4)', () => {
  // Gaussian speed pulses 20 ms apart: pelvis, then torso, then arm.
  const seq = (fps: number, tp = 0.7, tt = 0.72, ta = 0.74) =>
    swingSpec({
      fps,
      pelvisDeg: pulse(60, tp, 0.03),
      torsoDeg: pulse(60, tt, 0.03),
      armDeg: pulse(90, ta, 0.03),
    });

  it('orders peaks 20 ms apart at 240 fps', () => {
    const { mechanics: m } = run(seq(240));
    expect(m.sequence.order).toBe('in_sequence');
    expect(val(m.sequence.gapPelvisTorsoMs)).toBeCloseTo(20, 0);
    expect(val(m.sequence.gapTorsoArmMs)).toBeCloseTo(20, 0);
    expect(val(m.angularVelocity.pelvisPeakTimeMs)).toBeCloseTo(700, 0);
  });

  it('calls the same swing indeterminate at 30 fps', () => {
    const { mechanics: m } = run(seq(30));
    expect(m.sequence.order).toBe('indeterminate');
    expect(m.sequence.gapPelvisTorsoMs.note).toContain('too close');
  });

  it('detects an out-of-sequence swing', () => {
    const { mechanics: m } = run(seq(240, 0.73, 0.7, 0.76));
    expect(m.sequence.order).toBe('out_of_sequence');
    expect(val(m.sequence.gapPelvisTorsoMs)).toBeCloseTo(-30, 0);
  });

  it('reports peak speeds and gains', () => {
    const { mechanics: m } = run(seq(240));
    const peak = pulsePeakRate(60, 0.03);
    // Order-3 smoothing keeps ~99% of a 30 ms-wide speed peak.
    expect(val(m.angularVelocity.pelvisPeakDegPerSec)).toBeGreaterThan(peak * 0.98);
    expect(val(m.angularVelocity.pelvisPeakDegPerSec)).toBeLessThan(peak * 1.01);
    expect(val(m.angularVelocity.armPeakDegPerSec) / pulsePeakRate(90, 0.03)).toBeCloseTo(
      val(m.angularVelocity.pelvisPeakDegPerSec) / peak,
      2,
    );
    expect(val(m.sequence.gainTorsoPelvis)).toBeCloseTo(1, 2);
    expect(val(m.sequence.gainArmTorso)).toBeCloseTo(1.5, 2);
    expect(m.angularVelocity.armPeakDegPerSec.note).toContain('Proxy');
  });
});

describe('lead knee (§3.5)', () => {
  it('reads 90° bent at foot plant and 0° straight at contact', () => {
    const { mechanics: m } = run(swingSpec({ leadKneeFlexionDeg: (t) => (t < 0.7 ? 90 : 0) }));
    expect(val(m.leadKnee.flexionAtFootPlantDeg)).toBeCloseTo(90, 6);
    expect(val(m.leadKnee.flexionAtContactDeg)).toBeCloseTo(0, 4);
    expect(val(m.leadKnee.changeDeg)).toBeCloseTo(-90, 4);
  });
});

describe('stride (§3.6)', () => {
  it('is the lead foot travel over leg length, and 2D agrees', () => {
    const { mechanics: m } = run(swingSpec({ strideM: (t) => 0.5 * smoothstep(0.35, 0.58)(t) }));
    const leg = Math.hypot(0.1, 0.9);
    expect(val(m.stride.normalized)).toBeCloseTo(0.5 / leg, 4);
    expect(m.stride.normalized.confidence).toBe('ok');
  });

  it('is unaffected by the hips moving (world points are hip-centred)', () => {
    const base = run(swingSpec({ strideM: (t) => 0.5 * smoothstep(0.35, 0.58)(t) }));
    const shifted = run(
      swingSpec({ strideM: (t) => 0.5 * smoothstep(0.35, 0.58)(t) }),
      {},
      (inp) => {
        // Shift every world point per frame, as a moving hip origin would.
        inp.filled = inp.filled.map((f, i) => ({
          ...f,
          worldLandmarks: f.worldLandmarks!.map((p) => ({ ...p, x: p.x - 0.001 * i })),
        }));
        inp.smoothed = inp.filled;
      },
    );
    expect(val(shifted.mechanics.stride.normalized)).toBeCloseTo(
      val(base.mechanics.stride.normalized),
      9,
    );
  });
});

describe('head (§3.7)', () => {
  it('measures movement toward the pitcher and down as a fraction of body height', () => {
    for (const h of ['R', 'L'] as const) {
      const { mechanics: m } = run(
        swingSpec({
          handedness: h,
          headTowardM: (t) => 0.05 * smoothstep(0.3, 0.7)(t),
          headDownM: (t) => 0.02 * smoothstep(0.3, 0.7)(t),
        }),
      );
      const body = 1.65; // nose (y −0.75) to ankles (y 0.9)
      expect(val(m.head.horizontalNorm)).toBeCloseTo(0.05 / body, 4);
      expect(val(m.head.verticalNorm)).toBeCloseTo(0.02 / body, 4);
      expect(val(m.head.displacementNorm)).toBeCloseTo(Math.hypot(0.05, 0.02) / body, 4);
    }
  });
});

describe('hands (§3.8)', () => {
  it('measures the hands’ peak speed in m/s and mph', () => {
    const { mechanics: m } = run(swingSpec({ handDeg: pulse(120, 0.76, 0.03), handRadiusM: 0.6 }));
    const peak = ((pulsePeakRate(120, 0.03) * Math.PI) / 180) * 0.6; // m/s
    // ~3.5% low here: smoothing x, y, z separately cuts the corner of a curved hand path.
    expect(val(m.hands.peakSpeedMps) / peak).toBeGreaterThan(0.95);
    expect(val(m.hands.peakSpeedMps) / peak).toBeLessThan(1.001);
    expect(val(m.hands.peakSpeedMph)).toBeCloseTo(val(m.hands.peakSpeedMps) * 2.236936, 6);
    expect(m.hands.peakSpeedMps.note).toContain('Proxy');
  });
});

describe('left-handed mirror', () => {
  it('gives identical metrics for a mirrored left-handed swing', () => {
    const r = run(fullSwingSpec({ handedness: 'R' })).mechanics;
    const l = run(fullSwingSpec({ handedness: 'L' })).mechanics;
    const values = (m: MechanicsResult) =>
      JSON.parse(JSON.stringify(m), (_k, v: unknown) =>
        typeof v === 'number' ? Math.round(v * 1e6) / 1e6 : v,
      );
    expect(values(l)).toEqual(values(r));
    expect(r.sequence.order).toBe('in_sequence');
  });

  it('fills every metric for a complete, clean swing', () => {
    const m = run(fullSwingSpec()).mechanics;
    const all: Metric[] = Object.values(m).flatMap((g) =>
      Object.values(g as Record<string, unknown>).filter(
        (x): x is Metric => typeof x === 'object' && x !== null,
      ),
    );
    for (const x of all) expect(x.confidence, JSON.stringify(x)).toBe('ok');
  });
});

describe('missing data and phases', () => {
  it('makes metrics unavailable, with a reason, when a phase is missing', () => {
    const { mechanics: m } = run(
      fullSwingSpec({ events: { ...DEFAULT_EVENTS, contact: undefined } }),
    );
    expect(m.pelvisRotation.atContactDeg).toMatchObject({ value: null, confidence: 'unavailable' });
    expect(m.pelvisRotation.atContactDeg.note).toContain('contact');
    expect(m.pelvisRotation.atFootPlantDeg.confidence).toBe('ok');
    expect(m.sequence.order).toBeNull();
  });

  it('marks everything low when phases need review', () => {
    const { mechanics: m } = run(fullSwingSpec(), {}, (inp) => {
      inp.phases = { ...inp.phases, needsReview: true };
    });
    expect(m.pelvisRotation.atContactDeg.confidence).toBe('low');
    expect(m.pelvisRotation.atContactDeg.note).toContain('review');
  });

  it('returns nothing without a stance', () => {
    const out = run(fullSwingSpec({ events: { ...DEFAULT_EVENTS, stance: undefined } }));
    expect(out.series).toBeNull();
    expect(out.notes[0]).toContain('stance');
  });

  it('marks metrics low when the athlete is missing in their window', () => {
    const { mechanics: m } = run(fullSwingSpec(), {}, (inp) => {
      const gone = (f: PoseFrame): PoseFrame =>
        f.timeSec > 0.77 && f.timeSec < 0.79 ? { ...f, landmarks: null, worldLandmarks: null } : f;
      inp.filled = inp.filled.map(gone);
      inp.smoothed = inp.smoothed.map(gone);
    });
    expect(m.angularVelocity.pelvisPeakDegPerSec.confidence).toBe('low');
    expect(m.angularVelocity.pelvisPeakDegPerSec.note).toContain('missing');
  });
});

describe('uncertain left/right labels', () => {
  it('leaves out frames whose labels could not be settled, and marks the metric low', () => {
    const spec = fullSwingSpec();
    const clean = run(spec).mechanics;
    const { mechanics: m, series } = run(spec, {}, (inp) => {
      // Hips flipped in 3D for three frames around the pelvis peak, flagged uncertain.
      inp.filled = inp.filled.map((f) => {
        if (f.timeSec < 0.69 || f.timeSec > 0.705) return f;
        const w = [...f.worldLandmarks!];
        [w[LM.left_hip], w[LM.right_hip]] = [w[LM.right_hip]!, w[LM.left_hip]!];
        return { ...f, worldLandmarks: w, labelsUncertain: true };
      });
      inp.smoothed = inp.filled;
    });
    // No fake spike from the flipped hips.
    expect(Math.max(...series!.pelvisDegPerSec.map((v) => Math.abs(v ?? 0)))).toBeLessThan(
      1.2 * val(clean.angularVelocity.pelvisPeakDegPerSec),
    );
    expect(m.angularVelocity.pelvisPeakDegPerSec.confidence).toBe('low');
  });
});

describe('vertical axis', () => {
  // Tilt the whole body 25° about the camera axis (a tilted camera).
  const tilt = (deg: number) => (inp: MechanicsInput) => {
    const r = (deg * Math.PI) / 180;
    const rot = <T extends { x: number; y: number }>(p: T): T => ({
      ...p,
      x: p.x * Math.cos(r) - p.y * Math.sin(r),
      y: p.x * Math.sin(r) + p.y * Math.cos(r),
    });
    inp.filled = inp.filled.map((f) => ({ ...f, worldLandmarks: f.worldLandmarks!.map(rot) }));
    inp.smoothed = inp.filled;
  };
  const spec = swingSpec({ pelvisDeg: (t) => 60 * smoothstep(0.6, 0.7)(t) });

  it('flags rotations when camera and body verticals disagree', () => {
    const out = run(spec, {}, tilt(25));
    expect(out.notes[0]).toContain('25°');
    expect(out.mechanics.pelvisRotation.atContactDeg.confidence).toBe('low');
  });

  it('the trunk vertical recovers the rotation from a tilted camera', () => {
    const out = run(spec, { vertical: 'trunk' }, tilt(25));
    expect(val(out.mechanics.pelvisRotation.atContactDeg)).toBeCloseTo(60, 1);
  });
});
