# SwingFrame metrics

What each number means, how it is computed, and how far to trust it. Each metric has a plain-English part for coaches and a formula part for anyone checking the math. The code is [`src/metrics/mechanics.ts`](src/metrics/mechanics.ts). It follows the project's metric spec (CHAIN_MODEL.md §3, kept outside the repo), and [where we differ](#differences-from-chain_modelmd) is listed at the end.

**Every number comes with a confidence:**

- **ok**: the inputs were good.
- **low**: computed, but from doubtful inputs. The number is shown with a mark and a reason.
- **unavailable**: not computed. The reason is given instead.

SwingFrame never hides uncertainty.

---

## Limits that apply to everything

- **One camera, one model's guess.** Joint positions come from MediaPipe Pose, which estimates a 3D body from a single 2D image. Depth (toward or away from the camera) is the least reliable direction.
- **Frame rate sets timing precision.** At 30 fps frames are 33 ms apart, at 120 fps 8.3 ms, at 240 fps 4.2 ms. Swing timing needs 120 fps or more.
- **Blur.** The hands and bat blur near contact even in slo-mo. Hand positions are the least reliable joints.
- **People in the background**, especially anyone standing in line behind the hitter, can be mixed into the hitter's skeleton.
- **Model-scaled metres.** MediaPipe normalises body size, so absolute lengths and speeds are estimates. Lengths are reported relative to the athlete's own leg length or body height.

## Coordinates and conventions

**World landmarks.** These were measured on our sample clips, not taken from documentation:

- metres
- origin at the midpoint of the hips, so it moves with the hitter
- **+x** = image right, **+y** = down, **+z** = away from the camera
- right-handed

**Lead and back side.** A right-handed hitter's lead side (toward the pitcher) is the left side; a left-handed hitter's is the right side. Metric code only ever asks for "lead" or "back" ([`sides.ts`](src/metrics/sides.ts)).

**Vertical axis `v`.** Camera up, `(0, −1, 0)`, by default. Alternatively, the trunk direction (mid-hip → mid-shoulder averaged over the stance) is available with `vertical: 'trunk'`. If the two differ by more than **20°**, every rotation metric is marked **low**: the camera is tilted or the athlete is leaning. On our samples they differed by 14–15°.

**Horizontal basis.**

- `e1` = the stance pelvis line (back hip → lead hip), projected onto the horizontal plane
- `e2 = v × e1`
- the projection of `p` onto the plane is `p_h = p − (p·v)v`

**Sign.** Rotation toward the pitcher is **positive** for both handedness:

```
θ = unwrap(atan2(L_h·e2, L_h·e1)) × s,   s = +1 right-handed, −1 left-handed
```

Checked on real video of a left-handed hitter (Carpenter) and a right-handed one (broadcast replay): pelvis and torso both rise to about +90° and +140–160° by the finish.

**Stance reference.** "Change from stance" means relative to the **mean over the stance window** (stance → load start, or 150 ms if no load start is known), not a single frame.

**Event times.** Values "at" an event are linearly interpolated between frames at the event's exact time.

## Signal processing behind the metrics

See [`src/signal/README.md`](src/signal/README.md) for details.

1. **Left/right glitches.** Brief ones are fixed. Longer ones are flagged, and those frames are **left out** of every metric (they depend on which side is which). Any metric whose window contains one is marked **low**.
2. **Gap filling.** Gaps of up to 30 ms (real time) are filled. Longer gaps stay empty.
3. **Smoothing once.** Angles are computed from gap-filled, unsmoothed joints and then smoothed **once** with a Savitzky–Golay filter: 80 ms window, cubic, weighted by joint visibility. The same fit gives the angular velocity. Positions read at an instant (knee, stride, head) use the smoothed joints.
4. **Peaks between frames.** A parabola through the highest sample and its neighbours times each peak to a fraction of a frame. A peak on the edge of its search window is marked **low**, because the real peak may lie outside it.

**Why cubic for speeds.** For a centred window, quadratic and cubic Savitzky–Golay smoothing give **identical values**. The speed estimate differs: the quadratic's slope is a straight-line fit across the whole window, which flattens short peaks. Share of a speed peak kept by an 80 ms window (Gaussian peaks; measured in this repo):

| Peak width σ (240 fps) | 15 ms | 20 ms | 30 ms | 45 ms | 60 ms | Noise (deg/s per 1° jitter) |
| ---------------------- | ----- | ----- | ----- | ----- | ----- | --------------------------- |
| Quadratic              | 62%   | 73%   | 86%   | 94%   | 97%   | 10                          |
| **Cubic (used)**       | 89%   | 96%   | 99%   | 100%  | 101%  | 25                          |

Pelvis speed peaks are roughly 40 ms wide, and torso, arm and hand peaks 20–30 ms. The quadratic would read the arm 20–25% low and bias the sequence gains. The price of the cubic is about 2.5× the noise: on the Carpenter clip's measured jitter (about 1.7° per frame), roughly 3–5% of a 700 deg/s peak.

