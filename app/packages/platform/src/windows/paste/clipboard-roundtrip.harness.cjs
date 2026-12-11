'use strict';
// Electron side of clipboard-roundtrip.local.test.ts (S13). Not app code: the test bundles paste/system.ts into
// `bundle` and starts Electron with this file. Real clipboard, real SendInput, but keys go only to this harness's own
// window, and only while that window is in front. The user's clipboard (the §4.7 formats) is put back at the end.
// Prints one line: S13RESULT {"checks":[...]} with synthetic markers only.
const { app, BrowserWindow, clipboard, nativeImage } = require('electron');
const koffi = require('koffi');

const bundle = require(process.argv[2]);
const { createWindowsPaste, electronClipboard: port, win32Keys } = bundle;
const { SNAPSHOT_TYPES, CLOUD_OPT_OUT, HISTORY_OPT_OUTS, rawFormat, inputStructSize } = bundle;

const user32 = koffi.load('user32.dll');
const GetForegroundWindow = user32.func('intptr_t __stdcall GetForegroundWindow()');
const GetAsyncKeyState = user32.func('int16_t __stdcall GetAsyncKeyState(int vKey)');
const MODS = [0x10, 0x11, 0x12, 0x5b, 0x5c];

const checks = [];
const check = (name, ok, detail = null) => checks.push({ name, ok: Boolean(ok), detail });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const logger = {
  events: [],
  errors: [],
  event(n, f) {
    this.events.push({ n, f });
  },
  error(c, e) {
    this.errors.push({ c, name: e && e.name });
  },
};
const ALL_OPT_OUTS = [CLOUD_OPT_OUT, ...HISTORY_OPT_OUTS];
const DROP = rawFormat('Preferred DropEffect');
const bytesOf = (entries, type) => {
  const e = entries.find((x) => x.type === type);
  return e ? Buffer.from(e.data) : null;
};
const isDword0 = (b) => b !== null && b.length === 4 && b.readUInt32LE(0) === 0;
const optOutState = async () => {
  const got = await port.read(ALL_OPT_OUTS);
  return Object.fromEntries(ALL_OPT_OUTS.map((t) => [t, bytesOf(got, t)]));
};
const passAll = (handle) => ({
  foregroundTarget: async () => ({ handle, elevated: false }),
  isSessionLocked: async () => false,
  anyModifierDown: () => false,
  selfElevated: () => false,
});
const PNG_1PX =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

async function seed() {
  const png = nativeImage.createFromDataURL(PNG_1PX).toPNG();
  const content = {
    'text/plain': 'S13 seeded plain',
    'text/html': '<b>S13 seeded html</b>',
    'text/rtf': '{\\rtf1 S13 seeded rtf}',
    'image/png': new Blob([png]),
  };
  await clipboard.write([new (require('electron').ClipboardItem)(content)]);
}

