// Win32 keyboard bindings (koffi; this file loads user32 itself, SPEC §3.3): physical key state, the system's
// keyboard repeat timing, the keyboard layout's virtual keys, and RegisterHotKey for keys Electron's globalShortcut
// cannot name.
// Loaded lazily, so importing this module on a machine without user32 (cloud CI) does not fail.
import koffi from 'koffi';

type Fn<A extends unknown[], R> = (...args: A) => R;

interface User32 {
  GetAsyncKeyState: Fn<[number], number>;
  SystemParametersInfoW: Fn<[number, number, number[], number], boolean>;
  RegisterHotKey: Fn<[number | bigint, number, number, number], boolean>;
  UnregisterHotKey: Fn<[number | bigint, number], boolean>;
  GetKeyboardLayout: Fn<[number], number | bigint>;
  MapVirtualKeyExW: Fn<[number, number, number | bigint], number>;
}

let user32: User32 | null = null;

function lib(): User32 {
  if (user32 !== null) return user32;
  const dll = koffi.load('user32.dll');
  user32 = {
    GetAsyncKeyState: dll.func('int16_t __stdcall GetAsyncKeyState(int vKey)'),
    SystemParametersInfoW: dll.func(
      'bool __stdcall SystemParametersInfoW(uint32_t uiAction, uint32_t uiParam, _Out_ uint32_t *pvParam, uint32_t fWinIni)',
    ),
    RegisterHotKey: dll.func('bool __stdcall RegisterHotKey(intptr_t hWnd, int id, uint32_t fsModifiers, uint32_t vk)'),
    UnregisterHotKey: dll.func('bool __stdcall UnregisterHotKey(intptr_t hWnd, int id)'),
    GetKeyboardLayout: dll.func('intptr_t __stdcall GetKeyboardLayout(uint32_t idThread)'),
    MapVirtualKeyExW: dll.func(
      'uint32_t __stdcall MapVirtualKeyExW(uint32_t uCode, uint32_t uMapType, intptr_t dwhkl)',
    ),
  };
  return user32;
}

/** Generic modifier virtual keys plus both Windows keys. */
const MODIFIER_VKS = [0x10 /* SHIFT */, 0x11 /* CONTROL */, 0x12 /* MENU (Alt) */, 0x5b /* LWIN */, 0x5c /* RWIN */];

/** Whether the key is physically down now. With an elevated window in front this reads false for every key (S1b). */
export function isKeyDown(vk: number): boolean {
  return (lib().GetAsyncKeyState(vk) & 0x8000) !== 0;
}

/** Whether any modifier (Shift, Ctrl, Alt, Windows) is physically down. For S13's paste (§4.7 step 3). */
export function anyModifierDown(): boolean {
  return MODIFIER_VKS.some(isKeyDown);
}

export interface RepeatTiming {
  /** Time from a key-down to its first auto-repeat. */
  delayMs: number;
  /** Time between later auto-repeats. */
  periodMs: number;
}

/** Windows' defaults (Control Panel › Keyboard): delay setting 1, speed setting 31. */
export const DEFAULT_REPEAT_TIMING: RepeatTiming = { delayMs: 500, periodMs: 33 };

const SPI_GETKEYBOARDSPEED = 0x000a;
const SPI_GETKEYBOARDDELAY = 0x0016;

/**
 * The user's keyboard repeat settings. SPI_GETKEYBOARDDELAY is 0–3 (250 ms steps from 250 ms); SPI_GETKEYBOARDSPEED is
 * 0–31, from about 2.5 to about 30 repeats per second.
 */
export function repeatTiming(): RepeatTiming {
  const delay = [0];
  const speed = [0];
  const f = lib();
  if (!f.SystemParametersInfoW(SPI_GETKEYBOARDDELAY, 0, delay, 0)) return DEFAULT_REPEAT_TIMING;
  if (!f.SystemParametersInfoW(SPI_GETKEYBOARDSPEED, 0, speed, 0)) return DEFAULT_REPEAT_TIMING;
  return repeatTimingFrom(delay[0]!, speed[0]!);
}

export function repeatTimingFrom(delaySetting: number, speedSetting: number): RepeatTiming {
  const d = Math.min(3, Math.max(0, Math.round(delaySetting)));
  const s = Math.min(31, Math.max(0, Math.round(speedSetting)));
  const perSecond = 2.5 + (s * 27.5) / 31;
  return { delayMs: (d + 1) * 250, periodMs: Math.round(1000 / perSecond) };
}

const MAPVK_VSC_TO_VK_EX = 3;

/** The virtual key this thread's keyboard layout gives a scan code; 0 when it has none. */
export function virtualKeyForScan(scan: number): number {
  const f = lib();
  return f.MapVirtualKeyExW(scan, MAPVK_VSC_TO_VK_EX, f.GetKeyboardLayout(0));
}

/** fsModifiers flag: the OS sends no further WM_HOTKEY while the key auto-repeats. */
export const MOD_NOREPEAT = 0x4000;
export const WM_HOTKEY = 0x0312;

/** RegisterHotKey on a window of ours; WM_HOTKEY then arrives on that window with wParam = id. */
export function registerHotKey(hwnd: bigint, id: number, modifiers: number, vk: number): boolean {
  return lib().RegisterHotKey(hwnd, id, modifiers, vk);
}

export function unregisterHotKey(hwnd: bigint, id: number): boolean {
  return lib().UnregisterHotKey(hwnd, id);
}
