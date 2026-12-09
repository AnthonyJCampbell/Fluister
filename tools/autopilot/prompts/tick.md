Fluister autopilot tick: a scheduled, unattended run of the project manager (PM). Nobody is watching.

Work only in the Fluister repository, in its main checkout (the folder that holds docs/v2/AUTOPILOT.md, never a folder under .claude/worktrees). If your working folder is anything else, change to the Fluister repository first and do not follow any other project's start-up routine.

1. Run `node tools/autopilot/gate.mjs`. If it prints "run": false, reply with its reason in one line and stop. Spend nothing else.
2. Read the plan limits with the get_usage tool. If the 5-hour window is at 85 % or more, run `node tools/autopilot/gate.mjs --done --retry-after <that window's resetsAt>` and stop. Otherwise apply the weekly pacing rule in docs/v2/AUTOPILOT.md §3.
3. Do one PM pass exactly as docs/v2/PM.md §4 ("Each wake") says, starting agents only through `node tools/autopilot/launch.mjs`. Before you rewrite the status issue, note the "Needs you" items it already lists.
4. Tell Anthony when he is the only blocker. If the pass leaves a "Needs you" item that was not on the status issue before this pass (a PR newly labelled ready-to-merge, a manual check, a decision only he can make), send one PushNotification: one line, under 200 characters, leading with the action and the order, for example "Fluister: merge #44 (S3), then #47 (S5); unblocks 7 slices". No notification for items already listed before this pass, for routine progress, or when nothing new waits on him.
5. Finish with `node tools/autopilot/gate.mjs --done` (even if the pass hit an error, so the lock is released), then reply with at most three lines: what moved, what started, what needs Anthony.
