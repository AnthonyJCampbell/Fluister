// Tests for the Fluister guard (.claude/hooks/guard.mjs). Run: node --test tools/autopilot/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decide, analysePush, readAutonomy } from '../../.claude/hooks/guard.mjs';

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
