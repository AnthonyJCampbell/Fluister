// The real ports for Windows paste: Electron 45's async clipboard API in the main process (atomic multi-format
// writes with raw `electron application/osclipboard` formats, verified by S1b) and SendInput / GetClipboardSequenceNumber
// through koffi. Main process only.
import { ClipboardItem, clipboard } from 'electron';
import { clipboardSequenceNumber } from '../win32/clipboard';
import { sendChord } from '../win32/input';
import { typeText } from './type-text';
import { createWindowsPaste, type WindowsPaste } from './deliver';
import type { ClipboardEntry, ClipboardPort, KeySender, WindowsPasteDeps } from './ports';

export const electronClipboard: ClipboardPort = {
  async read(types) {
    const wanted = new Set(types);
    const entries: ClipboardEntry[] = [];
    for (const item of await clipboard.read()) {
      for (const type of item.types) {
        if (!wanted.has(type) || entries.some((e) => e.type === type)) continue;
        const value = await item.getType(type);
        if (value instanceof Blob) entries.push({ type, data: new Uint8Array(await value.arrayBuffer()) });
      }
    }
    return entries;
  },
  async write(entries) {
    const record: Record<string, string | Blob> = {};
    // new Uint8Array(…) copies onto a plain ArrayBuffer, which is what Blob accepts.
    for (const e of entries) record[e.type] = typeof e.data === 'string' ? e.data : new Blob([new Uint8Array(e.data)]);
    await clipboard.write([new ClipboardItem(record)]);
  },
  sequenceNumber: clipboardSequenceNumber,
};

export const win32Keys: KeySender = { send: sendChord, typeText };

/** `Platform['paste']` for Windows. S16 passes S12's focus, lock and modifier checks and the logger. */
export function createSystemPaste(deps: Pick<WindowsPasteDeps, 'checks' | 'logger'>): WindowsPaste {
  return createWindowsPaste({ ...deps, clipboard: electronClipboard, keys: win32Keys });
}
