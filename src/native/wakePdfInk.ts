// Ratta's PDF app stops taking ink once a plugin's text box has used the
// keyboard (firmware 3.31.45, seen 2026-12-10, also with other plugins'
// floating panels): the pen still reaches the tablet but nothing is drawn
// and the lasso does nothing, until the file is opened again. Notes are not
// affected, and canHandwrite() keeps answering true, so it cannot be
// detected. Reopening the PDF on the same page brings the ink back, so the
// panel calls this after the keyboard closes. Does nothing in a note.
import {asNumber, asString} from './capture';

export type WakeDeps = {
  getCurrentFilePath: () => Promise<unknown>;
  getCurrentPageNum: () => Promise<unknown>;
  openFile: (path: string, page: number) => Promise<unknown>;
};

/** Reopen the open PDF on its current page. Returns whether it did. Never throws. */
export const wakePdfInk = async (deps: WakeDeps): Promise<boolean> => {
  try {
    const path = asString(await deps.getCurrentFilePath().catch(() => null));
    if (!path || path.toLowerCase().endsWith('.note')) {
      return false;
    }
    const page = asNumber(await deps.getCurrentPageNum().catch(() => null));
    const r = await deps.openFile(path, page ?? -1);
    // The SDK answers a refusal with {success: false}; it does not throw.
    return !(
      r &&
      typeof r === 'object' &&
      (r as {success?: unknown}).success === false
    );
  } catch {
    return false;
  }
};
