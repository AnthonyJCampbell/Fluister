# Fluister v2: Review pipeline

Every pull request goes through this before Anthony merges it. The goal: Anthony never reads code to decide;
he merges what passed. The PM starts one review agent per ready PR (`tools/autopilot/launch.mjs review <number>`),
which runs `/review-pr <number>` (`.claude/skills/review-pr/SKILL.md`). The personas live in `.claude/agents/`.

## 1. Steps

```
ready PR ─▶ round 1: two reviewers in parallel ─▶ audit (adversarial) ─▶ fix ─▶ final review ─▶ PASS → ready-to-merge
                                                        │ no confirmed findings ──────────────▶ final review
                                                        └ FAIL after round 2 ─▶ ESCALATE to Anthony
```

1. **Prepare.** Check out the PR in the review session's own worktree; read the PR description, the diff, the
   slice in SLICES.md, the SPEC sections it touches, and the CI result.
2. **Round 1.** Depending on the slice's review tier (§2):
   - `reviewer-correctness`: does it do what the spec and the slice say; bugs, edge cases; do the tests prove it?
   - `reviewer-safety`: hard rules, security, privacy, ownership, dependencies, Windows/Electron pitfalls,
     cleanup; for UI slices also strings, accessibility and tokens.
3. **Audit.** `review-auditor` (staff level, adversarial) treats every finding as wrong until proven. It checks
   each against the code, proves what it can by running a command or a throwaway test, and gives each a verdict:
   CONFIRMED, REJECTED or UNPROVEN, with the reason. Then it looks for what both reviewers missed, but only in
   three places: SPEC §2, Done when, and the contracts. It ends with the **fix list**: every confirmed blocker and
   major, plus at most five minors worth doing.
4. **Fix.** `review-fixer` implements the fix list on the PR branch, one commit per finding (`fix(C2): …`), and
   runs `npm run verify` (or `verify:core` in the cloud). It may dispute a finding only with evidence; the final
   reviewer decides.
5. **Final review.** `final-reviewer` checks that every fix-list item is resolved, that the fixes introduced
   nothing new (new findings only if blocker or major), that the diff stays inside Owns, that every Done-when
   test exists and CI is green. **PASS** → label `ready-to-merge`. **FAIL** → one more fix round (round 2), then a
   final review again. FAIL after round 2 → **ESCALATE**: the PM puts a three-line summary under "Needs you".
6. **Record.** One PR comment per step, posted by the review session: the reviewers' findings, the audit table,
   the fix commits, the final verdict. The PM adds the auditor's precision numbers to the status issue.

## 2. Tiers (to spend tokens where the risk is)

| Tier | Round 1 | Audit | Final | Slices |
|---|---|---|---|---|
| `full` | both reviewers | yes | yes | S2, S3, S4, S5, S6, S9, S11, S12, S13, S14, S14b, S15, S16, S16a, S21, S24, S30, S30c |
| `light` | correctness only | yes | only if there were fixes | S7, S8, S10, S10b, S17, S18, S19, S20, S22, S23, S25, S26, S27, S28, S29 |
| `report` | none | the auditor checks the spike's REPORT.md against its raw data | no | S1a, S1b, S1c, S1d |

For `report`: the auditor re-computes a sample of the numbers from the raw data (results.csv, logs), flags any
claim without data behind it, and checks that the selection rule in SPEC §4.4.1 was applied as written.

**Models:** reviewers, fixer and final reviewer run on Sonnet; the auditor runs on Opus (it carries the judgement).
The review session itself only orchestrates, on Sonnet.

**S3 (contracts):** the auditor also checks the code against SPEC §3.3 line by line and posts a table of every
interface, member and type: match or deviation. An exact match is reviewed and merged like any PR; a deviation
becomes a "Needs you" item with that table, and Anthony decides.

## 3. Merge gate

All must hold: CI `verify (windows)` green · final review PASS · for hardware slices, Anthony's manual check
passed (the PM batches these) · for `spec` PRs, Anthony's own review of the spec change · for S3, the auditor's
§3.3 table shows no deviation (or Anthony accepted it).
Then Anthony merges, or the PM if the autonomy switch allows it (AUTOPILOT.md §4).

## 4. Rules for every reviewing agent

- Evidence or it did not happen: every finding cites file and line and says how it fails.
- No style opinions unless they hide a bug. No rewriting the slice's design if it meets the spec.
- Read-only, except `review-fixer` on the PR branch. Only the review session posts to GitHub.
- Probes run only from files (a test or script in the review's own worktree, run by Node or Playwright), never as
  an inline Electron launch. A probe that opens a window or dialog closes it, and every process it starts ends.
  The desktop-test rules of AGENTS.md §9 apply to every reviewing agent.
- A failing test is not called a flake until it is shown to fail the same way on `main`, or shown not to run the
  PR's changed code. A property test that fails with a counterexample is replayed with its seed first.
- The repository is public: comments never mention anything personal or outside this project.
