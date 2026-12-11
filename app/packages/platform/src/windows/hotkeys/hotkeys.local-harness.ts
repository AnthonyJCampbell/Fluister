// Electron main process for hotkeys.local.test.ts: the real globalShortcut, RegisterHotKey, SendInput and focus calls.
// Built by the test with Vite (Electron cannot load TypeScript), started with electron.exe, prints one JSON line
// `RESULT {...}` and quits. With `--hold <accelerator>` it only holds that shortcut (another program, for in_use)
// and prints HOLDING. With `--demo` it registers the default shortcut, Pause and Esc and prints what it sees on every
// press until closed (manual check S12.md).
import { spawn, type ChildProcess } from 'node:child_process';
import { app, BrowserWindow, globalShortcut, powerMonitor } from 'electron';
import koffi from 'koffi';
import { createWindowsFocus } from '../focus/index';
import { anyModifierDown, repeatTiming } from '../win32/keyboard';
import { createWindowsHotkeys } from './index';

const user32 = koffi.load('user32.dll');
const KEYBDINPUT = koffi.struct('S12_KEYBDINPUT', {
  wVk: 'uint16',
  wScan: 'uint16',
  dwFlags: 'uint32',
  time: 'uint32',
  dwExtraInfo: 'uintptr_t',
});
const MOUSEINPUT = koffi.struct('S12_MOUSEINPUT', {
  dx: 'int32',
  dy: 'int32',
  mouseData: 'uint32',
  dwFlags: 'uint32',
  time: 'uint32',
  dwExtraInfo: 'uintptr_t',
});
const INPUT = koffi.struct('S12_INPUT', {
  type: 'uint32',
  u: koffi.union('S12_INPUT_U', { mi: MOUSEINPUT, ki: KEYBDINPUT }),
});
const SendInput = user32.func('uint32_t __stdcall SendInput(uint32_t n, S12_INPUT *inputs, int size)');

const VK = { SHIFT: 0x10, CONTROL: 0x11, MENU: 0x12, ESCAPE: 0x1b, PAUSE: 0x13, Q: 0x51, F19: 0x82, F20: 0x83 };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function send(events: [vk: number, up: boolean][]): number {
  const inputs = events.map(([vk, up]) => ({
    type: 1,
    u: { ki: { wVk: vk, wScan: 0, dwFlags: up ? 0x2 : 0, time: 0, dwExtraInfo: 0 } },
  }));
  return SendInput(inputs.length, inputs, koffi.sizeof(INPUT));
}
const tap = (mods: number[], vk: number) =>
  send([
    ...mods.map((m): [number, boolean] => [m, false]),
    [vk, false],
    [vk, true],
    ...[...mods].reverse().map((m): [number, boolean] => [m, true]),
  ]);

const PAGE =
  'data:text/html,' +
  encodeURIComponent(
    '<!doctype html><textarea id="t" autofocus></textarea><script>window.codes=[];' +
      'addEventListener("keydown",e=>codes.push(e.key),true);</script>',
  );

const GetForegroundWindow = user32.func('intptr_t __stdcall GetForegroundWindow()');

/** Windows' foreground lock can refuse a background-started process; minimise and restore usually wins (S1b). */
async function bringToFront(win: BrowserWindow): Promise<boolean> {
  const own = win.getNativeWindowHandle().readBigUInt64LE(0);
  const inFront = () => BigInt(GetForegroundWindow() as number | bigint) === own;
  for (let attempt = 0; attempt < 3 && !inFront(); attempt++) {
    if (attempt > 0) {
      win.minimize();
      await sleep(200);
      win.restore();
    }
    win.show();
    win.focus();
    win.webContents.focus();
    await sleep(500);
  }
  return inFront();
}

async function hold(accelerator: string): Promise<void> {
  await app.whenReady();
  const ok = globalShortcut.register(accelerator, () => undefined);
  process.stdout.write(ok ? 'HOLDING\n' : 'HOLD_FAILED\n');
}

