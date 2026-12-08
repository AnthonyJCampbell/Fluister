# Fluister v2: Decisions

Append-only. Newest at the bottom. Format: `D<n> (date, who or slice): decision. Why.`
Agents append only for a TBD they own (AGENTS.md §5).

- D1 (2026-12-08, Anthony): rebuild as a cross-platform Electron + TypeScript app; Windows first, macOS later.
  Why: the demo laptop runs Windows, and one codebase should serve both.
- D2 (2026-12-08, Anthony): feature target = Handy's level (SPEC §1), built mostly by agents per slice.
- D3 (2026-12-08, review): no app-side chunking for whisper; one engine run per dictation with timestamps on
  and VAD. Why: whisper's encoder always processes a full 30 s window and every run reloads the model,
  so app chunks cost more time and cut words.
- D4 (2026-12-08, review): the paste target is the window in front at key **release**, and text is only
  copied (not pasted) when the window in front has changed by delivery time. Why: SendInput cannot report
  failure, and a paste into the wrong window is worse than an extra Ctrl+V.
- D5 (2026-12-08, review): engine runs as whisper-cli per dictation unless S1a shows model loading adds
  more than 700 ms; then a loopback whisper-server. Why: measured, not guessed.
- D6 (2026-12-08, review): every clipboard write is excluded from Windows clipboard history and cloud clipboard.
- D7 (2026-12-08, review): renderers served from `app://`, no dev server, so dev, tests and release share one CSP.
- D8 (2026-12-08, review): private fixture recordings stay outside the public repository.
- D9 (2026-12-08, review): downloaded engine and models live in a dev cache outside the repository, shared by all
  worktrees. Why: ignored files are not copied into new worktrees.
- D10 (2026-12-08, review): the overlay is built before the wire-up (S17 before S16), so the Thursday checkpoint
  shows real feedback instead of a temporary notification path.
- D11 (2026-12-08, Anthony): the goal for speech is the fastest, most accurate transcription this laptop can do.
  v1's 30 s chunks were only an attempt at speed on the Mac and carry no weight. Engines are chosen by a measured
  bake-off (SPEC §4.4.1); Parakeet V3 and whisper.cpp are both built. Supersedes D3 and D5.
- D12 (2026-12-08): engines stay warm, audio stays in memory, and live segmentation at natural pauses transcribes
  while the user is still speaking. Why: release-to-text time is what the user feels; cutting at pauses avoids
  cut words, and S1a measures the effect on accuracy.
- D13 (2026-12-08, Anthony): toggle is the default mode: press the shortcut once to start and once to stop.
  Hold-while-speaking is an optional bonus mode. Why: that is how Anthony dictates.
