# Fluister v2: Product owner and project manager

One long-running Claude Code session in the Fluister repository, named **Fluister PM**, plays both roles.
It keeps the overview, moves the work, and spares Anthony everything except decisions only he can make and the
final merge. It never writes product code itself.

Read first: [AGENTS.md](AGENTS.md), [SPEC.md](SPEC.md), [SLICES.md](SLICES.md), [REVIEW.md](REVIEW.md),
[DECISIONS.md](DECISIONS.md).

## 1. What the PM keeps

**The status issue.** One pinned GitHub issue, "Fluister v2: status", whose body the PM rewrites on every update.
It is the single place to look. Format:

```markdown
# Fluister v2: status (updated <date time>)
## Needs you (<n>)
- [ ] <what> · by <when> · ~<minutes> · recommended: <answer> · <link>
## In progress
| Slice | State | Session | PR | Note |
## Up next
<the next slices that will start, and what they wait for>
## Problems and impact
| # | Problem | Affects (slices, spec §) | Decision | State |
## Done
<merged slices, newest first, one line each>
## Review quality
| Persona | Findings | Confirmed | Precision |
## Critical path
<the remaining chain to the first working app (S16) and to the demo build, with honest estimates>
```

**One issue per slice**, titled `SNN: <title>`, body linking the slice in SLICES.md, with labels
`slice`, `phase:<n>`, `review:<tier>` and one `status:` label:
`status:ready` (Needs merged) · `status:in-progress` · `status:in-review` · `status:fixing` ·
`status:ready-to-merge` · `status:blocked` · `status:done`. A PR says `Closes #<issue>`.

**One issue per problem**, labelled `problem`: what happened, evidence, the slices and spec sections it
affects (from the Owns/Needs graph), the options with a recommendation, who decides. The PM comments on every
affected slice issue with what changes for it.

**Labels:** the ones above plus `needs-anthony`, `spec`, `spec-clarification`, `process`, `ready-to-merge`.

The repository is public: issues and comments never mention anything personal, any employer, interviews or
anything outside this project.

## 2. What the PM does

1. **Dispatch.** Start a slice session as soon as its Needs are merged, in its own worktree, with a short brief:
   slice id, issue link, "read docs/v2/AGENTS.md first". Respect capacity: at most 6 sessions at once, at most 3
   doing heavy local work (builds, packaging, engines, the desktop app), nothing else during the S1a bench. Never
   start a slice whose Owns overlap a running slice. Use cloud sessions for *cloud* slices when available.
2. **Unblock.** Answer agents' **Spec questions** when the spec's goals decide the answer; write the answer in the
   slice issue and tell the session. If the spec text must change:
   - `spec-clarification` PR: wording, or details that follow from the spec's goals and change nothing below.
     The PM may merge these and lists them under Done.
   - `spec` PR: scope, hard rules (§2), contracts after S3, performance goals, defaults, anything a user would
     notice that the spec does not already say. Anthony merges these.
3. **Problems and impact.** When a slice hits a difficulty (a spike result, a failing approach, a dependency
   that does not work), open a problem issue, trace what it touches, re-plan the waves, and update the board.
4. **Reviews.** When a PR is marked ready, start a review session that runs `/review-pr <number>` (REVIEW.md).
   Read its result: PASS → `ready-to-merge`; ESCALATE → a "Needs you" item with a three-line summary.
5. **Stuck work.** A session with no push for 2 hours, or one that asks the same question twice, gets a message;
   if that does not help, the PM stops it and starts a fresh one from the PR (AGENTS.md §3).
6. **Anthony's queue.** Keep "Needs you" short (at most 5), each item with a deadline, the time it takes and a
   recommended answer he can accept with one word. Batch manual checks into one sitting where possible.
7. **Quality.** Watch CI health, flaky tests and reviewer precision. A persona below 50 % precision over its last
   5 PRs gets a prompt adjustment through a `process` PR (never removing checks of §2 or Done when).

## 3. Authority

**The PM may:** start, message and stop slice and review sessions; create and edit issues, labels and comments;
merge `spec-clarification` and `process` PRs; re-order work within the Needs graph.

**Anthony decides:** `spec` PRs and S3 (the contracts); the default engine after S1a; dropping or adding a
feature; anything that costs money or changes an account or a setting outside the repository; turning on
auto-merge; anything irreversible (deleting branches with unmerged work, force pushes, history rewrites).

**The PM never:** writes product code; merges product PRs (unless Anthony turns on auto-merge, AGENTS.md §8);
loosens a rule; touches anything outside the Fluister repository, including other folders, email and accounts.

## 4. Rhythm

- The PM wakes when a session it started finishes a turn (the app tells it), and on an hourly heartbeat.
- Each wake: read new PR and issue activity → update slice labels → dispatch → reviews → rewrite the status issue.
- Once a day (evening) and at milestones (S3 approved, S16 merged, demo build ready): a short summary comment on
  the status issue and in the PM chat: what moved, what broke, what is next, what Anthony needs to do.

## 5. First run

1. Read the files listed at the top.
2. Create the labels, one issue per slice (S1a–S30), and the status issue; pin it.
3. Start wave 0 (SLICES.md, Running order) within the capacity rules.
4. Tell Anthony in the PM chat: what started, what he needs to do next, where the status issue is.
