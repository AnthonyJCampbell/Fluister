'use strict';
// Win32 bindings for the S1b spike, via koffi. Throwaway code: just enough to probe.
const koffi = require('koffi');

const user32 = koffi.load('user32.dll');
const kernel32 = koffi.load('kernel32.dll');
const advapi32 = koffi.load('advapi32.dll');

const KEYBDINPUT = koffi.struct('KEYBDINPUT', {
  wVk: 'uint16', wScan: 'uint16', dwFlags: 'uint32', time: 'uint32', dwExtraInfo: 'uintptr_t',
});
const MOUSEINPUT = koffi.struct('MOUSEINPUT', {
  dx: 'int32', dy: 'int32', mouseData: 'uint32', dwFlags: 'uint32', time: 'uint32', dwExtraInfo: 'uintptr_t',
});
const HARDWAREINPUT = koffi.struct('HARDWAREINPUT', { uMsg: 'uint32', wParamL: 'uint16', wParamH: 'uint16' });
const INPUT_U = koffi.union('INPUT_U', { mi: MOUSEINPUT, ki: KEYBDINPUT, hi: HARDWAREINPUT });
const INPUT = koffi.struct('INPUT', { type: 'uint32', u: INPUT_U });

const f = {
  GetAsyncKeyState: user32.func('int16_t __stdcall GetAsyncKeyState(int vKey)'),
  SendInput: user32.func('uint32_t __stdcall SendInput(uint32_t cInputs, INPUT *pInputs, int cbSize)'),
  GetForegroundWindow: user32.func('intptr_t __stdcall GetForegroundWindow()'),
  GetWindowThreadProcessId: user32.func('uint32_t __stdcall GetWindowThreadProcessId(intptr_t hWnd, _Out_ uint32_t *pid)'),
  GetClipboardSequenceNumber: user32.func('uint32_t __stdcall GetClipboardSequenceNumber()'),
  OpenClipboard: user32.func('bool __stdcall OpenClipboard(intptr_t hWnd)'),
  CloseClipboard: user32.func('bool __stdcall CloseClipboard()'),
  EmptyClipboard: user32.func('bool __stdcall EmptyClipboard()'),
  SetClipboardData: user32.func('intptr_t __stdcall SetClipboardData(uint32_t fmt, intptr_t hMem)'),
  GetClipboardData: user32.func('intptr_t __stdcall GetClipboardData(uint32_t fmt)'),
  IsClipboardFormatAvailable: user32.func('bool __stdcall IsClipboardFormatAvailable(uint32_t fmt)'),
  RegisterClipboardFormatW: user32.func('uint32_t __stdcall RegisterClipboardFormatW(const char16_t *name)'),
  EnumClipboardFormats: user32.func('uint32_t __stdcall EnumClipboardFormats(uint32_t fmt)'),
  GetClipboardFormatNameW: user32.func('int __stdcall GetClipboardFormatNameW(uint32_t fmt, _Out_ uint8_t *buf, int cch)'),
  OpenInputDesktop: user32.func('intptr_t __stdcall OpenInputDesktop(uint32_t flags, bool inherit, uint32_t access)'),
  CloseDesktop: user32.func('bool __stdcall CloseDesktop(intptr_t h)'),
  GetUserObjectInformationW: user32.func('bool __stdcall GetUserObjectInformationW(intptr_t h, int idx, _Out_ uint8_t *buf, uint32_t len, _Out_ uint32_t *needed)'),
  SystemParametersInfoW: user32.func('bool __stdcall SystemParametersInfoW(uint32_t action, uint32_t uiParam, _Inout_ uint8_t *pv, uint32_t winIni)'),
  GetCurrentProcess: kernel32.func('intptr_t __stdcall GetCurrentProcess()'),
  OpenProcess: kernel32.func('intptr_t __stdcall OpenProcess(uint32_t access, bool inherit, uint32_t pid)'),
  CloseHandle: kernel32.func('bool __stdcall CloseHandle(intptr_t h)'),
  GetLastError: kernel32.func('uint32_t __stdcall GetLastError()'),
  GlobalAlloc: kernel32.func('intptr_t __stdcall GlobalAlloc(uint32_t flags, size_t bytes)'),
  GlobalLock: kernel32.func('intptr_t __stdcall GlobalLock(intptr_t h)'),
  GlobalUnlock: kernel32.func('bool __stdcall GlobalUnlock(intptr_t h)'),
  GlobalSize: kernel32.func('size_t __stdcall GlobalSize(intptr_t h)'),
  CopyToMem: kernel32.func('void __stdcall RtlMoveMemory(intptr_t dst, const uint8_t *src, size_t n)'),
  CopyFromMem: kernel32.func('void __stdcall RtlMoveMemory(_Out_ uint8_t *dst, intptr_t src, size_t n)'),
  OpenProcessToken: advapi32.func('bool __stdcall OpenProcessToken(intptr_t h, uint32_t access, _Out_ intptr_t *tok)'),
  GetTokenInformation: advapi32.func('bool __stdcall GetTokenInformation(intptr_t tok, int cls, _Out_ uint32_t *info, uint32_t len, _Out_ uint32_t *ret)'),
};

