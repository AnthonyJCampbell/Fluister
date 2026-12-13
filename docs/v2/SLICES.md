# Fluister v2: Slices

Version **0.3** (2026-12-08). Requirements: [SPEC.md](SPEC.md) (§ numbers point there).
Process: [AGENTS.md](AGENTS.md).

Each slice is one pull request. **Needs** is authoritative: a slice may start when everything it needs is
merged and no running slice owns the same paths. **Owns** lists the only paths the slice may change, plus its
own tests and `docs/v2/manual-checks/SNN.md`. Ownership of a file created by an earlier slice passes to the
slice that lists it once the earlier one is merged. Paths are relative to `app/packages/` unless they start
with `app/`, `docs/`, `spikes/` or `.github/`. Slice ids are labels, not an order.
**Where**: *cloud* = may run in a cloud session (Ubuntu; runs `verify:core`, Windows CI does the rest);
*local* = needs this Windows laptop. Hours are agent hours, rough. Review depth per slice: REVIEW.md §2.
The PM (PM.md) dispatches slices, tracks them as GitHub issues and keeps the pinned status issue current.
**Builder model** per slice: `tools/autopilot/routing.json` (Opus for judgement-heavy and Windows-hard slices,
Sonnet for the rest; AUTOPILOT.md §5).

## Phase 0: prove the risky parts, lay the ground

### S1a. Engine bake-off
- **Goal:** pick the fastest, most accurate engine and model for this laptop by the rule in §4.4.1, and answer
  every TBD(S1a).
- **Owns:** `spikes/s1a/**`, `app/models/measured.json`, the TBD(S1a) markers and §7 numbers in SPEC.md,
  `core/src/settings/defaults.ts` (`speech.model`, `speech.liveSegments` only, if S3 is merged),
  `docs/v2/DECISIONS.md` (append).
- **Prep (Tue night, no timings):** fetch the latest `bNNNN` whisper.cpp Windows assets (CPU and BLAS) into the dev
  cache; record tag, asset, URL, computed SHA-256 and file list (is `whisper-server.exe` included?); fetch `base`,
  `small` and `large-v3-turbo` in q5 and q8, checking each against the Hugging Face `lfs.oid`; write
  `spikes/s1a/bench.mjs` (writes `results.csv`, computes WER against the fixture manifest), driving whisper-server,
  whisper-cli and S1d's Parakeet runner through one interface; simulate live segmentation by feeding S1d's VAD
  cuts to each engine. Do every check that is not a timing: `-pp` progress format; which output carries
  `noSpeechProb`/`avgLogprob`/language probability; whether whisper-server cancels on disconnect and writes no
  temporary files; output encoding with the Dutch fixture (één, ideeën, café); a non-ASCII folder (`Zoë ünï`);
  auto-detect on the NL clips and one mixed sentence; what silence produces.
- **Bench (Wed morning, every other local agent paused, plugged in, Best performance):** every candidate in §4.4.1
  on every fixture, engine warm, 10 runs per clip: WER, release → text time, RTF, memory; whisper `-t 4/6/8`,
  fast vs accurate, `-ac` on/off for the 5 s clips; live segmentation on/off; model load time.
- **Done when:** `spikes/s1a/REPORT.md` has the comparison table, the rule applied, a recommended default, and
  every item above answered with a number or "could not test because…"; `measured.json` holds RTF per model;
  every TBD(S1a) replaced; DECISIONS.md appended; labelled `spec`.
