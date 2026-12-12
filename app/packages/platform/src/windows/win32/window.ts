// Win32 window, process and desktop bindings (koffi; this file loads its own DLLs, SPEC §3.3): the window in front,
// whether its process is elevated, and the name of the input desktop. Loaded lazily, like keyboard.ts.
import koffi from 'koffi';

type Fn<A extends unknown[], R> = (...args: A) => R;
type Handle = number | bigint;

interface Lib {
  GetForegroundWindow: Fn<[], Handle>;
  GetWindowThreadProcessId: Fn<[Handle, number[]], number>;
  OpenInputDesktop: Fn<[number, boolean, number], Handle>;
  CloseDesktop: Fn<[Handle], boolean>;
  GetUserObjectInformationW: Fn<[Handle, number, Buffer, number, number[]], boolean>;
  GetCurrentProcess: Fn<[], Handle>;
  GetCurrentProcessId: Fn<[], number>;
  OpenProcess: Fn<[number, boolean, number], Handle>;
  CloseHandle: Fn<[Handle], boolean>;
  OpenProcessToken: Fn<[Handle, number, Handle[]], boolean>;
  GetTokenInformation: Fn<[Handle, number, number[], number, number[]], boolean>;
}

let lib: Lib | null = null;

function f(): Lib {
  if (lib !== null) return lib;
  const user32 = koffi.load('user32.dll');
  const kernel32 = koffi.load('kernel32.dll');
  const advapi32 = koffi.load('advapi32.dll');
  lib = {
    GetForegroundWindow: user32.func('intptr_t __stdcall GetForegroundWindow()'),
    GetWindowThreadProcessId: user32.func(
      'uint32_t __stdcall GetWindowThreadProcessId(intptr_t hWnd, _Out_ uint32_t *lpdwProcessId)',
    ),
    OpenInputDesktop: user32.func(
      'intptr_t __stdcall OpenInputDesktop(uint32_t dwFlags, bool fInherit, uint32_t access)',
    ),
    CloseDesktop: user32.func('bool __stdcall CloseDesktop(intptr_t hDesktop)'),
    GetUserObjectInformationW: user32.func(
      'bool __stdcall GetUserObjectInformationW(intptr_t hObj, int nIndex, _Out_ uint8_t *pvInfo, uint32_t nLength, _Out_ uint32_t *lpnLengthNeeded)',
    ),
    GetCurrentProcess: kernel32.func('intptr_t __stdcall GetCurrentProcess()'),
    GetCurrentProcessId: kernel32.func('uint32_t __stdcall GetCurrentProcessId()'),
    OpenProcess: kernel32.func('intptr_t __stdcall OpenProcess(uint32_t access, bool inherit, uint32_t pid)'),
    CloseHandle: kernel32.func('bool __stdcall CloseHandle(intptr_t h)'),
    OpenProcessToken: advapi32.func(
      'bool __stdcall OpenProcessToken(intptr_t process, uint32_t access, _Out_ intptr_t *token)',
    ),
    GetTokenInformation: advapi32.func(
      'bool __stdcall GetTokenInformation(intptr_t token, int cls, _Out_ uint32_t *info, uint32_t len, _Out_ uint32_t *returned)',
    ),
  };
  return lib;
}

const isNull = (h: Handle): boolean => h === 0 || h === 0n;

/** The window in front, or null when there is none (e.g. during a desktop switch). */
export function foregroundWindow(): bigint | null {
  const h = f().GetForegroundWindow();
  return isNull(h) ? null : BigInt(h);
}

/** Process id that owns the window; 0 when the window is gone. */
export function windowProcessId(hwnd: bigint): number {
  const pid = [0];
  f().GetWindowThreadProcessId(hwnd, pid);
  return pid[0]!;
}

export const currentProcessId = (): number => f().GetCurrentProcessId();

const TOKEN_QUERY = 0x0008;
const TOKEN_ELEVATION = 20;
const PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;

function tokenElevation(process: Handle): boolean | 'unknown' {
  const lib = f();
  const token: Handle[] = [0];
  if (!lib.OpenProcessToken(process, TOKEN_QUERY, token)) return 'unknown';
  try {
    const info = [0];
    const returned = [0];
    if (!lib.GetTokenInformation(token[0]!, TOKEN_ELEVATION, info, 4, returned)) return 'unknown';
    return info[0] !== 0;
  } finally {
    lib.CloseHandle(token[0]!);
  }
}

/** Whether the process runs elevated; 'unknown' when Windows will not say (e.g. a protected process). */
export function processElevation(pid: number): boolean | 'unknown' {
  if (pid === 0) return 'unknown';
  const lib = f();
  const h = lib.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid);
  if (isNull(h)) return 'unknown';
  try {
    return tokenElevation(h);
  } finally {
    lib.CloseHandle(h);
  }
}

/** Whether Fluister itself runs elevated. */
export function selfElevation(): boolean | 'unknown' {
  return tokenElevation(f().GetCurrentProcess());
}

const DESKTOP_READOBJECTS = 0x0001;
const UOI_NAME = 2;

/** Name of the desktop that receives input: "Default" normally; null when it cannot be opened (secure desktop). */
export function inputDesktopName(): string | null {
  const lib = f();
  const h = lib.OpenInputDesktop(0, false, DESKTOP_READOBJECTS);
  if (isNull(h)) return null;
  try {
    const buf = Buffer.alloc(512);
    const needed = [0];
    if (!lib.GetUserObjectInformationW(h, UOI_NAME, buf, buf.length, needed)) return null;
    const text = buf.toString('utf16le');
    const end = text.indexOf('\0');
    return end === -1 ? text : text.slice(0, end);
  } finally {
    lib.CloseDesktop(h);
  }
}
