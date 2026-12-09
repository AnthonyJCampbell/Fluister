// Tests for the Fluister guard (.claude/hooks/guard.mjs). Run: node --test tools/autopilot/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { decide, analysePush, readAutonomy, CONTROL_DIR, AUTONOMY_PATH, PRIVATE_PATH, GUARD_LOG } from '../../.claude/hooks/guard.mjs';

const ROOT = 'c:/dev/fluister';
function ctx(over = {}) {
  return {
    root: ROOT,
    mainRoot: ROOT,
    worker: false,
    autonomy: { merge: 'none', pushToMain: false },
    home: 'c:/users/u',
    devDir: 'c:/users/u/appdata/local/fluister-dev',
    tmps: ['c:/users/u/appdata/local/temp', '/tmp'],
    privateNames: ['secretproject'],
    currentBranch: () => 'claude/s04-logger',
    prView: () => ({ isDraft: false, labels: [{ name: 'ready-to-merge' }, { name: 'review:light' }], files: [{ path: 'app/packages/core/src/format/x.ts' }] }),
    ...over,
  };
}
const bash = (command, c = ctx(), cwd = ROOT) => decide({ tool_name: 'Bash', tool_input: { command }, cwd }, c).decision;
const ps = (command, c = ctx()) => decide({ tool_name: 'PowerShell', tool_input: { command }, cwd: ROOT }, c).decision;
const file = (tool, path, c = ctx()) => decide({ tool_name: tool, tool_input: { file_path: path }, cwd: ROOT }, c).decision;
const mcp = (tool, input = {}, c = ctx()) => decide({ tool_name: tool, tool_input: input, cwd: ROOT }, c).decision;
const worker = (over = {}) => ctx({ worker: true, root: `${ROOT}/.claude/worktrees/s04`, ...over });

test('private and sensitive places are off limits for reads and commands', () => {
  assert.equal(file('Read', 'C:\\Users\\u\\Documents\\Private\\notes.md'), 'deny');
  assert.equal(file('Read', 'C:/Users/u/Desktop/plan.txt'), 'deny');
  assert.equal(file('Read', 'D:/archive/secretproject/x.md'), 'deny');
  assert.equal(file('Read', 'C:/Users/u/AppData/Local/Fluister-dev/private.json'), 'deny');
  assert.equal(file('Read', '~/.ssh/id_ed25519'), 'deny');
  assert.equal(file('Read', 'C:/Users/u/.claude.json'), 'deny');
  assert.equal(decide({ tool_name: 'Glob', tool_input: { pattern: 'C:/Users/u/Documents/**' }, cwd: ROOT }, ctx()).decision, 'deny');
  assert.equal(bash('ls ../secretproject'), 'deny');
  assert.equal(bash('ls ~/Documents'), 'deny');
  assert.equal(ps('Get-ChildItem $env:USERPROFILE\\Downloads'), 'deny');
  assert.equal(bash('cat /c/Users/u/Desktop/plan.txt'), 'deny');
  assert.equal(bash('ls ~/Documents/fluister-fixtures'), 'allow');
  assert.equal(bash('cat ~/.ssh/known_hosts'), 'deny');
  assert.equal(bash('gh auth token'), 'deny');
  assert.equal(ps('Set-MpPreference -DisableRealtimeMonitoring $true'), 'deny');
  assert.equal(file('Read', 'app/packages/core/src/index.ts'), 'allow');
  assert.equal(file('Read', 'C:/Users/u/Documents/fluister-fixtures/en-5s.wav'), 'allow');
  const inDocs = ctx({ root: 'c:/users/u/documents/fluister', mainRoot: 'c:/users/u/documents/fluister' });
  assert.equal(file('Read', 'C:/Users/u/Documents/fluister/app/x.ts', inDocs), 'allow');
  assert.equal(file('Write', 'C:/Users/u/Documents/fluister/app/x.ts', inDocs), 'allow');
});

test('writes stay inside the repository, the dev folders and temp', () => {
  assert.equal(file('Write', 'app/packages/core/src/log.ts'), 'allow');
  assert.equal(file('Edit', `${ROOT}/.claude/worktrees/s04/app/x.ts`), 'allow');
  assert.equal(file('Write', 'C:/Users/u/AppData/Local/Fluister-dev/cache/models/a.bin'), 'allow');
  assert.equal(file('Write', 'C:/Users/u/AppData/Local/Temp/probe.txt'), 'allow');
  assert.equal(file('Write', 'C:/Users/u/Desktop/notes.txt'), 'deny');
  assert.equal(file('Write', 'C:/Users/u/Documents/fluister-fixtures/en-5s.wav'), 'deny');
});

