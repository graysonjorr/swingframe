# SwingFrame — Project Brief

> Working name: **SwingFrame**. A free, browser-based baseball swing analyzer.
> Upload a slow-motion swing video → get a pose skeleton overlay, real biomechanics numbers, and coach-defined feedback.

## Who it's for

- **Primary user:** my buddy, a baseball coach, and his hitters (players + parents viewing results).
- **Secondary purpose:** a portfolio project for data/sports-analytics job applications. Code quality, clear metric definitions, and a good README matter.

## Hard constraints (do not violate)

1. **$0 to build and run.** No paid APIs, no paid hosting, no server-side compute.
2. **All video processing happens in the browser, on the user's device.** Videos never get uploaded anywhere. (Privacy matters — many players will be kids.)
3. **Static site only** — deployable to GitHub Pages / Netlify / Cloudflare Pages free tiers.
4. **Permissive licenses only** (MIT / Apache-2.0 / BSD). **Do NOT use Ultralytics YOLO or any AGPL dependency.**
5. Must work on **iPhone Safari, Android Chrome, and desktop browsers.**

## Tech stack

- **Vite + TypeScript** (vanilla TS, no heavy framework unless there's a strong reason — ask me first).
- **Pose estimation:** `@mediapipe/tasks-vision` → `PoseLandmarker` in `VIDEO` running mode. Start with the `pose_landmarker_full` model; allow switching to `lite` for slower phones and `heavy` for accuracy.
- **Charts:** a lightweight permissive library (e.g. uPlot or Chart.js) — justify the choice.
- **Local storage:** IndexedDB (via a small wrapper like `idb`) for swing history and computed metrics. Store derived data + thumbnails by default, not full videos.
- **Testing:** Vitest for the pure math/metrics modules.

## Architecture guidance

Keep the analysis pipeline as **pure, testable TypeScript modules** separate from the UI:

```
src/
  pose/        # MediaPipe setup, frame extraction, landmark capture
  signal/      # smoothing/filtering, gap-filling, resampling
  metrics/     # joint angles, separation, velocities, sequence
  phases/      # swing phase detection
  rules/       # coach-defined flags (JSON-configurable)
  storage/     # IndexedDB persistence, CSV/JSON export
  ui/          # video player, skeleton overlay, charts, report view
```

### Frame extraction

- Process videos **frame-by-frame deterministically** (seek or `requestVideoFrameCallback`), not by real-time playback, so we never drop frames on slow devices.
- Detect the **true frame rate** of the clip (iPhone slo-mo can be 120/240 fps). If it can't be determined reliably, let the user confirm it.
- Show a progress bar during analysis.
- Store per-frame: timestamp, 2D normalized landmarks, 3D world landmarks, visibility/confidence.

### Signal processing

- Smooth landmark trajectories (One Euro filter or Savitzky–Golay — pick one, explain why).
- Handle low-confidence/missing landmarks (interpolate short gaps, flag long ones).
- Wrists/hands blur near contact — be conservative and surface uncertainty rather than hiding it.

## MVP metrics (v1)

Define each metric precisely in code comments AND in a `METRICS.md` doc (formula, landmarks used, units, caveats).

1. **Hip–shoulder separation (X-factor)** over time and peak value — angle between the hip line and shoulder line projected onto the ground plane, using 3D world landmarks.
2. **Pelvis rotation** and **torso rotation** angles over time.
3. **Angular velocities** of pelvis and torso; **peak timing** of each.
4. **Kinematic sequence check** — do pelvis → torso → lead arm peak in the proper order? Report the gaps in milliseconds.
5. **Front knee flexion** at foot plant and at contact.
6. **Stride length** relative to body height (normalized, since we have no absolute scale).
7. **Head movement** from stance to contact (stability).

## Swing phase detection (v1)

Auto-detect, show on a timeline, and allow the user to **manually adjust** each marker:

- Stance → Load → Stride / Foot plant → Launch (hip rotation onset) → Contact (approx.) → Follow-through.
- Document the heuristics used for each event. Contact is an estimate (e.g., peak hand speed) — label it as such.

## Coach rules / flags (v1)

- A `rules.json` config the coach can edit (later: a simple settings UI), e.g.:
  - "Peak separation below X°" → flag "Limited separation"
  - "Torso peaks before pelvis" → flag "Out-of-sequence"
  - "Head moves more than X% of height" → flag "Head drift"
- Flags must show the number that triggered them. **No black-box scores.**

## UI (v1)

- Upload from camera roll (and record directly if the browser supports it).
- Camera-setup guidance screen: recommended angle(s), slo-mo on, full body in frame, good lighting.
- **Data-quality warnings:** athlete too small in frame, low landmark confidence, frame rate too low.
- Video player with **skeleton overlay**, frame-by-frame scrubbing, slow playback.
- Phase timeline under the video.
- Charts: separation and rotation angles vs. time, with phase markers.
- **Side-by-side comparison** of two swings (same player over time, or player vs. reference).
- Swing history per player, stored locally; **export to CSV/JSON**.
- Mobile-first, clean, readable outdoors.

## Out of scope for v1 (later phases)

- Bat tracking (would require a custom-trained keypoint model — Phase 3).
- Accounts, cloud sync, team management, messaging (maybe Phase 2 with a free tier like Supabase — ask first).
- Multi-camera 3D reconstruction.
- Pitching mode.

## Roadmap

- **Phase 0:** Scaffold project, load MediaPipe, run pose on a video, draw skeleton overlay. Deploy to GitHub Pages immediately.
- **Phase 1:** Frame extraction pipeline + smoothing + metrics + charts + phase detection.
- **Phase 2:** Rules/flags, comparison view, history + export, data-quality warnings, polish.
- **Phase 3:** Stretch — bat tracking, coach settings UI, optional cloud sync.

## Working agreements (for Claude Code)

- **Plan before coding.** Start by proposing a step-by-step plan for Phase 0 and wait for my approval.
- Work in **small, reviewable increments**; tell me how to run/test each one.
- Write unit tests for every metric function using synthetic landmark data with known answers.
- Keep a running `README.md` (setup, how it works, metric definitions summary, limitations, screenshots) — this is a portfolio piece.
- Use git; suggest commit messages at the end of each step.
- When a decision has trade-offs (library choice, filtering method, heuristics), give me 2–3 options with a recommendation instead of silently picking.
- Be honest about accuracy limits (2D single camera, motion blur, frame rate). Don't overstate what the numbers mean.
