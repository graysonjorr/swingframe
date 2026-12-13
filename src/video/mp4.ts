/**
 * Frame timing from MP4 / QuickTime (.mov) files: just enough of the
 * ISO base media format to read the video track's sample durations.
 *
 * Only box headers and the `moov` box are read (Blob.slice), never the video
 * data, so this is fast even for large clips and nothing leaves the device.
 *
 * Box layout used: moov → trak → mdia → { mdhd (timescale, duration),
 * hdlr (track type), minf → stbl → stts (sample durations) }.
 * WebM/Matroska files have no such boxes: the reader returns null and the
 * user is asked to check the frame rate.
 */

export interface VideoTiming {
  /** Most common frame rate (frames per second of video time). */
  fps: number;
  frameCount: number;
  /** Video track duration, seconds. */
  durationSec: number;
  /** Fraction of frames whose duration differs from the most common one by more than 5%. */
  offRateFraction: number;
  /** Slowest and fastest instantaneous frame rates in the file. */
  minFps: number;
  maxFps: number;
}

/** More than this fraction of frames off the main rate → variable frame rate. */
export const VARIABLE_RATE_FRACTION = 0.1;
/** Frame durations covering less than this fraction of frames don't count toward min/max fps. */
const RARE_FRACTION = 0.02;

const CONTAINERS = new Set(['moov', 'trak', 'mdia', 'minf', 'stbl', 'edts']);

interface Box {
  type: string;
  /** Start of the box's contents (after the header). */
  start: number;
  end: number;
}

function* boxes(view: DataView, start: number, end: number): Generator<Box> {
  let pos = start;
  while (pos + 8 <= end) {
    let size = view.getUint32(pos);
    const type = String.fromCharCode(
      view.getUint8(pos + 4),
      view.getUint8(pos + 5),
      view.getUint8(pos + 6),
      view.getUint8(pos + 7),
    );
    let header = 8;
    if (size === 1) {
      if (pos + 16 > end) return;
      size = Number(view.getBigUint64(pos + 8));
      header = 16;
    } else if (size === 0) {
      size = end - pos;
    }
    if (size < header || pos + size > end) return; // truncated or corrupt
    yield { type, start: pos + header, end: pos + size };
    pos += size;
  }
}

interface Track {
  handler?: string;
  timescale?: number;
  duration?: number;
  stts?: [count: number, delta: number][];
}

function readTrack(view: DataView, box: Box, track: Track): void {
  for (const b of boxes(view, box.start, box.end)) {
    if (CONTAINERS.has(b.type)) {
      readTrack(view, b, track);
    } else if (b.type === 'mdhd') {
      const version = view.getUint8(b.start);
      if (version === 1) {
        track.timescale = view.getUint32(b.start + 20);
        track.duration = Number(view.getBigUint64(b.start + 24));
      } else {
        track.timescale = view.getUint32(b.start + 12);
        track.duration = view.getUint32(b.start + 16);
      }
    } else if (b.type === 'hdlr' && track.handler == null) {
      // The first hdlr (in mdia) is the track type. QuickTime files have a
      // second one in minf, a data handler ('alis'), which must not win.
      const p = b.start + 8;
      track.handler = String.fromCharCode(
        view.getUint8(p),
        view.getUint8(p + 1),
        view.getUint8(p + 2),
        view.getUint8(p + 3),
      );
    } else if (b.type === 'stts') {
      const count = view.getUint32(b.start + 4);
      const entries: [number, number][] = [];
      for (let i = 0; i < count && b.start + 8 + 8 * i + 8 <= b.end; i++) {
        const o = b.start + 8 + 8 * i;
        entries.push([view.getUint32(o), view.getUint32(o + 4)]);
      }
      track.stts = entries;
    }
  }
}

/** Frame timing of the first video track in a `moov` box's contents, or null. */
export function parseMoov(view: DataView, start = 0, end = view.byteLength): VideoTiming | null {
  for (const b of boxes(view, start, end)) {
    if (b.type !== 'trak') continue;
    const t: Track = {};
    readTrack(view, b, t);
    if (t.handler !== 'vide' || !t.timescale || !t.stts?.length) continue;
    return timingFrom(t.timescale, t.duration ?? 0, t.stts);
  }
  return null;
}

/** Frame timing from a track's timescale and sample-duration table (stts). */
export function timingFrom(
  timescale: number,
  duration: number,
  stts: readonly (readonly [number, number])[],
): VideoTiming | null {
  const counts = new Map<number, number>();
  let frames = 0;
  let total = 0;
  for (const [count, delta] of stts) {
    if (delta <= 0) continue;
    counts.set(delta, (counts.get(delta) ?? 0) + count);
    frames += count;
    total += count * delta;
  }
  if (frames === 0) return null;
  let mode = 0;
  let best = -1;
  for (const [delta, count] of counts) {
    if (count > best) [mode, best] = [delta, count];
  }
  let off = 0;
  let minDelta = Infinity;
  let maxDelta = 0;
  for (const [delta, count] of counts) {
    if (Math.abs(delta - mode) > 0.05 * mode) off += count;
    // A few odd frames (phone files often have an odd first frame and the
    // occasional long one) aren't a rate.
    if (count >= RARE_FRACTION * frames || delta === mode) {
      minDelta = Math.min(minDelta, delta);
      maxDelta = Math.max(maxDelta, delta);
    }
  }
  if (!Number.isFinite(minDelta)) [minDelta, maxDelta] = [mode, mode];
  return {
    fps: timescale / mode,
    frameCount: frames,
    durationSec: (duration || total) / timescale,
    offRateFraction: off / frames,
    minFps: timescale / maxDelta,
    maxFps: timescale / minDelta,
  };
}

const readBytes = async (blob: Blob, start: number, end: number) =>
  new DataView(await blob.slice(start, end).arrayBuffer());

/** Largest moov box we'll read (a long 240 fps clip's tables are a few MB). */
const MAX_MOOV_BYTES = 64 * 1024 * 1024;

/**
 * Frame timing of a video file, or null if it isn't MP4/QuickTime or has no
 * readable video track. Reads top-level box headers, then only the moov box.
 */
export async function readVideoTiming(file: Blob): Promise<VideoTiming | null> {
  try {
    let pos = 0;
    while (pos + 8 <= file.size) {
      const head = await readBytes(file, pos, Math.min(pos + 16, file.size));
      let size = head.getUint32(0);
      const type = String.fromCharCode(
        head.getUint8(4),
        head.getUint8(5),
        head.getUint8(6),
        head.getUint8(7),
      );
      let header = 8;
      if (size === 1) {
        if (head.byteLength < 16) return null;
        size = Number(head.getBigUint64(8));
        header = 16;
      } else if (size === 0) {
        size = file.size - pos;
      }
      if (size < header) return null;
      if (pos === 0 && !['ftyp', 'wide', 'mdat', 'moov', 'free', 'skip'].includes(type)) {
        return null; // not an ISO media file (e.g. WebM)
      }
      if (type === 'moov') {
        if (size > MAX_MOOV_BYTES) return null;
        const moov = await readBytes(file, pos + header, pos + size);
        return parseMoov(moov);
      }
      pos += size;
    }
  } catch {
    // Corrupt or unexpected layout: fall back to asking the user.
  }
  return null;
}
