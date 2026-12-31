import { rmSync } from 'node:fs';

// Removes a directory a browser may still be writing in, or holding open on
// Windows, for a moment after it's told to close.
export async function removeDir(dir: string): Promise<void> {
  for (let tries = 50; ; tries--) {
    try {
      rmSync(dir, { recursive: true, force: true });
      return;
    } catch (err) {
      if (tries === 0) throw err;
      await new Promise((r) => setTimeout(r, 200));
    }
  }
}