const VK = {
  BACK: 0x08, TAB: 0x09, RETURN: 0x0d, SHIFT: 0x10, CONTROL: 0x11, MENU: 0x12, PAUSE: 0x13, ESCAPE: 0x1b,
  SPACE: 0x20, INSERT: 0x2d, V: 0x56, D: 0x44, LWIN: 0x5b, RWIN: 0x5c, F12: 0x7b,
  LSHIFT: 0xa0, RSHIFT: 0xa1, LCONTROL: 0xa2, RCONTROL: 0xa3, LMENU: 0xa4, RMENU: 0xa5,
};
const KEYEVENTF_KEYUP = 0x0002;
const KEYEVENTF_UNICODE = 0x0004;
const INPUT_KEYBOARD = 1;
const EXTRA = 0x464c53; // "FLS": marks our own injected input

const n = (v) => Number(v);

function isDown(vk) {
  return (f.GetAsyncKeyState(vk) & 0x8000) !== 0;
}

const KEYEVENTF_EXTENDEDKEY = 0x0001;

function key(vk, up, extended) {
  const flags = (up ? KEYEVENTF_KEYUP : 0) | (extended ? KEYEVENTF_EXTENDEDKEY : 0);
  return { type: INPUT_KEYBOARD, u: { ki: { wVk: vk, wScan: 0, dwFlags: flags, time: 0, dwExtraInfo: EXTRA } } };
}

function sendKeys(events) {
  // events: [[vk, up, extended?], ...]
  const inputs = events.map(([vk, up, ext]) => key(vk, up, ext));
  return f.SendInput(inputs.length, inputs, koffi.sizeof(INPUT));
}

function sendUnicode(text) {
  const inputs = [];
  for (const ch of text) {
    for (let i = 0; i < ch.length; i++) {
      const unit = ch.charCodeAt(i);
      inputs.push({ type: INPUT_KEYBOARD, u: { ki: { wVk: 0, wScan: unit, dwFlags: KEYEVENTF_UNICODE, time: 0, dwExtraInfo: EXTRA } } });
      inputs.push({ type: INPUT_KEYBOARD, u: { ki: { wVk: 0, wScan: unit, dwFlags: KEYEVENTF_UNICODE | KEYEVENTF_KEYUP, time: 0, dwExtraInfo: EXTRA } } });
    }
  }
  return { sent: f.SendInput(inputs.length, inputs, koffi.sizeof(INPUT)), expected: inputs.length };
}

function foreground() {
  return n(f.GetForegroundWindow());
}

function pidOfWindow(hwnd) {
  const pid = [0];
  f.GetWindowThreadProcessId(hwnd, pid);
  return pid[0];
}

// Returns true / false / null (unknown), plus the step that failed when unknown.
function elevationOfProcessHandle(h) {
  const tok = [0];
  if (!f.OpenProcessToken(h, 0x0008 /* TOKEN_QUERY */, tok)) return { elevated: null, failedAt: 'OpenProcessToken', err: f.GetLastError() };
  const info = [0];
  const ret = [0];
  const ok = f.GetTokenInformation(tok[0], 20 /* TokenElevation */, info, 4, ret);
  const err = ok ? 0 : f.GetLastError();
  f.CloseHandle(tok[0]);
  if (!ok) return { elevated: null, failedAt: 'GetTokenInformation', err };
  return { elevated: info[0] !== 0 };
}

function elevationOfWindow(hwnd) {
  if (!hwnd) return { elevated: null, failedAt: 'no-window' };
  const pid = pidOfWindow(hwnd);
  if (!pid) return { elevated: null, failedAt: 'GetWindowThreadProcessId', err: f.GetLastError() };
  const h = f.OpenProcess(0x1000 /* PROCESS_QUERY_LIMITED_INFORMATION */, false, pid);
  if (!h) return { elevated: null, failedAt: 'OpenProcess', err: f.GetLastError() };
  const r = elevationOfProcessHandle(h);
  f.CloseHandle(h);
  return r;
}

function selfElevation() {
  return elevationOfProcessHandle(f.GetCurrentProcess());
}

