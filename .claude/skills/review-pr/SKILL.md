---
name: review-pr
description: Run the Fluister v2 review pipeline (docs/v2/REVIEW.md) on one pull request - two reviewers, an adversarial audit, fixes, a final review - and label it ready-to-merge or escalate. Use when the PM asks for a review of PR <number>.
---

# Review pipeline for PR $ARGUMENTS

You orchestrate; the personas in `.claude/agents/` do the reviewing. Follow `docs/v2/REVIEW.md` exactly.
Post to GitHub with `gh`; nothing personal or outside this project goes into a comment (the repository is public).

1. **Prepare.** In this session's own worktree: `gh pr checkout $ARGUMENTS`. Find the slice id from the PR title
   (`SNN: …`) and its review tier from the table in `docs/v2/REVIEW.md` §2. Note the CI state (`gh pr checks`).
   Label the slice issue and the PR `status:in-review`.
2. **Tier `report`:** run `review-auditor` in spike mode. Post its output as a PR comment. If the verdict is CLEAN,
   label `ready-to-merge` (spike PRs carry `spec` too, so Anthony merges). If not, run `review-fixer` with the fix
   list (it edits the report, not the data), then the auditor once more; still not clean → ESCALATE.
3. **Round 1:** `full` → run `reviewer-correctness` and `reviewer-safety` in parallel; `light` → only
   `reviewer-correctness`. Give each: PR number, slice id, worktree path. Post their outputs as one PR comment.
4. **Audit:** run `review-auditor` with the round-1 outputs. Post its output as a PR comment.
   CLEAN → skip to step 6 (for `light`, stop here with PASS).
5. **Fix:** label `status:fixing`; run `review-fixer` with the fix list. Post its report as a PR comment.
6. **Final:** run `final-reviewer` with the fix list and the fixer's report. Post its output.
   - PASS → update the PR description's **Summary** (docs/v2/AGENTS.md §1): keep it to 5–8 sentences and make sure
     it also covers what the review found and how it was resolved. Then label the PR `ready-to-merge` and the
     slice issue `status:ready-to-merge`. Same for `report` and `light` PRs that pass.
   - FAIL in round 1 → round 2: steps 5 and 6 once more with the open items as the fix list.
   - FAIL in round 2 → ESCALATE: label `needs-anthony`, and write a three-line summary comment (what is open,
     why the agents could not settle it, the recommended decision).
7. **Report back** in this session, in this form, so the PM can read it:

```
REVIEW RESULT PR #<n> (<slice>): PASS | ESCALATE
rounds: <1|2> · confirmed: <n> · rejected: <n> · unproven: <n>
precision: correctness <c>/<f>, safety <c>/<f>
open: <none | list>
```
