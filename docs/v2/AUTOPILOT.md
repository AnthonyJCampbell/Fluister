# Fluister v2: Autopilot

How the build keeps moving with nobody at the keyboard, what limits it, and how Anthony stays in control.
What the PM decides is in [PM.md](PM.md); how builders work is in [AGENTS.md](AGENTS.md).

## 1. The moving parts

```
every 2 h ─▶ scheduled task "fluister-autopilot" (Claude app, Opus)
               │
               ├─ gate.mjs ──── nothing changed ─────────────────────────────▶ stop (seconds, almost no tokens)
               │      │ activity on GitHub · an agent stopped · usage reset · 4 h without a full pass
               │      ▼
               ├─ get_usage ─── 5-hour window ≥ 85 % ─▶ gate --done --retry-after <reset> ─▶ stop
               │      ▼
               ├─ one PM pass (PM.md §4)
               │      └─ launch.mjs builder SNN / review <pr> ─▶ background agents: claude --bg, own worktree,
               │                                                   model from routing.json, Auto mode, guard on
               └─ gate --done
```

- **The tick** is a scheduled task in the Claude desktop app, every 2 hours, whose prompt is
  `tools/autopilot/prompts/tick.md`. It runs while the app is open and the laptop is awake.
- **gate.mjs** is the cheap check that keeps quiet hours cheap. It looks at PRs and issues by the repository
  owner's account (strangers on the public repo cannot wake the PM), CI runs and the agents' status, and holds a
  lock so two ticks never overlap.
- **launch.mjs** starts each builder and each review as a background agent (`claude --bg`) in its own git
  worktree. Agents run independently of the tick, so a tick takes minutes even when agents work for hours.
  `claude agents` lists them; `claude attach <id>` and `claude logs <id>` show one.