// Name of the input desktop ("Default" when unlocked; "Winlogon" or unopenable when locked / UAC prompt).
function inputDesktop() {
  const h = f.OpenInputDesktop(0, false, 0x0001 /* DESKTOP_READOBJECTS */);
  if (!h) return { name: null, err: f.GetLastError() };
  const buf = Buffer.alloc(512);
  const needed = [0];
  const ok = f.GetUserObjectInformationW(h, 2 /* UOI_NAME */, buf, buf.length, needed);
  f.CloseDesktop(h);
  if (!ok) return { name: null, err: f.GetLastError() };
  return { name: buf.toString('utf16le').replace(/\0.*$/s, '') };
}

function stickyKeys() {
  const buf = Buffer.alloc(8);
  buf.writeUInt32LE(8, 0);
  const ok = f.SystemParametersInfoW(0x003a /* SPI_GETSTICKYKEYS */, 8, buf, 0);
  if (!ok) return { ok: false };
  const flags = buf.readUInt32LE(4);
  return { ok: true, on: (flags & 0x1) !== 0, available: (flags & 0x2) !== 0, hotkeyActive: (flags & 0x4) !== 0, flags };
}

// --- raw clipboard (used only to seed formats Electron cannot write, and to check what is on it) ---

function withClipboard(fn) {
  for (let i = 0; i < 10; i++) {
    if (f.OpenClipboard(0)) {
      try { return fn(); } finally { f.CloseClipboard(); }
    }
  }
  throw new Error('OpenClipboard failed');
}

function formatName(fmt) {
  const std = { 1: 'CF_TEXT', 2: 'CF_BITMAP', 7: 'CF_OEMTEXT', 8: 'CF_DIB', 13: 'CF_UNICODETEXT', 14: 'CF_ENHMETAFILE', 15: 'CF_HDROP', 16: 'CF_LOCALE', 17: 'CF_DIBV5', 3: 'CF_METAFILEPICT' };
  if (std[fmt]) return std[fmt];
  const buf = Buffer.alloc(512);
  const len = f.GetClipboardFormatNameW(fmt, buf, 256);
  return len > 0 ? buf.toString('utf16le', 0, len * 2) : `#${fmt}`;
}

function listFormats() {
  return withClipboard(() => {
    const out = [];
    let fmt = 0;
    while ((fmt = f.EnumClipboardFormats(fmt)) !== 0) out.push(formatName(fmt));
    return out;
  });
}

function hasFormat(name) {
  const id = typeof name === 'number' ? name : f.RegisterClipboardFormatW(name);
  return f.IsClipboardFormatAvailable(id);
}

function readFormat(name) {
  const id = typeof name === 'number' ? name : f.RegisterClipboardFormatW(name);
  return withClipboard(() => {
    const h = f.GetClipboardData(id);
    if (!h) return null;
    const size = n(f.GlobalSize(h));
    const p = f.GlobalLock(h);
    if (!p) return null;
    const buf = Buffer.alloc(size);
    f.CopyFromMem(buf, p, size);
    f.GlobalUnlock(h);
    return buf;
  });
}

function hglobalFrom(buf) {
  const h = f.GlobalAlloc(0x0002 /* GMEM_MOVEABLE */, buf.length);
  const p = f.GlobalLock(h);
  f.CopyToMem(p, buf, buf.length);
  f.GlobalUnlock(h);
  return h;
}

// Seeds the clipboard with raw formats in one open/empty/close cycle. entries: [[nameOrId, Buffer], ...]
function writeRaw(entries) {
  return withClipboard(() => {
    f.EmptyClipboard();
    for (const [name, buf] of entries) {
      const id = typeof name === 'number' ? name : f.RegisterClipboardFormatW(name);
      f.SetClipboardData(id, hglobalFrom(buf));
    }
    return true;
  });
}

function dropFiles(paths) {
  // DROPFILES { DWORD pFiles; POINT pt; BOOL fNC; BOOL fWide; } = 20 bytes, then double-null-terminated UTF-16 list.
  const header = Buffer.alloc(20);
  header.writeUInt32LE(20, 0);
  header.writeUInt32LE(1, 16);
  const list = Buffer.from(paths.join('\0') + '\0\0', 'utf16le');
  return Buffer.concat([header, list]);
}

module.exports = {
  koffi, f, VK, isDown, sendKeys, sendUnicode, foreground, elevationOfWindow, selfElevation, inputDesktop,
  stickyKeys, listFormats, hasFormat, readFormat, writeRaw, dropFiles, inputSize: () => koffi.sizeof(INPUT),
  seq: () => f.GetClipboardSequenceNumber(),
};
