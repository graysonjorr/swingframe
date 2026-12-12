# signal/

Cleans up the athlete's landmark trajectories before any metric is computed. Pure functions, unit-tested.

| Module                   | What it does                                                                         |
| ------------------------ | ------------------------------------------------------------------------------------ |
| [`gaps.ts`](gaps.ts)     | Finds runs of missing frames; linearly interpolates interior gaps up to `maxGapSec`. |
| [`savgol.ts`](savgol.ts) | Confidence-weighted Savitzky–Golay smoothing and first derivative (velocity).        |
| [`pose.ts`](pose.ts)     | Applies both to every coordinate of every landmark (2D image and 3D world).          |

## Defaults and why

- **Gap filling: 100 ms.** Up to 3 missing frames are filled at 30 fps and up to 24 at 240 fps. A joint can't do anything surprising in 100 ms. Longer gaps, and gaps at the start or end of the clip, stay empty. The data-quality panel reports them, and metrics treat them as unavailable. Interpolated frames are drawn dashed and get a weight of 0.1 in the smoothing fit.
- **Smoothing: Savitzky–Golay, quadratic, 80 ms window.**
  - The whole clip is available before analysis, so the filter can be centred: it causes no lag.
  - A local polynomial keeps peak height and timing better than a moving average or a causal filter (e.g. One Euro), and peak values and peak timing are what the metrics report.
  - The fit also gives velocities directly.
  - Each sample's weight is its landmark visibility (floor 0.05), so blurred or occluded points count for less.
- **Window in seconds, not frames,** so the filter behaves the same at any frame rate.

## Measured frequency response (80 ms, order 2)

Gain applied to a pure sine (1.00 = unchanged):

| Frame rate | 5 Hz | 8 Hz | 10 Hz | 15 Hz | 20 Hz | 30 Hz |
| ---------- | ---- | ---- | ----- | ----- | ----- | ----- |
| 240 fps    | 0.99 | 0.95 | 0.89  | 0.60  | 0.16  | 0.23  |
| 120 fps    | 0.99 | 0.92 | 0.83  | 0.42  | 0.07  | 0.07  |

The −3 dB point is about 13 Hz at 240 fps. Pelvis and torso rotation during a swing sit mostly below 10 Hz, so they pass through nearly unchanged. Frame-to-frame jitter is high-frequency and is cut to around 20% or less.

**At 30 fps there is effectively no smoothing.** An 80 ms window is shorter than the 3 frames a quadratic fit needs, so the fit passes through the data unchanged. That's deliberate: a whole swing is only about 5 frames at 30 fps, and any real smoothing would blur the swing itself. Gap filling still applies. Use slo-mo.
