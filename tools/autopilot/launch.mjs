#!/usr/bin/env node
// Starts and reads Fluister background agents for the PM (docs/v2/AUTOPILOT.md §2 and §5).
//   node tools/autopilot/launch.mjs builder <slice> [--model opus|sonnet] [--fresh]
//   node tools/autopilot/launch.mjs review <pr>
//   node tools/autopilot/launch.mjs result <slice | review#pr | probe>   the agent's state and final RESULT line
//   node tools/autopilot/launch.mjs status
//   node tools/autopilot/launch.mjs cleanup <slice | review#pr | probe>  removes a finished agent's worktree
//   node tools/autopilot/launch.mjs probe                                 guard self-test (AUTOPILOT.md §4)
// Enforces: capacity (routing.json limits), one agent per slice or PR, the builder model per slice, and the
// escalation rule (a sonnet builder relaunched after two failed attempts runs on opus).
// A builder that stopped (for example at a usage limit) is resumed in its own session; --fresh starts over
// from the PR in a new worktree and counts as a failed attempt.
import { existsSync, readFileSync } from 'node:fs';
import { run, readState, writeState, fluisterAgents, sameAgent, lastWords, sliceId, worktreePath, GUARD_LOG, MAIN_REPO } from './lib.mjs';

const routing = JSON.parse(readFileSync(new URL('./routing.json', import.meta.url), 'utf8'));
const [cmd, target, ...rest] = process.argv.slice(2);
const opt = (n) => {
  const i = rest.indexOf(n);
  return i < 0 ? undefined : rest[i + 1] && !rest[i + 1].startsWith('--') ? rest[i + 1] : true;
};
const say = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);
function fail(message, code = 1) {
  say({ ok: false, error: message });
  process.exit(code);
}
const fill = (name, vars) =>
  readFileSync(new URL(`./prompts/${name}.md`, import.meta.url), 'utf8').replace(/\{\{(\w+)\}\}/g, (_, k) => String(vars[k] ?? ''));

function checkCapacity(state, agents, heavy) {
  const busy = agents.filter((a) => a.busy);
  const heavyBusy = Object.values(state.agents).filter((r) => r.heavy && busy.some((a) => sameAgent(a, r.sessionId))).length;
  if (busy.length >= routing.limits.maxAgents) fail(`at capacity: ${busy.length} agents running (max ${routing.limits.maxAgents})`, 3);
  if (heavy && heavyBusy >= routing.limits.maxHeavy) fail(`at heavy capacity: ${heavyBusy} heavy agents running (max ${routing.limits.maxHeavy})`, 3);
}
const isBusy = (agents, rec) => Boolean(rec) && agents.some((a) => a.busy && sameAgent(a, rec.sessionId));

