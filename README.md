# SwingFrame

A free, browser-based baseball swing analyzer. Upload a swing video and get a pose-skeleton overlay. Biomechanics metrics and coach-defined feedback are on the way.

**Live:** https://graysonjorr.github.io/swingframe/

**Privacy:** every frame is processed on your own device. Videos are never uploaded anywhere, and there is no server, no account and no tracking.

## Status: Phase 1 in progress

- [x] Vite + TypeScript scaffold, lint, unit tests, CI
- [x] MediaPipe PoseLandmarker (lite / full / heavy) in the browser, GPU with CPU fallback
- [x] Frame-by-frame analysis of an uploaded video, with a progress bar
- [x] Skeleton overlay with frame stepping, scrubbing and slow playback
- [x] Auto-deploy to GitHub Pages
- [x] Phase 1: multi-person detection with automatic athlete selection, tap to correct
- [x] Phase 1: first data-quality warnings (frame rate, athlete size, missing frames, confidence)
- [x] Phase 1: short-gap filling and confidence-weighted Savitzky–Golay smoothing, with a Raw / Smoothed view
- [x] Phase 1: swing record schema, on-device storage (IndexedDB) and CSV export — no UI yet
- [x] Phase 1: left/right label glitch fixing, real-time handling for slo-mo, angle and peak tools, per-metric confidence
- [x] Phase 1: swing metrics (rotation, separation, kinematic sequence, knee, stride, head, hands) with per-metric confidence, tested on a synthetic 3D swing — see [METRICS.md](METRICS.md).
- [x] Phase 1: automatic swing phase detection (stance → follow-through), checked on synthetic and real clips — see [src/phases/README.md](src/phases/README.md).
- [x] Phase 1: frame rate read from the video file, slow-motion setting, warnings for screen recordings (repeated frames, variable frame rate)
- [x] Phase 1: swing phases on a timeline with one-tap corrections, a right/left switch, and the metrics shown with their confidence
- [x] Phase 1: hitters saved on the device (name, bats R/L/S) and swing tags (drill, pitch, timing, contact)
- [x] Phase 1: save swings on the device (measurements, phases, tags and landmarks; never the video), history with delete, CSV export, JSON backup and restore
- [x] Phase 1: charts of turning speed, separation and hand speed with the phases marked, synced to the video
- [x] Drawing on the video: lines, arrows, angles (degrees), circles, boxes, pen and text, pinned to a frame or shown on all; a note for the player
- [x] Send results to the player as pictures (annotated frames + summary card) via the phone's share sheet
- [ ] Send an annotated video clip
- [ ] Phase 2: coach rules/flags, comparison view, history and export

## How it works