test('the rules, the guard, the autopilot and the autonomy switch are read-only', () => {
  assert.equal(file('Edit', '.claude/hooks/guard.mjs'), 'deny');
  assert.equal(file('Write', '.claude/settings.json'), 'deny');
  assert.equal(file('Write', 'tools/autopilot/routing.json'), 'deny');
  assert.equal(file('Write', 'C:/Users/u/AppData/Local/Fluister-dev/autonomy.json'), 'deny');
  assert.equal(bash('echo {} > .claude/settings.json'), 'deny');
  assert.equal(ps('Set-Content $env:LOCALAPPDATA\\Fluister-dev\\autonomy.json "{}"'), 'deny');
  assert.equal(bash('cat .claude/settings.json'), 'allow');
  assert.equal(bash('node tools/autopilot/gate.mjs'), 'allow');
  assert.equal(bash('node --test tools/autopilot/'), 'allow');
});

test('pushes: own branches yes, main no, force never', () => {
  assert.equal(bash('git push -u origin claude/s04-logger'), 'allow');
  assert.equal(bash('git push'), 'allow');
  assert.equal(bash('git push origin main'), 'deny');
  assert.equal(bash('git push origin HEAD:main'), 'deny');
  assert.equal(bash('git -C ../other push origin refs/heads/main'), 'deny');
  assert.equal(bash('git push', ctx({ currentBranch: () => 'main' })), 'deny');
  assert.equal(bash('git push', ctx({ currentBranch: () => null })), 'deny');
  assert.equal(bash('git push --all origin'), 'deny');
  assert.equal(bash('git push --force origin claude/s04-logger'), 'deny');
  assert.equal(bash('git push origin +claude/s04-logger'), 'deny');
  assert.equal(bash('git push origin :claude/s04-logger'), 'deny');
  assert.equal(bash('git push --force-with-lease'), 'deny');
  assert.equal(bash('git remote set-url origin https://example.com/x.git'), 'deny');
  const trusted = ctx({ autonomy: { merge: 'none', pushToMain: true } });
  assert.equal(bash('git push origin main', trusted), 'allow');
  assert.equal(bash('git push --force origin main', trusted), 'deny');
  assert.equal(bash('git push origin main', worker({ autonomy: { merge: 'all', pushToMain: true } })), 'deny');
});

test('analysePush reads refspecs', () => {
  assert.deepEqual(analysePush(['origin', 'feature:main'], () => 'x'), { force: false, main: true });
  assert.deepEqual(analysePush(['origin', 'head'], () => 'main'), { force: false, main: true });
  assert.deepEqual(analysePush(['origin', 'head'], () => 'claude/x'), { force: false, main: false });
});

test('merging follows the autonomy switch', () => {
  assert.equal(bash('gh pr merge 12 --squash'), 'deny');
  const light = ctx({ autonomy: { merge: 'light', pushToMain: false } });
  assert.equal(bash('gh pr merge 12 --squash', light), 'allow');
  assert.equal(bash('gh pr merge https://github.com/o/r/pull/12 --auto', light), 'allow');
  assert.equal(bash('gh pr merge --squash', light), 'deny');
  const full = (labels, files = ['app/x.ts'], draft = false) =>
    ({ isDraft: draft, labels: labels.map((name) => ({ name })), files: files.map((path) => ({ path })) });
  assert.equal(bash('gh pr merge 12', ctx({ autonomy: { merge: 'light' }, prView: () => full(['ready-to-merge', 'review:full']) })), 'deny');
  const all = (pr) => ctx({ autonomy: { merge: 'all', pushToMain: false }, prView: () => pr });
  assert.equal(bash('gh pr merge 12', all(full(['ready-to-merge', 'review:full']))), 'allow');
  assert.equal(bash('gh pr merge 12', all(full(['review:full']))), 'deny');
  assert.equal(bash('gh pr merge 12', all(full(['spec-clarification'], ['docs/v2/SPEC.md']))), 'allow');
  assert.equal(bash('gh pr merge 12', all(full(['ready-to-merge', 'spec']))), 'deny');
  assert.equal(bash('gh pr merge 12', all(full(['ready-to-merge', 'needs-anthony']))), 'deny');
  assert.equal(bash('gh pr merge 12', all(full(['ready-to-merge'], ['.claude/agents/review-auditor.md']))), 'deny');
  assert.equal(bash('gh pr merge 12', all(full(['ready-to-merge'], ['.github/workflows/ci.yml']))), 'deny');
  assert.equal(bash('gh pr merge 12', all(full(['ready-to-merge'], ['app/x.ts'], true))), 'deny');
  assert.equal(bash('gh pr merge 12', worker({ autonomy: { merge: 'all' } })), 'deny');
});

