'use strict';
// Probes for clipboard, paste, synthetic input and environment. Each logs its result; none logs content.
const { clipboard, nativeImage, ClipboardItem } = require('electron');
const { execFile } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const w = require('./win32');
const { log } = require('./log');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const hash = (buf) => (buf ? crypto.createHash('sha256').update(buf).digest('hex').slice(0, 12) : null);
const RAW = (name) => `electron application/osclipboard;format="${name}"`;
const OPT_OUT_NAMES = ['ExcludeClipboardContentFromMonitorProcessing', 'CanIncludeInClipboardHistory', 'CanUploadToCloudClipboard'];
const MODS = [w.VK.SHIFT, w.VK.CONTROL, w.VK.MENU, w.VK.LWIN, w.VK.RWIN];
const MAX_SNAPSHOT = 20 * 1024 * 1024;

function optOutEntries() {
  const dword0 = () => new Blob([new Uint8Array(4)]);
  return Object.fromEntries(OPT_OUT_NAMES.map((n) => [RAW(n), dword0()]));
}

function regQuery(key, value) {
  return new Promise((resolve) => {
    execFile('reg.exe', ['query', key, '/v', value], { windowsHide: true }, (err, stdout) => {
      if (err) return resolve({ found: false });
      const m = stdout.match(new RegExp(`${value}\\s+REG_DWORD\\s+0x([0-9a-f]+)`, 'i'));
      resolve(m ? { found: true, value: parseInt(m[1], 16) } : { found: false });
    });
  });
}

// ---------------------------------------------------------------- environment

async function probeEnv(app) {
  const self = w.selfElevation();
  const sac = await regQuery('HKLM\\SYSTEM\\CurrentControlSet\\Control\\CI\\Policy', 'VerifiedAndReputablePolicyState');
  const hist = await regQuery('HKCU\\Software\\Microsoft\\Clipboard', 'EnableClipboardHistory');
  const koffiPath = require.resolve('koffi');
  const nativeDir = path.dirname(require.resolve('@koromix/koffi-win32-x64/package.json'));
  log('env', {
    isPackaged: app.isPackaged,
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    unsignedExeRan: app.isPackaged, // if this line exists from a packaged run, the unsigned exe ran
    selfElevated: self.elevated,
    smartAppControlState: sac.found ? sac.value : null, // 0 off, 1 enforce, 2 evaluation
    clipboardHistoryEnabled: hist.found ? hist.value === 1 : null,
    stickyKeys: w.stickyKeys(),
    inputStructSize: w.inputSize(),
    koffiVersion: w.koffi.version,
    koffiInAsar: koffiPath.includes('app.asar'),
    koffiNativeUnpacked: nativeDir.includes('app.asar.unpacked') || fs.existsSync(path.join(nativeDir.replace('app.asar', 'app.asar.unpacked'), 'win32_x64', 'koffi.node')),
    legacyClipboardApi: ['readHTML', 'readRTF', 'readImage', 'writeBuffer', 'readBuffer', 'availableFormats'].filter((k) => typeof clipboard[k] === 'function'),
    newClipboardApi: ['read', 'write', 'has', 'readText', 'writeText', 'clear'].filter((k) => typeof clipboard[k] === 'function'),
    inputDesktop: w.inputDesktop(),
  });
}

// ---------------------------------------------------------------- clipboard

async function snapshot() {
  const items = await clipboard.read();
  const entries = [];
  let bytes = 0;
  for (const item of items) {
    for (const type of item.types) {
      try {
        const v = await item.getType(type);
        const buf = v instanceof Blob ? Buffer.from(await v.arrayBuffer()) : Buffer.from(JSON.stringify(v));
        bytes += buf.length;
        entries.push({ type, buf, bookmark: !(v instanceof Blob) ? v : null });
      } catch (e) {
        entries.push({ type, error: e.name });
      }
    }
  }
  return { items: items.length, entries, bytes, tooLarge: bytes > MAX_SNAPSHOT };
}

async function writeText(text) {
  await clipboard.write([new ClipboardItem({ 'text/plain': text, ...optOutEntries() })]);
}

async function restore(snap) {
  const usable = snap.entries.filter((e) => !e.error && !OPT_OUT_NAMES.some((n) => e.type.includes(n)));
  if (usable.length === 0) {
    clipboard.clear();
    return 'cleared';
  }
  const rec = {};
  for (const e of usable) rec[e.type] = e.bookmark ?? new Blob([e.buf]);
  await clipboard.write([new ClipboardItem({ ...rec, ...optOutEntries() })]);
  return 'written';
}

