'use strict';
// Fluister S1b desktop spike. Modes: manual (default; CHECKLIST.md), --auto (no person needed),
// --hold-shortcuts (helper that holds the combos so the main instance sees `in_use`), --attach-probe (Playwright).
const { app, BrowserWindow, globalShortcut, protocol, session, ipcMain, powerMonitor, systemPreferences, Menu } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { spawn } = require('node:child_process');
const L = require('./log');
const { log } = L;

const argv = process.argv.slice(1);
const MODE = argv.includes('--auto') ? 'auto' : argv.includes('--hold-shortcuts') ? 'holder' : argv.includes('--attach-probe') ? 'attach' : 'manual';
const LOG_DIR = process.env.S1B_LOG_DIR || path.join(process.env.LOCALAPPDATA || app.getPath('temp'), 'Fluister-dev', 's1b');
app.setPath('userData', path.join(LOG_DIR, `userData-${MODE}`));
L.open(LOG_DIR, MODE);

const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; media-src 'self' blob:; connect-src 'none'";
const RENDERER = path.join(__dirname, 'renderer');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

const COMBOS = {
  'Control+Shift+Space': ['CONTROL', 'SHIFT', 'SPACE'],
  'Control+Alt+Space': ['CONTROL', 'MENU', 'SPACE'],
  'Control+Shift+F12': ['CONTROL', 'SHIFT', 'F12'],
};

let w = null; // win32, loaded after ready so a koffi failure is logged, not fatal
let probes = null;
let recorderWin = null;
let testWin = null;
let selfHwnd = 0;

function webPreferences(preload, extra = {}) {
  return {
    contextIsolation: true, sandbox: true, nodeIntegration: false, webviewTag: false, spellcheck: false,
    devTools: !app.isPackaged, preload: path.join(__dirname, preload), ...extra,
  };
}

function lockDown(win, name) {
  win.webContents.on('did-fail-load', (_e, code, desc) => log('window.load_failed', { name, code, desc }));
  win.webContents.on('render-process-gone', (_e, d) => log('window.gone', { name, reason: d.reason, exitCode: d.exitCode }));
  win.webContents.on('console-message', (e) => log('window.console', { name, level: e.level, msg: String(e.message).slice(0, 200) }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
}

function createWindows() {
  recorderWin = new BrowserWindow({ show: false, webPreferences: webPreferences('preload-recorder.js', { backgroundThrottling: false }) });
  lockDown(recorderWin, 'recorder');
  recorderWin.loadURL('app://spike/recorder.html');
  if (MODE === 'holder') return;
  testWin = new BrowserWindow({ width: 760, height: 640, title: 'Fluister Spike S1b', webPreferences: webPreferences('preload-test.js') });
  lockDown(testWin, 'test');
  testWin.loadURL('app://spike/test.html');
  selfHwnd = Number(testWin.getNativeWindowHandle().readBigUInt64LE(0));
  L.onLine((line) => { if (testWin && !testWin.isDestroyed()) testWin.webContents.send('test:line', line); });
  testWin.on('closed', () => { testWin = null; if (MODE === 'manual') app.quit(); });
}

// ---------------------------------------------------------------- recorder control (main side)

let rec = null;
let recCount = 0;

function recStart(trigger) {
  recCount += 1;
  rec = { t0: performance.now(), frames: 0, samples: 0, last: 0, gaps: [], first: null, kind: recCount === 1 ? 'cold' : 'warm', trigger, peakMax: 0, rate: null };
  recorderWin.webContents.send('rec:cmd', 'start');
}

function recStop() {
  if (!rec) return;
  const r = rec;
  rec = null;
  const t = performance.now();
  recorderWin.webContents.send('rec:cmd', 'stop');
  const durS = (t - r.t0) / 1000;
  const sorted = [...r.gaps].sort((a, b) => a - b);
  const q = (p) => (sorted.length ? Math.round(sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))]) : null);
  log('rec.summary', {
    kind: r.kind, trigger: r.trigger, firstFrameMs: r.first, frames: r.frames, samples: r.samples, rate: r.rate,
    seconds: Math.round(durS * 100) / 100,
    samplesPerSecSinceFirst: r.first != null ? Math.round(r.samples / Math.max(0.001, durS - r.first / 1000)) : null,
    gapMedianMs: q(0.5), gapP95Ms: q(0.95), gapMaxMs: sorted.length ? Math.round(sorted[sorted.length - 1]) : null,
    peakMax: Math.round(r.peakMax * 1000) / 1000,
  });
  r.stopSentAt = t;
  lastStopped = r;
}
let lastStopped = null;
let recorderReady = false;