- **Anthony:** record the fixtures first (§8.3); be at the laptop ~15 min Wed morning.
- **Where:** local. **Needs:** nothing (the bench needs S1d's runner). **~3 h.**

### S1d. Parakeet and VAD runner
- **Goal:** make Parakeet TDT 0.6B v3 int8 and Silero VAD run through sherpa-onnx-node on this laptop, for the
  bake-off and for S24.
- **Owns:** `spikes/s1d/**` (its own `package.json`), the TBD(S1d) markers in SPEC.md, `docs/v2/DECISIONS.md` (append).
- **Work:** find the official sherpa-onnx model sources (Hugging Face repository and commit) for Parakeet v3 int8
  and Silero VAD; `spikes/s1d/run.mjs <wav> --threads N --json` prints text, detected language, milliseconds;
  `spikes/s1d/vad.mjs <wav> --min-pause 500 --min-speech 3000` prints the cut points of §4.4.2; check whether
  Parakeet can be forced to a language; peak memory; load the model inside an Electron 45 `utilityProcess` once.
- **Done when:** both scripts work on `jfk.wav` and the private fixtures; `spikes/s1d/REPORT.md`; TBD(S1d) replaced;
  labelled `spec`. **Where:** local. **Needs:** nothing. **~2 h.**

### S1b. Desktop spike
- **Goal:** prove the Windows desktop mechanics inside a real packaged Electron app.
- **Owns:** `spikes/s1b/**`, the TBD(S1b) markers and the UNVERIFIED claims in SPEC §3.4, §4.3, §4.7,
  `core/src/settings/defaults.ts` (`shortcut.combo` only, if S3 is merged), `docs/v2/DECISIONS.md` (append).
- **Work:** a minimal Electron 45 app (main, hidden sandboxed recorder window, one visible test window) packaged
  with `electron-builder --dir` and run from the packaged output. Probes, each logging its result:
  `globalShortcut` for Ctrl+Shift+Space and two alternatives (registration, `in_use` when another app holds it,
  combo consumed: no non-breaking space in Word); key-up polling incl. releasing Ctrl before Space, auto-repeat,
  an elevated window focused; Esc while holding Ctrl+Shift; SendInput Ctrl+V 20 times each into Notepad,
  Chrome, Word, Windows Terminal and an elevated Notepad (expect silent failure there); Ctrl+V while Shift is
  still held; KEYEVENTF_UNICODE with "één ideeën café"; clipboard snapshot/restore of text, HTML, RTF, PNG and
  a file list via the Electron 45 API and raw formats; Win+V history exclusion; GetClipboardSequenceNumber,
  foreground window and elevation check via koffi; session lock detection; `getUserMedia` in the hidden window
  (key-down → first frame, cold and warm; 16 kHz AudioContext; worklet from `app://`; frames to main every
  100 ms); koffi loading from `app.asar.unpacked`; whether Playwright can attach to the packaged app; Smart App
  Control state and whether the unsigned packaged exe runs; Sticky Keys on.
- **Done when:** `spikes/s1b/CHECKLIST.md` (what Anthony runs) and `spikes/s1b/REPORT.md` (results and the
  recommended default shortcut); TBD(S1b) replaced and tested UNVERIFIED claims corrected; labelled `spec`.
- **Anthony:** runs the checklist, ~30 min Wed morning. **Where:** local. **Needs:** nothing. **~2 h.**

### S1c. GPU builds (optional, lowest priority)
- **Goal:** find out whether the Intel UHD graphics beats the CPU: whisper.cpp built with Vulkan and with
  OpenVINO, and ONNX Runtime DirectML for Parakeet.
- **Owns:** `spikes/s1c/**`, `.github/workflows/spike-gpu-build.yml` (exception to the S2 rule; deleted after).
- **Work:** build in GitHub Actions on `windows-latest` (no local toolchain needed), download the artifacts,
  hand them to S1a's bench as extra candidates. Never use binaries from unknown third parties.
- **Done when:** `spikes/s1c/REPORT.md` with timings and WER, or why it could not be done.
- **Where:** cloud + local bench. **Needs:** nothing. **~2 h.** Runs only when an agent is free; expect little gain.

### S2. Skeleton, security baseline, CI, test tiers
- **Goal:** the `app/` workspace from §3.2 with every package empty but wired; the security baseline (§3.7)
  with the window registry; test tiers and npm scripts (§8.1, §8.2) with stubs; CI. Preinstall all foreseeable
  dependencies (§3.1, incl. sherpa-onnx-node and koffi) so later slices rarely touch the lockfile.
- **Owns:** `app/package.json`, `app/package-lock.json`, `app/tsconfig*.json`, lint/format/test configs,
  `*/package.json`, `desktop/src/main/{main,windows,protocol,security,test-mode}.ts`,
  `desktop/electron-builder.yml`, `app/scripts/*.mjs` (stubs; real `verify.mjs`), `app/test-support/**`,
  `app/fixtures/audio/{manifest.json,SCRIPTS.md,jfk.wav}`, `desktop/assets/tray/placeholder.png`,
  `.github/workflows/**`, `.gitignore`, `.gitattributes` (`* text=auto eol=lf`; this laptop has `autocrlf` on),
  `app/CLAUDE.md` (points to docs/v2/AGENTS.md).
- **Done when:** `npm ci && npm run verify` passes locally and on Windows CI; CI uploads `win-unpacked.zip`;
  CI has the `spec-guard` job (AGENTS §5) and a macOS job (type check + unit, `main` only);
  `security.e2e.ts` (for every window in the registry: webPreferences, CSP, navigation, window.open,
  permission handler); `fuses.packaged.test.ts`; `test-mode.test.ts` (`isTestMode` truth table);
  `network-block.test.ts`; lint rules proven by fixture files: core import ban, http import ban, `crashReporter`
  ban, hex colours outside tokens, string literals in JSX, `.only`. The app starts with the placeholder tray icon
  and quits from the tray.
- **Manual:** S02.md (start, tray, quit). **Where:** local (packaging); CI does the rest. **Needs:** nothing. **~3 h.**

### S3. Contracts and fakes
- **Goal:** §3.3 exactly, plus: Settings type and `defaults.ts` (§4.10; TBD values as placeholders
  Ctrl+Shift+Space, `base-q5_1`, live segments on); `MessageCode`, `ErrorCode` and `strings/messages.ts` (§5.7);
  empty typed string files for every UI area and `strings/en.ts`; LogEvent names and fields (§6);
  `shared/ipc/<domain>.ts` for every domain with the channels it can foresee and `index.ts`; a stub handler per
  domain; in-memory fakes for every port (incl. Vad, Transcriber, SpeechEngine); shared contract suites in
  `core/src/contracts/suites/`, run against the fakes.
- **Owns:** `core/src/contracts/**`, `core/src/strings/**`, `core/src/settings/{schema,defaults}.ts`,
  `platform/src/fake/**`, `engines/src/fake/**`, `desktop/src/shared/ipc/**`, `desktop/src/main/ipc/*.ts` (stubs),
  `app/fixtures/fake-whisper.mjs`.
- **Done when:** `npm run verify`; contract suites for Platform, SpeechEngine, Vad, Recorder, FileStore, Hasher
  and the three stores pass on the fakes; `strings.test.ts` (every MessageCode has a text within the length limits).
- **Gate:** the auditor checks the code against §3.3 line by line (REVIEW.md §2). An exact match merges like any
  PR; any deviation goes to Anthony with the auditor's table. **Where:** cloud. **Needs:** S2. **~2 h.**

## Phase 1: core logic (after S3; all testable without hardware)

### S4. Logger
- **Owns:** `core/src/log/**`, `desktop/src/main/adapters/log-sink.ts`.
- **Goal:** §6 and rule §2.1: allowlisted fields, `~` for home, stacks without the message line, rotation.
- **Done when:** `logger.test.ts`, `redaction.test.ts`, `rotation.test.ts`. **Where:** cloud. **Needs:** S3. **~1.5 h.**

### S5. Settings and history stores
- **Owns:** `core/src/settings/store.ts`, `core/src/settings/migrations/**`, `core/src/history/**`,
  `desktop/src/main/adapters/{fs,crypto,hasher}.ts`.
- **Goal:** §4.10 persistence (atomic, migration, corrupt file aside, newer version untouched) and §4.8
  (encrypted, limit, switching to 0 deletes the file, memory-only fallback); real FileStore, Crypto, Hasher.
- **Done when:** `settings-store.test.ts` (one fixture file per version), `history-store.test.ts` (incl. the
  history file's bytes never contain a planted marker), contract suites for FileStore, Hasher and both stores pass
  on the real adapters. **Where:** cloud. **Needs:** S3. **~2.5 h.**

### S6. Dictation state machine
- **Owns:** `core/src/dictation/**`.
- **Goal:** §4.1 with the fakes (incl. the Transcriber fake) and an injected Clock, including the "everything else
  is ignored" rule.
- **Done when:** `machine.table.test.ts` (one test per table row, plus stale-dictationId cases),
  `machine.invariants.test.ts` (fast-check model-based, all five invariants), coverage ≥ 90/85.
- **Where:** cloud. **Needs:** S3. **~2.5 h.**

### S30. Transcription pipeline
- **Owns:** `core/src/transcribe/**`.
- **Goal:** §4.4.2 as the `Transcriber`: VAD events → segments (pause and length rules, 28 s cap, quietest-100 ms
  fallback), a strict in-order queue to the engine while recording, the tail at finish, pre-checks, auto-language
  rerun, per-segment timeouts, abort, join, then filter and formatter. Parameters come from `defaults.ts`.
- **Done when:** `segmenter.table.test.ts` (every cut rule with synthetic VAD events), `queue.test.ts` (order,
  one at a time, abort mid-queue, engine error mid-queue), `pipeline.test.ts` (fake engine + fake clock:
  pre-checks, rerun, timeouts, live on/off give the same text for the same audio), `segmenter.props.test.ts`
  (fast-check: no sample lost or duplicated across segments; no segment over 28 s). Coverage ≥ 90/85.
- **Where:** cloud. **Needs:** S3. **~3 h.**

### S30b. Always segment (D22)
- **Owns:** `core/src/transcribe/**`.
- **Goal:** §4.4.2 rule 3 as amended by D22: with live segmentation off, cut the recording at release with the same
  rules as live and transcribe the segments in order (no longer the whole recording in one piece); with VAD off,
  cut only by the 28 s rule at the quietest 100 ms of raw audio level. Remove the "silences shortened to 1 s" path.
- **Done when:** `pipeline.test.ts` updated: live off sends more than one engine call for the long fixture and
  the same segments as live on; VAD off cuts a 70 s recording into segments of at most 28 s; no sample lost or
  duplicated (`segmenter.props.test.ts` extended to VAD off). Coverage stays ≥ 90/85.
- **Where:** cloud. **Needs:** S30. **~1 h.** **Review:** light.

### S7. Text formatter
- **Owns:** `core/src/text/format/**`.
- **Done when:** `format.table.test.ts` (≥ 40 cases incl. URLs, emails, versions, abbreviations, Dutch commands,
  "the trial period" untouched with spoken punctuation off, trailing space, Parakeet-style input that already has
  punctuation), `format.props.test.ts` (idempotent; URLs/emails/versions preserved). **Where:** cloud. **Needs:** S3. **~1.5 h.**

### S8. Transcript filter
- **Owns:** `core/src/text/filter/**`.
- **Done when:** `filter.test.ts` with a table per rule in §4.5, and `filter.cases.test.ts` with ≥ 15 real
  hallucination examples (S1a's silence output when available). **Where:** cloud. **Needs:** S3. **~1.5 h.**

### S9. Models: catalogue, pinning, downloader, store
- **Owns:** `core/src/models/**`, `app/models/catalog.json`, `app/scripts/{pin-models,fetch-models}.mjs`,
  `desktop/src/main/adapters/http.ts`.
- **Goal:** §4.9, incl. multi-file models (Parakeet) and files not hosted on Hugging Face. The downloader streams
  through `FileStore.append` and `Hasher`; `ENOSPC` → `disk_full`. `fetch:models` puts `tiny`, `base`, Parakeet v3
  int8, the current default (from `defaults.ts`) and the VAD model in the dev cache.
- **Done when:** `catalog.test.ts` (every file has a 64-hex SHA-256 and a pinned URL; RTF is read from
  `measured.json`, never from the catalogue), `download.test.ts` (core logic with a fake Http, incl. multi-file),
  `http-adapter.test.ts` (against the `app/test-support` server, every route in §8.4), `model-store.test.ts`
  (built-in vs downloaded, delete). **Where:** cloud. **Needs:** S3 (and S1d's sources for Parakeet/VAD). **~2.5 h.**

### S10. UI foundation
- **Owns:** `desktop/src/ui/**`, `desktop/src/gallery/**`, `desktop/src/main/gallery-window.ts`,
  `desktop/src/preload/gallery.ts`, `desktop/assets/brand/**`, `desktop/assets/tray/**`, `app/scripts/make-icons.mjs`.
- **Goal:** §5.1: tokens, theme provider, shared components (keycaps, setting row, page header, confirm dialog,
  status banner), brand mark, `app.ico`, tray icon set, gallery window (dev builds only).
- **Done when:** `gallery.a11y.e2e.ts` (axe tags wcag2a/2aa/21aa/22aa, zero violations in light, dark and forced
  colours); a lint fixture proves the hex rule; `npm run make:icons` regenerates identical files.
- **Manual:** S10.md (look at the gallery; icons at 100 % and 150 %). **Where:** cloud. **Needs:** S3. **~3 h.**

### S16a. Walking skeleton (fake-backed app)
- **Goal:** the whole dictation flow running end to end on fakes, long before the real parts exist: `createApp`
  wired with the fake Platform, fake engine and fake recorder (S3); the real state machine (S6) and pipeline (S30);
  a stub overlay window; the test hook (§3.4). Integration problems surface in Phase 1 instead of at S16.
- **Owns:** `desktop/src/main/app.ts`, `desktop/src/main/test-hook.ts`, `app/e2e/dictation/**`.
- **Done when:** `dictation.e2e.ts` on fakes: happy path, Esc, busy press, engine error, live segments arriving
  during recording. **Where:** local. **Needs:** S3, S6, S30. **~2 h.**

## Phase 2: engines, Windows platform and overlay (local; at most three heavy local sessions at a time)

### S24. Speech host: Parakeet and VAD
- **Owns:** `engines/src/parakeet/**`, `engines/src/vad/**`, `desktop/src/main/speech-host.ts`.
- **Goal:** §4.4.4: the `utilityProcess` speech host with sherpa-onnx-node, the Parakeet `SpeechEngine`, the `Vad`
  port, MessagePort framing, restart on crash, self-test.
- **Done when:** `framing.test.ts`, `parakeet.contract.test.ts`, `vad.contract.test.ts`, `host-restart.e2e.ts`
  (kill the host mid-dictation → `transcribe_failed`, host back, next dictation works), `parakeet.engine.test.ts`
  and `vad.engine.test.ts` (test:engine: jfk.wav within WER; VAD cuts on the 70 s clip match S1d within 100 ms).
- **Where:** local. **Needs:** S1d, S3, S9. **~3.5 h.**

### S11. Whisper engine
- **Owns:** `engines/src/whisper/**` (incl. `server-client.ts`), `app/engine/binary.json`,
  `app/scripts/{pin-engine,fetch-engine}.mjs`, `desktop/src/main/adapters/audio-folder.ts`, `desktop/src/main/app.ts`
  (registering the Whisper engine next to Parakeet and using the engine named by the loaded model's `engine`
  field, nothing else; D27), and `desktop/src/main/lifecycle/real-app.ts` only to build the Whisper engine (engine
  folder, audio folder), pass it to `createApp`, and drop S16's Parakeet-only model filters; and, only for the
  refusal of a non-ASCII model path (§4.4.3, D33): the `path_unsupported` value of `EngineError` in
  `core/src/contracts/engine.ts`, its entry in `core/src/dictation/machine.ts`, the `whisper_path_unsupported` row
  in `core/src/strings/messages.ts`, and the error lists of the two fakes (`core/src/contracts/fakes/transcriber.ts`,
  `engines/src/fake/speech-engine.ts`), the matching D33 rows in the spec-table tests (`core/src/strings/strings.test.ts`,
  `core/src/dictation/machine.table.test.ts`), and in `desktop/src/main/app.ts`'s `loadModel` the message shown when
  a load or self-test returns `path_unsupported`.
- **Goal:** §4.4.3: warm whisper-server (or the cli fallback S1a chose), argument builder, output parser, progress,
  cancel, self-test, non-ASCII paths, engine path resolver (rule 6), audio folder for the cli fallback.
- **Done when:** `args.test.ts`, `parse.test.ts`, `engine-path.test.ts` (refuses anything outside
  `<resources>/whisper/`), `whisper.fake-binary.test.ts` (with fake-whisper: language always passed, timeout,
  no-progress, cancel, crash, garbage output), `whisper.contract.test.ts`, `whisper.engine.test.ts`
  (test:engine: jfk.wav within WER; private NL fixtures when present).
- **Where:** local. **Needs:** S1a, S3, S9, S16. **~3 h.**

### S12. Windows shortcuts, focus, permissions, start-up
- **Owns:** `platform/src/windows/{hotkeys,focus,permissions,startup}/**`, `platform/src/windows/win32/{keyboard,window}.ts`.
- **Goal:** §4.2 and the Platform members `hotkeys`, `focus`, `permissions`, `startup` for Windows, plus
  `anyModifierDown()` for S13. Toggle mode only (key-down); `capabilities().keyUp` is false, no key-up poller (D24).
  Other programs can react to the same shortcut through a keyboard hook (S1b).
- **Done when:** `combo-map.test.ts` (KeyboardEvent.code ↔ accelerator ↔ virtual key, every valid key; `cancel` =
  Esc), `hotkeys-focus.contract.test.ts`, `hotkeys.local.test.ts`.
- **Manual:** S12.md. **Where:** local. **Needs:** S1b, S3. **~3.5 h.**

### S13. Paste and clipboard
- **Owns:** `platform/src/windows/paste/**`, `platform/src/windows/win32/{input,clipboard}.ts`.
- **Goal:** §4.7 methods clipboard, shiftInsert, copyOnly and `copy()`. Focus, session-lock and modifier checks
  arrive as injected functions (S16 wires S12's real ones).
  Adds the `paste.clipboardHistory` setting (default true, D25): the field in the core settings type, schema and
  defaults, and the matching optional parameters on the paste contract (§3.3). All additive; S13 may edit those files
  for this only. S16 passes the current setting to both `deliver` and `copy`; S18 shows the switch.
- **Done when:** `deliver.test.ts` (every branch of §4.7 with fake Win32 ports and fake checks, incl. restore only
  when the sequence number is unchanged, > 20 MB, the opt-out formats of §4.7 with `clipboardHistory` on and off, copyOnly reads the clipboard
  zero times), `clipboard-roundtrip.local.test.ts`.
- **Manual:** S13.md (Notepad, Chrome, Word, Terminal, elevated Notepad → copied, Win+V shows the dictation with the history setting on and nothing
  from Fluister with it off).
- **Where:** local. **Needs:** S1b, S3. **~3.5 h.**

### S14. Recorder
- **Owns:** `desktop/src/recorder/**`, `desktop/src/preload/recorder.ts`, `desktop/src/main/recorder-window.ts`,
  `desktop/src/main/ipc/recorder.ts`, `desktop/src/shared/ipc/recorder.ts`, `desktop/src/main/adapters/recorder.ts`.
- **Goal:** §4.3 and the Recorder port: frames to main every ~100 ms, kept in memory only; levels; device choice;
  `playCue(name)` for §5.6.
- **Done when:** `frames.test.ts` (Float32 → Int16, cadence, no gaps), `levels.test.ts`, `device-choice.test.ts`,
  `recorder.e2e.ts` (Chromium fake device `--use-fake-device-for-media-stream
  --use-file-for-fake-audio-capture=<fixture>`: total samples match the fixture within ±100 ms, first frame fires,
  tracks stopped ≤ 500 ms after stop, nothing written to disk, a cue plays).
- **Manual:** S14.md (real microphone; unplug during recording). **Where:** local. **Needs:** S1b, S3. **~3.5 h.**

### S17. Overlay
- **Owns:** `desktop/src/overlay/**`, `desktop/src/preload/overlay.ts`, `desktop/src/main/overlay-window.ts`,
  `desktop/src/shared/ipc/overlay.ts`, `desktop/src/main/ipc/overlay.ts`, `core/src/strings/overlay.ts`.
- **Goal:** §5.2. Renders an `OverlayState` view model pushed over IPC (declared in its IPC domain); S16 maps the
  machine to it.
- **Done when:** `overlay.e2e.ts` (fed by a fake state stream: visible, not focused, not focusable, on top, inside
  the work area, a test window keeps focus, every state shows its text), `overlay.a11y.e2e.ts`.
- **Manual:** S17.md (150 % display + external 100 %, full-screen video, PowerPoint slideshow).
- **Where:** local. **Needs:** S3, S10. **~2.5 h.**

## Phase 3: the working app

### S16. Wire-up (first working app)
- **Owns:** `desktop/src/main/{main,app}.ts`, `desktop/src/main/lifecycle/**`, `desktop/src/main/tray/**`,
  `desktop/src/main/test-hook.ts`, `desktop/src/main/adapters/clock.ts`, `desktop/src/main/ipc/dictation.ts`,
  `desktop/src/shared/ipc/dictation.ts`, `platform/src/windows/index.ts`, `core/src/strings/tray.ts`,
  `desktop/assets/sounds/**`, `app/scripts/make-sounds.mjs`, `app/e2e/dictation/**`, `core/src/settings/defaults.ts`
  (`speech.model` only, and the expected value in tests that assert it; D27).
- **Goal:** speak into any Windows app and the text appears. Parakeet is the only engine until S11, and
  `speech.model` defaults to it (D27). Replaces S16a's fakes with the real parts; the Windows Platform
  assembled; engines warm at start; machine → overlay mapping; lifecycle (§4.11); tray (§5.3) without History;
  tray icon states; sounds (§5.6); notifications in accessibility mode; the test hook (§3.4). The VAD runs in main
  (D29, §4.4.4): the VAD model is checked against its catalogue SHA-256 before sherpa sees it, and every VAD exception
  is caught, logged as `error` and turned into `transcribe_failed`.
- **Done when:** `dictation.e2e.ts` (happy path, tap, busy press, Esc, no model, engine error, VAD error (the app keeps
  running), copied fallback, copy failure, 10-minute cap with the fake clock, live segments arriving during
  recording), a unit test that a corrupt or missing VAD model is refused before sherpa sees it, `privacy.e2e.ts`
  (§8.5), `lifecycle.e2e.ts` (single instance, quit cleanup, start-up purge, engines killed on quit),
  `testhook.packaged.test.ts`, `windows-platform.contract.test.ts`.
- **Manual:** S16.md = the demo check: Wi-Fi off; English into Outlook or the browser; Dutch into Word; a 60 s
  dictation with pauses; twice into Notepad; switch window before release → copied; Copy last dictation.
- **Where:** local. **Needs:** S4–S10, S12–S14, S16a, S17, S24, S30. **~3.5 h.**

### S15. Packaging
- **Owns:** `desktop/electron-builder.yml`, `app/scripts/package-smoke.mjs`.
- **Goal:** `build:dir` bundles the whisper folder, the speech host with sherpa-onnx natives, the default model and
  the VAD model (from the dev cache) and unpacked natives; the packaged exe starts, both self-tests pass.
- **Done when:** `smoke.packaged.test.ts` (the packaged tier runs `*.packaged.test.ts`; launch exe, wait for `app_start` and `engine_selftest ok` in the log,
  kill), `fuses.packaged.test.ts` still green. **Where:** local + Windows CI. **Needs:** S16, S11. **~2 h.**

### S18. Settings window
- **Owns:** `desktop/src/settings/**` (incl. navigation, router and stub pages for Models and History),
  `desktop/src/preload/settings.ts`, `desktop/src/main/settings-window.ts`,
  `desktop/src/main/ipc/{settings,shortcut,app}.ts`, `desktop/src/shared/ipc/{settings,shortcut,app}.ts`,
  `core/src/strings/settings.ts`; and, only to open the window from the app: `desktop/src/main/main.ts` (register
  the settings window, fill S16's empty `openSettings` stub) and `desktop/src/main/lifecycle/real-app.ts` (expose
  the parts `SettingsWindowDeps` needs: settings store, Platform, recorder device list, level meter).
- **Goal:** §5.4 pages General, Speech, Microphone (level meter), Text, About; navigation; shortcut capture
  (unregister all while capturing). Pages register in `pages/registry.ts` as `{ id, title, Component, enabled }`;
  Models and History are stubs with `enabled: false`.
- **Done when:** `settings.e2e.ts` (every control changes the stored setting), `shortcut-capture.e2e.ts`,
  `settings.a11y.e2e.ts` (axe on every page, light/dark/forced; tab order; focus to h1).
- **Manual:** S18.md (Narrator pass). **Where:** local. **Needs:** S10, S16. **~3 h.**

### S19. Welcome window
- **Owns:** `desktop/src/welcome/**`, `desktop/src/preload/welcome.ts`, `desktop/src/main/welcome-window.ts`,
  `core/src/strings/welcome.ts`, and `desktop/src/main/main.ts` only to register the welcome window and show it on
  first run.
- **Done when:** `welcome.e2e.ts` (shown only on first run; choices saved; practice box receives a fake dictation),
  `welcome.a11y.e2e.ts`. **Where:** local. **Needs:** S18. **~1.5 h.**

### S20. Models page
- **Owns:** `desktop/src/settings/pages/models/**`, `desktop/src/main/ipc/models.ts`,
  `desktop/src/shared/ipc/models.ts`, `core/src/strings/models.ts`; and, only to connect the page: its entry in
  `settings/pages/registry.ts`, `preload/settings.ts` and `main/settings-window.ts` (expose and register the models
  IPC), and `lifecycle/real-app.ts` (pass the models dependency built from the model store).
- **Done when:** `models-page.e2e.ts` (every state in §5.4 via the test server; measured speed shown; page enabled
  in the registry), a11y included. **Where:** local. **Needs:** S9, S18. **~2 h.**

### S21. Installer
- **Owns:** NSIS settings and `win.icon` in `desktop/electron-builder.yml`, `app/build/installer/**`,
  `app/scripts/{dist,licences}.mjs`, `app/README.md`, About › Licences data.
- **Goal:** NSIS per-user installer with both engines, built-in models, the VC++ runtime decision (§11), start-menu
  entry, launch at sign-in, uninstall keeping data; licence list (incl. Parakeet's CC-BY-4.0 attribution);
  `app/README.md` (install, use, known limits incl. clipboard formats that cannot be restored); the Fluister icon on
  the exe, the installer and the uninstaller (§9).
- **Done when:** `installer.local.test.ts` (silent install to a temp folder, start, self-tests, uninstall); a
  packaged test that `Fluister.exe` and the installer carry the icon from `assets/brand/app.ico` (not Electron's)
  and that the exe's version info says Fluister.
  **Manual:** S21.md (install, dictate, uninstall). **Where:** local. **Needs:** S15. **~2 h.**

### Follow-ups from the first dictation (S16 demo check, 2026-12-12)

### S30c. The VAD hears quiet speech (D30, #68)
- **Owns:** `core/src/transcribe/**`, `core/src/contracts/log-events.ts` (the three new `transcription_finished`
  fields only), and `engines/src/vad/**` only if a cause below sits in `SherpaVad`.
- **Goal:** §4.4.2 step 2 as amended by D30: a streaming gain on the VAD's input only, and the new
  `transcription_finished` fields (§6). First rule out pipeline causes for the speech lost in the S16 demo check
  (#70): Dutch try 1 (7.2 s recorded, no segment at all) and step 4 (speech running into the stop gave no tail
  segment). Check that the VAD is flushed at stop while speech is still open, and that a second dictation in a row
  behaves like the first. Fix what you find, with a test, and say in the PR which cause it was.
- **Done when:** `pipeline.test.ts` (or a new `vad-gain.test.ts`) through the real Silero VAD from the dev cache:
  the S1d quiet set (`jfk.wav` scaled to a −30, −40 and −45 dBFS peak) gets at least 90 % of the speech the −3 dBFS
  original gets; a −1 dBFS click 100 ms before quiet speech does not stop that speech being found; noise at
  −60 dBFS RMS gives less than 250 ms of speech; the engine receives the original samples, bit for bit; speech that
  runs into the stop ends up in the tail segment; two dictations in a row on one pipeline give the same segments;
  the log carries `speechMs`, `rmsDbfs` and `vadGainDb`. Coverage stays ≥ 90/85.
- **Manual:** none of its own; Anthony's next dictations, with the new log fields as evidence.
- **Where:** local. **Needs:** S24, S30. **~2 h.** **Review:** full. Runs before S30b (both own
  `core/src/transcribe/**`).

### S32. No length cap (D34)
- **Owns:** `core/src/transcribe/**` (after S30b), `core/src/dictation/machine.ts`, `core/src/settings/defaults.ts`
  (`DICTATION_TIMING`: drop `maxRecordingMs` and the warning, add the silence stop), `core/src/contracts/ports.ts`
  (`Transcriber`: `lastSpeechAt`, `cutShort`) and `core/src/contracts/fakes/transcriber.ts`,
  `core/src/strings/messages.ts` (drop `cap_warning`; add `silence_stop`, `transcribe_partial`) with the matching rows
  in `core/src/strings/strings.test.ts` and `core/src/dictation/machine.table.test.ts`, `desktop/src/overlay/**` and
  `desktop/src/shared/ipc/overlay.ts` (timer format, no `cap_warning`), a new `desktop/src/main/adapters/keep-awake.ts`,
  and `desktop/src/main/app.ts` only to hold and release it.
- **Goal:** §4.1, §4.3, §4.4.2 step 1, §5.2 and §5.7 as amended by D34: no maximum length; silence stop after
  3 minutes without speech; memory that stays flat with live segmentation; a failure in a later segment still
  delivers the earlier text; the laptop stays awake while recording.
- **Done when:** `machine.table.test.ts` covers the new rows with a fake clock (silence stop at 3:00 and not at
  2:59; speech at 2:59 restarts the count; 60 minutes of steady speech never stops; hold mode ignores the next
  dictate up); a pipeline test pushes 60 minutes of synthetic speech with pauses, live on, and the audio held never
  exceeds the open segment plus the queue (and is released after each final transcript); the pre-checks give the
  same result as before on the existing fixtures; a fake engine failing on segment 3 of 5 gives the text of
  segments 1–2 with `cutShort`, then `transcribe_partial`; `keep-awake.test.ts` (fake `powerSaveBlocker`) shows a
  blocker held exactly while the state is not idle, in the right mode; the overlay shows 1:00:00 at one hour;
  `cap_warning` appears nowhere; a lock while recording goes to transcribing and the dictation is delivered with
  `copyOnly` even when the fake session is unlocked by delivery time, while suspend while recording still cancels.
  Coverage stays ≥ 90/85.
- **Manual:** S32.md: a 15-minute dictation that ends with 4 minutes of silence (stops by itself at about 3 minutes
  of silence, all text delivered, the screen stayed on); the overlay timer past 10:00; a 5-minute dictation ended by
  Win+L: after unlocking, the text is on the clipboard and in History, and nothing was pasted.
- **Where:** local. **Needs:** S30b (same `core/src/transcribe/**`); after S11 and before S25 in `app.ts`. **~3 h.**
  **Review:** full.

### S33. Recovery recording (D35)
- **Owns:** `core/src/recovery/**` (new), `desktop/src/main/adapters/recovery-store.ts` (new),
  `core/src/contracts/ports.ts` (`RecoveryStore`) and its fake in `core/src/contracts/fakes/`,
  `core/src/dictation/machine.ts`, `core/src/strings/messages.ts` and `core/src/strings/recovery.ts` with the
  matching rows in `strings.test.ts` and `machine.table.test.ts`, `app/e2e/dictation/privacy.e2e.ts` (§8.5 as
  amended: checks added, none removed), and, only to connect it: `desktop/src/main/app.ts`,
  `desktop/src/main/lifecycle/real-app.ts` (the store, the start-up offer, the hourly expiry) and `main/tray/**`
  (the Retry item).
- **Goal:** §2 rule 3, §4.1, §4.11, §4.12, §5.3, §5.7 and §8.5 as amended by D35: the encrypted recovery
  recording, retry from the tray, the offer after a crash, and the 24-hour expiry.
- **Done when:** `recovery-store.test.ts` (real files, fake `safeStorage`): chunks round-trip; a file cut
  mid-chunk reads back to the last whole chunk; a wrong key fails; the file never holds the known PCM pattern; a
  write error gives `backup_failed` and the dictation goes on. `machine.table.test.ts`: deleted on deliver, Esc,
  empty and Quit (a lock while recording: deleted after its copy); kept on engine error, timeout, cut short and
  suspend; the retry row; at most one kept; the
  24-hour expiry on a fake clock. A retry after a cut-short dictation sends only the missing segments to a fake
  engine and delivers only their text. Start-up: a planted recording younger than 24 hours gives the offer, an
  older one is deleted, Discard deletes, Transcribe copies. `privacy.e2e.ts` as in §8.5. Coverage stays ≥ 90/85.
- **Manual:** S33.md: kill the engine during a transcription (`recording_kept`; Retry from the tray pastes the
  text); kill the app while recording (the offer at the next start; Transcribe copies the text); afterwards the
  audio folder is empty.
- **Where:** local. **Needs:** the spec PR for D35 merged; S32 (cut short, segments; the same machine and pipeline
  lines). In `app.ts`, `real-app.ts` and `main/tray/**`, one writer at a time, after S32 and S22. **~4 h.**
  **Review:** full.

### S14b. Fast microphone start in the app (#72), and a lost Bluetooth microphone (#69)
- **Owns:** S14's files (`desktop/src/recorder/**`, `desktop/src/preload/recorder.ts`,
  `desktop/src/main/recorder-window.ts`, `desktop/src/main/ipc/recorder.ts`, `desktop/src/shared/ipc/recorder.ts`,
  `desktop/src/main/adapters/recorder.ts`), and `desktop/src/main/app.ts` for the recorder wiring only.
- **Goal:** §4.3 and §7 in the real app. The S14 harness reaches the first frame in 43–133 ms, even after 5 minutes
  idle, but the app took about 1.25 s unless the previous dictation had ended a few seconds earlier (#72). Find
  where the app and the harness differ and fix it. Leads, unverified: the hidden recorder window is throttled in
  the background, or the `AudioContext` does not stay running between dictations as §4.3 says. Also #69 (D31):
  end the recording as `lost` on a `devicechange` that removes the active device, or after about 1.5 s of exact
  digital zeros on the active track, whichever comes first.
- **Done when:** an e2e test in the app's own wiring (fake device) shows the first frame within 400 ms after 30 s
  idle with the recorder window hidden, and the `AudioContext` stays `running` between dictations; the PR names
  the cause. Unit tests: a `devicechange` without the active device emits `lost` once, and one that keeps it
  emits nothing; about 1.5 s of exact zeros emits `lost` once, and quiet audio that is not zero (dither at
  −90 dBFS) never does.
- **Manual:** S14b.md: `recording_first_frame` in the app after about 10 s, 60 s and 5 minutes idle; every value
  ≤ 400 ms, median ≤ 200 ms; AirPods back in their case mid-recording ends it with "The microphone disconnected"
  within about 2 s.
- **Where:** local. **Needs:** S16. **~1.5 h.** **Review:** full.

### S10b. Visible keyboard focus in the UI kit (#71)
- **Owns:** `desktop/src/ui/**`, `desktop/src/gallery/**`.
- **Goal:** §5.1 and WCAG 2.4.7: every interactive kit component shows a visible focus indicator on keyboard focus,
  in light, dark and contrast themes. The S10 manual check found one only on the radio buttons. Lead, unverified:
  Fluent UI v9 draws its ring only when FluentProvider's keyboard detection sets `data-fui-focus-visible`; check
  that this runs in our windows under the CSP.
- **Done when:** `focus.e2e.ts`: Tab reaches every interactive control in the gallery, and each shows an outline
  or ring that its unfocused state lacks, in light, dark and forced colours; the confirm dialog traps focus and
  Esc closes it.
- **Manual:** S10.md step 4 again. **Where:** local. **Needs:** S10. **~1 h.** **Review:** light. Before S18.

### S34. Visual checks (D37)
- **Owns:** `app/e2e/visual/**` (new: the tests and their baseline images), `app/playwright.visual.config.ts`
  (new), `app/scripts/visual-accept.mjs` (new) and its unit test, `app/scripts/test-e2e.mjs` only to run the
  visual configuration after the e2e suite when `CI=true`, and `app/package.json` only for the `test:visual` and
  `visual:accept` scripts.
- **Goal:** §8.7: screenshot checks of the gallery (every component and state) in light, dark and high contrast,
  the Welcome window, each Settings page, and the overlay's states if its harness allows; stable pictures (fixed
  size and scale, no animation or caret, fixed data, the rest masked) and one tolerance in one place; baselines
  made on the Windows CI runner; `visual:accept` copies the actual images from a downloaded `test-reports-e2e`
  artifact into the baseline folder. No new dependency and no change under `.github/`.
- **Done when:** on CI the end-to-end stage runs the visual suite after the e2e suite and is green with the
  committed baselines, on two runs of the same commit; the pull request links one CI run of a throwaway commit
  that changed one colour token and failed with a diff image in `test-reports-e2e` (proof that the check sees a
  real change); `visual-accept.test.ts` shows that only actual images are copied, to the right baseline names, and
  anything else is refused; locally `npm run test:e2e` says the visual checks run on CI only, and `npm run
  test:visual` writes the screenshots to `test-results/visual-local/` without comparing; the baselines total
  under 5 MB; fewer than 10 tests per file.
- **Where:** local + Windows CI. **Needs:** S10, S18, S19, S20, S22, S23 (the screens it captures). Before the UI
  polish slice (#109), so that slice's pull request shows its changes as diffs. **~3 h.** **Review:** light.

## Phase 4: more features (in this order)

| Slice | Goal | Owns (besides its own new files) | Needs |
|---|---|---|---|
| S22 | History page (§4.8 UI), tray History… | `settings/pages/history/**`, `ipc/history.ts` (main + shared), `strings/history.ts`, `main/tray/**`; only to connect the page: its entry in `settings/pages/registry.ts`, `preload/settings.ts`, `main/settings-window.ts`, `lifecycle/real-app.ts` (the history store), and `desktop/src/main/main.ts` only to open the History page from the tray (`openHistory`, and `'history'` in `openSettings`'s page type) | S5, S18 |
| S23 | Paste method + delay on the Text page; `type` method | `platform/src/windows/paste/**`, `settings/pages/text/**`; and `core/src/strings/settings.ts` only for the Text page's paste strings (§5.7) | S13, S18 |
| S25 | Paste-last and cycle-language shortcuts | `settings/pages/general.tsx` (or `general/**` if split, without a registry change), `main/tray/**`, `main/app.ts`; `core/src/strings/settings.ts` only for the General page's shortcut strings (§5.7); `lifecycle/real-app.ts` only so `applyShortcut` and `resumeShortcuts` handle `pasteLast` and `cycleLanguage` | S16, S18 |
| S26 | Download resume (Range + sidecar, D38) and free-space check before download | `core/src/models/**`; for D38 only the `Http` port in `core/src/contracts/ports.ts`, its fake `contracts/fakes/http.ts` (and its part of `fakes.test.ts`), and `desktop/src/main/adapters/http.ts` with `http-adapter.test.ts` | S9, S20 |

## Phase 5: Swift app and macOS

| Slice | Goal | Needs |
|---|---|---|
| S27 | Swift v1 fixes: no clipboard history, no transcript text in the log, `-l auto` passed, spoken punctuation off, real SHA-256s, whisper-cli found in the bundle, README says toggle. Anthony tags `v1-swift-2026-03` first. | S16 |
| S28 | Swift double-click build: CI zips an unsigned `.app` with whisper-cli inside | S27 |
| S29 | macOS Platform for v2 per §10 | S16, MacBook back |

## Running order

Push as wide as the dependency graph and the laptop allow.

| Wave | Slices | Notes |
|---|---|---|
| 0 (now) | S1a prep, S1b, S1d, S2; S1c if an agent is free | local; Anthony records fixtures |
| bench | S1a bench, S1b checklist | other local agents paused; Anthony ~45 min |
| 1 | S3 | the auditor checks the contracts against §3.3; Anthony sees only deviations |
| 2 | S4, S5, S6, S7, S8, S9, S10, S30, then S16a | as wide as capacity allows; S16a after S6 and S30 |
| 3 | S30b, S12, S13, S14, then S17, S24 | local, three at a time; critical ones first |
| 4 | S16 | the first working app, Parakeet only (D27) |
| 4b | S30c, S14b, S10b, then S30b | follow-ups from the S16 demo check; S30c before S30b (same files); S10b before S18 |
| 5 | S11, S15, S18, S22, S23, S25, S27, S32, S33 | S11 after the S1a bench; S15 after S11; S22, S23, S25 wait for S18; S32 after S30b (same files) and before S25 in `app.ts`; S33 after S32 |
| 6 | S19, S20, S21, S26, S28, S34 | S34 before the UI polish slice (#109) |

**Critical path:** S2 → S3 → S9 → S24 → S16 ≈ 14 agent hours. The S1a bench gates S11 and the final default, not
the first working app (D27). S16a moves the first end-to-end run from S16 into Phase 1. Local work is the bottleneck (four cores, three local agents); cloud work is not.
**If something must give:** S1c, S26, S25, S27–S28, S22, S23, S20, S19, S21 (installer), sounds.
