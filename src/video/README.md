# Video file checks

- **`mp4.ts`** reads the video track's frame timing from MP4/MOV files. It reads only the box headers and the `moov` box via `Blob.slice`, never the video data, and needs no dependency. Results: the most common frame rate (what the analysis samples at), the frame count, and how much of the file runs at other rates (variable frame rate, typical of screen recordings). WebM has no such header, so the user is asked to check the rate.
- **`clip.ts`** turns the file's frame rate and the user's slow-motion choice into the sampling rate and `timeScale` (real seconds per video second), and writes the hints shown under the controls.
- **`repeats.ts`** spots repeated frames. While analysing, each sampled frame is shrunk to a 64×36 greyscale thumbnail and compared with the previous one. Real camera footage always changes a little, while a screen recording shows the same picture for several frames.

## Calibration (sample clips, 2026-12-12)

| Clip                         | Frame rate in file | Frames repeating (change < 0.5 grey levels) |
| ---------------------------- | ------------------ | ------------------------------------------- |
| Phone clip, 30 fps           | 30, steady         | 0% (least change 1.3)                       |
| Screen-recorded replay       | 20–60, variable    | 96%                                         |
| Screen-recorded replay       | 60, steady         | 68%                                         |
| Broadcast clip with a replay | WebM (unknown)     | 38% overall, 0% during the swing            |

The last row is why the warning looks only at the swing (from 0.5 s before the stride to follow-through, `src/phases/window.ts`). A replay elsewhere in the clip only gets a note.

## Limits

- **Slow motion can't be detected from the file.** An original slo-mo file keeps every captured frame (e.g. 240 fps), while an exported or re-encoded copy may bake the slow-down into a 30 fps file. Nothing marks the second case reliably (this hasn't been checked against a real iPhone slo-mo original yet), so the user picks the factor.
- **A file sampled faster than its frame rate repeats frames by design.** If the user types a higher rate than the file has, the repeat warning will fire; the hint under the frame-rate box warns about this first.