ipcMain.on('rec:frame', (e, { pcm, peak, rate }) => {
  if (!recorderWin || e.sender !== recorderWin.webContents || !rec) return;
  const now = performance.now();
  const n = pcm.byteLength / 2;
  if (rec.frames === 0) {
    rec.first = Math.round(now - rec.t0);
    log('rec.first_frame', { kind: rec.kind, trigger: rec.trigger, ms: rec.first });
  } else rec.gaps.push(now - rec.last);
  rec.last = now;
  rec.frames += 1;
  rec.samples += n;
  rec.rate = rate;
  rec.peakMax = Math.max(rec.peakMax, peak);
});

ipcMain.on('rec:event', (e, ev, fields) => {
  if (!recorderWin || e.sender !== recorderWin.webContents) return;
  if (ev === 'rec.window_ready') { recorderReady = true; recorderWin.webContents.send('rec:cmd', 'prepare'); }
  if (ev === 'rec.stopped' && lastStopped) fields = { ...fields, sinceStopSentMs: Math.round(performance.now() - lastStopped.stopSentAt) };
  log(ev, fields);
});

// ---------------------------------------------------------------- shortcuts and key-up polling

let poll = null;
let dictateCombo = null;
let escRegistered = false;

function startPoll(combo) {
  const vks = COMBOS[combo].map((k) => [k, w.VK[k]]);
  const t0 = performance.now();
  const p = { combo, t0, repeats: 0, timer: null, prev: Object.fromEntries(vks.map(([k]) => [k, true])), transitions: [] };
  p.timer = setInterval(() => {
    const state = Object.fromEntries(vks.map(([k, vk]) => [k, w.isDown(vk)]));
    for (const [k] of vks) {
      if (state[k] !== p.prev[k]) p.transitions.push(`${k}:${state[k] ? 'down' : 'up'}@${Math.round(performance.now() - t0)}`);
    }
    p.prev = state;
    const up = vks.filter(([k]) => !state[k]).map(([k]) => k);
    if (up.length) {
      clearInterval(p.timer);
      poll = null;
      log('keyup.detected', {
        combo, heldMs: Math.round(performance.now() - t0), released: up, repeatsWhileHeld: p.repeats,
        fgElevated: w.elevationOfWindow(w.foreground()).elevated, sticky: w.stickyKeys().on,
      });
      if (p.onUp) p.onUp(up);
    }
  }, 30);
  poll = p;
  return p;
}

function onDictate(combo) {
  const fg = w.foreground();
  if (poll && poll.combo === combo) {
    poll.repeats += 1;
    log('shortcut.repeat', { combo, n: poll.repeats });
    return;
  }
  log('shortcut.down', {
    combo, fgIsSelf: fg === selfHwnd, fgElevated: w.elevationOfWindow(fg).elevated,
    keysDown: COMBOS[combo].filter((k) => w.isDown(w.VK[k])),
  });
  startPoll(combo);
  if (MODE !== 'manual') return;
  if (!rec) {
    recStart('shortcut');
    registerEsc(true);
  } else {
    recStop();
    registerEsc(false);
  }
}