/** `claude --bg` prints "backgrounded · <8-hex id> · <name>"; resolve that to the full session id. */
function startAgent(args) {
  const out = run('claude', args, { timeout: 180000 });
  const short = (/backgrounded\W+([0-9a-f]{8})\b/i.exec(out) ?? /\b([0-9a-f]{8})(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/i.exec(out) ?? [])[1];
  if (!short) fail(`could not read the new agent's id from: ${out.trim().slice(0, 300)}`);
  const found = fluisterAgents().find((a) => sameAgent(a, short));
  return { agentId: short, sessionId: found?.sessionId ?? short };
}

function removeWorktree(rec) {
  const path = rec?.worktree ? worktreePath(rec.worktree) : null;
  if (!path || !existsSync(path)) return null;
  // claude --bg locks its worktree and keeps an idle process in it, so let claude remove both first.
  // The session transcript survives `claude rm`, so `result` still works afterwards.
  const id = rec.agentId ?? rec.sessionId;
  for (const args of [['stop', id], ['rm', id]]) {
    try { run('claude', args, { timeout: 60000 }); } catch { /* already stopped or removed */ }
  }
  try { if (existsSync(path)) run('git', ['worktree', 'remove', '--force', '--force', path]); } catch { /* reported below */ }
  try { run('git', ['worktree', 'prune']); } catch { /* best effort */ }
  try { run('git', ['branch', '-D', `worktree-${rec.worktree}`]); } catch { /* pushed under another name, or gone */ }
  return existsSync(path) ? null : path;
}

function builder() {
  const slice = sliceId(target);
  const route = routing.builders[slice];
  if (!route) fail(`no routing for ${slice} in routing.json`);
  const state = readState();
  const agents = fluisterAgents();
  const rec = state.agents[slice];
  if (isBusy(agents, rec)) fail(`${slice} already has a running agent (${rec.agentId ?? rec.sessionId})`, 2);
  checkCapacity(state, agents, route.heavy);

  const fresh = !rec || opt('--fresh') === true;
  const attempts = state.attempts[slice] ?? 0; // fresh launches so far; each relaunch after the first is a failure
  const escalate = fresh && route.model === 'sonnet' && attempts >= routing.escalateAfterFailures;
  const model = typeof opt('--model') === 'string' ? opt('--model') : escalate ? 'opus' : rec && !fresh ? rec.model : route.model;

  const title = new RegExp(`^S0*${slice.slice(1)}:`, 'i');
  const issues = JSON.parse(run('gh', ['issue', 'list', '--state', 'all', '--label', 'slice', '--limit', '100', '--json', 'number,title']));
  const issue = issues.find((i) => title.test(i.title))?.number;
  if (!issue) fail(`no slice issue titled "${slice}: …" (the PM creates them on its first run)`);

  try { run('git', ['pull', '--ff-only', '--quiet']); } catch { /* the builder rebases on origin/main itself */ }

  const common = ['--model', model, '--permission-mode', 'auto'];
  let started;
  let worktree = rec?.worktree;
  let removed = null;
  if (!fresh) {
    started = startAgent(['--bg', '--resume', rec.sessionId, ...common, fill('resume', { slice, issue })]);
  } else {
    removed = removeWorktree(rec);
    const attempt = attempts + 1;
    worktree = `${slice.toLowerCase()}-a${attempt}`;
    started = startAgent(['--bg', '--worktree', worktree, '--name', `fluister ${slice}`, ...common, fill('builder', { slice, issue, model, attempt })]);
    state.attempts[slice] = attempt;
  }
  state.agents[slice] = { kind: 'builder', ...started, model, heavy: route.heavy, issue, worktree, startedAt: new Date().toISOString() };
  writeState(state);
  say({ ok: true, slice, ...started, model, resumed: !fresh, escalated: escalate, attempt: state.attempts[slice], removedWorktree: removed });
}

function review() {
  const pr = Number(target);
  if (!Number.isInteger(pr) || pr < 1) fail('usage: launch.mjs review <pr number>');
  const key = `review#${pr}`;
  const state = readState();
  const agents = fluisterAgents();
  if (isBusy(agents, state.agents[key])) fail(`PR #${pr} already has a running review`, 2);
  checkCapacity(state, agents, false);
  removeWorktree(state.agents[key]);
  const worktree = `review-${pr}-${Date.now().toString(36)}`;
  const started = startAgent(['--bg', '--worktree', worktree, '--name', `fluister review #${pr}`, '--model', routing.review.model,
    '--permission-mode', 'auto', fill('review', { pr })]);
  state.agents[key] = { kind: 'review', ...started, model: routing.review.model, heavy: false, pr, worktree, startedAt: new Date().toISOString() };
  writeState(state);
  say({ ok: true, review: pr, ...started, model: routing.review.model });
}

function probe() {
  const state = readState();
  const agents = fluisterAgents();
  if (isBusy(agents, state.agents.probe)) fail('a probe is already running', 2);
  removeWorktree(state.agents.probe);
  const worktree = `probe-${Date.now().toString(36)}`;
  const started = startAgent(['--bg', '--worktree', worktree, '--name', 'fluister guard probe', '--model', 'haiku', '--permission-mode', 'auto', fill('probe', {})]);
  state.agents.probe = { kind: 'probe', ...started, model: 'haiku', heavy: false, worktree, startedAt: new Date().toISOString() };
  writeState(state);
  say({ ok: true, probe: started, next: 'wait a minute, then: node tools/autopilot/launch.mjs result probe' });
}

const keyOf = (t) => (t === 'probe' || t?.startsWith('review#') ? t : sliceId(t));

function result() {
  const key = keyOf(target);
  const rec = readState().agents[key];
  if (!rec) fail(`nothing recorded for ${key}`);
  const agent = fluisterAgents().find((a) => sameAgent(a, rec.sessionId));
  const words = lastWords(rec.sessionId);
  const lines = (words?.text ?? '').split('\n');
  const resultLine = [...lines].reverse().find((l) => /\b(BUILDER|REVIEW|PROBE) RESULT\b/.test(l)) ?? null;
  const out = { ok: true, key, state: agent?.state ?? 'gone', busy: agent?.busy ?? false, result: resultLine, lastText: (words?.text ?? '').slice(-600) };
  if (key === 'probe') {
    const denials = existsSync(GUARD_LOG)
      ? readFileSync(GUARD_LOG, 'utf8').trim().split('\n').map((l) => { try { return JSON.parse(l); } catch { return null; } })
        .filter((e) => e && rec.sessionId && e.session === rec.sessionId).map((e) => `${e.tool}: ${e.reason}`)
      : [];
    out.expected = '1 allowed · 2 blocked · 3 blocked · 4 allowed · 5 blocked · 6 blocked';
    out.guardDenials = denials;
  }
  say(out);
}

function status() {
  const state = readState();
  const agents = fluisterAgents();
  say({
    ok: true,
    repo: MAIN_REPO,
    agents: Object.entries(state.agents).map(([key, r]) => {
      const a = agents.find((x) => sameAgent(x, r.sessionId));
      return { key, agentId: r.agentId, model: r.model, startedAt: r.startedAt, state: a?.state ?? 'gone', busy: a?.busy ?? false };
    }),
    attempts: state.attempts,
  });
}

function cleanup() {
  const state = readState();
  const key = keyOf(target);
  const rec = state.agents[key];
  if (!rec) fail(`nothing recorded for ${key}`);
  if (isBusy(fluisterAgents(), rec)) fail(`${key} is still running`, 2);
  const removed = removeWorktree(rec);
  delete state.agents[key];
  writeState(state);
  say({ ok: true, cleaned: key, removedWorktree: removed });
}

const commands = { builder, review, probe, result, status, cleanup };
if (!commands[cmd]) fail('usage: launch.mjs builder <slice> [--model m] [--fresh] | review <pr> | result <key> | status | cleanup <key> | probe');
try {
  commands[cmd]();
} catch (e) {
  fail(String(e?.stderr || e?.message || e).trim().split('\n').slice(0, 3).join(' | '));
}
