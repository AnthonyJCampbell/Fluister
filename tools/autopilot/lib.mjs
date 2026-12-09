// Shared helpers for the Fluister autopilot (docs/v2/AUTOPILOT.md). No dependencies.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync, mkdirSync, renameSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, dirname, resolve, delimiter } from 'node:path';
import { fileURLToPath } from 'node:url';

const slash = (p) => String(p ?? '').replace(/\\/g, '/').toLowerCase();

export const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const MAIN_REPO = (() => {
  const i = slash(REPO).indexOf('/.claude/worktrees/');
  return i >= 0 ? REPO.slice(0, i) : REPO;
})();
export const DEV_DIR = join(process.env.LOCALAPPDATA || join(homedir(), '.local', 'share'), 'Fluister-dev');
export const STATE_DIR = join(DEV_DIR, 'autopilot');
export const STATE_FILE = join(STATE_DIR, 'state.json');
export const LOCK_FILE = join(STATE_DIR, 'tick.lock');
// The guard's log lives in ~/.fluister-dev, where background agents and the PM both see it (guard.mjs, CONTROL_DIR).
export const GUARD_LOG = join(homedir(), '.fluister-dev', 'guard.log');
export const worktreePath = (name) => join(MAIN_REPO, '.claude', 'worktrees', name);

// Sessions started before a tool was installed keep a stale PATH, so look in the usual places first,
// and hand agents a PATH that has them (background agents inherit the environment they are started with).
const CANDIDATES = {
  gh: ['C:/Program Files/GitHub CLI/gh.exe', '/opt/homebrew/bin/gh', '/usr/local/bin/gh'],
  claude: [join(homedir(), '.local', 'bin', 'claude.exe'), join(homedir(), '.local', 'bin', 'claude')],
  git: ['C:/Program Files/Git/cmd/git.exe'],
};
export const bin = (name) => (CANDIDATES[name] ?? []).find((c) => existsSync(c)) ?? name;
const TOOL_DIRS = ['C:\\Program Files\\nodejs', 'C:\\Program Files\\GitHub CLI', join(homedir(), '.local', 'bin')].filter((d) => existsSync(d));
export function toolEnv() {
  const env = { ...process.env };
  const key = Object.keys(env).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH';
  env[key] = [...TOOL_DIRS, env[key] ?? ''].join(delimiter);
  return env;
}

export function run(name, args, opts = {}) {
  return execFileSync(bin(name), args, { cwd: MAIN_REPO, encoding: 'utf8', timeout: 60000, stdio: ['ignore', 'pipe', 'pipe'], env: toolEnv(), ...opts });
}
export const runJson = (name, args, opts) => JSON.parse(run(name, args, opts));

export function readState() {
  try {
    return { agents: {}, attempts: {}, ...JSON.parse(readFileSync(STATE_FILE, 'utf8')) };
  } catch {
    return { agents: {}, attempts: {} };
  }
}
export function writeState(state) {
  mkdirSync(STATE_DIR, { recursive: true });
  writeFileSync(`${STATE_FILE}.tmp`, JSON.stringify(state, null, 2));
  renameSync(`${STATE_FILE}.tmp`, STATE_FILE);
}

// `claude agents --json --all` reports each background agent's `state` (e.g. "failed"). Anything not known to be
// finished or idle counts as busy, so capacity errs on the safe side.
const NOT_BUSY = new Set(['idle', 'failed', 'done', 'completed', 'complete', 'stopped', 'crashed', 'exited', 'finished', 'cancelled', 'canceled', 'killed', 'removed', 'blocked']);

/** Background agents started from this repository: { id, sessionId, name, state, busy, ... }. */
export function fluisterAgents() {
  const root = slash(MAIN_REPO);
  return runJson('claude', ['agents', '--json', '--all'])
    .filter((a) => slash(a.cwd).startsWith(root) && a.kind !== 'interactive')
    .map((a) => {
      const state = String(a.state ?? a.status ?? 'unknown').toLowerCase();
      return { ...a, state, busy: !NOT_BUSY.has(state) };
    });
}
export const sameAgent = (a, id) => Boolean(id) && (a.sessionId === id || a.id === id || String(a.sessionId ?? '').startsWith(id));

/** The last thing an agent said, read from its transcript (works after the background service has exited). */
export function lastWords(sessionId) {
  const base = join(homedir(), '.claude', 'projects');
  if (!sessionId || !existsSync(base)) return null;
  for (const dir of readdirSync(base)) {
    const file = join(base, dir, `${sessionId}.jsonl`);
    if (!existsSync(file)) continue;
    const lines = readFileSync(file, 'utf8').trim().split('\n');
    for (let i = lines.length - 1; i >= 0; i--) {
      try {
        const j = JSON.parse(lines[i]);
        if (j.type !== 'assistant') continue;
        const c = j.message?.content;
        const text = Array.isArray(c) ? c.filter((x) => x.type === 'text').map((x) => x.text).join('\n') : String(c ?? '');
        if (text.trim()) return { file, text: text.trim() };
      } catch { /* skip partial lines */ }
    }
    return { file, text: '' };
  }
  return null;
}

/** "s04" → "S4", "S16A" → "S16a", "s1a" → "S1a". */
export function sliceId(s) {
  const m = /^s0*(\d+)([a-z]?)$/i.exec(String(s ?? '').trim());
  if (!m) throw new Error(`not a slice id: ${s}`);
  return `S${m[1]}${m[2].toLowerCase()}`;
}
