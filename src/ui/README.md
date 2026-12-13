# ui/

DOM code only: views render state and report taps back to [`app.ts`](app.ts). The logic they show lives in `analysis/`, `metrics/` and `phases/`.

| File                                   | What it does                                                                                                                  |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| [`app.ts`](app.ts)                     | Wires everything together: file, clip setup, analysis, hitter, phases, metrics, tags.                                         |
| [`player.ts`](player.ts)               | Video player with frame stepping, scrubbing, slow playback and the athlete picker.                                            |
| [`annotate-view.ts`](annotate-view.ts) | Draw mode: drawing layer over the video, toolbar, marks under the scrub bar for frames with drawings.                         |
| [`send-view.ts`](send-view.ts)         | Send to Player: choose frames, make the pictures, preview, share or download.                                                 |
| [`overlay.ts`](overlay.ts)             | Skeleton drawing.                                                                                                             |
| [`hitter-view.ts`](hitter-view.ts)     | Hitter picker: choose, add, edit. Saved in IndexedDB; the last choice is remembered.                                          |
| [`phases-view.ts`](phases-view.ts)     | Phase markers under the scrub bar and the phase list with Go / Set / Auto.                                                    |
| [`metrics-view.ts`](metrics-view.ts)   | Headline metric tiles and the All Metrics panel, each with its confidence.                                                    |
| [`charts-view.ts`](charts-view.ts)     | uPlot charts: turning speed, separation, hand speed; phase marks, current frame, peak labels matching the tiles, tap to seek. |
| [`chart-data.ts`](chart-data.ts)       | Chart window (stride → follow-through) and series on a time-from-contact axis. Pure, tested.                                  |
| [`context-view.ts`](context-view.ts)   | Swing tags as tap-chips; tapping a selected chip clears it.                                                                   |
| [`history-view.ts`](history-view.ts)   | Saved swings by hitter, delete, CSV export, JSON backup and restore.                                                          |
| [`format.ts`](format.ts)               | Number, unit and label formatting.                                                                                            |