## Confidence rules

For the joints a metric uses, over the frames of its window ([`confidence.ts`](src/signal/confidence.ts)):

| Result          | When                                                                                                                                                                                                         |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **unavailable** | More than half the frames have no athlete, the window is empty, or a needed phase time is missing.                                                                                                           |
| **low**         | Any frame missing or label-uncertain; more than 25% of joint samples below 0.5 visibility or interpolated; phase times need review; verticals disagree; peak on the window edge; a 2D cross-check disagrees. |
| **ok**          | Otherwise.                                                                                                                                                                                                   |

"At an event" values are rated on a ±20 ms window around the event.

---

## Rotation

### Pelvis rotation, torso rotation

**Plain English.** How far the hips (pelvis) and the shoulders (torso) have turned toward the pitcher since the stance, in degrees. Shown at foot plant and at contact.

**Formula.** `θ_rel(t) = θ(t) − mean(θ over stance)`, where `θ` is the signed rotation of the segment line around the vertical (see Coordinates).

- pelvis line: lead hip − back hip
- torso line: lead shoulder − back shoulder

**Landmarks.** Hips 23/24; shoulders 11/12. **Units:** degrees. **At:** foot plant, contact.

**Cross-check (open-side view).** When the hitter faces the camera, the hip width seen in the image shrinks roughly as `cos(rotation)`. If the rotation implied by the 2D width differs from the 3D value by more than 25° at contact (and the rotation is under 80°), pelvis rotation at contact is marked **low**.

**Limits.**

- Depth is the model's guess, and the hip line points straight at the camera at about 90° of rotation, where depth matters most.
- The torso line ignores spine bend.

### Hip–shoulder separation

**Plain English.** How far the hips have turned beyond the shoulders. Positive means the hips are leading, which is the "stretch" that loads the swing. Reported two ways:

- **change from stance:** extra separation created during the swing (the spec's definition)
- **absolute:** the actual angle between the hip line and the shoulder line, comparable with published X-factor values

**Formula.**

- `sep(t) = θ_pelvis_rel(t) − θ_torso_rel(t)`
- `sepAbs(t) = θ_pelvis(t) − θ_torso(t)`

**Reported.**

- separation at foot plant (both kinds)
- **peak** separation and its time in the window **stride start → contact** (foot plant → contact if there is no stride start)
- peak absolute separation

**Limits.**

- Inherits both rotations' limits, so errors can add.
- The filter can overshoot a very sharp corner in the motion by a fraction of a degree.

## Speed and sequence

### Pelvis and torso angular velocity

**Plain English.** How fast the hips and shoulders turn, at their fastest, in degrees per second, and when that peak happens.

**Formula.** `ω = dθ/dt`, the derivative from the same Savitzky–Golay fit as the angle. Peak = the highest value in **foot plant → contact + 50 ms**, refined to sub-frame time.

**Units.** deg/s; peak time in ms of real time from the start of the clip.

**Limits.** Needs 120+ fps. At 30 fps there is no smoothing at all and only a few frames per swing.

### Arm speed (proxy)

**Plain English.** How fast the lead upper arm swings around, at its peak. It's a **stand-in** for arm speed, not a true measurement of it.

**Formula.** The 3D angular speed of the lead upper-arm segment `u = leadElbow − leadShoulder`:

```
ω_arm = |u × u̇| / |u|²   (rad/s → deg/s)
```

`u` and `u̇` come from the same smoothing fit. Unlike the spec's rotation about the vertical, this counts turning in any direction, and it is always positive.

**Limits.** The elbow is often hidden behind the body at contact. It's a proxy and is labelled as one.

### Kinematic sequence

**Plain English.** Whether the hips peak first, then the shoulders, then the arm (the efficient order), how far apart the peaks are in ms, and how much speed each link adds ("gain").

**Formula.** With peak times `t_p`, `t_t`, `t_a` and peak speeds:

- `gap_pt = t_t − t_p`
- `gap_ta = t_a − t_t`
- `gain_tp = ω_torso / ω_pelvis`
- `gain_at = ω_arm / ω_torso`

The order is **in sequence** if both gaps are positive, and **out of sequence** otherwise. It is **indeterminate** if either gap is shorter than 2 frame intervals (66 ms at 30 fps, 17 ms at 120, 8 ms at 240): too close to order at that frame rate.

**Limits.** The arm gain uses the arm proxy. Each confidence is the worst of the three speed metrics.

### Hand speed (proxy)

**Plain English.** The hands' top speed in m/s and mph. It's a **rough estimate**, not radar or a bat sensor.

**Formula.** `h(t)` = midpoint of the two wrists (3D). Speed = `|ḣ|` from the smoothing fit. Peak in **launch → contact + 50 ms** (foot plant if there is no launch).

**Limits.**

- Measured **relative to the hips**, because the world origin moves with them.
- In model-scaled metres.
- Wrists are the least reliable joints near contact (blur, the bat, the body hiding the back hand).
- Smoothing each axis separately trims about 3% from a fast curved hand path (measured).

## Legs

### Lead knee flexion

**Plain English.** How bent the front knee is, where 0° is straight. Shown at foot plant and at contact, plus the change between them. A firm front leg usually straightens (the change is negative).

**Formula.** `a = hip − knee`, `b = ankle − knee`, `flexion = 180° − arccos(clamp(a·b / |a||b|))`. Lead side.

**Units.** degrees.

**Limits.** The 3D knee angle depends on the model's depth for the knee.

### Stride length

**Plain English.** How far the front foot travels from the stance to foot plant, as a multiple of the hitter's leg length.

**Formula.**

- `d(t)` = lead ankle − back ankle, projected onto the horizontal plane. The back foot is planted, and the hips move during the stride, so the lead foot is measured from the back foot.
- `stride = |d(footPlant) − mean d(stance)| / legLength`
- `legLength` = stance mean of (|lead hip − lead ankle| + |back hip − back ankle|) / 2

**Cross-check.** The same measurement in image pixels, normalised by the 2D leg length. If the two differ by more than 0.25 leg lengths, the stride is marked **low**.

**Limits.** Strides toward or away from the camera depend on depth.

## Head

### Head movement

**Plain English.** How far the head moves from the stance to contact, as a fraction of body height. Less movement usually means steadier eyes.

- **horizontal**: positive = toward the pitcher
- **vertical**: positive = down

**Formula.** All in image pixels.

- head point = the visibility-weighted mean of nose, eyes and ears (steadier than the nose alone)
- displacement = head point at contact − mean head point over the stance
- normalised by body height: the stance mean of the distance from nose to mid-ankle
- "toward the pitcher" = the direction from back hip to lead hip in the image at stance

**Limits.**

- 2D only: movement toward or away from the camera isn't seen.
- A moving camera shows up as head movement.

---

## Differences from CHAIN_MODEL.md

All approved in the Phase 1 review unless marked **new**.

| Spec says                                    | We do                                                                         | Why                                                                                                            |
| -------------------------------------------- | ----------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Vertical from the trunk; camera as an option | Camera up by default; trunk as an option; a warning when they differ by > 20° | The trunk leans during the swing and in the stance; the camera is usually level.                               |
| Stance reference = one frame                 | Mean over the stance window                                                   | One frame carries that frame's jitter.                                                                         |
| Low-visibility joints treated as missing     | Kept with less weight; metric marked low                                      | Deleting them would leave holes in the hands at contact.                                                       |
| Arm angle from rotation about the vertical   | 3D segment angular speed                                                      | The arm also lifts and drops; rotation about the vertical alone misreads it.                                   |
| Stride from the lead ankle alone             | Lead ankle relative to the back ankle                                         | World points are hip-centred, and the hips move during the stride.                                             |
| Head = nose                                  | Weighted mean of nose, eyes, ears, in pixels                                  | Steadier; one blurred point can't move it.                                                                     |
| Peaks at whole frames                        | Sub-frame parabolic peaks                                                     | Sequence gaps are only a few frames long.                                                                      |
| —                                            | 2D cross-checks for stride and pelvis rotation                                | Catches bad depth estimates.                                                                                   |
| Peak separation in foot plant → contact      | **Stride start → contact** (as written in the schema)                         | Separation often peaks just **before** foot plant. Confirmed.                                                  |
| —                                            | **New:** cubic Savitzky–Golay for speeds                                      | See [the table above](#signal-processing-behind-the-metrics): the quadratic loses 14–27% of short speed peaks. |
| —                                            | **New:** frames with unsettled left/right labels are left out                 | Reading them with flipped sides produced a 3,300 deg/s fake spike on a real clip.                              |

## Tests

[`src/metrics/mechanics.test.ts`](src/metrics/mechanics.test.ts) checks every metric against a synthetic 3D swing ([`synthetic.ts`](src/metrics/synthetic.ts)) whose angles, speeds and positions are set by known functions. It covers:

- **Rotation:** constant 600 deg/s rotation, unwrapping past 180°, for both handedness.
- **Separation:** a fixed 30° offset (absolute 30°, change 0°); hips leading by 30°; peak and peak time.
- **Sequence:** peaks 20 ms apart, in sequence at 240 fps and indeterminate at 30 fps; an out-of-sequence swing; peak speeds and gains.
- **Lead knee:** 90° and 0° (straight).
- **Stride:** stride from the back foot; unaffected by a moving hip origin.
- **Head:** toward the pitcher and down, both handedness.
- **Hands:** peak speed in m/s and mph.
- **Mirror:** a mirrored left-handed swing gives identical numbers; a clean full swing has every metric "ok".
- **Missing data:** missing phases, phases needing review, no stance, missing frames, label-uncertain frames.
- **Vertical axis:** a tilted camera is flagged, and the trunk vertical recovers it.
