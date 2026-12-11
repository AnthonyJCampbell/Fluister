'use strict';
// Electron side of the S13 manual check (docs/v2/manual-checks/S13.md). Started by manual-demo.mjs, never by the app.
// Every 10 s: remember the window in front (as the app does at key release), then deliver the fixed phrase from
// SPEC §8.3a to it with the real paste code; on an error, copy() instead, as the state machine does. Prints only
// the outcome, never text. Stop with Ctrl+C.
const { app } = require('electron');
const koffi = require('koffi');

const [bundlePath, method = 'clipboard', historyArg = 'on'] = process.argv.slice(2);
const { createWindowsPaste, electronClipboard, win32Keys } = require(bundlePath);
const PHRASE = 'Please send the quarterly report to Maria before Friday, thanks. ';

const user32 = koffi.load('user32.dll');
const kernel32 = koffi.load('kernel32.dll');
const advapi32 = koffi.load('advapi32.dll');
const GetForegroundWindow = user32.func('intptr_t __stdcall GetForegroundWindow()');
const GetWindowThreadProcessId = user32.func(
  'uint32_t __stdcall GetWindowThreadProcessId(intptr_t hWnd, _Out_ uint32_t *pid)',
);
const GetAsyncKeyState = user32.func('int16_t __stdcall GetAsyncKeyState(int vKey)');
const OpenProcess = kernel32.func('intptr_t __stdcall OpenProcess(uint32_t access, bool inherit, uint32_t pid)');
const GetCurrentProcess = kernel32.func('intptr_t __stdcall GetCurrentProcess()');
const CloseHandle = kernel32.func('bool __stdcall CloseHandle(intptr_t h)');
const OpenProcessToken = advapi32.func(
  'bool __stdcall OpenProcessToken(intptr_t h, uint32_t access, _Out_ intptr_t *tok)',
);
const GetTokenInformation = advapi32.func(
  'bool __stdcall GetTokenInformation(intptr_t tok, int cls, _Out_ uint32_t *info, uint32_t len, _Out_ uint32_t *ret)',
);

// Stand-ins for S12's focus checks, as S1b measured them: elevation unknown when the process cannot be opened.
function elevationOf(processHandle) {
  const tok = [0];
  if (!OpenProcessToken(processHandle, 0x0008, tok)) return 'unknown';
  const info = [0];
  const ok = GetTokenInformation(tok[0], 20, info, 4, [0]);
  CloseHandle(tok[0]);
  return ok ? info[0] !== 0 : 'unknown';
}
function foregroundTarget() {
  const hwnd = Number(GetForegroundWindow());
  if (hwnd === 0) return null;
  const pid = [0];
  GetWindowThreadProcessId(hwnd, pid);
  const h = pid[0] ? OpenProcess(0x1000, false, pid[0]) : 0;
  const elevated = h ? elevationOf(h) : 'unknown';
  if (h) CloseHandle(h);
  return { handle: String(hwnd), elevated };
}
const selfElevated = elevationOf(GetCurrentProcess()) === true;

const logger = {
  event(name, f) {
    process.stdout.write(`  log ${name} ${JSON.stringify(f)}\n`);
  },
  error(code, e) {
    process.stdout.write(`  log error ${code} ${e && e.name}\n`);
  },
};
const paste = createWindowsPaste({
  clipboard: electronClipboard,
  keys: win32Keys,
  logger,
  checks: {
    foregroundTarget: async () => foregroundTarget(),
    isSessionLocked: async () => false,
    anyModifierDown: () => [0x10, 0x11, 0x12, 0x5b, 0x5c].some((vk) => (GetAsyncKeyState(vk) & 0x8000) !== 0),
    selfElevated: () => selfElevated,
  },
});
const clipboardHistory = historyArg !== 'off';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

app.whenReady().then(async () => {
  process.stdout.write(`S13 demo: method=${method}, clipboardHistory=${clipboardHistory}. Ctrl+C stops.\n`);
  for (let round = 1; ; round++) {
    for (let s = 5; s > 0; s--) {
      process.stdout.write(`round ${round}: delivering in ${s} s, click into the target window\r`);
      await sleep(1000);
    }
    const target = foregroundTarget();
    const r = await paste.deliver(PHRASE, { method, restoreDelayMs: 500, expectedTarget: target, clipboardHistory });
    let outcome = 'Done';
    if (!r.ok) {
      const c = await paste.copy(PHRASE, { clipboardHistory });
      outcome = c.ok ? `Copied (${r.error})` : `copy_failed (${r.error})`;
    }
    process.stdout.write(`\nround ${round}: ${outcome}\n`);
    await sleep(5000);
  }
});