1. **Upload.** The video is opened from a local `blob:` URL.
2. **Sample frames deterministically.** Rather than analyzing during real-time playback, which drops frames on slow devices, the app seeks to the middle of each frame interval, `(i + 0.5) / fps`, and waits for the frame to be ready ([`src/pose/frames.ts`](src/pose/frames.ts)). It then runs pose detection on that frame ([`src/pose/analyze.ts`](src/pose/analyze.ts)).
3. **Estimate pose.** [MediaPipe PoseLandmarker](https://ai.google.dev/edge/mediapipe/solutions/vision/pose_landmarker) runs in `VIDEO` mode and returns 33 landmarks per frame:
   - normalized 2D image coordinates
   - 3D "world" coordinates in metres, centred on the hips
   - a visibility score per landmark
4. **Pick the athlete.** Up to 3 people are detected per frame ([`src/pose/athlete.ts`](src/pose/athlete.ts)):
   - The app follows every person through the clip, linking each frame to the nearest torso position in the previous frame. A link is refused if it would need an impossible jump or a big change in apparent size.
   - The athlete is the person with the highest total score over the whole clip. The score rewards size in frame, closeness to the centre and model confidence, so a coach seen for a second can't beat the hitter seen all clip.
   - If the choice is wrong, tap "Wrong person?" and then tap the hitter. All detections are kept, so switching is instant.
5. **Clean the signal** ([`src/signal/`](src/signal/README.md)). Brief left/right label mix-ups by the pose model are fixed, and longer ones are flagged. Gaps up to 30 ms are interpolated and drawn dashed. Every landmark coordinate is then smoothed with an 80 ms Savitzky–Golay filter weighted by landmark confidence. The README there gives the measured frequency response and explains why there is effectively no smoothing at 30 fps.
6. **Check data quality** ([`src/pose/quality.ts`](src/pose/quality.ts)). Each warning shows the number that triggered it.
7. **Find the swing and its phases** ([`src/phases/`](src/phases/README.md)), then compute the mechanics. The batting side comes from the hitter's profile, or for a switch hitter from the swing itself. A hint appears if the swing looks like the other side.
8. **Tag the swing.** Drill, pitch type, timing and contact result are optional tap-chips. The drill carries over to the next clip, and pitch tags are hidden for tee work.
9. **Chart it.** Turning speed (pelvis, torso, lead arm), hip–shoulder separation and hand speed are drawn against time from contact with [uPlot](https://github.com/leeoniya/uPlot), with the phases marked. Each peak label shows the same value as its tile. Tapping a chart moves the video there.
10. **Save.** The swing record and the athlete's landmarks go to IndexedDB on the device; the video is never stored. History lists saved swings by hitter, and exports CSV or a JSON backup that restores on any browser.
11. **Draw the overlay.** The skeleton is drawn from the stored results, so it is exact at every frame whether you're playing, scrubbing or stepping. Orange is the athlete's left side and blue the right. Faded or dashed bones mean low model confidence.

### Self-hosted model assets

`scripts/setup-assets.mjs` runs automatically before `dev` and `build`. It:

- copies the MediaPipe WASM runtime out of `node_modules`, so it always matches the installed package version
- downloads the three pose models from Google once, checking each against a pinned SHA-256 hash

The deployed site serves all of these files itself and makes no runtime requests to any third party. They're git-ignored, so the repo stays small.

## Development

Requires Node 20.19+ (CI uses Node 24).

```sh
npm install
npm run dev        # http://localhost:5173/swingframe/ (also on your LAN for phone testing)
npm test           # Vitest unit tests
npm run lint
npm run build && npm run preview   # production build at http://localhost:4173/swingframe/
```

To test on a phone, open the "Network" URL that `npm run dev` prints. Uploading works over plain HTTP on your LAN, but recording from the camera needs HTTPS. The deployed site uses HTTPS.

## Project layout

```
src/
  pose/     MediaPipe setup, frame sampling, landmark capture   (Phase 0)
  signal/   label fixes, gap-filling, smoothing, angles, peaks  (Phase 1)
  model/    swing record schema, validation, migrations         (Phase 1)
  metrics/  joint angles, separation, velocities, sequence      (Phase 1)
  phases/   swing phase detection                               (Phase 1)
  video/    frame rate from the file, slow motion, repeat check (Phase 1)
  rules/    coach-defined flags                                 (Phase 2)
  storage/  IndexedDB persistence, CSV export, backup           (Phase 1)
  annotate/ coach drawings on frames: shapes, geometry, undo
  share/    pictures for the player: frames, summary card, share sheet
  ui/       player, overlay, charts, report view
```

Analysis code is kept as pure TypeScript, separate from the UI, so it can be unit-tested with synthetic data.

## Limitations (be honest about these)

- **Tracking can't follow camera cuts.** In broadcast clips, the athlete is marked "not found" after a cut instead of jumping to someone else. Coach-filmed clips from one fixed camera don't have this problem.

- **Single 2D camera.** The 3D "world" landmarks are inferred by the model, not measured. Rotation angles from them are estimates.
- **Slow motion is set by hand.** The frame rate is read from MP4/MOV files (WebM files ask you to check it). An original slo-mo file holds every captured frame and needs nothing. A slo-mo clip that was exported or re-encoded at 30 fps has the slow-down baked in, and nothing in the file says so reliably, so you choose "slowed 8×" (or whichever applies). Clips that are slowed only in the middle are fine as long as the swing is in the slow part.
- **Screen recordings don't work.** They repeat frames and often vary their frame rate, so the body appears to jump. The app warns when this happens during the swing. Use the original video file.
- **Motion blur.** Hands and wrists blur near contact, and confidence drops there. The overlay shows this by fading those bones instead of hiding it.
- **Timing precision is limited by frame rate.** At 30 fps each frame is about 33 ms apart, much coarser than the timing gaps in a kinematic sequence. Use 120–240 fps slo-mo for timing metrics.
- **Seek accuracy varies by browser.** Some browsers and codecs seek to the nearest keyframe. Sampling mid-frame reduces this but may not remove it entirely.

## Device notes

| Device / browser        | Model | Delegate | Clip           | Time  | Notes                 |
| ----------------------- | ----- | -------- | -------------- | ----- | --------------------- |
| macOS Chrome (headless) | full  | GPU      | 13.8 s, 412 fr | ~19 s | pose in 96% of frames |
| macOS Chrome (headless) | full  | CPU      | 13.8 s, 412 fr | ~23 s |                       |
| iPhone Safari           |       |          |                |       | _to test_             |
| Android Chrome          |       |          |                |       | _to test_             |
| macOS Safari            |       |          |                |       | _to test_             |

## License

MIT. MediaPipe Tasks Vision and its models are Apache-2.0; [uPlot](https://github.com/leeoniya/uPlot) is MIT; [idb](https://github.com/jakearchibald/idb) is ISC.