function optOutState() {
  return Object.fromEntries(OPT_OUT_NAMES.map((n) => {
    const buf = w.hasFormat(n) ? w.readFormat(n) : null;
    return [n, buf ? `present(${buf.length}B,${buf.length >= 4 ? buf.readUInt32LE(0) : 'short'})` : 'absent'];
  }));
}

const WATCHED = ['CF_UNICODETEXT', 'HTML Format', 'Rich Text Format', 'PNG', 'CF_DIB', 'CF_DIBV5', 'CF_HDROP', 'Preferred DropEffect', 'FileNameW', 'Shell IDList Array'];
const IDS = { CF_UNICODETEXT: 13, CF_DIB: 8, CF_DIBV5: 17, CF_HDROP: 15 };

function rawState() {
  const formats = w.listFormats();
  const hashes = {};
  for (const name of WATCHED) {
    if (!formats.includes(name)) continue;
    try { hashes[name] = hash(w.readFormat(IDS[name] ?? name)); } catch { hashes[name] = 'unreadable'; }
  }
  return { formats, hashes };
}

// Snapshot whatever is on the clipboard, write our text, restore, and compare raw formats before/after.
async function roundtrip(label) {
  const before = rawState();
  const snap = await snapshot();
  const seq0 = w.seq();
  const t = performance.now();
  await writeText('S1b roundtrip');
  const writeMs = Math.round(performance.now() - t);
  const seq1 = w.seq();
  const opt = optOutState();
  const textOk = (await clipboard.readText()) === 'S1b roundtrip';
  const afterWrite = w.listFormats();
  const how = snap.tooLarge ? 'skipped_large' : await restore(snap);
  const after = rawState();
  const missing = before.formats.filter((f) => !after.formats.includes(f));
  const changed = Object.keys(before.hashes).filter((k) => after.hashes[k] !== before.hashes[k]);
  log('clipboard.roundtrip', {
    label,
    electronItems: snap.items,
    electronTypes: snap.entries.map((e) => (e.error ? `${e.type}!${e.error}` : `${e.type}:${e.buf.length}`)),
    rawBefore: before.formats,
    rawAfterWrite: afterWrite,
    rawAfter: after.formats,
    missingAfterRestore: missing,
    changedBytes: changed,
    sameBytes: Object.keys(before.hashes).filter((k) => after.hashes[k] === before.hashes[k]),
    restore: how,
    seqChangedByWrite: seq1 !== seq0,
    writeMs,
    ourTextOnClipboard: textOk,
    optOut: opt,
  });
  return { missing, changed };
}

async function clipboardSuite(tmpDir) {
  const bgra = Buffer.from([0, 0, 255, 255, 0, 255, 0, 255, 255, 0, 0, 255, 255, 255, 255, 255]);
  const png = nativeImage.createFromBitmap(bgra, { width: 2, height: 2 }).toPNG();
  const cases = {
    text: [{ 'text/plain': 'S1b text één ideeën café' }],
    html: [{ 'text/plain': 'S1b html', 'text/html': '<b>S1b</b> html' }],
    rtf: [{ 'text/plain': 'S1b rtf', 'text/rtf': '{\\rtf1\\ansi S1b \\b rtf\\b0}' }],
    png: [{ 'image/png': new Blob([png]) }],
  };
  for (const [label, items] of Object.entries(cases)) {
    try {
      await clipboard.write(items.map((i) => new ClipboardItem(i)));
      log('clipboard.seed', { label, via: 'electron', formats: w.listFormats() });
      await roundtrip(label);
    } catch (e) {
      log('clipboard.case_error', { label, name: e.name, msg: String(e.message).slice(0, 120) });
    }
  }
  // A file list as Explorer puts it (CF_HDROP + Preferred DropEffect), seeded with raw Win32 calls.
  try {
    const file = path.join(tmpDir, 's1b-file.txt');
    fs.writeFileSync(file, 'S1b');
    const effect = Buffer.alloc(4);
    effect.writeUInt32LE(1, 0); // DROPEFFECT_COPY
    w.writeRaw([[15, w.dropFiles([file])], ['Preferred DropEffect', effect]]);
    log('clipboard.seed', { label: 'files', via: 'win32', formats: w.listFormats() });
    await roundtrip('files');
  } catch (e) {
    log('clipboard.case_error', { label: 'files', name: e.name, msg: String(e.message).slice(0, 120) });
  }
  // Raw format writes through Electron: can we put CF_HDROP back via the osclipboard name?
  for (const name of ['CF_HDROP', 'FileNameW', 'Preferred DropEffect']) {
    try {
      await clipboard.write([new ClipboardItem({ [RAW(name)]: new Blob([Buffer.from([1, 0, 0, 0])]) })]);
      log('clipboard.raw_write', { name, ok: true, formats: w.listFormats() });
    } catch (e) {
      log('clipboard.raw_write', { name, ok: false, err: e.name });
    }
  }
  try {
    const has = await clipboard.has(RAW('Preferred DropEffect'));
    log('clipboard.has_raw', { name: 'Preferred DropEffect', has });
  } catch (e) {
    log('clipboard.has_raw', { error: e.name });
  }
  clipboard.clear();
}

