// GetClipboardSequenceNumber (SPEC §4.7: restore only if nobody wrote the clipboard since our write). The clipboard
// content itself goes through Electron's async clipboard API (paste/system.ts). Loads user32 on first use.
import koffi from 'koffi';

let getSequenceNumber: (() => number) | null = null;

export function clipboardSequenceNumber(): number {
  if (getSequenceNumber === null) {
    const user32 = koffi.load('user32.dll');
    getSequenceNumber = user32.func('uint32_t __stdcall GetClipboardSequenceNumber()') as () => number;
  }
  return getSequenceNumber();
}
