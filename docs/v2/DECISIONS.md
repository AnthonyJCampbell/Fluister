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
- D14 (2026-12-08): the build runs on an autopilot: a scheduled PM tick every 2 hours behind a cheap gate, which
  starts builders and reviews as background agents (`claude --bg`) in their own worktrees; GitHub holds the state.
  Why: the Claude app does not let an automated run start new sessions, so the first design would have stalled on
  the first night; the gate keeps quiet hours almost free. (AUTOPILOT.md)
- D15 (2026-12-08, Anthony): for now agents neither merge nor push to `main`. Anthony can raise their trust later
  with an autonomy switch that only he edits; at no level may an agent merge a change to the agents' own rules.
- D16 (2026-12-08): a guard hook checks every tool call in this repository and allows only the app tools the PM
  needs. Why: connectors such as mail are installed account-wide, so they load in every session, and unattended
  agents here read a public repository where anyone can write an issue.
- D17 (2026-12-08): models are routed by difficulty: Opus for the PM, the auditor and the hard slices; Sonnet for
  the other builders and the review volume; Haiku for chores; a Sonnet builder moves to Opus after two failed
  attempts. Why: a strong lead with cheaper workers is the pattern that holds up in practice, and it spends the
  plan's limits where judgement matters.
- D18 (2026-12-08): S16a, a walking skeleton on fakes, moves the first end-to-end run into Phase 1; S3 no longer
  waits for Anthony unless the auditor finds a deviation from SPEC §3.3. Why: integrate early, gate only on
  exceptions.
- D19 (2026-12-08, Anthony): the PM keeps a build log of how the project was built, including what went wrong and
  where the method changed. (BUILD_LOG.md)
- D20 (2026-12-08, S1d): Parakeet and Silero VAD come from the sherpa-onnx maintainer's Hugging Face repositories,
  pinned to a commit (SPEC §4.4.4). Why: official export, and a commit cannot change under us, unlike the
  `silero_vad.onnx` release asset, which found the same speech in every case tried. (spikes/s1d/REPORT.md)
- D21 (2026-12-08, S1d): Parakeet is treated as an engine that cannot force or report a language, so the
  auto-language rerun (SPEC §4.4.2 step 6) does not apply to it. Why: sherpa-onnx 2.0.3 has no such option for this
  model, and setting one changed nothing.
