/**
 * Hands pictures to the device: the share sheet where the browser can share
 * files (iPhone, Android, most desktop browsers), otherwise downloads.
 * Nothing goes to any server of ours; the user chooses where they go.
 */

/** True if this browser can put these files in the share sheet. */
export function canShareFiles(files: File[]): boolean {
  try {
    return typeof navigator.share === 'function' && !!navigator.canShare?.({ files });
  } catch {
    return false;
  }
}

/**
 * Open the share sheet. Must be called straight from a tap (Safari requires
 * it). Resolves false if the user closed the sheet without sharing.
 */
export async function shareFiles(files: File[], title: string, text: string): Promise<boolean> {
  try {
    await navigator.share({ files, title, text });
    return true;
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') return false;
    throw err;
  }
}

/** Save each file to the device's downloads. */
export function downloadFiles(files: File[]): void {
  files.forEach((f, i) => {
    // Spaced out: some browsers drop rapid back-to-back downloads.
    setTimeout(() => {
      const url = URL.createObjectURL(f);
      const a = document.createElement('a');
      a.href = url;
      a.download = f.name;
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    }, i * 250);
  });
}
