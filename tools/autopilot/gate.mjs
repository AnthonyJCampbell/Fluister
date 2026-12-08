#!/usr/bin/env node
// The cheap check before a PM tick spends tokens (docs/v2/AUTOPILOT.md §2).
//   node tools/autopilot/gate.mjs
//       → one JSON line {"run": true|false, "reason": ...}. When run is true it takes the tick lock.
//   node tools/autopilot/gate.mjs --done [--retry-after <ISO time>]
//       → records what the tick left behind (so its own changes do not wake the next tick) and releases the lock.
// Only activity by the repository owner's account counts; strangers on the public repo cannot wake the PM.
import { createHash } from 'node:crypto';
import { existsSync, writeFileSync, rmSync, statSync, mkdirSync } from 'node:fs';
import { run, runJson, readState, writeState, fluisterAgents, LOCK_FILE, STATE_DIR } from './lib.mjs';

const LOCK_MAX_MIN = 90; // a tick older than this is presumed dead
const FLOOR_HOURS = 4; // run at least this often, to catch stuck work

function snapshot(state) {
  const me = state.me ?? run('gh', ['api', 'user', '--jq', '.login']).trim();
  const mine = (xs) => xs.filter((x) => x.author?.login === me);
  const names = (x) => x.labels.map((l) => l.name).sort();
  const prs = mine(runJson('gh', ['pr', 'list', '--state', 'all', '--limit', '60', '--json', 'number,state,isDraft,updatedAt,labels,author']));
  const issues = mine(runJson('gh', ['issue', 'list', '--state', 'all', '--limit', '150', '--json', 'number,state,updatedAt,labels,author']));
  const runs = runJson('gh', ['run', 'list', '--limit', '20', '--json', 'databaseId,status,conclusion']);
  const agents = fluisterAgents();
  const key = JSON.stringify({
    prs: prs.map((p) => [p.number, p.state, p.isDraft, p.updatedAt, names(p)]).sort(),
    issues: issues.map((i) => [i.number, i.state, i.updatedAt, names(i)]).sort(),
    runs: runs.map((r) => [r.databaseId, r.status, r.conclusion]).sort(),
    agents: agents.map((a) => [a.sessionId, a.status]).sort(),
  });
  return {
    me,
    paused: issues.some((i) => i.state === 'OPEN' && names(i).includes('autopilot:paused')),
    fingerprint: createHash('sha256').update(key).digest('hex').slice(0, 16),
    agents: agents.map((a) => ({ name: a.name, status: a.status, sessionId: a.sessionId })),
  };
}

const say = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);
const args = process.argv.slice(2);

try {
  const state = readState();
  if (args.includes('--done')) {
    const s = snapshot(state);
    const i = args.indexOf('--retry-after');
    const retryAfter = i >= 0 && !Number.isNaN(Date.parse(args[i + 1])) ? new Date(args[i + 1]).toISOString() : null;
    writeState({ ...state, me: s.me, fingerprint: s.fingerprint, lastRunAt: new Date().toISOString(), retryAfter });
    rmSync(LOCK_FILE, { force: true });
    say({ done: true, retryAfter });
  } else {
    if (existsSync(LOCK_FILE)) {
      const ageMin = (Date.now() - statSync(LOCK_FILE).mtimeMs) / 60000;
      if (ageMin < LOCK_MAX_MIN) {
        say({ run: false, reason: `another tick has held the lock for ${Math.round(ageMin)} min` });
        process.exit(0);
      }
    }
    const s = snapshot(state);
    const now = Date.now();
    const retry = state.retryAfter ? Date.parse(state.retryAfter) : NaN;
    let go = false;
    let reason = 'nothing changed since the last tick';
    if (s.paused) reason = 'paused: an open issue carries the label autopilot:paused';
    else if (!state.lastRunAt) [go, reason] = [true, 'first tick'];
    else if (now < retry) reason = `waiting for the usage reset at ${state.retryAfter}`;
    else if (now >= retry) [go, reason] = [true, 'the usage window has reset'];
    else if (s.fingerprint !== state.fingerprint) [go, reason] = [true, 'GitHub or agent activity since the last tick'];
    else if (now - Date.parse(state.lastRunAt) >= FLOOR_HOURS * 3600e3) [go, reason] = [true, `no full tick for ${FLOOR_HOURS} h: stuck-work check`];
    if (go) {
      mkdirSync(STATE_DIR, { recursive: true });
      writeFileSync(LOCK_FILE, new Date().toISOString());
    }
    say({ run: go, reason, agents: s.agents, lastRunAt: state.lastRunAt ?? null });
  }
} catch (e) {
  say({ run: false, reason: `gate error: ${String(e?.message ?? e).split('\n')[0]}`, error: true });
}
