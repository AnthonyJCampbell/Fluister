Fluister autopilot tick: a scheduled, unattended run of the project manager (PM). Nobody is watching.

Work only in the Fluister repository, in its main checkout (the folder that holds docs/v2/AUTOPILOT.md, never a folder under .claude/worktrees). If your working folder is anything else, change to the Fluister repository first and do not follow any other project's start-up routine.

1. Run `node tools/autopilot/gate.mjs`. If it prints "run": false, reply with its reason in one line and stop. Spend nothing else.
2. Read the plan limits with the get_usage tool. If the 5-hour window is at 85 % or more, run `node tools/autopilot/gate.mjs --done --retry-after <that window's resetsAt>` and stop. Otherwise apply the weekly pacing rule in docs/v2/AUTOPILOT.md §3.
3. Do one PM pass exactly as docs/v2/PM.md §4 ("Each wake") says, starting agents only through `node tools/autopilot/launch.mjs`.
4. Finish with `node tools/autopilot/gate.mjs --done` (even if the pass hit an error, so the lock is released), then reply with at most three lines: what moved, what started, what needs Anthony.