- **State:** GitHub (issues, labels, PRs, the status issue) is the truth. `%LOCALAPPDATA%\Fluister-dev\autopilot\`
  holds only what GitHub cannot: which agent runs which slice, attempts per slice, the gate's last fingerprint.
  The guard's shared files (the autonomy switch, the private-name list, the denial log) live in
  `%USERPROFILE%\.fluister-dev\`: the Claude app is MSIX-packaged, so the PM and the tick see a private copy of
  `%LOCALAPPDATA%` while background agents see the real one, and only a folder outside AppData is the same for both.
- **Why background agents and not app sessions:** the Claude app does not let an automated run start new sessions,
  so a PM that dispatched through app sessions would stall on the first night. Background agents have no such
  limit and survive the tick that started them.

## 2. A tick, step by step

1. `node tools/autopilot/gate.mjs` → `{"run": false, "reason": …}` ends the tick at once.
2. Usage check (§3). Too high: record the reset time with `gate.mjs --done --retry-after <time>` and stop; the
   first tick after the reset runs even if nothing else changed.
3. One PM pass (PM.md §4): handle agents that stopped, update labels, start reviews, dispatch, merge what the
   autonomy switch allows, write build-log entries, rewrite the status issue.
4. `node tools/autopilot/gate.mjs --done` records the state the pass left behind (so the tick's own changes do
   not wake the next one) and releases the lock.

## 3. Usage pacing

All agents share Anthony's Claude plan, and so does his own use of Claude outside this project.

- **5-hour window:** at 85 % or more, no new work. Agents that were stopped mid-slice by the limit are resumed in
  their own session after the reset (`launch.mjs builder SNN`); they push every green step, so at most one step
  is lost.
- **Weekly window:** the build may use at most 80 % of the weekly limit; the other 20 % stays free for Anthony.
  Pace line: `10 + 70 × (days since the weekly window started ÷ 7)` percent. Above the pace line, start only
  critical-path slices and reviews of ready PRs. Above 80 %, start no new builders; finish reviews only, and put a
  "Needs you" item up with the numbers.
- The status issue's Autopilot section shows both windows on every pass; the build log records usage per day.

## 4. The guard and the autonomy switch

Every tool call made in this repository or one of its worktrees first passes `.claude/hooks/guard.mjs`
(wired in `.claude/settings.json`; tests in `tools/autopilot/guard.test.mjs`). It only ever denies, it never
approves, and it fails closed: if it cannot decide, the call is blocked.

**Always blocked**

| What | Why |
|---|---|
| Outside connectors (mail, calendar, documents, browsers, the desktop) and app settings; only the few app tools the PM needs pass | Account-wide connectors load in every session; agents reading a public repo must not reach them |
| Reading or writing personal folders (Documents, Desktop, Downloads and the like, except the Fluister repository and fixtures), any extra private names listed in `%USERPROFILE%\.fluister-dev\private.json`, SSH keys, Claude and GitHub credentials, browser profiles | Same; the private names live outside this public repository |
| Writing outside the repository, `%LOCALAPPDATA%\Fluister-dev` and temp | Agents stay in their lane |
| Writing the guard, `.claude/settings.json`, `tools/autopilot/` or the autonomy switch | Agents cannot raise their own trust |
| Force pushes, deleting remote branches, changing remotes | Published history is never rewritten |
| Changing GitHub settings: branch protection, rulesets, secrets, collaborators, webhooks, visibility; deleting things; `gh api` PUT/PATCH/DELETE | Only Anthony changes the repository's setup |
| Bypass-permissions mode; changing Claude's own setup (MCP, config, auth, plugins) | Same |
| Builders and reviewers starting agents, merging, or pushing to `main` | Only the PM coordinates |
| Windows security settings (Defender, registry, firewall) | AGENTS.md §6 |

**The autonomy switch** is `%USERPROFILE%\.fluister-dev\autonomy.json`, outside the repository. Only Anthony edits
it; the guard stops every agent from writing it. To open it:
`notepad $env:USERPROFILE\.fluister-dev\autonomy.json`

| Setting | Value | Effect |
|---|---|---|
| `merge` | `"none"` (the start) | Only Anthony merges. |
| | `"light"` | The PM may merge PRs labelled `ready-to-merge` and `review:light`. |
| | `"all"` | The PM may merge any PR labelled `ready-to-merge`, and `spec-clarification` PRs. |
| `pushToMain` | `false` (the start; recommended for good) | Everything reaches `main` through a PR. |
| | `true` | The PM may push straight to `main` (never with force). |

At every level: never a PR labelled `spec` or `needs-anthony`; never a PR that changes the agents' own rules
(`.claude/`, `.github/`, `tools/autopilot/`, AGENTS.md, PM.md, REVIEW.md, AUTOPILOT.md); never by a builder or a
reviewer. A missing or broken file counts as the strictest setting. A change applies from the agents' next action.
The PM writes every change of level into the build log.

**Seatbelt, not a sandbox.** The guard runs as the same Windows user as the agents. It stops mistakes and
injected instructions, not a determined process. The hard guarantees are on GitHub: once S2 has created the CI
check, the ruleset on `main` requires a PR with a green `verify (windows)` and blocks force pushes for everyone.
Auto mode's own safety checks sit on top of both.

## 5. Model routing

`tools/autopilot/routing.json` names the builder model per slice; the launcher applies it.

| Role | Model | Why |
|---|---|---|
| PM (tick and session) | Opus | Planning, impact tracing, judgement calls |
| Builders S1a, S1b, S2, S3, S6, S30, S16a, S11–S14, S24, S16, S15, S29 | Opus | Contracts, state, Win32 and engine work: a wrong turn costs hours |
| All other builders | Sonnet | Well-specified logic and UI, held in place by contract suites and tests |
| A Sonnet builder after two failed attempts | Opus | Automatic, in the launcher |
| Review orchestrator, reviewers, fixer, final reviewer | Sonnet | Volume work with a narrow brief |
| Review auditor | Opus | It carries the judgement (REVIEW.md) |
| Chores (creating issues and labels) | Haiku | Mechanical |

## 6. Anthony's controls

| To | Do |
|---|---|
| Pause everything | Add the label `autopilot:paused` to the status issue (works from the phone). Remove it to resume. Agents already running finish their current step. |
| See what runs | The status issue; or `claude agents` in a terminal |
| Watch one agent | `claude attach <id>` or `claude logs <id>` while it runs (ids: `node tools/autopilot/launch.mjs status`); afterwards `node tools/autopilot/launch.mjs result <slice>` |
| Check the guard | `node tools/autopilot/launch.mjs probe`, then `… result probe` a minute later: a throwaway Haiku agent tries six things, four of which must be blocked |
| Stop one agent | `claude stop <id>` |
| Trust the agents more (or less) | Edit the autonomy switch (§4) |
| Switch the autopilot off | Claude app → Scheduled → `fluister-autopilot` → off |

## 7. Limits

- The tick runs only while the Claude app is open and the laptop is awake: plugged in, lid open, Windows sleep set
  to "Never" on power.
- Background agents need the Fluister folder to be trusted once (`claude` in that folder, accept the question).
  Without it every launch fails before it starts.
- Auto mode may refuse an action an agent needs. The agent records it in its PR; the PM lists it under "Needs you".
- Background agents may not show up in the app's sidebar; `claude agents`, the PRs and the status issue show them.
- The guard is a seatbelt (§4).