- D22 (2026-12-10, Anthony): every recording reaches the engine in segments cut at pauses (28 s cap), also with
  live segmentation off; "off" only delays transcription until release. With VAD off, only the 28 s rule cuts.
  Why: S1d measured Parakeet silently dropping a whole sentence from a 47 s recording decoded in one piece
  (WER 0.196 against 0.01 in segments, PR #39). Anthony's instruction: whatever gives the best experience and the
  lowest error rate.
- D23 (2026-12-10, Anthony): the microphone is not left on between dictations. The audio engine stays running
  without it, and S14 brings the microphone start as low as it can; about 400 ms is acceptable only as a fallback.
  Why: S1b measured 1.5 to 3.9 s to the first frame, most of it from restarting the audio engine. (SPEC §4.3, §7)
- D24 (2026-12-10, Anthony): toggle only, no hold mode in v2.0. Ctrl+Shift+F12 is not a suggested or default
  shortcut: on the demo laptop F12 puts the machine to sleep. (SPEC §4.2)
- D25 (2026-12-10, Anthony): dictations may appear in the local Windows clipboard history, as a setting that is on
  by default; the cloud clipboard stays excluded. This changes hard rule §2.2. (SPEC §2, §4.7, §4.10)
- D26 (2026-12-08, S1b): the default shortcut is Ctrl+Shift+Space (SPEC §4.2, §4.10). Why: in the packaged spike it
  registers, is consumed (own window and Google Docs), reports `in_use` when another process holds it, and key-up
  polling saw both release orders with physical keys, Ctrl first and Space first (CHECKLIST step 2). Its known weakness (Ctrl+Shift+Esc
  belongs to Windows) only affects hold mode. Ctrl+Alt+Space is the alternative to suggest. The check in Word (CHECKLIST step 1) is still open, because Word is not
  installed and Google Docs stood in; if Word shows a non-breaking space, this flips.
  Also verified by S1b and corrected in SPEC §3.4, §4.3, §4.7: Playwright cannot attach to the packaged build;
  `AudioContext({ sampleRate: 16000 })` is honoured; the atomic clipboard write with the opt-out raw formats works
  through Electron 45's async clipboard API. Evidence: `spikes/s1b/REPORT.md` and `spikes/s1b/raw/`.
- D27 (2026-12-11, Anthony): Parakeet is the default engine until S1a's bench has run, and the first working app
  (S16) ships with Parakeet only; S11 wires whisper.cpp in afterwards. The bench still decides the final default.
  Why: working dictation comes first, and S16 would otherwise wait for a bench that needs an idle laptop. Accepted
  costs: Parakeet's speed on this laptop is unmeasured, and it cannot be told which language to expect (D21).
- D29 (2026-12-11, Anthony): the VAD runs in the main process, not in the speech host, for v2.0. Keep it, but stay on
  the lookout for it. Why: the frozen `VadStream` contract (§3.3) is synchronous, so no process boundary can answer
  it (S24, #62). Silero is small, about 1.8 MB and 2 % of real time. Accepted cost: a native Silero crash would
  take the app down instead of being restarted. How the lookout works (SPEC §4.4.4): the VAD model is checked
  against its catalogue SHA-256 before sherpa sees it, so a corrupt file never makes sherpa print its path; every
  VAD exception is caught, logged and turned into `transcribe_failed`; and the first VAD error or unexplained end
  of the main process opens a problem issue. That issue is the trigger to make `VadStream` asynchronous and move
  the VAD into the host. D28 is reserved for #56.
- D30 (2026-12-11, Anthony; started 2026-12-12): the VAD hears a gain-normalised copy of the audio; the engine,
  the "too quiet" pre-check and the raw-level cut keep the original. Why: S1d found that Silero, as pinned, hears no
  speech at a −40 dBFS peak, and Anthony's built-in microphone speaks at −31 to −44 dBFS (#68). His decision was to
  try this at once if the first dictation lost speech, and the S16 demo check did (#70: one recording with no
  segment, one tail lost). Rejected: a lower Silero threshold (S1d: restored less, and lets noise through) and
  relying on the Windows input volume (fragile on other microphones). A pipeline fault is not ruled out yet, so
  S30c checks for one first. (SPEC §4.4.2, §6)
- D31 (2026-12-12, Anthony): a microphone counts as lost when its track ends, when a `devicechange` removes the
  active device, or when the active track delivers exact digital zeros for about 1.5 s, whichever comes first.
  Why: in the S14 check, AirPods put back in their case fed exact zeros instead of ending the track (#69), and a
  `devicechange` may not fire for every Bluetooth profile switch; the zeros catch what it misses. Real microphones
  never deliver exact zeros, even in a silent room. Accepted cost: a hardware mute that feeds exact zeros also
  ends the recording as lost. Rejected: `devicechange` only (may miss this case) and accepting it. (SPEC §4.3)
- D32 (2026-12-12, S1a; proposal for Anthony to confirm): Parakeet TDT 0.6B v3 int8 stays the default engine and
  model, with 4 threads and live segmentation on. Why: in S1a's bench (`spikes/s1a/REPORT.md`) it had the lowest
  WER (3.1: English 1.4, Dutch 4.8) among the configurations that meet the latency limits (it is the only one that
  does; large-v3-turbo has a lower WER, 1.5, but takes about 40 s on a 5 s clip) and met them only with live
  segmentation on (30 s clips: 1.6 s after release with live on, 2.4 s with live off). No whisper.cpp configuration met both limits: base on BLAS with quality fast and live
  segmentation on passes the 5 s limit (1.35 s q8, 1.38 s q5) but not the 30 s limit (2.44 s, 2.54 s); small
  (7.1 s or more) and large-v3-turbo (about 40 s) miss the 5 s limit. Of the whisper configurations other than
  turbo, the lowest WER was 5.5 (small q8, accurate, from 1-4 runs per clip because of the early drop). For S11, whisper.cpp uses
  the BLAS asset, 4 threads, no `-ac` and `verbose_json`; non-ASCII model paths follow D33. Anthony added Windows Defender folder exclusions during the run
  (about 19:25 UTC); the Parakeet rows and all base and small rows were measured before them, so the pick's numbers
  were measured without exclusions. Only some large-v3-turbo rows and the turbo whisper-cli rows came after.
  Open point: the 30 s result (1.6 s) depends on about 1.3 s of silence at the end of `nl-30s` (the single segment
  is cut 500 ms after the last word, live off minus live on = 782 ms on all 10 runs); with a release within about
  0.9 s of the last word it would take about 2.0-2.4 s, over the 2.0 s limit. Anthony decides how to read the limit.
- D33 (2026-12-13, Anthony; option 1 of #42 Spec question 1, a deliberate trade-off): for a non-ASCII model path,
  whisper.cpp's `cwd` stays the engine folder, and Whisper refuses the path with a clear message
  (`path_unsupported` → `whisper_path_unsupported`) instead of starting. Why: a non-ASCII model path crashes
  whisper.cpp, and S1a's workaround (`cwd` = the model's folder) makes ggml load `ggml-cpu-*.dll` from that
  user-writable folder (#84's review), which breaks rule 6. Cost: people whose models folder path is not plain
  ASCII (usually an accented Windows user name) can't use Whisper; Parakeet, the default, is not affected.
  Rejected: an engine build with the CPU backend linked in (changes the pinned binary) and an always-ASCII models
  folder (changes §3.6). Improvement story: #91. (SPEC §4.4.3)
- D34 (2026-12-13, Anthony): no maximum dictation length. The 10-minute cap and its 9:30 warning go. A dictation
  stops when the user stops it, when the microphone is lost, or after 3 minutes with nothing heard as speech
  (silence stop: what was said is transcribed and delivered). Why: Anthony wants long dictations. What the cap
  protected is now covered another way: memory stays flat with live segmentation (audio released per segment);
  the screen is kept awake while recording, so idle sleep and the idle lock do not cancel a long dictation; a
  failure in a later segment still delivers the earlier text (`transcribe_partial`). Cost: with live
  segmentation off, memory grows by about 115 MB per hour of recording. A screen lock during recording no longer
  cancels: it stops the recording, the text is transcribed and delivered by copy (clipboard and history), never
  pasted (Anthony chose option (b) on #92: "treating it as a trigger for the mic to stop and transcription to
  start"). Suspend during recording still cancels. (SPEC §4.1, §4.3, §4.4.2, §5.2, §5.7, §7; slice S32)
- D35 (2026-12-13, Anthony): **hard rule 3 changes**: a dictation's audio is also kept on disk, encrypted, until it
  is delivered (the recovery recording). It is deleted at once on delivery, cancel or an empty result, and kept
  for at most 24 hours after an engine failure, a crash or a suspend, so it can be transcribed again (Retry in
  the tray; an offer at the next start). Why: Anthony wants a failure halfway through a long dictation, or a
  crash, never to cost the dictation. Cost: audio on disk while recording (about 115 MB per hour) and for up to
  24 hours after a failure; the encryption (a per-recording key wrapped by DPAPI, as history) protects against
  other accounts and offline reads, not against a program running as the same user. Without `safeStorage` there
  is no recovery recording. (SPEC §2 rule 3, §3, §3.6, §4.1, §4.11, §4.12, §5.3, §5.7, §8.5; slice S33)
- D37 (2026-12-13, Anthony): visual checks. Playwright screenshot comparisons of the gallery, the Welcome window,
  each Settings page and the overlay's states, in light, dark and high contrast, against baselines made and
  compared only on the Windows CI runner. Why: Anthony wants every change to how the app looks to show as a
  before-and-after diff, starting with the UI polish slice, and an unintended change caught without someone
  looking at every screen. No Storybook and no new dependency: Playwright is already here, and the gallery already
  shows every component and state. Cost: baseline images in the repository (under 5 MB) and a longer end-to-end
  stage; an intentional UI change must update its baselines and explain them. (D36 is kept for S21's licence
  decision.) (SPEC §8.2, §8.7, §9; slice S34)
- D36 (2026-12-13, S21): Silero VAD is MIT. Why: the upstream repository snakers4/silero-vad has a LICENSE file with the
  MIT licence (Copyright (c) 2020-present Silero Team), checked 2026-12-13; the Hugging Face mirror `csukuangfj/vad`
  that the pinned file comes from declares no licence of its own, so About › Licences cites the upstream licence.
  Parakeet's card says cc-by-4.0 (checked the same day) and is listed with its attribution. (SPEC §9, §11)
  Also decided 2026-12-13 (Anthony, asked whether v2.0 should only check for the VC++ runtime and show a message with
  Microsoft's link, never blocking; his answer: "Do whatever you think is best."): for v2.0 the installer checks for
  the x64 runtime and shows a message with the download link, never blocking and never in silent mode. Why: the
  redistributable installer needs administrator rights, which the per-user install avoids, and the demo laptop has the
  runtime. App-local DLLs stay an open item in SPEC §11.
- D38 (proposed 2026-12-13, for Anthony): the `Http` port can resume. `Http.get` takes an optional `from` byte
  offset and its result says whether the server sent the rest (206) or the whole file (200). Why: S26 resumes
  model downloads (hundreds of MB) after a network failure, a quit or a crash, and the frozen port (S3) could only
  fetch whole files. The only caller is the model download, so the change stays small: the port, its fake, the
  desktop adapter and their tests. Cost: one more branch in the download code; the integrity rule is unchanged
  (the whole file is hashed). (SPEC §3.3, §4.9; slice S26)
- D39 (2026-12-29, Anthony: "Execute on all four"; the details below are proposed): cleaner dictation text. (1) A tidy
  join takes out fillers and repeats and repairs capitals and full stops at cuts. (2) A personal word list, which §1 had
  ruled out. (3) Numbers as digits, and paragraphs after long pauses. Why: people who think aloud pause in the middle of
  a sentence; the engine hears each segment on its own and gives it a capital and often a full stop. Rejected after
  measuring: the fourth part, longer segments (6 s of speech instead of 3 s) with long silences shortened. On speech with
  inserted pauses (585 words: read-aloud fixtures, FLEURS Dutch, synthetic) it looked better, 33–36 word errors and 6–7
  wrong full stops against 44 and 15. On two real recordings of Anthony thinking aloud (about 2 minutes each, English
  and Dutch, counted against a transcript written from context) it was worse, 28–29 word errors, 6 dropped words and 6
  wrong full stops against 19, 3 and 4, so the cuts stay as they were. Seven settings were compared, all with the tidy
  join on; the code that shortens silences is in commit 08cc0e7. A new attempt needs more real recordings first
  (`spikes/d39`). Also rejected: rewriting by a language model (too slow on this laptop, or against rule 4), and
  Parakeet's own word hints (they worked on one of two mentions in a quick try). Cost: three more switches and a list on
  the Text page, and a built-in list of common words. (SPEC §1, §4.4.2 step 5, §4.5, §4.6a, §4.6b, §4.10, §5.4)
- D40 (2026-12-29, Anthony: "Build both fixes"; the details below are proposed): the word list also fixes names that sound
  like a listed word, and "at 1630" becomes 16:30. Why: in the first real dictations after D39 the engine wrote
  "Fluister" in a new way each time (Flouster, Flauster, Flasser), so a list of wrong spellings never ends. The guard
  against changing real words is the engine's own capital in the middle of a sentence. Measured: over 60 stored dictations
  (10,341 words) with "Fluister" on the list it changed two words, both right; with each of the 81 names in them on the
  list in turn, no name was changed into another. Of 20,301 pairs of 202 common names and look-alikes 29 count as alike,
  mostly spellings of one name (Steven, Stephen). Cost: someone who knows a Foster and lists only Forster gets Forster
  twice; adding both keeps both. Rejected: matching on spelling alone (it needs a dictionary to protect ordinary words)
  and matching at the start of a sentence, where every word has a capital. (SPEC §4.6a, §4.6b)