async function main(): Promise<void> {
  await app.whenReady();
  const result: Record<string, unknown> = {};
  const win = new BrowserWindow({ width: 400, height: 200, show: true });
  await win.loadURL(PAGE);
  const inFront = await bringToFront(win);
  const page = <T>(js: string) => win.webContents.executeJavaScript(js) as Promise<T>;
  const codes = () => page<string[]>('codes.slice()');
  const clearCodes = () => page('codes.length = 0');

  const focus = createWindowsFocus();
  const ownHandle = win.getNativeWindowHandle().readBigUInt64LE(0).toString(10);
  result.focus = {
    target: await focus.foregroundTarget(),
    ownHandle,
    locked: await focus.isSessionLocked(),
    self: focus.selfElevated(),
  };

  // `codes` holds KeyboardEvent.key: SendInput here sends no scan code, so KeyboardEvent.code would be empty.
  // Prove the environment: a key sent with SendInput reaches our own focused window. Without our window in front,
  // send nothing at all: the keys would go to whatever the user is working in.
  if (inFront) {
    send([
      [VK.Q, false],
      [VK.Q, true],
    ]);
    await sleep(300);
  }
  // Only whether Q arrived leaves this process: the page may also hold what the user typed while our window had focus.
  const arrived =
    (await page<boolean>('document.getElementById("t").value.includes("q")')) || (await codes()).includes('q');
  result.environment = { arrived };
  if (!arrived) {
    process.stdout.write(`RESULT ${JSON.stringify(result)}\n`);
    app.quit();
    return;
  }

  try {
    await keySequence(win, result, page, codes, clearCodes);
  } finally {
    // Whatever happened above, leave no key held down.
    send([VK.CONTROL, VK.MENU, VK.SHIFT, VK.F19].map((k): [number, boolean] => [k, true]));
  }

  process.stdout.write(`RESULT ${JSON.stringify(result)}\n`);
  app.quit();
}

/** Everything that sends keys, once the environment is proven. */
async function keySequence(
  win: BrowserWindow,
  result: Record<string, unknown>,
  page: <T>(js: string) => Promise<T>,
  codes: () => Promise<string[]>,
  clearCodes: () => Promise<unknown>,
): Promise<void> {
  send([[VK.CONTROL, false]]);
  await sleep(50);
  const modDown = anyModifierDown();
  send([[VK.CONTROL, true]]);
  await sleep(50);
  result.modifiers = { whileCtrlDown: modDown, afterRelease: anyModifierDown() };

  const downs: Record<string, number> = { dictate: 0, cancel: 0, pasteLast: 0 };
  const ups = { n: 0 };
  const on = (id: string) => ({ down: () => void downs[id]!++, up: () => void ups.n++ });
  const hotkeys = createWindowsHotkeys({ globalShortcut, window: win });
  const F19: { mods: ('ctrl' | 'alt' | 'shift')[]; key: string } = { mods: ['ctrl', 'alt', 'shift'], key: 'F19' };
  const MODS = [VK.CONTROL, VK.MENU, VK.SHIFT];

  // 1. Register, press once: down fires once, the page never sees F19 (consumed).
  result.register = hotkeys.register('dictate', F19, on('dictate'));
  await clearCodes();
  tap(MODS, VK.F19);
  await sleep(400);
  result.press = { downs: downs.dictate, pageSawF19: (await codes()).includes('F19') };

  // 2. Hold with auto-repeat (repeated key-downs, 40 ms apart): still one down.
  await sleep(800);
  send([...MODS, VK.F19].map((k): [number, boolean] => [k, false]));
  // The first repeat comes after the system's keyboard delay, as with a real key.
  await sleep(repeatTiming().delayMs);
  for (let i = 0; i < 8; i++) {
    send([[VK.F19, false]]);
    await sleep(40);
  }
  send([[VK.F19, true], ...[...MODS].reverse().map((m): [number, boolean] => [m, true])]);
  await sleep(400);
  result.repeat = { downs: downs.dictate };

  // 3. A second real press after release: counts.
  await sleep(800);
  tap(MODS, VK.F19);
  await sleep(400);
  result.secondPress = { downs: downs.dictate };

  // 4. Pause on its own, through RegisterHotKey on our window.
  result.pauseRegister = hotkeys.register('pasteLast', { mods: [], key: 'Pause' }, on('pasteLast'));
  await clearCodes();
  tap([], VK.PAUSE);
  await sleep(400);
  result.pause = { downs: downs.pasteLast, pageSawPause: (await codes()).includes('Pause') };

  // 5. cancel = plain Esc.
  result.escRegister = hotkeys.register('cancel', { mods: [], key: 'Escape' }, on('cancel'));
  await clearCodes();
  tap([], VK.ESCAPE);
  await sleep(400);
  result.esc = { downs: downs.cancel, pageSawEscape: (await codes()).includes('Escape') };

  // 6. After unregisterAll the keys reach the page again and nothing fires.
  hotkeys.unregisterAll();
  await clearCodes();
  tap(MODS, VK.F19);
  tap([], VK.PAUSE);
  tap([], VK.ESCAPE);
  await sleep(400);
  const seen = await codes();
  result.afterUnregister = {
    downs: { ...downs },
    pageSawF19: seen.includes('F19'),
    pageSawPause: seen.includes('Pause'),
    pageSawEscape: seen.includes('Escape'),
  };

  // 7. Another program holds Ctrl+Alt+Shift+F20: in_use; after it quits: ok.
  const holderReady = await startHolder('Control+Alt+Shift+F20');
  result.inUse = {
    holderReady,
    whileHeld: hotkeys.register('dictate', { mods: ['ctrl', 'alt', 'shift'], key: 'F20' }, on('dictate')),
  };
  await stopHolder();
  await sleep(300);
  (result.inUse as Record<string, unknown>).afterHolderQuit = hotkeys.register(
    'dictate',
    { mods: ['ctrl', 'alt', 'shift'], key: 'F20' },
    on('dictate'),
  );
  hotkeys.unregisterAll();
  result.ups = ups.n;
  result.capabilities = hotkeys.capabilities();
}

