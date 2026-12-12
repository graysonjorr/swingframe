# signal/

Cleans up the athlete's landmark trajectories before any metric is computed. Pure functions, unit-tested.

| Module                           | What it does                                                                                     |
| -------------------------------- | ------------------------------------------------------------------------------------------------ |
| [`time.ts`](time.ts)             | Video time vs real time, for slo-mo exported slowed down (`real = video × timeScale`).           |
| [`swaps.ts`](swaps.ts)           | Fixes brief left/right label glitches; flags longer ones as uncertain.                           |
| [`gaps.ts`](gaps.ts)             | Finds runs of missing frames; linearly interpolates interior gaps up to `maxGapSec`.             |
| [`savgol.ts`](savgol.ts)         | Confidence-weighted Savitzky–Golay smoothing and first derivative (velocity).                    |
| [`pose.ts`](pose.ts)             | The pipeline: swaps → gaps → smoothing, on every landmark (2D image and 3D world).               |
| [`angles.ts`](angles.ts)         | Unwraps angle series (removes 360° jumps) and smooths them once, giving angle and angular speed. |
| [`peaks.ts`](peaks.ts)           | Peak finding with sub-frame timing (parabola through the top three samples).                     |
| [`confidence.ts`](confidence.ts) | Per-metric confidence (ok / low / unavailable) from visibility, gaps and label flags.            |

## Order of operations

1. **Real time.** Every duration below is real time, so a 240 fps clip exported at 30 fps is handled the same as the original.
2. **Left/right glitches** are fixed or flagged (see below).
3. **Short gaps** are filled → `filled` (not smoothed). Angle-based metrics start here.
4. **Smoothing** → `frames` (smoothed). Used for drawing and position-based metrics.

Angles are computed from the unsmoothed `filled` landmarks and then smoothed once in `angles.ts`. Smoothing the landmarks and then the angle again would filter twice and flatten the peaks the metrics report.

## Defaults and why

- **Gap filling: 30 ms.** That's up to 7 missing frames at 240 fps, 3 at 120 fps, and none at 30 fps: one frame there is already 33 ms, long enough to hide most of a hand path. Longer gaps, and gaps at the start or end of the clip, stay empty. The data-quality panel reports them, and metrics treat them as unavailable. Interpolated frames are drawn dashed and get a weight of 0.1 in the smoothing fit.
- **Low visibility: kept, weighted, flagged.** A point the model is unsure about (visibility < 0.5) stays in the data with less weight in the fit. Any metric whose window has more than 25% of such points (or interpolated or label-uncertain ones) is marked low confidence. Deleting them instead would leave holes in the hands near contact, which blur, and in the far side of the body.
- **Smoothing: Savitzky–Golay, quadratic, 80 ms window.**
  - The whole clip is available before analysis, so the filter can be centred: it causes no lag.
  - A local polynomial keeps peak height and timing better than a moving average or a causal filter (e.g. One Euro), and peak values and peak timing are what the metrics report.
  - The fit also gives velocities directly.
  - Each sample's weight is its landmark visibility (floor 0.05), so blurred or occluded points count for less.
- **Window in seconds, not frames,** so the filter behaves the same at any frame rate.
- **Peaks between frames.** A parabola through the highest sample and its neighbours places the peak to a fraction of a frame. A peak on the edge of its search window is flagged, because the real peak may lie outside it.

## Left/right label glitches

The pose model sometimes calls the athlete's left side the right. Left vs right decides lead vs back side, so this matters.

The first version copied each frame's labels from the frame before. Tested on the sample clips, that failed: on a clip filmed from behind at 30 fps, with a coach overlapping the player, the model wavered about which way the player faced. Copying the previous frame carried an early model mistake forward and turned correct frames wrong (44 frames changed, some into impossible bodies with crossed shoulders and hips).

What it does now:

- **Fixes brief glitches only:** a run of up to 100 ms whose labels disagree with matching frames on both sides, or a short run at the very start or end of a stretch.
- **Never builds an impossible body.** In 3D, the shoulder line and hip line must point less than 90° apart (hip–shoulder separation in a swing peaks around 40–60°). In the image, the same test applies when both lines are clearly wide.
- **Checks image and 3D labels separately.** In a real glitch frame from the Carpenter clip, only the legs swapped in the image while the whole body flipped in 3D (the shoulders overlap side-on).
- **Flags everything else.** Frames are left as detected, marked `labelsUncertain`, and metrics using them are marked low confidence. The quality panel says how many.

Checked by eye, frame by frame, on two sample clips (both 30 fps): a one-frame leg glitch in the Carpenter stance fixed, three one-frame arm glitches in the Heyward clip fixed, and Heyward's 14 ambiguous frames flagged instead of changed. This still needs checking on real side-view slo-mo.

## Measured frequency response (80 ms, order 2)

Gain applied to a pure sine (1.00 = unchanged):

| Frame rate | 5 Hz | 8 Hz | 10 Hz | 15 Hz | 20 Hz | 30 Hz |
| ---------- | ---- | ---- | ----- | ----- | ----- | ----- |
| 240 fps    | 0.99 | 0.95 | 0.89  | 0.60  | 0.16  | 0.23  |
| 120 fps    | 0.99 | 0.92 | 0.83  | 0.42  | 0.07  | 0.07  |

The −3 dB point is about 13 Hz at 240 fps. Pelvis and torso rotation during a swing sit mostly below 10 Hz, so they pass through nearly unchanged. Frame-to-frame jitter is high-frequency and is cut to around 20% or less.

**At 30 fps there is effectively no smoothing.** An 80 ms window is shorter than the 3 frames a quadratic fit needs, so the fit passes through the data unchanged. That's deliberate: a whole swing is only about 5 frames at 30 fps, and any real smoothing would blur the swing itself. Gaps aren't filled at 30 fps either (see above). Use slo-mo.

## Peak timing under noise

Tested in `angles.test.ts`:

- **No lag.** On clean data the smoothed peak sits exactly at the true peak.
- **Better than raw.** Over 200 noise patterns (±4° on a 60° swing-like peak at 240 fps), the smoothed peak always landed within one frame of the truth, and on average about 3× closer than the peak of the raw data.
- **Flat peaks are harder.** On a broad 3 Hz sine, noise alone can move the peak up to about 1.75 frames even after smoothing, because the top is nearly flat. Swing speed peaks are sharp, so this matters less for the metrics.