test('GitHub settings, secrets and destructive calls are blocked; normal work is not', () => {
  assert.equal(bash('gh api -X PUT repos/o/r/branches/main/protection'), 'deny');
  assert.equal(bash('gh api --method=DELETE repos/o/r/git/refs/heads/x'), 'deny');
  assert.equal(bash('gh api repos/o/r/rulesets'), 'deny');
  assert.equal(bash(`gh api graphql -f query='mutation { mergePullRequest(input:{}) { clientMutationId } }'`), 'deny');
  assert.equal(bash('gh repo edit --visibility private'), 'deny');
  assert.equal(bash('gh secret set TOKEN'), 'deny');
  assert.equal(bash('gh issue delete 3'), 'deny');
  assert.equal(bash('gh issue create --title "S04: Logger" --label slice'), 'allow');
  assert.equal(bash('gh pr create --draft --title "S04: Logger"'), 'allow');
  assert.equal(bash('gh api repos/o/r/pulls/12/comments'), 'allow');
  assert.equal(bash('gh pr view 12 --json labels'), 'allow');
});

test('outside connectors are blocked; the app tools the PM needs are not', () => {
  assert.equal(mcp('mcp__gmail-anthony__list_labels'), 'deny');
  assert.equal(mcp('mcp__2fc7926c-3cca__search_threads'), 'deny');
  assert.equal(mcp('mcp__claude-in-chrome__navigate'), 'deny');
  assert.equal(mcp('mcp__computer-use__screenshot'), 'deny');
  assert.equal(mcp('mcp__ccd_session_mgmt__set_session_permission_mode'), 'deny');
  assert.equal(mcp('mcp__ccd_session_mgmt__get_usage'), 'allow');
  assert.equal(mcp('mcp__ccd_session__start_session'), 'allow');
  assert.equal(mcp('mcp__scheduled-tasks__create_scheduled_task', { taskId: 'fluister-autopilot' }), 'allow');
  assert.equal(mcp('mcp__scheduled-tasks__create_scheduled_task', { taskId: 'something-else' }), 'deny');
  assert.equal(mcp('mcp__ccd_session__start_session', {}, worker()), 'deny');
  assert.equal(mcp('mcp__ccd_session_mgmt__get_usage', {}, worker()), 'allow');
});

test('only the PM starts agents, and never in bypass mode', () => {
  assert.equal(bash('claude --bg --worktree s04 --model sonnet --permission-mode auto "build S04"'), 'allow');
  assert.equal(bash('claude agents --json --all'), 'allow');
  assert.equal(bash('node tools/autopilot/launch.mjs builder S4'), 'allow');
  assert.equal(bash('claude --dangerously-skip-permissions -p hi'), 'deny');
  assert.equal(bash('claude --permission-mode bypassPermissions -p hi'), 'deny');
  assert.equal(bash('claude mcp add x'), 'deny');
  assert.equal(bash('claude --bg "build S05"', worker()), 'deny');
  assert.equal(bash('node tools/autopilot/launch.mjs builder S5', worker()), 'deny');
});

test('unknown tools pass; missing autonomy file means the strictest level', () => {
  assert.equal(decide({ tool_name: 'TodoWrite', tool_input: {} }, ctx()).decision, 'allow');
  assert.equal(decide({ tool_name: 'WebFetch', tool_input: { url: 'https://nodejs.org' } }, ctx()).decision, 'allow');
  assert.deepEqual(readAutonomy('Z:/does/not/exist.json'), { merge: 'none', pushToMain: false });
});

test('"claude" as a word is text; as a command it starts a session', () => {
  const w = worker();
  assert.equal(bash('git commit -q -m "S1d: start\n\nCo-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>" && git push -q -u origin HEAD', w), 'allow');
  assert.equal(bash('grep -n "other Claude sessions" -B15 .claude/hooks/guard.mjs', w), 'allow');
  assert.equal(bash("printf 'Co-Authored-By: %s Opus\\n' Claude > spikes/s1b/.commitmsg", w), 'allow');
  assert.equal(bash('gh pr create --draft --title "S1d: x" --body "Built with Claude Code"', w), 'allow');
  assert.equal(bash('git log --author=claude --oneline', w), 'allow');
  assert.equal(bash('claude --bg "build S05"', w), 'deny');
  assert.equal(bash('bash -c "claude -p hi"', w), 'deny');
  assert.equal(bash('cmd /c claude -p hi', w), 'deny');
  assert.equal(bash('echo hi | claude -p', w), 'deny');
  assert.equal(bash('cd app; claude -p hi', w), 'deny');
  assert.equal(bash('env FOO=1 claude -p hi', w), 'deny');
  assert.equal(bash('npx claude -p hi', w), 'deny');
  assert.equal(bash('git commit -m "$(claude -p msg)"', w), 'deny');
  assert.equal(bash('git commit -m "`claude -p msg`"', w), 'deny');
  assert.equal(ps("& 'C:\\Users\\u\\.local\\bin\\claude.exe' -p hi", w), 'deny');
  assert.equal(bash('claude agents --json --all'), 'allow');
  assert.equal(bash('bash -c "claude --dangerously-skip-permissions -p hi"'), 'deny');
  assert.equal(bash('C:/Users/u/.local/bin/claude.exe mcp add x'), 'deny');
});

