// Fluister guard: a PreToolUse hook on every tool call made in this repository or one of its worktrees.
// Wired in .claude/settings.json through guard.sh. Rules and the autonomy switch: docs/v2/AUTOPILOT.md §4.
//
// It only ever DENIES. It never approves anything, so permission prompts and Auto mode still apply on top.
// Fails closed: an error inside the guard denies the call. Denials are logged to ~/.fluister-dev/guard.log.
// It is a seatbelt, not a sandbox: a determined process running as the same user can get around a hook.
// The hard guarantees live on GitHub (the ruleset on main) and in the review pipeline.
//
// Tests: node --test tools/autopilot/

import { readFileSync, appendFileSync, mkdirSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { homedir, tmpdir } from 'node:os';
import { join, dirname, resolve, isAbsolute, posix } from 'node:path';
import { fileURLToPath } from 'node:url';

export const DEV_DIR = join(process.env.LOCALAPPDATA || join(homedir(), '.local', 'share'), 'Fluister-dev');
// The guard's shared files: the autonomy switch, the private-name list and the denial log. They live in
// ~/.fluister-dev, not in %LOCALAPPDATA%: the Claude app is MSIX-packaged, so the PM and the tick see a private
// copy of %LOCALAPPDATA% (AppData\Local\Packages\Claude_…\LocalCache\Local) while background agents see the real
// one. The home folder is not redirected, so every process reads and writes the same files there.
export const CONTROL_DIR = join(homedir(), '.fluister-dev');
export const AUTONOMY_PATH = join(CONTROL_DIR, 'autonomy.json');
// Extra private folder names, kept outside this public repository: {"names": ["..."]}.
export const PRIVATE_PATH = join(CONTROL_DIR, 'private.json');
export const GUARD_LOG = join(CONTROL_DIR, 'guard.log');
const STRICT = Object.freeze({ merge: 'none', pushToMain: false });
const ALLOW = Object.freeze({ decision: 'allow' });
const deny = (reason) => ({ decision: 'deny', reason });

/** Lower-case, forward slashes, Git Bash drive paths (/c/...) as c:/..., ~ expanded. */
export function norm(p) {
  let s = String(p ?? '').trim().replace(/\\/g, '/').toLowerCase();
  if (s === '~' || s.startsWith('~/')) s = homedir().replace(/\\/g, '/').toLowerCase() + s.slice(1);
  return s.replace(/^\/([a-z])\//, '$1:/').replace(/\/{2,}/g, '/');
}

// Off limits for every tool, read or write. Matched against normalised paths and whole commands.
const SENSITIVE = [
  [/fluister-dev\/private\.json/, 'the private-folder list is off limits'],
  [/\.claude\.json/, 'the Claude account configuration is off limits'],
  [/(^|[/\s"'=])\.ssh(\/|\s|$|["'])/, 'SSH keys are off limits'],
  [/gh\/hosts\.yml|\bgh\s+auth\b|\.git-credentials|\bgit\s+credential/, 'GitHub credentials are off limits'],
  [/\/(google\/chrome|microsoft\/edge|mozilla\/firefox|bravesoftware)\//, 'browser profiles are off limits'],
  [/\b(add|set)-mppreference\b|\breg(\.exe)?\s+(add|delete|import)\b|\bbcdedit\b|netsh\s+advfirewall/,
    'changing Windows security settings is forbidden (AGENTS.md §6)'],
];

// The agents' own rules: never written by an agent, never merged by an agent.
const PROTECTED_PATH = [/\/\.claude\/hooks\//, /\/\.claude\/settings(\.local)?\.json$/, /\/autonomy\.json$/, /\/tools\/autopilot\//, /\/\.fluister-dev(\/|$)/];
const PROTECTED_CMD = /(^|[/\s"'=])(\.claude\/hooks\/|\.claude\/settings(\.local)?\.json|tools\/autopilot\/)|autonomy\.json|\.fluister-dev([/\s"']|$)/;
// Personal folders in the user profile are off limits, except this repository and the fixtures folder.
const PERSONAL = '(documents|desktop|downloads|pictures|videos|music|onedrive)';
const PERSONAL_CMD = new RegExp(String.raw`(~|\$home|\$env:userprofile|%userprofile%|[a-z]:/users/[^/\s"']+|/[a-z]/users/[^/\s"']+)/${PERSONAL}(?!/fluister)(?![a-z0-9_-])`);
const WRITE_VERB = new RegExp([
  String.raw`(^|[^0-9&>])>{1,2}(?![&>])(?!\s*(/dev/null|nul|\$null)(\s|$))`,
  String.raw`\b(tee|cp|mv|rm|rmdir|del|erase|ln|chmod|touch|truncate|rsync|robocopy|xcopy|copy|move|ren|rename)\b`,
  String.raw`\bsed\s+(-[a-z]*\s+)*-i`, String.raw`\bperl\s+-[a-z]*[ie]`,
  String.raw`\bgit\s+(rm|mv|checkout|restore|apply|am|reset|stash)\b`,
  String.raw`\b(set|add)-content\b`, String.raw`\bout-file\b`, String.raw`\b(new|copy|move|remove|rename|clear|set)-item(property)?\b`,
  String.raw`\bnode(\.exe)?\s+(-e|--eval|-p|--print)\b`, String.raw`\bpython[0-9.]*(\.exe)?\s+-c\b`, String.raw`\bpy\s+-c\b`,
].join('|'));
// Changing any of these in a PR always needs Anthony, whatever the autonomy level.
const RULE_FILES = /^(\.claude\/|\.github\/|tools\/autopilot\/|docs\/v2\/(agents|pm|review|autopilot)\.md$)/;

const FILE_TOOLS = { Read: 'r', Glob: 'r', Grep: 'r', LS: 'r', NotebookRead: 'r', Edit: 'w', MultiEdit: 'w', Write: 'w', NotebookEdit: 'w' };
const MCP_ALLOW = /^mcp__(ccd_turn__\w+|ccd_session__\w+|ccd_session_mgmt__(get_usage|list_sessions|get_session|send_message|stop_session|set_session_title|list_events|search_session_transcripts)|ccd_pr__(get_status|bind_pr|unbind_pr|set_monitor)|ccd_host__request_keep_awake|scheduled-tasks__(list_scheduled_tasks|list_task_runs))$/;
const MCP_WORKER_ALLOW = /^mcp__(ccd_turn__\w+|ccd_session_mgmt__get_usage)$/;
const MCP_OWN_TASK = /^mcp__scheduled-tasks__(create_scheduled_task|update_scheduled_task|run_scheduled_task)$/;

/** Decide one tool call. `ctx` comes from makeCtx() (or a test). Returns { decision: 'allow' | 'deny', reason? }. */
export function decide(input, ctx) {
  const tool = String(input?.tool_name ?? '');
  const ti = input?.tool_input ?? {};
  const cwd = input?.cwd || ctx.root;
  if (tool.startsWith('mcp__')) return checkMcp(tool, ti, ctx);
  if (tool === 'Bash' || tool === 'PowerShell') return checkCommand(String(ti.command ?? ''), cwd, ctx);
  const mode = FILE_TOOLS[tool];
  if (mode) {
    for (const p of [ti.file_path, ti.notebook_path, ti.path, tool === 'Glob' ? ti.pattern : undefined]) {
      if (typeof p === 'string' && p) {
        const r = checkPath(p, mode, cwd, ctx);
        if (r.decision === 'deny') return r;
      }
    }
  }
  return ALLOW;
}

function checkMcp(tool, ti, ctx) {
  if (ctx.worker) return MCP_WORKER_ALLOW.test(tool) ? ALLOW : deny(`builders and reviewers may not use ${tool}`);
  if (MCP_ALLOW.test(tool)) return ALLOW;
  if (MCP_OWN_TASK.test(tool) && String(ti.taskId ?? '').startsWith('fluister-')) return ALLOW;
  return deny(`Fluister agents may not use outside connectors or app settings (${tool}): mail, calendar, documents, browsers and the desktop are off limits`);
}

function checkPath(p, mode, cwd, ctx) {
  const raw = String(p);
  const abs = posix.normalize(norm(isAbsolute(raw) || /^([a-z]:|~|\/)/i.test(raw) ? raw : join(cwd, raw)));
  for (const [re, why] of SENSITIVE) if (re.test(abs)) return deny(why);
  if (isPrivate(abs, ctx)) return deny('private folders are off limits');
  if (mode !== 'w') return ALLOW;
  if (PROTECTED_PATH.some((re) => re.test(abs))) {
    return deny('the guard, the agent settings, the autopilot and the autonomy switch are read-only for agents (AGENTS.md §5); Anthony changes them');
  }
  if (!inWriteRoots(abs, ctx)) return deny(`writing outside the Fluister repository and its dev folders is not allowed (${abs})`);
  return ALLOW;
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function isPrivate(abs, ctx) {
  if ((ctx.privateNames ?? []).some((n) => n && abs.includes(n))) return true;
  const personal = new RegExp(`^${escapeRe(ctx.home)}/${PERSONAL}(/|$)`);
  if (!personal.test(abs)) return false;
  const exempt = [ctx.mainRoot, `${ctx.home}/documents/fluister-fixtures`];
  return !exempt.some((r) => abs === r || abs.startsWith(`${r}/`));
}

function inWriteRoots(abs, ctx) {
  const roots = [ctx.mainRoot, ctx.devDir, ...ctx.tmps, `${ctx.home}/.claude/plans`, `${ctx.home}/.claude/todos`];
  if (roots.some((r) => abs === r || abs.startsWith(r.endsWith('/') ? r : `${r}/`))) return true;
  // A background agent's own scratch folder (~/.claude/jobs/<first 8 of its session id>/tmp), nobody else's.
  const job = String(ctx.sessionId ?? '').toLowerCase().slice(0, 8);
  if (/^[0-9a-f]{8}$/.test(job) && abs.startsWith(`${ctx.home}/.claude/jobs/${job}/tmp/`)) return true;
  return abs.startsWith(`${ctx.home}/.claude/projects/`) && abs.includes('fluister');
}

const segments = (cmd) => cmd.split(/&&|\|\||;|\||\r?\n/).map((s) => s.trim()).filter(Boolean);
const tokens = (seg) => seg.replace(/["'`]/g, ' ').split(/\s+/).filter(Boolean);

function checkCommand(cmd, cwd, ctx) {
  const low = norm(cmd);
  for (const [re, why] of SENSITIVE) if (re.test(low)) return deny(why);
  if (PERSONAL_CMD.test(low) || (ctx.privateNames ?? []).some((n) => n && low.includes(n))) return deny('private folders are off limits');
  if (PROTECTED_CMD.test(low) && WRITE_VERB.test(low)) {
    return deny('the guard, the agent settings, the autopilot and the autonomy switch are read-only for agents (AGENTS.md §5); Anthony changes them');
  }
  for (const seg of segments(low)) {
    const toks = tokens(seg);
    const r = checkGit(toks, cwd, ctx) ?? checkGh(seg, toks, ctx);
    if (r) return r;
    if (ctx.worker && /tools\/autopilot\/launch\.mjs/.test(seg)) return deny('only the PM starts agents');
  }
  for (const toks of commandWords(low)) {
    const r = checkClaude(toks, ctx);
    if (r) return r;
  }
  return ALLOW;
}

function checkGit(toks, cwd, ctx) {
  const i = toks.findIndex((t) => /(^|\/)git(\.exe)?$/.test(t));
  if (i < 0) return null;
  let j = i + 1;
  let dir = cwd;
  while (j < toks.length && toks[j].startsWith('-')) {
    if (toks[j] === '-c') { j += 2; continue; }
    if (toks[j] === '-C') { dir = isAbsolute(toks[j + 1] ?? '') ? toks[j + 1] : join(cwd, toks[j + 1] ?? ''); j += 2; continue; }
    j++;
  }
  const sub = toks[j];
  const args = toks.slice(j + 1);
  if (sub === 'remote' && /^(add|set-url|rename|remove|rm)$/.test(args[0] ?? '')) return deny('changing git remotes is not allowed');
  if (sub === 'config' && args.some((a) => /url|pushurl|hookspath|credential|insteadof/.test(a))) {
    return deny('changing remote, hook or credential settings is not allowed');
  }
  if (sub !== 'push') return null;
  const { force, main } = analysePush(args, () => ctx.currentBranch(dir));
  if (force) return deny('force pushes and remote branch deletions are never allowed: published history is never rewritten');
  if (main && (ctx.worker || !ctx.autonomy.pushToMain)) {
    return deny(`pushing to main is not allowed (autonomy switch pushToMain = ${ctx.autonomy.pushToMain}${ctx.worker ? ', and never from a worker' : ''}); open a pull request`);
  }
  return null;
}

export function analysePush(args, currentBranch) {
  let force = false;
  let all = false;
  const pos = [];
  for (const a of args) {
    if (/^(-f|-d|--force.*|--delete.*|--mirror|--prune)$/.test(a)) force = true;
    else if (a === '--all' || a === '--branches') all = true;
    else if (!a.startsWith('-')) pos.push(a);
  }
  const refspecs = pos.slice(1);
  if (refspecs.some((r) => r.startsWith('+') || r.startsWith(':'))) force = true;
  const isMain = (r) => /^(refs\/heads\/)?(main|master)$/.test(r ?? '');
  const here = () => currentBranch() ?? 'main'; // unknown branch: assume main, to be safe
  const dests = refspecs.map((r) => (r.includes(':') ? r.split(':')[1] : r)).map((d) => (d === 'head' || d === '@' ? here() : d));
  const main = all || (refspecs.length === 0 ? isMain(here()) : dests.some(isMain));
  return { force, main };
}

function checkGh(seg, toks, ctx) {
  const i = toks.findIndex((t) => /(^|\/)gh(\.exe)?$/.test(t));
  if (i < 0) return null;
  const [a, b] = toks.slice(i + 1);
  if (a === 'pr' && b === 'merge') return checkMerge(toks.slice(i + 3), ctx);
  if (/^(secret|variable|auth|ssh-key|gpg-key|ruleset|codespace|extension|alias|config)$/.test(a ?? '')) return deny(`gh ${a} is not allowed`);
  if (a === 'repo' && /^(delete|edit|rename|archive|unarchive|deploy-key|sync)$/.test(b ?? '')) return deny(`gh repo ${b} is not allowed`);
  if (b === 'delete' || (a === 'workflow' && b === 'disable') || (a === 'issue' && b === 'transfer')) return deny(`gh ${a} ${b} is not allowed`);
  if (a === 'api') {
    if (/(-x|--method)[\s=]*(put|patch|delete)\b/.test(seg)) return deny('gh api calls that change or delete things (PUT, PATCH, DELETE) are not allowed; use the gh subcommands');
    if (/merge|rulesets?|protection|collaborators|\/hooks|\/keys|secrets|variables|actions\/permissions|\/environments/.test(seg) && !/graphql/.test(seg)) {
      return deny('gh api calls about merges, branch protection, collaborators, hooks, keys or secrets are not allowed');
    }
    if (/graphql/.test(seg) && /mutation/.test(seg) && /merge|protection|ruleset|deleteref|updaterepository|archiverepository|deleterepository|transfer/.test(seg)) {
      return deny('this GraphQL mutation is not allowed');
    }
  }
  return null;
}

function checkMerge(args, ctx) {
  if (ctx.worker) return deny('builders and reviewers never merge');
  const level = ctx.autonomy.merge;
  if (level !== 'light' && level !== 'all') {
    return deny(`merging is Anthony's for now (autonomy switch merge = "${level}"). Leave the PR labelled ready-to-merge and list it under "Needs you"`);
  }
  const ref = args.find((x) => /^\d+$/.test(x) || /\/pull\/\d+/.test(x));
  const n = ref ? Number(ref.match(/\d+$/)[0]) : NaN;
  if (!Number.isInteger(n)) return deny('name the pull request by number');
  let pr;
  try { pr = ctx.prView(n); } catch (e) { return deny(`could not read PR #${n} (${e.message}); not merging blind`); }
  const labels = new Set((pr.labels ?? []).map((l) => String(l.name ?? l).toLowerCase()));
  if (pr.isDraft) return deny(`PR #${n} is a draft`);
  if (labels.has('needs-anthony') || labels.has('spec')) return deny(`PR #${n} is labelled for Anthony`);
  const touched = (pr.files ?? []).map((f) => norm(f.path ?? f)).filter((f) => RULE_FILES.test(f));
  if (touched.length) return deny(`PR #${n} changes the agents' own rules (${touched.slice(0, 3).join(', ')}); only Anthony merges that`);
  const reviewed = labels.has('ready-to-merge');
  if (level === 'light' && !(reviewed && labels.has('review:light'))) return deny(`autonomy "light" only covers PRs labelled ready-to-merge and review:light; #${n} is not`);
  if (level === 'all' && !(reviewed || labels.has('spec-clarification'))) return deny(`PR #${n} has not passed the review pipeline (no ready-to-merge label)`);
  return ALLOW;
}

// "claude" only counts where it would run: as the command of a segment (also after `$(`, `(` or a backtick), or as
// the program a wrapper runs (bash -c, cmd /c, npx, env, start, ...). In a commit message, a PR body or a grep
// pattern it is just a word, and every commit carries "Co-Authored-By: Claude ...".
const CLAUDE_BIN = /^([a-z]:)?(\S*\/)?claude(\.exe|\.cmd)?$/;
const WRAPPER = /^(-c|\/c|-command|npx|exec|env|time|nohup|start|command|call|&|sudo|xargs|bash|sh|zsh|pwsh|powershell|cmd)$/;
const commandWords = (cmd) => segments(cmd.replace(/`|\$\(|\(/g, '\n')).map(tokens);

function checkClaude(toks, ctx) {
  let i = 0;
  while (i < toks.length && (WRAPPER.test(toks[i]) || /^[a-z_][a-z0-9_]*=/.test(toks[i]))) i++;
  if (!CLAUDE_BIN.test(toks[i] ?? '')) return null;
  if (ctx.worker) return deny('builders and reviewers do not start other Claude sessions; only the PM does, through tools/autopilot/launch.mjs');
  const rest = toks.slice(i + 1);
  if (rest.some((t) => /dangerously|bypasspermissions/.test(t))) return deny('bypass-permissions mode is never used');
  if (/^(mcp|config|auth|plugin|plugins|auto-mode|setup-token|install|update|migrate-installer)$/.test(rest[0] ?? '')) {
    return deny(`claude ${rest[0]} changes Claude's own setup and is not allowed`);
  }
  return null;
}

/** Real context: where this hook lives, the autonomy switch, and live git/gh lookups. */
export function makeCtx(input) {
  const hookFile = norm(fileURLToPath(import.meta.url));
  const root = norm(resolve(dirname(fileURLToPath(import.meta.url)), '..', '..'));
  const wt = root.indexOf('/.claude/worktrees/');
  const home = norm(homedir());
  const cwd = norm(input?.cwd ?? '');
  return {
    hookFile,
    root,
    mainRoot: wt >= 0 ? root.slice(0, wt) : root,
    worker: wt >= 0 || cwd.includes('/.claude/worktrees/'),
    autonomy: readAutonomy(),
    privateNames: readPrivateNames(),
    home,
    sessionId: input?.session_id,
    devDir: norm(DEV_DIR),
    tmps: [norm(tmpdir()), norm(process.env.TEMP ?? ''), `${home}/appdata/local/temp`, '/tmp'].filter(Boolean),
    currentBranch(dir) {
      try {
        return execFileSync('git', ['-C', dir, 'rev-parse', '--abbrev-ref', 'HEAD'], { encoding: 'utf8', timeout: 10000 }).trim().toLowerCase();
      } catch { return null; }
    },
    prView(n) {
      const gh = ['gh', 'C:/Program Files/GitHub CLI/gh.exe'].find((c) => c === 'gh' || existsSync(c));
      const out = execFileSync(gh, ['pr', 'view', String(n), '--json', 'labels,files,isDraft'], { cwd: resolve(root), encoding: 'utf8', timeout: 20000 });
      return JSON.parse(out);
    },
  };
}

export function readAutonomy(path = AUTONOMY_PATH) {
  try {
    const j = JSON.parse(readFileSync(path, 'utf8'));
    return { merge: ['none', 'light', 'all'].includes(j.merge) ? j.merge : 'none', pushToMain: j.pushToMain === true };
  } catch {
    return { ...STRICT };
  }
}

export function readPrivateNames(path = PRIVATE_PATH) {
  try {
    const names = JSON.parse(readFileSync(path, 'utf8')).names;
    return Array.isArray(names) ? names.map((n) => norm(n)).filter((n) => n.length >= 3) : [];
  } catch {
    return [];
  }
}

function emit(result, input) {
  if (result.decision !== 'deny') return;
  const reason = `Fluister guard: ${result.reason}. Do not try to get around this; if it blocks your work, say so in the PR and stop that line of work.`;
  try {
    mkdirSync(CONTROL_DIR, { recursive: true });
    const entry = { at: new Date().toISOString(), tool: input?.tool_name, cwd: input?.cwd, reason: result.reason, session: input?.session_id };
    appendFileSync(GUARD_LOG, `${JSON.stringify(entry)}\n`);
  } catch { /* logging must never change the decision */ }
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } }));
}

const invokedDirectly = process.argv[1] && norm(resolve(process.argv[1])) === norm(fileURLToPath(import.meta.url));
if (invokedDirectly) {
  let raw = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (c) => { raw += c; });
  process.stdin.on('end', () => {
    let input;
    let result;
    try {
      input = JSON.parse(raw);
      result = decide(input, makeCtx(input));
    } catch (e) {
      result = deny(`internal error (${e?.message ?? e}); denied to be safe`);
    }
    emit(result, input);
  });
}