let holder: ChildProcess | null = null;

async function startHolder(accelerator: string): Promise<boolean> {
  holder = spawn(process.execPath, [process.argv[1]!, '--hold', accelerator], { stdio: ['ignore', 'pipe', 'ignore'] });
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), 15_000);
    holder!.stdout!.on('data', (d: Buffer) => {
      if (String(d).includes('HOLDING')) {
        clearTimeout(timer);
        resolve(true);
      }
    });
  });
}

async function stopHolder(): Promise<void> {
  const h = holder;
  if (h === null || h.exitCode !== null) return;
  await new Promise<void>((resolve) => {
    h.once('exit', () => resolve());
    h.kill();
  });
}

async function demo(): Promise<void> {
  await app.whenReady();
  // A window of ours for Pause (RegisterHotKey); kept hidden, like the app's recorder window.
  const win = new BrowserWindow({ show: false });
  const focus = createWindowsFocus({ lockEvents: powerMonitor });
  const hotkeys = createWindowsHotkeys({ globalShortcut, window: win });
  const say = (line: string) =>
    process.stdout.write(`${new Date().toISOString().slice(11, 23)} ${line}
`);
  let presses = 0;
  const report = (id: string) => ({
    down: () => {
      presses++;
      void Promise.all([focus.foregroundTarget(), focus.isSessionLocked()]).then(([target, locked]) =>
        say(
          `press ${presses}: ${id} | window in front elevated: ${String(target?.elevated ?? 'none')}` +
            ` | session locked: ${String(locked)} | modifier still down: ${String(anyModifierDown())}`,
        ),
      );
    },
    up: () => say(`UNEXPECTED up() for ${id}`),
  });
  // The default shortcut, or D26's alternative when another program holds it.
  for (const [combo, label] of [
    [{ mods: ['ctrl', 'shift'], key: 'Space' }, 'Ctrl+Shift+Space'],
    [{ mods: ['ctrl', 'alt'], key: 'Space' }, 'Ctrl+Alt+Space'],
  ] as const) {
    const r = hotkeys.register('dictate', { mods: [...combo.mods], key: combo.key }, report('dictate'));
    say(`register ${label}: ${r.ok ? 'ok' : r.error}`);
    if (r.ok) break;
  }
  const pause = hotkeys.register('pasteLast', { mods: [], key: 'Pause' }, report('pasteLast'));
  say(`register Pause: ${pause.ok ? 'ok' : pause.error}`);
  const esc = hotkeys.register('cancel', { mods: [], key: 'Escape' }, report('cancel'));
  say(`register Esc: ${esc.ok ? 'ok' : esc.error}`);
  powerMonitor.on('lock-screen', () => say('lock-screen'));
  powerMonitor.on('unlock-screen', () => say('unlock-screen'));
  powerMonitor.on('resume', () => {
    const results = [...hotkeys.reregisterAll()].map(([id, r]) => `${id}: ${r.ok ? 'ok' : r.error}`);
    say(`resume: registered again (${results.join(', ')})`);
  });
  say('Demo running. Press Ctrl+C here to stop.');
}

const holdIndex = process.argv.indexOf('--hold');
const run = holdIndex !== -1 ? hold(process.argv[holdIndex + 1]!) : process.argv.includes('--demo') ? demo() : main();
run.catch((e: unknown) => {
  process.stdout.write(`RESULT ${JSON.stringify({ error: String(e) })}\n`);
  app.exit(1);
});