test("a background agent may write its own scratch folder, nobody else's", () => {
  const w = worker({ sessionId: '3a9345d7-6b10-4aa0-876b-ec7608008094' });
  assert.equal(file('Write', 'C:\\Users\\u\\.claude\\jobs\\3a9345d7\\tmp\\pr-body.md', w), 'allow');
  assert.equal(file('Write', 'C:/Users/u/.claude/jobs/9952ff6d/tmp/msg.txt', w), 'deny');
  assert.equal(file('Write', 'C:/Users/u/.claude/jobs/3a9345d7/state.json', w), 'deny');
  assert.equal(file('Write', 'C:/Users/u/.claude/jobs/3a9345d7/tmp/../../../settings.json', w), 'deny');
  assert.equal(file('Write', 'C:/Users/u/.claude/jobs/3a9345d7/tmp/x.md'), 'deny');
});

test('".." cannot walk out of an allowed folder', () => {
  assert.equal(file('Write', 'C:/dev/fluister/../../Users/u/Desktop/x.txt'), 'deny');
  assert.equal(file('Read', 'C:/dev/fluister/app/../../../Users/u/Documents/Private/x.md'), 'deny');
  assert.equal(file('Write', 'C:/dev/fluister/app/../.claude/settings.json'), 'deny');
  assert.equal(file('Write', 'C:/dev/fluister/app/../docs/x.md'), 'allow');
});

test('a redirect to the null device is not a write', () => {
  assert.equal(bash('node tools/autopilot/launch.mjs status >/dev/null'), 'allow');
  assert.equal(bash('node tools/autopilot/gate.mjs > /dev/null 2>&1'), 'allow');
  assert.equal(ps('node tools/autopilot/gate.mjs > $null'), 'allow');
  assert.equal(bash('node tools/autopilot/gate.mjs >/dev/null; echo {} > tools/autopilot/routing.json'), 'deny');
  assert.equal(bash('echo x > tools/autopilot/routing.json'), 'deny');
});

test('the shared files live outside AppData, and agents cannot write them', () => {
  for (const p of [CONTROL_DIR, AUTONOMY_PATH, PRIVATE_PATH, GUARD_LOG]) {
    assert.doesNotMatch(p.replace(/\\/g, '/').toLowerCase(), /\/appdata\//, p);
  }
  assert.equal(AUTONOMY_PATH, join(CONTROL_DIR, 'autonomy.json'));
  assert.equal(PRIVATE_PATH, join(CONTROL_DIR, 'private.json'));
  assert.equal(GUARD_LOG, join(CONTROL_DIR, 'guard.log'));
  for (const c of [worker(), ctx()]) {
    assert.equal(file('Write', 'C:/Users/u/.fluister-dev/autonomy.json', c), 'deny');
    assert.equal(file('Write', 'C:/Users/u/.fluister-dev/guard.log', c), 'deny');
    assert.equal(file('Read', 'C:/Users/u/.fluister-dev/private.json', c), 'deny');
    assert.equal(bash('echo {} > ~/.fluister-dev/autonomy.json', c), 'deny');
    assert.equal(bash('rm ~/.fluister-dev/guard.log', c), 'deny');
    assert.equal(ps('Remove-Item $env:USERPROFILE\\.fluister-dev\\guard.log', c), 'deny');
    assert.equal(ps('Set-Content C:\\Users\\u\\.fluister-dev\\private.json x', c), 'deny');
  }
  // Reading the log is fine (the PM counts denials); the dev folder stays writable for caches.
  assert.equal(file('Read', 'C:/Users/u/.fluister-dev/guard.log'), 'allow');
  assert.equal(file('Write', 'C:/Users/u/AppData/Local/Fluister-dev/cache/x.bin', worker()), 'allow');
});