async function run() {
  // The user's clipboard: kept in memory, written back at the end.
  const userClipboard = await port.read(SNAPSHOT_TYPES);
  try {
    await port.write([{ type: 'text/plain', data: 'S13-ENV-PROBE' }]);
    if ((await clipboard.readText()) !== 'S13-ENV-PROBE')
      return { skipped: 'the clipboard does not read back what was written' };

    check('INPUT is 40 bytes', inputStructSize() === 40, inputStructSize());

    // Sequence number.
    const s0 = port.sequenceNumber();
    const s1 = port.sequenceNumber();
    await port.write([{ type: 'text/plain', data: 'S13-SEQ' }]);
    check('sequence number is stable without a write', s0 === s1);
    check('sequence number changes on a write', port.sequenceNumber() !== s1);

    // copy() with the history setting on and off.
    const paste = createWindowsPaste({
      clipboard: port,
      keys: { send: () => true },
      checks: passAll('h'),
      logger,
      sleep,
    });
    for (const history of [true, false]) {
      const marker = `S13-COPY-${history ? 'ON' : 'OFF'}`;
      const r = await paste.copy(marker, { clipboardHistory: history });
      const opt = await optOutState();
      check(`copy history=${history}: ok`, r.ok);
      check(`copy history=${history}: text`, (await clipboard.readText()) === marker);
      check(`copy history=${history}: cloud opt-out is DWORD 0`, isDword0(opt[CLOUD_OPT_OUT]));
      for (const t of HISTORY_OPT_OUTS) {
        check(`copy history=${history}: ${t}`, history ? opt[t] === null : isDword0(opt[t]));
      }
    }

    // A delivery cycle with fake keys: what is on the clipboard while pasting, and what comes back afterwards.
    await seed();
    await clipboard.write([
      new (require('electron').ClipboardItem)({
        ...Object.fromEntries((await port.read(SNAPSHOT_TYPES)).map((e) => [e.type, new Blob([e.data])])),
        'text/uri-list': 'file:///C:/S13/seeded.txt',
        [DROP]: new Blob([Buffer.from([5, 0, 0, 0])]),
      }),
    ]);
    const before = await port.read(SNAPSHOT_TYPES);
    check(
      'seeded all six snapshot formats',
      before.length === 6,
      before.map((e) => e.type),
    );
    for (const history of [true, false]) {
      let during = null;
      const keys = {
        send: () => {
          during = { text: clipboard.readText(), opt: optOutState() };
          return true;
        },
      };
      const p = createWindowsPaste({ clipboard: port, keys, checks: passAll('h'), logger, sleep });
      const r = await p.deliver(`S13-DELIVER-${history}`, {
        method: 'clipboard',
        restoreDelayMs: 100,
        expectedTarget: { handle: 'h', elevated: false },
        clipboardHistory: history,
      });
      check(`deliver history=${history}: ok`, r.ok);
      const text = await during.text;
      const opt = await during.opt;
      check(`deliver history=${history}: our text while pasting`, text === `S13-DELIVER-${history}`);
      check(`deliver history=${history}: cloud opt-out while pasting`, isDword0(opt[CLOUD_OPT_OUT]));
      for (const t of HISTORY_OPT_OUTS)
        check(`deliver history=${history}: ${t} while pasting`, history ? opt[t] === null : isDword0(opt[t]));
      const after = await port.read(SNAPSHOT_TYPES);
      for (const type of ['text/plain', 'text/rtf', 'text/uri-list', DROP]) {
        const a = bytesOf(before, type);
        const b = bytesOf(after, type);
        check(`deliver history=${history}: ${type} restored byte for byte`, a !== null && b !== null && a.equals(b));
      }
      check(
        `deliver history=${history}: text/html restored`,
        (bytesOf(after, 'text/html') || Buffer.alloc(0)).toString('utf8').includes('S13 seeded html'),
      );
      check(
        `deliver history=${history}: image/png restored`,
        (bytesOf(after, 'image/png') || Buffer.alloc(0)).length > 0,
      );
      const restoredOpt = await optOutState();
      check(
        `deliver history=${history}: restore carries all three opt-outs`,
        ALL_OPT_OUTS.every((t) => isDword0(restoredOpt[t])),
      );
      check(`deliver history=${history}: logged restored`, logger.events.at(-1).f.restore === 'restored');
    }

    // Another app writes during the restore delay: no restore.
    const pChanged = createWindowsPaste({
      clipboard: port,
      keys: { send: () => true },
      checks: passAll('h'),
      logger,
      sleep: async (ms) => {
        await sleep(ms);
        await clipboard.writeText('S13-OTHER-APP');
      },
    });
    await pChanged.deliver('S13-CHANGED', {
      method: 'clipboard',
      restoreDelayMs: 100,
      expectedTarget: { handle: 'h', elevated: false },
    });
    check('changed during the delay: not restored', (await clipboard.readText()) === 'S13-OTHER-APP');
    check('changed during the delay: logged skipped_changed', logger.events.at(-1).f.restore === 'skipped_changed');

    // Real SendInput into this harness's own window, only while it is in front.
    await pasteIntoOwnWindow();
  } finally {
    await port.write([...userClipboard, ...ALL_OPT_OUTS.map((type) => ({ type, data: new Uint8Array(4) }))]);
  }
  return { checks, errors: logger.errors };
}

async function pasteIntoOwnWindow() {
  const win = new BrowserWindow({
    width: 420,
    height: 200,
    show: false,
    webPreferences: { sandbox: true, contextIsolation: true },
  });
  await win.loadURL('data:text/html,<textarea id="t" autofocus></textarea>');
  win.show();
  win.focus();
  await sleep(300);
  // Windows refuses focus to a process started in the background; minimize + restore is an activation it allows.
  // No keys are sent to any other window to get there.
  for (
    let i = 0;
    i < 3 && Number(GetForegroundWindow()) !== Number(win.getNativeWindowHandle().readBigUInt64LE(0));
    i++
  ) {
    win.minimize();
    await sleep(200);
    win.restore();
    win.focus();
    await sleep(300);
  }
  await win.webContents.executeJavaScript('document.getElementById("t").focus()');
  const own = Number(win.getNativeWindowHandle().readBigUInt64LE(0));
  if (Number(GetForegroundWindow()) !== own) {
    checks.push({
      name: 'real paste into own window',
      ok: true,
      detail: 'ENVIRONMENT-SKIPPED: own window is not in front',
    });
    win.destroy();
    return;
  }
  const realChecks = {
    foregroundTarget: async () => ({ handle: String(Number(GetForegroundWindow())), elevated: false }),
    isSessionLocked: async () => false,
    anyModifierDown: () => MODS.some((vk) => (GetAsyncKeyState(vk) & 0x8000) !== 0),
    selfElevated: () => false,
  };
  const p = createWindowsPaste({ clipboard: port, keys: win32Keys, checks: realChecks, logger });
  const expectedTarget = { handle: String(own), elevated: false };
  const parts = ['één ideeën café ', 'S13 shift insert'];
  const r1 = await p.deliver(parts[0], { method: 'clipboard', restoreDelayMs: 300, expectedTarget });
  const r2 = await p.deliver(parts[1], { method: 'shiftInsert', restoreDelayMs: 300, expectedTarget });
  await sleep(200);
  const value = await win.webContents.executeJavaScript('document.getElementById("t").value');
  if (!r1.ok && r1.error === 'target_changed') {
    checks.push({ name: 'real paste into own window', ok: true, detail: 'ENVIRONMENT-SKIPPED: focus moved away' });
  } else {
    check('real Ctrl+V delivered', r1.ok, r1);
    check('real Shift+Insert delivered', r2.ok, r2);
    check('own window received both pastes', value === parts.join(''), value.length);
  }
  win.destroy();
}

app.whenReady().then(async () => {
  let out;
  try {
    out = await run();
  } catch (err) {
    out = { crashed: `${err && err.name}: ${err && err.message}` };
  }
  process.stdout.write(`S13RESULT ${JSON.stringify(out)}\n`);
  app.exit(0);
});
