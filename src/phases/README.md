# Swing phase detection

`detect.ts` finds the seven swing phases of one swing from the cleaned athlete track:

| Phase              | How it is found                                                                                                                                                                                          |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Stance**         | Start of the last still stretch (hands < 0.4 m/s, feet < 0.3 leg lengths/s) of ≥ 150 ms before the stride; at most 0.5 s before its end.                                                                 |
| **Load start**     | Hands move back toward the catcher by more than 3% of a leg length from their stance position (walked back to where the move began).                                                                     |
| **Stride start**   | Lead foot starts moving (> 0.5 leg lengths/s relative to the back foot).                                                                                                                                 |
| **Foot plant**     | Lead foot stops moving (< 0.5 leg lengths/s) and stays stopped ≥ 50 ms. If it never does before the swing: the first clear dip in its speed (a local minimum below half the stride's peak), with a note. |
| **Launch**         | Pelvis turning toward the pitcher passes 30% of its peak rate, and not before foot plant.                                                                                                                |
| **Contact**        | Peak hand speed within 0.3 s after launch.                                                                                                                                                               |
| **Follow-through** | Contact + 0.3 s (or the end of the clip).                                                                                                                                                                |

Every threshold lives in one place, `DEFAULT_PHASE_CONFIG`.

## Order of work

1. **Find the swing.** The anchor is the 150 ms with the biggest net hip turn toward the pitcher. It must be at least 30°, and the peak pelvis rate inside it must reach 300 deg/s, so a waggle or a hip turn while waiting isn't taken for a swing. Net turn, not the single fastest sample: when a hitter turns their back after the swing, flickering left/right labels can read as ±800 deg/s back and forth. That's very fast, but it nets to nothing. Turn and rate don't depend on which horizontal direction counts as 0°, so a provisional frame (camera up, image x) is enough before the stance is known.
2. **Stride and foot plant** are searched in the 1 s before the hips start turning (the launch threshold). After that, the back foot pivots, which can move the feet apart faster than the stride did.
3. **Launch** is found walking back from the pelvis peak, then **contact** after launch.
4. **Stance** is the last still stretch before the stride (before launch if no stride was found).
5. **Load start** is searched from the stance up to launch.

## Choices and limits

- **Foot motion is measured in the image**, lead ankle relative to back ankle, in leg lengths per second. The model's 3D ankle positions are much noisier than image positions. On a real 30 fps side-view clip, the 3D foot speed never settled, so foot plant was never found. Only timing is needed here; stride _length_ is still measured in 3D by the mechanics. The recommended side view shows the stride across the image. A view from in front or behind would show only the lift and the step, and is untested.
- **Stride uses foot speed, not foot lift.** Speed works whether the hitter lifts the foot, slides it or only taps the toe. It also does not depend on the camera's height.
- **Foot plant is when the foot stops moving**, which is usually heel down. On a real 30 fps clip that was 2–3 frames after the toe first touched. Speed is measured relative to the back foot, and some hitters start pivoting the back foot as the lead foot lands, so the feet never look still together. Then foot plant falls back to the lead foot's slowest moment after the stride, and the result says it was estimated. Measuring the lead foot alone in the image would avoid this, but it was 4–6 frames late on the clips checked, and a moving camera would break it.
- **Contact is the peak hand speed** (hip-relative wrist midpoint). This is a proxy: real hand speed peaks around contact, a little before it, and wrists blur at contact. The time is good to about a frame at 30 fps on the clips checked. A bat or ball model could do better later.
- **Smoothing.** Peaks (pelvis rate, hand speed) use the metrics' order-3 Savitzky–Golay filter, which keeps short peaks. Threshold crossings are read on order-2 series with the same or a longer window, because at 30 fps an order-3 slope over 5 frames is too noisy for low thresholds. Smoothing widens a bump, so crossings come up to ~8 ms early on the synthetic swing (240 fps). That is small next to the uncertainty in the threshold choices themselves.
- **Never guessed.** An event that can't be found is left empty, with a note. If a core event (stance, foot plant, launch, contact) is missing, or the order is wrong, the result is marked `needsReview`, and every metric's confidence drops to low. Load start and stride start are optional: if missing, or if they don't fit the other phases, they are left out without flagging the swing.
- **Label-uncertain frames are ignored**, as in the mechanics, so a moment of left/right confusion can't look like a 180° hip turn.
- **One swing per clip.** With several swings, the biggest quick hip turn wins.
- **Screen recordings don't work.** Screen-recorded replays repeat each frame several times, so the body appears to stand still and then jump. Phases can't be timed inside the jumps. Use the original video.

## Checked on

- **A synthetic 3D swing** (right- and left-handed, 240 and 30 fps): every phase within 10 ms of its known time at 240 fps and within a frame at 30 fps. Variants cover:
  - a smaller earlier hip turn
  - back-and-forth noise after the swing
  - a back-foot pivot at foot plant
  - no stride, no load, a never-still athlete, no swing
  - left/right-uncertain frames

  Detected phases fed into the mechanics give every metric "ok". See `detect.test.ts`.

- **Real 30 fps clips, checked frame by frame:**
  - **A broadcast swing filmed from the open side (left-handed):** stride start, load start and contact are within a frame of what the video shows; launch is at the frame where the hips visibly start to open; foot plant is at heel down.
  - **A phone clip from the open side, with a person standing behind the hitter (left-handed):**
    - stance, stride start, foot plant (estimated, as above) and launch match the video
    - contact is within a frame (the swing spans only about 4 blurred frames at 30 fps)
    - before the net-turn anchor, the turn-around after the swing was picked instead of the swing
  - **Two screen-recorded broadcast replays:**
    - One repeats each frame several times, so its phases are not meaningful (see above).
    - The other has a small, never-still hitter: no stance is found, so it is marked for review.