function registerEsc(on) {
  if (on && !escRegistered) {
    escRegistered = globalShortcut.register('Escape', () => {
      log('esc.pressed', { recording: !!rec, keysDown: ['CONTROL', 'SHIFT', 'MENU'].filter((k) => w.isDown(w.VK[k])) });
      if (rec) { recStop(); registerEsc(false); log('rec.cancelled', {}); }
    });
    log('esc.register', { ok: escRegistered });
  } else if (!on && escRegistered) {
    globalShortcut.unregister('Escape');
    escRegistered = false;
  }
}

function setCombo(combo) {
  if (dictateCombo) globalShortcut.unregister(dictateCombo);
  dictateCombo = combo;
  const ok = globalShortcut.register(combo, () => onDictate(combo));
  log('shortcut.register', { combo, ok, isRegistered: globalShortcut.isRegistered(combo) });
  return ok;
}

const PROBE_KEYS = {
  'Control+Alt+F7': 'paste20', 'Control+Alt+F8': 'pasteShiftHeld', 'Control+Alt+F9': 'typeUnicode',
  'Control+Alt+F10': 'clipboardRoundtrip', 'Control+Alt+F11': 'shiftInsert',
};

async function runProbe(name, viaButton) {
  if (viaButton && name !== 'clipboardRoundtrip' && name !== 'writeOptOut') await probes.sleep(3000);
  log('probe.start', { name, viaButton });
  try {
    if (name === 'paste20') await probes.paste20(selfHwnd);
    else if (name === 'pasteShiftHeld') await probes.deliver('S1b-SHIFT-HELD ', { keys: 'shiftHeld', selfHwnd });
    else if (name === 'shiftInsert') await probes.deliver('S1b-SHIFT-INSERT ', { keys: 'shiftInsert', selfHwnd });
    else if (name === 'typeUnicode') await probes.typeUnicode(selfHwnd);
    else if (name === 'clipboardRoundtrip') await probes.roundtrip('manual');
    else if (name === 'writeOptOut') { await probes.writeText('S1b history check'); log('clipboard.optout_write', probes.optOutState()); }
  } catch (e) {
    log('probe.error', { name, err: e.name, msg: String(e.message).slice(0, 160) });
  }
}

// ---------------------------------------------------------------- auto mode

async function waitFor(fn, ms) {
  const t = performance.now();
  while (performance.now() - t < ms) { if (await fn()) return true; await probes.sleep(20); }
  return false;
}

async function padValue() {
  return testWin.webContents.executeJavaScript('document.getElementById("pad").value');
}

async function clearPad() {
  await testWin.webContents.executeJavaScript('(() => { const p = document.getElementById("pad"); p.value = ""; p.focus(); return true; })()');
}

async function autoShortcuts() {
  const results = {};
  for (const combo of Object.keys(COMBOS)) {
    results[combo] = globalShortcut.register(combo, () => onDictate(combo));
  }
  log('auto.shortcut_register', results);
  for (const extra of ['Escape', 'Control+Shift+Escape', 'Control+Alt+Escape']) {
    const ok = globalShortcut.register(extra, () => log('auto.extra_fired', { extra }));
    log('auto.extra_register', { combo: extra, ok });
    if (ok) globalShortcut.unregister(extra);
  }
  // in_use: a second instance holds the combos, then we try again.
  globalShortcut.unregisterAll();
  const childArgs = app.isPackaged ? ['--hold-shortcuts'] : [app.getAppPath(), '--hold-shortcuts'];
  const child = spawn(process.execPath, childArgs, { stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, S1B_LOG_DIR: LOG_DIR } });
  let holding = false;
  child.stdout.on('data', (d) => { if (String(d).includes('HOLDING')) holding = true; });
  const ready = await waitFor(() => holding, 20000);
  const inUse = {};
  for (const combo of Object.keys(COMBOS)) inUse[combo] = globalShortcut.register(combo, () => {});
  log('auto.in_use', { holderReady: ready, registerWhileHeld: inUse });
  globalShortcut.unregisterAll();
  child.kill();
  await new Promise((r) => (child.exitCode !== null ? r() : child.once('exit', r)));
  await probes.sleep(300);
  const again = {};
  for (const combo of Object.keys(COMBOS)) again[combo] = globalShortcut.register(combo, () => onDictate(combo));
  log('auto.after_holder_exit', again);
}

