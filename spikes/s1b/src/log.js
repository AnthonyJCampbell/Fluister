'use strict';
// JSON-lines log. Logs only booleans, counts, timings and fixed names: never clipboard content, window
// titles, process names, device labels or paths (SPEC §2.1 applies to the spike's log too).
const fs = require('node:fs');
const path = require('node:path');

const t0 = performance.now();
let file = null;
const listeners = [];

function open(dir, mode) {
  fs.mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  file = path.join(dir, `s1b-${mode}-${stamp}.jsonl`);
  return file;
}

const os = require('node:os');
const homeJson = JSON.stringify(os.homedir()).slice(1, -1);
const user = os.userInfo().username;

function scrub(s) {
  return s.split(homeJson).join('~').split(os.homedir()).join('~').split(user).join('<user>');
}

function log(ev, fields = {}) {
  const line = scrub(JSON.stringify({ t: Math.round(performance.now() - t0), ev, ...fields }));
  if (file) fs.appendFileSync(file, line + '\n');
  for (const fn of listeners) fn(line);
}

module.exports = { open, log, onLine: (fn) => listeners.push(fn), file: () => file };
