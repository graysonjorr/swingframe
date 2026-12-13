# annotate/

Coach drawings on video frames. Pure code (no DOM except a canvas context to draw on), shared by the on-screen layer ([`ui/annotate-view.ts`](../ui/annotate-view.ts)) and, next, the exported pictures.

| File                         | What it does                                                                          |
| ---------------------------- | ------------------------------------------------------------------------------------- |
| [`types.ts`](types.ts)       | Shapes (line/arrow, angle, circle, box, pen, text), colours, which frames show what.  |
| [`geometry.ts`](geometry.ts) | Angles and distances in pixels, hit-testing, handles, moving, stray-tap filtering.    |
| [`draw.ts`](draw.ts)         | Draws shapes with a dark outline so they read on any background; angle arc and label. |
| [`store.ts`](store.ts)       | The clip's drawings with undo.                                                        |

## Choices

- **Points are fractions of the picture,** so a drawing stays put at any screen size and lands in the same place on a full-resolution export.
- **Angles are measured on the picture (2D),** in pixels, so they match what the eye sees. They are not 3D body angles: a joint turned toward the camera looks straighter than it is.
- **Each drawing belongs to one frame;** pinned ones show on every frame (e.g. a line marking where the head started).
- **Drawings are not saved** with the swing: the video isn't stored, so there would be nothing to draw them on later. The coach's note is saved.