async function ensureForeground() {
  testWin.show();
  testWin.focus();
  await probes.sleep(500);
  let fg = w.foreground() === selfHwnd;
  if (!fg) {
    // Allowed trick for a test harness: minimise and restore often wins the foreground lock.
    testWin.minimize();
    await probes.sleep(200);
    testWin.restore();
    testWin.focus();
    await probes.sleep(500);
    fg = w.foreground() === selfHwnd;
  }
  log('auto.foreground', { selfIsForeground: fg });
  return fg;
}

async function autoKeys() {
  await clearPad();
  const down = (vk) => w.sendKeys([[vk, false]]);
  const up = (vk) => w.sendKeys([[vk, true]]);
  if (w.foreground() !== selfHwnd) { log('auto.keys', { result: 'ENVIRONMENT-SKIPPED', why: 'not foreground' }); return; }
  let releasedAt = 0;
  let detected = null;
  const fired = [];
  const tStart = performance.now();
  down(w.VK.CONTROL); down(w.VK.SHIFT); down(w.VK.SPACE);
  await waitFor(() => poll !== null, 1000);
  fired.push(Math.round(performance.now() - tStart));
  if (poll) poll.onUp = (released) => { detected = { released, ms: Math.round(performance.now() - releasedAt) }; };
  for (let i = 0; i < 5; i++) { await probes.sleep(40); down(w.VK.SPACE); } // auto-repeat: key-down without key-up
  await probes.sleep(200);
  const repeats = poll ? poll.repeats : null;
  releasedAt = performance.now();
  up(w.VK.CONTROL); // release Ctrl before Space
  await waitFor(() => detected !== null, 1000);
  up(w.VK.SPACE); up(w.VK.SHIFT);
  await probes.sleep(200);
  const pad = await padValue();
  log('auto.keys', {
    combo: 'Control+Shift+Space', shortcutFiredMs: fired[0], repeatsWhileHeld: repeats, keyupDetected: detected,
    padLength: pad.length, padHasSpace: pad.includes(' '), padHasNbsp: pad.includes(' '),
  });
}

async function autoPaste() {
  if (w.foreground() !== selfHwnd) { log('auto.paste', { result: 'ENVIRONMENT-SKIPPED', why: 'not foreground' }); return; }
  await clearPad();
  await probes.paste20(selfHwnd);
  const pad = await padValue();
  const found = [];
  for (let i = 1; i <= 20; i++) if (pad.includes(`S1b-${String(i).padStart(2, '0')} `)) found.push(i);
  // The textarea only ever holds the spike's own test strings, so logging it is safe.
  log('auto.paste_result', { target: 'own textarea', pad, pastesFound: found.length, expected: 20, exactText: pad === Array.from({ length: 20 }, (_, i) => `S1b-${String(i + 1).padStart(2, '0')} `).join('') });

  for (const keys of ['shiftHeld', 'shiftInsert', 'shiftInsertNoExt']) {
    await clearPad();
    await probes.deliver(`S1b-${keys} `, { keys, selfHwnd });
    await probes.sleep(200);
    const v = await padValue();
    log('auto.paste_variant', { keys, arrived: v === `S1b-${keys} `, padLength: v.length });
  }

  await clearPad();
  await probes.typeUnicode(selfHwnd);
  await probes.sleep(300);
  const u = await padValue();
  log('auto.unicode_result', { exact: u === 'één ideeën café', length: u.length, expectedLength: 'één ideeën café'.length });
}

async function autoRecorder() {
  log('rec.mic_access', { status: systemPreferences.getMediaAccessStatus('microphone') });
  await waitFor(() => recorderReady, 15000);
  await probes.sleep(1000); // let 'prepare' create the AudioContext and load the worklet first
  for (const kind of ['cold', 'warm', 'warm']) {
    recStart(`auto-${kind}`);
    await probes.sleep(2000);
    recStop();
    await probes.sleep(800);
  }
}

