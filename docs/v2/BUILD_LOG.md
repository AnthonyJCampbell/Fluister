# Fluister v2: Build log

How Fluister v2 was built by a team of AI agents with one person making the decisions: what happened, what went
wrong, how it got fixed, and where the method changed along the way. Oldest entry first; numbers at the end.
The project-manager agent keeps it (PM.md §2.9): new entries arrive as comments on the "build journal" issue and
are folded in here at each milestone.

## The setup

Fluister is a dictation app: press a shortcut, speak, and the text appears wherever the cursor is, transcribed
on the device. Version 1 is a Swift app for macOS. Version 2 rebuilds it in Electron and TypeScript, Windows first.

The rules of the experiment: Anthony writes no code and reviews no code. He decides and he merges. Everything else
is done by agents:
- a **project manager** that plans, dispatches and reports;
- **builders**, one per slice of work, each in its own git worktree;
- a **review pipeline**: two reviewer personas, a staff-level adversarial auditor who tests their findings, a fixer,
  and a final reviewer.

The work is cut into 34 slices, each one pull request with the paths it owns, the slices it needs, and tests that
define "done".

## Day 0 · Tuesday 8 December 2026 · a plan that agents can build

**Spec before code.** One long planning conversation produced the spec (requirements, hard rules, typed
contracts between the parts), the slice plan, the agent handbook, the PM's job description and the review
pipeline. No product code yet.

**Eight reviewers before the first line of code.** Eight subagents each read the draft spec from a different
angle; their findings were merged and their conflicts resolved. A consistency pass then found 25 places where
the documents contradicted each other, and all were fixed. One of its findings was itself wrong: it reported a
test recording missing from the repository, but the file sat in the whisper.cpp submodule. That is the reason the
review pipeline has an auditor whose job is to disprove reviewers.

**Method change: chase the goal, not the old design.** Version 1 cut audio into 30-second blocks to speed things up
on the Mac. Instead of porting that, the goal became "the fastest, most accurate transcription this laptop can do",
settled by a measured bake-off between Parakeet and several whisper.cpp builds, with live transcription at natural
pauses while the user is still speaking (D11, D12).

**Method change: toggle by default.** The first draft assumed hold-to-talk. Anthony dictates with one press to
start and one to stop, so toggle became the default and holding became an option (D13).

**What went wrong: the planning session ran out of usage.** At 93 % of the plan's 5-hour window the work had to
pause halfway through a change. The plan was moved to one with five times the limit. Lesson: multi-agent work is
expensive (Anthropic reports roughly 15 times the tokens of a chat), so pacing became part of the design rather
than an afterthought (AUTOPILOT.md §3).

**What went wrong: the plan would have stalled on its first night.** Asking "can this run overnight?" exposed three
gaps:
1. The PM was meant to start builder sessions itself, but the Claude app does not let an automated run start new
   sessions. Fix: a scheduled tick that starts builders as background agents, with all state on GitHub (D14).
2. The guard that keeps agents away from mail lived in another workspace, while mail connectors are installed
   account-wide and load in every session, including unattended agents reading a public repository where anyone
   can open an issue. Fix: a guard hook in this repository that allows only the tools the work needs (D16).
3. Nothing watched the usage limits. Fix: the tick checks them, waits for resets, and paces the week.

**Trust as a dial.** For now agents may neither merge nor push to `main`. Anthony can raise that later in a
settings file that only he can edit; the guard stops agents from writing it, and no level lets an agent merge a
change to its own rules (D15).

**Testing the guard caught a testing mistake.** The first end-to-end test returned "internal error" for every call.
The cause was the test itself: the shell mangled the backslashes in Windows paths, so the guard received broken
input and, as designed, refused. Feeding the input from a file fixed it, and all seven cases behaved. A guard that
fails closed turns a broken test into a visible failure instead of a silent pass.

**The first live agent failed before it started, and that was useful.** A throwaway Haiku agent was launched to
try six things the guard must allow or block. It never ran: background agents refuse to create a worktree in a
folder whose workspace trust was never accepted, and accepting it is a human's click. The failed launch still
showed three things that would have broken the first night: the launcher prints a short id, not the full session
id the code expected; the agent list reports `state`, not `status`; and an agent's log is only readable while the
background service runs, so the PM now reads results from the session transcript. All three were fixed, and the
probe became a command (`launch.mjs probe`) that any run can repeat.

**A private name nearly went public.** The first version of the guard named one of Anthony's private folders in
its code and tests. The repository is public, so before the first push the rule became generic (personal folders
such as Documents, Desktop and Downloads are off limits except Fluister's own), extra names moved to a file outside
the repository, and the two unpublished commits were folded into one so the name never reached GitHub.

**A small one: Node was there, but sessions could not see it.** Node.js had been installed after the Claude app
started, and sessions inherit the app's old PATH. The guard and the autopilot now find Node and the GitHub CLI by
their install paths, and one restart of the app fixes the rest.

**Model routing.** Opus for the manager, the auditor and the hard slices (contracts, state machine, Win32, engines);
Sonnet for the other builders and the review volume; Haiku for chores. A Sonnet builder that fails twice moves to
Opus automatically (D17). S16a, a walking skeleton on fake parts, moves the first end-to-end run into the first
phase, and the contracts no longer wait for a human unless the auditor finds a deviation (D18).

## Numbers

| Measure | So far |
|---|---|
| Slices planned | 34 |
| Pull requests opened by agents | 0 |
| Pull requests merged | 0 |
| Review findings raised / confirmed / rejected | 0 / 0 / 0 |
| Builder attempts / escalations to Opus | 0 / 0 |
| Guard denials (unattended runs) | 0 |
| Guard tests | 10 test groups and 7 end-to-end checks, all passing; live agent probe waiting on workspace trust |
| Anthony's time | Day 0: the planning conversation. Tracked per task from the PM's first run. |
