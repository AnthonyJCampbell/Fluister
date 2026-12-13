// `type` method (SPEC §4.7 step 5): SendInput with KEYEVENTF_UNICODE, one key-down and key-up per UTF-16 unit.
// A line break goes out as Enter. Never reads the clipboard. Loads user32 with koffi on first use, so importing this
// file on another OS or in a unit test does nothing. Own struct names: koffi type names are process-wide.
import koffi from 'koffi';

const INPUT_KEYBOARD = 1;
const KEYEVENTF_KEYUP = 0x0002;
const KEYEVENTF_UNICODE = 0x0004;
const VK_RETURN = 0x0d;
/** dwExtraInfo of every key Fluister injects ("FLS"). */
const FLUISTER_INPUT_MARK = 0x464c53;
/** Events per SendInput call, so a long dictation does not become one huge call. */
const CHUNK_EVENTS = 200;

interface KeyEvent {
  vk: number;
  scan: number;
  unicode: boolean;
  up: boolean;
}

/** The key events for `text`: "\r\n", "\n" and "\r" each become one Enter press. Exported for tests. */
export function typeEvents(text: string): KeyEvent[] {
  const events: KeyEvent[] = [];
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 0x0d || c === 0x0a) {
      if (c === 0x0d && text.charCodeAt(i + 1) === 0x0a) i++;
      events.push(
        { vk: VK_RETURN, scan: 0, unicode: false, up: false },
        { vk: VK_RETURN, scan: 0, unicode: false, up: true },
      );
    } else {
      events.push({ vk: 0, scan: c, unicode: true, up: false }, { vk: 0, scan: c, unicode: true, up: true });
    }
  }
  return events;
}

let sendInput: ((count: number, inputs: unknown[], size: number) => number) | null = null;
let inputSize = 0;

function load(): void {
  if (sendInput !== null) return;
  const keybd = koffi.struct('FluisterType_KEYBDINPUT', {
    wVk: 'uint16',
    wScan: 'uint16',
    dwFlags: 'uint32',
    time: 'uint32',
    dwExtraInfo: 'uintptr_t',
  });
  const mouse = koffi.struct('FluisterType_MOUSEINPUT', {
    dx: 'int32',
    dy: 'int32',
    mouseData: 'uint32',
    dwFlags: 'uint32',
    time: 'uint32',
    dwExtraInfo: 'uintptr_t',
  });
  const hw = koffi.struct('FluisterType_HARDWAREINPUT', { uMsg: 'uint32', wParamL: 'uint16', wParamH: 'uint16' });
  const union = koffi.union('FluisterType_INPUT_U', { mi: mouse, ki: keybd, hi: hw });
  const input = koffi.struct('FluisterType_INPUT', { type: 'uint32', u: union });
  const user32 = koffi.load('user32.dll');
  sendInput = user32.func(
    'uint32_t __stdcall SendInput(uint32_t cInputs, FluisterType_INPUT *pInputs, int cbSize)',
  ) as (count: number, inputs: unknown[], size: number) => number;
  inputSize = koffi.sizeof(input);
}

/** Types `text` into the focused window. True if every event was inserted (UIPI blocks it silently otherwise). */
export function typeText(text: string): boolean {
  load();
  const events = typeEvents(text);
  for (let i = 0; i < events.length; i += CHUNK_EVENTS) {
    const inputs = events.slice(i, i + CHUNK_EVENTS).map((e) => ({
      type: INPUT_KEYBOARD,
      u: {
        ki: {
          wVk: e.vk,
          wScan: e.scan,
          dwFlags: (e.up ? KEYEVENTF_KEYUP : 0) | (e.unicode ? KEYEVENTF_UNICODE : 0),
          time: 0,
          dwExtraInfo: FLUISTER_INPUT_MARK,
        },
      },
    }));
    if (sendInput!(inputs.length, inputs, inputSize) !== inputs.length) return false;
  }
  return true;
}