async function runAuto() {
  log('auto.begin', {});
  probes.setRequireSelf(true);
  await probes.probeEnv(app);
  await autoShortcuts();
  const fg = await ensureForeground();
  if (fg) {
    await autoKeys();
    await autoPaste();
  }
  await probes.clipboardSuite(LOG_DIR);
  await autoRecorder();
  log('session.input_desktop', w.inputDesktop());
  log('auto.end', { logFile: path.basename(L.file()) });
  globalShortcut.unregisterAll();
  setTimeout(() => app.exit(0), 300);
}

// ---------------------------------------------------------------- start-up

app.whenReady().then(async () => {
  Menu.setApplicationMenu(null);
  protocol.handle('app', (req) => {
    const u = new URL(req.url);
    const file = path.normalize(path.join(RENDERER, decodeURIComponent(u.pathname)));
    if (u.host !== 'spike' || !file.startsWith(RENDERER + path.sep) || !fs.existsSync(file)) return new Response('not found', { status: 404 });
    return new Response(fs.readFileSync(file), { headers: { 'content-type': MIME[path.extname(file)] ?? 'application/octet-stream', 'content-security-policy': CSP } });
  });
  session.defaultSession.setPermissionRequestHandler((wc, permission, cb, details) => {
    const ok = !!recorderWin && wc === recorderWin.webContents && permission === 'media' && (details.mediaTypes ?? []).every((t) => t === 'audio');
    log('permission.request', { permission, fromRecorder: !!recorderWin && wc === recorderWin.webContents, granted: ok });
    cb(ok);
  });
  session.defaultSession.setPermissionCheckHandler((wc, permission) => !!recorderWin && wc === recorderWin.webContents && permission === 'media');
  session.defaultSession.webRequest.onBeforeRequest((d, cb) => cb({ cancel: !d.url.startsWith('app://') && !d.url.startsWith('devtools://') }));

  try {
    w = require('./win32');
    probes = require('./probes');
    log('koffi.loaded', { ok: true });
  } catch (e) {
    log('koffi.loaded', { ok: false, err: e.name, msg: String(e.message).slice(0, 200) });
    app.exit(2);
    return;
  }

  if (MODE === 'holder') {
    const held = {};
    for (const combo of Object.keys(COMBOS)) held[combo] = globalShortcut.register(combo, () => {});
    log('holder.registered', held);
    process.stdout.write('HOLDING\n');
    setTimeout(() => app.exit(0), 60000);
    return;
  }

  ipcMain.handle('test:run', (e, name, arg) => {
    if (!testWin || e.sender !== testWin.webContents || MODE !== 'manual') return false;
    if (name === 'setCombo') return COMBOS[arg] ? setCombo(arg) : false;
    runProbe(name, true);
    return true;
  });
  createWindows();
  for (const ev of ['lock-screen', 'unlock-screen', 'suspend', 'resume']) {
    powerMonitor.on(ev, () => {
      log('power.event', { ev, inputDesktop: w.inputDesktop() });
      setTimeout(() => log('power.event_later', { ev, inputDesktop: w.inputDesktop() }), 2000);
      if (ev === 'resume' && dictateCombo) setCombo(dictateCombo);
    });
  }
  const loaded = await Promise.race([
    new Promise((r) => testWin.webContents.once('did-finish-load', () => r(true))),
    new Promise((r) => setTimeout(() => r(false), 10000)),
  ]);
  log('window.loaded', { name: 'test', ok: loaded });
  if (!loaded && MODE !== 'manual') { app.exit(3); return; }

  if (MODE === 'auto') return runAuto();
  if (MODE === 'attach') { log('attach.started', {}); setTimeout(() => app.exit(0), 30000); return; }

  await probes.probeEnv(app);
  for (const [accel, name] of Object.entries(PROBE_KEYS)) {
    const ok = globalShortcut.register(accel, () => runProbe(name, false));
    log('probe.register', { accel, name, ok });
  }
});

app.on('will-quit', () => globalShortcut.unregisterAll());
