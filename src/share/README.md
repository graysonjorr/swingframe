# share/

Pictures for the player: the frames the coach drew on, and a summary card. Made on the device and handed to the phone's share sheet (or downloaded). Nothing is uploaded by the app.

| File                       | What it does                                                                                   |
| -------------------------- | ---------------------------------------------------------------------------------------------- |
| [`content.ts`](content.ts) | Which frames to send, captions, the summary card's text, text wrapping, file names. Tested.    |
| [`render.ts`](render.ts)   | Canvas drawing: frame + skeleton + drawings + caption strip; the black-and-white summary card. |
| [`send.ts`](send.ts)       | Web Share API with files where supported, downloads otherwise.                                 |

## Choices

- **Frames:** every frame with drawings; with none, foot plant and contact are suggested. The coach can untick, add the frame on screen, or add foot plant or contact.
- **Size:** frames keep the video's resolution up to 1920 px on the long side, as JPEG at 90%: about 0.3–0.5 MB each.
- **Summary card:** 1080 px wide and at least 1350 tall (4:5, a phone-friendly shape), taller if the note is long. It shows the same values as the tiles, "low" marks included, the data quality and a one-camera disclaimer.
- **Sharing:** Safari only allows the share sheet straight from a tap, so pictures are made first (with a preview), and "Share" sends them. Browsers that can't share files (e.g. desktop Firefox) get "Download".
- **Privacy:** the pictures show the player, so the panel says to send them only to the player or their parents.
