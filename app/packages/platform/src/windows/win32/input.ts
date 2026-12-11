// SendInput for the paste chords (SPEC §4.7). Loads user32 with koffi itself (§3.3: no shared loader), on first use,
// so importing this file on another OS or in a unit test does nothing. Facts from S1b: INPUT is 40 bytes on x64;
// Insert needs KEYEVENTF_EXTENDEDKEY.
import koffi from 'koffi';
import type { KeyChord } from '../paste/ports';

const INPUT_KEYBOARD = 1;
const KEYEVENTF_EXTENDEDKEY = 0x0001;
const KEYEVENTF_KEYUP = 0x0002;
/** dwExtraInfo of every key Fluister injects ("FLS"), so our own keyboard code can tell them apart. */
export const FLUISTER_INPUT_MARK = 0x464c53;

const VK = { SHIFT: 0x10, CONTROL: 0x11, INSERT: 0x2d, V: 0x56 } as const;

/** [virtual key, key up, extended]. */
type KeyEvent = readonly [number, boolean, boolean];
export const CHORDS: Record<KeyChord, readonly KeyEvent[]> = {
  ctrlV: [
    [VK.CONTROL, false, false],
    [VK.V, false, false],
    [VK.V, true, false],
    [VK.CONTROL, true, false],
  ],
  shiftInsert: [
    [VK.SHIFT, false, false],
    [VK.INSERT, false, true],
    [VK.INSERT, true, true],
    [VK.SHIFT, true, false],
  ],
};

interface Bindings {
  sendInput(count: number, inputs: unknown[], size: number): number;
  inputSize: number;
}
let bindings: Bindings | null = null;

function load(): Bindings {
  if (bindings !== null) return bindings;
  // Names are prefixed: koffi type names are process-wide, and other binding files declare their own INPUT.
  const keybdInput = koffi.struct('FluisterPaste_KEYBDINPUT', {
    wVk: 'uint16',
    wScan: 'uint16',
    dwFlags: 'uint32',
    time: 'uint32',
    dwExtraInfo: 'uintptr_t',
  });
  const mouseInput = koffi.struct('FluisterPaste_MOUSEINPUT', {
    dx: 'int32',
    dy: 'int32',
    mouseData: 'uint32',
    dwFlags: 'uint32',
    time: 'uint32',
    dwExtraInfo: 'uintptr_t',
  });
  const hardwareInput = koffi.struct('FluisterPaste_HARDWAREINPUT', {
    uMsg: 'uint32',
    wParamL: 'uint16',
    wParamH: 'uint16',
  });
  const union = koffi.union('FluisterPaste_INPUT_U', { mi: mouseInput, ki: keybdInput, hi: hardwareInput });
  const input = koffi.struct('FluisterPaste_INPUT', { type: 'uint32', u: union });
  const user32 = koffi.load('user32.dll');
  const SendInput = user32.func(
    'uint32_t __stdcall SendInput(uint32_t cInputs, FluisterPaste_INPUT *pInputs, int cbSize)',
  ) as (count: number, inputs: unknown[], size: number) => number;
  bindings = { sendInput: SendInput, inputSize: koffi.sizeof(input) };
  return bindings;
}

/** Sends the chord in one SendInput call. True if every event was inserted (UIPI blocks it silently otherwise). */
export function sendChord(chord: KeyChord): boolean {
  const b = load();
  const inputs = CHORDS[chord].map(([wVk, up, extended]) => ({
    type: INPUT_KEYBOARD,
    u: {
      ki: {
        wVk,
        wScan: 0,
        dwFlags: (up ? KEYEVENTF_KEYUP : 0) | (extended ? KEYEVENTF_EXTENDEDKEY : 0),
        time: 0,
        dwExtraInfo: FLUISTER_INPUT_MARK,
      },
    },
  }));
  return b.sendInput(inputs.length, inputs, b.inputSize) === inputs.length;
}

/** For the local test: the INPUT size koffi computed (40 on x64). */
export function inputStructSize(): number {
  return load().inputSize;
}