// ---------------------------------------------------------------- paste (SPEC §4.7 cycle)

async function waitModifiersUp(maxMs = 1000) {
  const t = performance.now();
  while (MODS.some(w.isDown)) {
    if (performance.now() - t > maxMs) return { ok: false, ms: Math.round(performance.now() - t) };
    await sleep(10);
  }
  return { ok: true, ms: Math.round(performance.now() - t) };
}

// requireSelf (auto mode): never send keys unless our own test window is in front.
let requireSelf = false;
const setRequireSelf = (v) => { requireSelf = v; };

async function deliver(text, { keys = 'ctrlv', selfHwnd = 0, restoreDelayMs = 300, i = 0 } = {}) {
  const fg = w.foreground();
  if (requireSelf && fg !== selfHwnd) {
    log('paste', { i, keys, result: 'ENVIRONMENT-SKIPPED', why: 'own window not in front', fgIsNull: fg === 0, fgElevated: fg ? w.elevationOfWindow(fg).elevated : null });
    return false;
  }
  const elev = w.elevationOfWindow(fg);
  const desk = w.inputDesktop();
  const mods = await waitModifiersUp();
  if (!mods.ok) {
    log('paste', { i, keys, result: 'modifiers_held', waitedMs: mods.ms });
    return false;
  }
  const tSnap = performance.now();
  const snap = await snapshot();
  const snapshotMs = Math.round(performance.now() - tSnap);
  const seq0 = w.seq();
  const tWrite = performance.now();
  await writeText(text);
  const writeMs = Math.round(performance.now() - tWrite);
  const seqWritten = w.seq();
  const seqs = {
    ctrlv: [[w.VK.CONTROL, false], [w.VK.V, false], [w.VK.V, true], [w.VK.CONTROL, true]],
    shiftHeld: [[w.VK.SHIFT, false], [w.VK.CONTROL, false], [w.VK.V, false], [w.VK.V, true], [w.VK.CONTROL, true], [w.VK.SHIFT, true]],
    shiftInsert: [[w.VK.SHIFT, false], [w.VK.INSERT, false, true], [w.VK.INSERT, true, true], [w.VK.SHIFT, true]],
    shiftInsertNoExt: [[w.VK.SHIFT, false], [w.VK.INSERT, false], [w.VK.INSERT, true], [w.VK.SHIFT, true]],
  };
  const sent = w.sendKeys(seqs[keys]);
  const sendErr = sent === 0 ? w.f.GetLastError() : 0;
  await sleep(restoreDelayMs);
  const seqNow = w.seq();
  let restored = 'skipped_changed';
  if (snap.tooLarge) restored = 'skipped_large';
  else if (seqNow === seqWritten) restored = await restore(snap);
  log('paste', {
    i, keys, fgIsSelf: selfHwnd !== 0 && fg === selfHwnd, fgElevated: elev.elevated, elevFailedAt: elev.failedAt ?? null,
    desktop: desk.name, modWaitMs: mods.ms, snapshotMs, snapshotBytes: snap.bytes, writeMs, sent, expected: seqs[keys].length, sendErr,
    seqChangedByWrite: seqWritten !== seq0, seqChangedAfterPaste: seqNow !== seqWritten, restored,
  });
  return true;
}

async function paste20(selfHwnd) {
  const snap = await snapshot();
  for (let i = 1; i <= 20; i++) await deliver(`S1b-${String(i).padStart(2, '0')} `, { selfHwnd, i });
  await restore(snap);
  log('paste.batch_done', { count: 20 });
}

async function typeUnicode(selfHwnd) {
  const mods = await waitModifiersUp();
  const fg = w.foreground();
  if (requireSelf && fg !== selfHwnd) { log('type.unicode', { result: 'ENVIRONMENT-SKIPPED' }); return; }
  const r = w.sendUnicode('één ideeën café');
  log('type.unicode', { ...r, modsUp: mods.ok, fgIsSelf: fg === selfHwnd, fgElevated: w.elevationOfWindow(fg).elevated });
}

module.exports = {
  sleep, probeEnv, clipboardSuite, roundtrip, deliver, paste20, typeUnicode, writeText, snapshot, restore, optOutState,
  waitModifiersUp, MODS, setRequireSelf,
};
