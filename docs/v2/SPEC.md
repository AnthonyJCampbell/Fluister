# Fluister v2: Specification

Version **0.2** (2026-12-08), revised after an eight-angle review (feasibility, UX, UI and accessibility,
testing, slicing, security, performance, coherence). Work items: [SLICES.md](SLICES.md).
How agents work: [AGENTS.md](AGENTS.md). Decisions log: [DECISIONS.md](DECISIONS.md).

**How to read this document**

- If code and this document disagree, this document wins. Agents never edit it (see AGENTS.md §5).
- **TBD(Sx)** marks a value that slice Sx measures or decides. Only Sx's pull request may replace it.
  Spike slices may also correct the UNVERIFIED claims they tested (AGENTS.md §5).
- **UNVERIFIED** marks a claim from research that nobody has tested on this machine yet. Treat it as likely, not certain.
- The files in `docs/` (v1) describe the Swift app and are partly out of date. They are not requirements.

---

## 1. Product

Press a global shortcut, speak, press it again: the text appears where the cursor was. (v2.0 is toggle only; holding
the shortcut while speaking is not offered, D24.)
Speech recognition runs on the user's own machine. English and Dutch are first-class.

- **Transcription goal:** the fastest and most accurate transcription this laptop can do. Engines and models
  are chosen by measurement (§4.4.1), not by habit.
- **Platforms:** Windows 11 x64 first (must work). macOS later from the same code (§10).
- **Benchmark:** the feature level of [Handy](https://github.com/cjpais/Handy). Use it for behaviour ideas only.
  Do not copy its code, name, logo, icons or texts.
- **Demo machine:** Windows 11 Pro x64, Intel i7-10510U (4 cores / 8 threads, no dedicated GPU), 16 GB RAM.
  All performance targets (§7) refer to this machine, plugged in, power mode "Best performance".
- **Not in scope:** accounts, sync, mobile, teams, speaker separation, cloud transcription, AI clean-up,
  snippets, per-app tone, voice editing, auto-update, translations of the UI.

**Glossary (use these words in UI text and code names).**
*Dictation*: one recording turned into text. *Shortcut*: the key combination (UI never says "hotkey").
*Writing*: what the UI calls transcription. *Fluister*: the product name, always capitalised.

## 2. Hard rules

Each rule has a test (§8.4, §8.5). A pull request that weakens one is rejected, whatever the reason.

1. **No content in logs.** Never write transcript text, clipboard content, audio, window titles, process
   names, device labels or file paths that contain the user name to a log, crash dump, console or
   stdout/stderr. Paths are logged with the home folder replaced by `~`. Errors are logged as code, name and
   stack frames; the message only for our own fixed-text errors (never parser errors, file errors or engine stderr).
2. **Clipboard.** Read the clipboard only inside the paste operation (§4.7), to snapshot and restore it.
   The snapshot lives in main-process memory only and is never written anywhere. Fluister keeps no clipboard
   history of its own. Every clipboard write Fluister makes excludes itself from cloud clipboard. Whether a write
   of dictated text may appear in the local Windows clipboard history (Win+V) follows `paste.clipboardHistory`
   (default on); the write that restores the user's previous content never does (§4.7).
3. **Audio.** Audio stays on this device. In memory, main keeps only the frames of the current dictation that it
   still needs (§4.4.2 step 1). On disk, audio exists in two cases only, both in the dictation's own folder (§3.6):
   the **recovery recording** (§4.12, D35), appended while recording to a file encrypted with a per-recording key
   that `safeStorage` protects, never plain audio, deleted as soon as the dictation is delivered, cancelled or
   found empty, and kept after an engine failure, a crash or a suspend for at most 24 hours so it can be
   transcribed again; and a file an engine mode needs (the whisper-cli fallback), deleted in a `finally`. On
   start-up the audio folder is emptied, except for a recovery recording younger than 24 hours.
   The microphone is open only while recording, and for the level meter while the Settings window's Microphone
   page is shown and focused (§5.4): the meter stops when the page is left, the window is minimized or loses
   focus, or a dictation starts, and never runs during one. All tracks stop within 500 ms of stop, cancel or the
   meter stopping.
4. **Network.** The only internet traffic at run time is a model download the user starts.
   The engine may listen on `127.0.0.1` (§4.4). No telemetry, update checks, crash upload, remote fonts
   or spellcheck dictionaries. In `packages/`, only `desktop/src/main/adapters/http.ts` and
   `engines/src/whisper/server-client.ts` may import `http`, `https`, `net` or Electron `net` (lint rule).
5. **Renderers are locked down** as in §3.7. No remote content is ever loaded.
6. **Engine binary.** Run only the pinned, hash-checked engine from the install folder, never from user data or temp.
7. **History** is encrypted at rest (§4.8). History limit 0 means no history file exists.
8. **`crashReporter` is never started.**

## 3. Architecture

### 3.1 Stack

Electron **45.x** (exact version pinned in `app/package.json`), TypeScript strict, Vite (build only, no dev
server), React, **Fluent UI React v9** + `@fluentui/react-icons`, zod (IPC validation), koffi (Win32 calls),
Vitest + fast-check, Playwright `_electron`, `@axe-core/playwright`, electron-builder. npm workspaces.
The app lives in `app/`. The Swift app stays where it is.

Native modules must ship prebuilt N-API binaries for win32-x64, so `npm ci` works without Visual Studio
Build Tools or Python. Checked: koffi 3.4.1, uiohook-napi 1.5.5 (fallback only), sherpa-onnx-node 2.0.3 (VAD and Parakeet).
Excluded: smart-whisper (needs node-gyp), node-global-key-listener (archived), robotjs, nut-js.

### 3.2 Packages and folders

```
app/
  package.json            workspaces; scripts verify, test:*, build, build:dir, dist (S2)
  engine/binary.json      pinned whisper.cpp release: tag, asset, url, sha256 (S11)
  models/catalog.json     pinned models: files, urls, sha256, sizes (S9)
  fixtures/audio/         manifest.json + public WAVs (private recordings live outside the repo, §8.3)
  models/measured.json    measured real-time factor per model on the demo laptop (S1a; hand-maintained)
  scripts/                one file per npm script in §8.1 (S2 writes stubs; each owner replaces its own)
  test-support/           shared test helpers: local HTTP test server, fixture loader
  packages/
    core/src/             pure TypeScript: no Node or Electron imports at all
      contracts/          types and ports (S3; frozen after Anthony approves)
      strings/            all user-facing text: messages.ts (S3) + one file per UI area (§5.7)
      dictation/ (S6)  transcribe/ (S30)  text/format/ (S7)  text/filter/ (S8)
      settings/ (S3 schema + defaults.ts, S5 store)  history/ (S5)  log/ (S4)  models/ (S9)
    platform/src/         fake/ (S3)  windows/ (S12, S13, S23; index.ts assembled by S16)  mac/ (S29)
    engines/src/          fake/ (S3)  whisper/ (S11)  parakeet/ and vad/ (S24, the speech host)
    desktop/src/
      main/               main.ts, app.ts (composition root), windows.ts (window registry), protocol,
                          security, <kind>-window.ts, ipc/<domain>.ts,
                          adapters/ (fs, clock, http, crypto, hasher, recorder, log sink)
      preload/            one preload per window, owned by that window's slice; named functions only
      shared/ipc/         typed IPC channels: one file per domain + index.ts (§3.3)
      recorder/ (S14)  overlay/ (S17)  settings/ (S18, S20, S22)  welcome/ (S19)
      ui/ (S10: tokens, theme, shared components)  gallery/ (S10, dev builds only)
    desktop/assets/       brand/, tray/, sounds/
```

**Import rules (enforced by lint):** `core` imports nothing outside itself. `platform` → `core`.
`engines` → `core`. `desktop` → all. Node and Electron APIs reach `core` only through ports (§3.3).
Test files (`*.test.ts`, `*.e2e.ts`) and `app/test-support/` are exempt from these bans.
Vite bundles the workspace packages into the desktop output; native modules stay external and are listed
as dependencies of `packages/desktop` only.

**Dev cache.** The downloaded engine and models for development and tests live outside the repository in
`%LOCALAPPDATA%\Fluister-dev\cache\` (override with `FLUISTER_DEV_CACHE`), so every worktree shares one copy.
The build copies what it needs from there. CI uses its own cache path.

### 3.3 Contracts

Slice S3 writes these in `packages/core/src/contracts/` exactly as below (names may gain doc comments, not
new members). After Anthony approves S3, only a pull request labelled `spec` may change them.

```ts
// ---- shared types ----
type Result<T, E extends string> = { ok: true; value: T } | { ok: false; error: E };
type Modifier = 'ctrl' | 'alt' | 'shift' | 'meta';
interface KeyCombo { mods: Modifier[]; key: string }      // key = KeyboardEvent.code, e.g. 'Space', 'KeyD', 'F13'
type Language = 'en' | 'nl' | 'auto';
type HotkeyId = 'dictate' | 'cancel' | 'pasteLast' | 'cycleLanguage';
type PasteMethod = 'clipboard' | 'shiftInsert' | 'type' | 'copyOnly';
interface ForegroundTarget { handle: string; elevated: boolean | 'unknown' }   // opaque; never logged
interface PasteOptions { method: PasteMethod; restoreDelayMs: number; expectedTarget: ForegroundTarget | null; clipboardHistory?: boolean }  // default true
type PasteError = 'target_changed' | 'target_elevated' | 'no_target' | 'session_locked'
                | 'modifiers_held' | 'inject_failed' | 'unsupported';
type PermissionKind = 'microphone' | 'accessibility' | 'inputMonitoring';
type PermissionStatus = 'granted' | 'denied' | 'unknown' | 'not_needed';

// ---- Platform: one implementation per OS, plus a fake ----
interface Platform {
  os: 'windows' | 'mac';
  hotkeys: {
    capabilities(): { keyUp: boolean; detectsConflicts: boolean };
    register(id: HotkeyId, combo: KeyCombo, on: { down(): void; up(): void }):
      Result<void, 'in_use' | 'invalid' | 'permission'>;
    unregister(id: HotkeyId): void;
    unregisterAll(): void;
  };
  focus: { foregroundTarget(): Promise<ForegroundTarget | null>; isSessionLocked(): Promise<boolean> };
  paste: {
    methods(): PasteMethod[];
    deliver(text: string, options: PasteOptions): Promise<Result<void, PasteError>>;
    copy(text: string, options?: { clipboardHistory: boolean }): Promise<Result<void, 'clipboard_busy'>>;
  };
  permissions: {
    status(kind: PermissionKind): Promise<PermissionStatus>;
    request(kind: PermissionKind): Promise<PermissionStatus>;
    openSettings(kind: PermissionKind): void;
  };
  startup: { get(): Promise<boolean>; set(enabled: boolean): Promise<Result<void, 'failed'>> };
}

// ---- Speech engine: whisper, parakeet, fake ----
interface InstalledModel { id: string; engine: 'whisper' | 'parakeet'; files: string[]; builtIn: boolean }
interface TranscribeOptions {
  language: Language; quality: 'fast' | 'accurate';             // quality: whisper only
  timeoutMs: number; noProgressTimeoutMs: number; onProgress?(fraction: number): void;
}
interface Pcm { samples: Int16Array; sampleRate: 16000 }        // mono
interface Segment { text: string; noSpeechProb?: number; avgLogprob?: number }
interface Transcript { language: string; languageProbability?: number; speechMs: number | null; segments: Segment[] }
type EngineError = 'engine_missing' | 'model_invalid' | 'path_unsupported' | 'timeout' | 'no_progress' | 'crashed' | 'cancelled';
interface SpeechEngine {
  readonly id: 'whisper' | 'parakeet' | 'fake';
  load(model: InstalledModel): Promise<Result<void, EngineError>>;
  transcribe(audio: Pcm, options: TranscribeOptions, signal: AbortSignal): Promise<Result<Transcript, EngineError>>;
  selfTest(): Promise<Result<{ cpuVariant: string | null; ms: number }, EngineError>>;
  dispose(): Promise<void>;
}

// ---- other ports (implemented in desktop/src/main/adapters, faked in core tests) ----
interface Recorder {
  listDevices(): Promise<{ id: string; label: string }[]>;
  start(dictationId: string, device: { id: string | null; label: string | null }):
    Promise<Result<{ usedFallback: boolean; fallbackLabel: string | null }, 'mic_denied' | 'mic_unavailable'>>;
  on(event: 'firstFrame' | 'lost', cb: () => void): () => void;
  onFrames(cb: (samples: Int16Array) => void): () => void;     // 16 kHz mono, about every 100 ms
  onLevel(cb: (peakDbfs: number) => void): () => void;         // at most 30 per second
  stop(): Promise<Result<{ durationMs: number; peakDbfs: number }, 'no_audio'>>;
  cancel(): Promise<void>;
}
interface VadStream { push(samples: Int16Array): VadEvent[]; flush(): VadEvent[]; dispose(): void }
type VadEvent = { kind: 'speechStart' | 'speechEnd'; atMs: number };
interface Vad { createStream(): Promise<VadStream> }
// The state machine talks to the pipeline (§4.4.2) only through this port:
interface Transcriber {
  begin(dictationId: string, options: { language: Language; quality: 'fast' | 'accurate'; live: boolean }): void;
  push(samples: Int16Array): void;
  finish(signal: AbortSignal, onProgress?: (fraction: number) => void):
    Promise<Result<{ text: string; language: string; cutShort: EngineError | null }, 'no_speech' | EngineError>>;
  abort(): void;
  lastSpeechAt(): number | null;   // Clock time of the last frame heard as speech; null before any (§4.1)
}
interface Clock { now(): number; setTimeout(fn: () => void, ms: number): () => void }
interface FileStore {             // paths are relative to a root the adapter owns
  read(path: string): Promise<Uint8Array | null>;
  writeAtomic(path: string, data: Uint8Array): Promise<void>;
  append(path: string, data: Uint8Array): Promise<void>;
  size(path: string): Promise<number | null>;              // null = missing
  freeSpace(): Promise<number | null>;                     // bytes free on the root's volume
  remove(path: string): Promise<void>; removeDir(path: string): Promise<void>;
  list(dir: string): Promise<string[]>; rename(from: string, to: string): Promise<void>;
}                                  // writes reject with FileError { code: 'disk_full' | 'io' }
interface Hasher { sha256(): { update(chunk: Uint8Array): void; digest(): string /* lowercase hex */ } }
interface Crypto { available(): Promise<boolean>; encrypt(s: string): Promise<Uint8Array>; decrypt(b: Uint8Array): Promise<string> }
interface RecoveryStore {          // §4.12: the encrypted recovery recording; at most one is kept
  start(dictationId: string): Promise<boolean>;    // false = no recording this time (no encryption, or a disk error)
  append(samples: Int16Array): void;               // buffered; sealed and written about once a second; never throws
  keep(): Promise<void>;                           // after a failure or suspend; deletes any older kept recording
  discard(): Promise<void>;                        // delivered, cancelled or empty: deleted now
  kept(): Promise<{ dictationId: string; startedAt: number; ms: number } | null>;
  read(dictationId: string): AsyncIterable<Int16Array>;
}
interface Http { get(url: string, opts: { signal: AbortSignal; onBytes(n: number, total: number | null): void;
  from?: number }): Promise<Result<{ status: 200 | 206; body: AsyncIterable<Uint8Array> },
  'network' | 'http_status' | 'redirect_not_https'>> }   // from: ask for bytes from this offset (D38)
interface Logger { event(name: LogEvent, fields?: Record<string, LogValue>): void; error(code: ErrorCode, err?: unknown): void }
type LogValue = string | number | boolean | null;
// Also in contracts: Settings type (§4.10; defaults live in settings/defaults.ts, not frozen),
// HistoryEntry (§4.8), CatalogEntry (§4.9), MessageCode (the codes in §5.7), LogEvent (§6),
// SettingsStore, HistoryStore, ModelStore, and
type ErrorCode = MessageCode | EngineError | PasteError | 'clipboard_busy' | 'startup_failed' | 'internal';
```

**Rules that go with the contracts**

- Hold mode is not part of v2.0 (D24): the Windows Platform reports `keyUp: false`. Everything below that
  mentions hold applies only to a platform that reports `keyUp: true`.
- A registered shortcut is *consumed*: the focused app never receives it. If `capabilities().keyUp` is
  false, hold mode is unavailable and the UI offers toggle only.
- `paste.deliver` decides copy-or-paste itself (§4.7) and returns an error instead of pasting when it is
  unsafe. The caller then calls `paste.copy` and tells the user. `deliver` never throws.
- Shortcut capture is not a Platform method: the Settings and Welcome windows read DOM `KeyboardEvent.code`.
  While capturing, the app calls `hotkeys.unregisterAll()` and re-registers afterwards.
- `cancel` is always plain Esc, registered by the app only while recording or transcribing.
  The combo rules in §4.2 apply to the other ids.
- Typed IPC: `desktop/src/shared/ipc/<domain>.ts` declares that domain's channels with zod schemas for request
  and response; `index.ts` merges them. Handlers live in `desktop/src/main/ipc/<domain>.ts`. Domains and owners:
  dictation (S16), overlay (S17), recorder (S14), settings, shortcut and app (S18), models (S20), history (S22).
  S3 creates every domain file with the channels it can foresee; the owning slice may add channels to its own
  domain only. Every handler checks the sender is one of our windows (§3.7).
- Each Win32 binding file loads the DLLs it needs with koffi itself; there is no shared loader. S13's paste
  code receives the focus and modifier checks as injected functions; S16 assembles `platform/src/windows/index.ts`.

### 3.4 Composition root and test mode

`desktop/src/main/app.ts` exports `createApp(deps)` that wires core, platform, engine and adapters.
`main.ts` calls it with real implementations.

**Test mode:** when `FLUISTER_TEST=1` **and** `!app.isPackaged`, `main.ts` passes the fakes instead,
roots every path in `FLUISTER_TEST_ROOT` (a temp folder), and exposes `globalThis.__fluisterTest`:
`pressHotkey(id)`, `releaseHotkey(id)`, `setTranscript(text | EngineError)`, `setForeground(target | null)`,
`setMicFrames(boolean)`, `pastedTexts()`, `clipboardWrites()`, `state()`, `flushLogs()`.
Playwright reaches it with `electronApp.evaluate`. The packaged build ignores `FLUISTER_TEST`
(tested through the log, §8.4, because Playwright cannot attach to a packaged build with the inspect fuse off: S1b saw `launch` time out
against the packaged build and attach to the dev build).
S2 implements the gate as a pure `isTestMode(env, isPackaged)` with unit tests; S16 implements the hook and
the packaged test.

### 3.5 Processes and windows

| Window / process | Purpose | Notes |
|---|---|---|
| main | state machine, engine, platform, stores | Node; never runs UI |
| recorder | microphone capture | hidden, `backgroundThrottling: false`, created at start-up |
| overlay | status pill | one hidden window, reused (§5.2) |
| settings | settings pages | created on first open, closing hides it |
| welcome | first run | created only while `firstRunDone` is false |
| gallery | UI component gallery | dev builds only |
| speech host | Parakeet (sherpa-onnx), warm; the VAD runs in main (D29) | Electron `utilityProcess`, restarted if it crashes (§4.4.4) |
| whisper-server (or whisper-cli) | whisper engine, warm | child process, never `detached` (§4.4.3) |

Every window is created through the registry in `main/windows.ts` (S2), which applies §3.7; security tests
iterate the registry, so a new window is covered automatically.
All renderer code is served from the custom `app://fluister/` protocol, built by Vite, in dev and in tests.
There is no dev server and nothing is loaded with `file://`.

### 3.6 Identity and file locations

| Item | Value |
|---|---|
| appId / AppUserModelID | `com.fluister.desktop` (never change; v1 was `com.fluister.app`) |
| productName | `Fluister` |
| version | from `app/package.json`, starting at `2.0.0`; About shows version + git commit |
| settings, history | `<userData>/v2/` (userData = `%APPDATA%\Fluister` on Windows) |
| models (downloaded) | `%LOCALAPPDATA%\Fluister\models\` |
| models (built-in) | `<resources>/models/` (read-only, cannot be deleted) |
| engine | `<resources>/whisper/` (whole release folder, unmodified) |
| audio (the recovery recording, §4.12; files an engine needs) | `%LOCALAPPDATA%\Fluister\audio\<dictationId>\` |
| logs | `app.getPath('logs')` |

v2 never reads or writes v1 files (on macOS v1's folder collides with userData, hence `v2/`).
Uninstalling keeps user data. Single instance: a second launch opens Settings and exits.

### 3.7 Electron security baseline

- Every window: `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`, `webviewTag: false`,
  `spellcheck: false`, `devTools: !app.isPackaged`. No application menu.
- CSP on every page: `default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:;
  media-src 'self' blob:; connect-src 'none'`. The audio worklet loads from `app://`, never a blob URL.
- `will-navigate` is prevented; `setWindowOpenHandler` denies all. External links (licences, privacy
  settings) go through one helper that allows only `https:` URLs on a fixed list and `ms-settings:privacy-microphone`.
- `setPermissionRequestHandler` and `setPermissionCheckHandler` deny everything except audio capture
  from the recorder window.
- IPC: sender must be one of our windows on `app://fluister/`; payloads are validated with zod;
  renderers pass ids, never file paths. Preloads expose named functions only, never `ipcRenderer` itself.
- Electron fuses (electron-builder `electronFuses`): `runAsNode`, `enableNodeOptionsEnvironmentVariable`,
  `enableNodeCliInspectArguments`, `grantFileProtocolExtraPrivileges` off;
  `enableEmbeddedAsarIntegrityValidation`, `onlyLoadAppFromAsar` on.
- Network in tests: Vitest setup blocks every non-loopback connection; e2e cancels any request that is not `app://`.

## 4. Behaviour

### 4.1 Dictation state machine (`core/src/dictation`)

States: **idle**, **recording**, **transcribing**, **delivering**. Done, error and hint messages are overlay
displays only: the machine is already back in idle while they show. The state is set synchronously,
before any `await`. Timers come from the injected `Clock`.

| State | Event | Condition | Next | Effects |
|---|---|---|---|---|
| idle | dictate down | no model installed | idle | message `model_missing`; open Settings › Models |
| idle | dictate down | otherwise | recording | new dictationId; `transcriber.begin`; `recorder.start`; register Esc; start 2 s first-frame timer |
| recording | firstFrame | | recording | start cue; overlay "Recording 0:00" with language badge |
| recording | first-frame timer | no frame yet | idle | `recorder.cancel`; `mic_not_responding` |
| recording | recorder start error | | idle | `mic_denied` or `mic_unavailable` |
| recording | recorder started | `usedFallback` | recording | notice `mic_fallback` |
| recording | dictate up (hold) | held < tap threshold | idle | `recorder.cancel`; hint `tap_hint` (2 s) |
| recording | dictate up (hold) | otherwise | transcribing | stop (see "stop" below) |
| recording | dictate down (toggle) | < 250 ms since start | recording | ignore (key bounce) |
| recording | dictate down (toggle) | otherwise | transcribing | stop |
| recording | dictate up (toggle), dictate down (hold) | | recording | ignore |
| recording | silence stop (nothing heard as speech for 3 min) | | transcribing | stop; notice `silence_stop`; ignore the next dictate up |
| recording | Esc | | idle | `recorder.cancel`; message `cancelled` |
| recording | mic lost | ≥ tap threshold recorded | transcribing | stop; notice `mic_lost` |
| recording | mic lost | less recorded | idle | `recorder.cancel`; `mic_lost` |
| recording | suspend | | idle | stop the recorder; recovery recording kept (§4.12) |
| recording | lock | | transcribing | stop; deliver this dictation with `copyOnly` (D34); ignore the next dictate up |
| transcribing | dictate down | | transcribing | overlay `busy` (no cue) |
| transcribing | stop returned `no_audio`, or pre-check found silence | | idle | `no_speech` (engine not started) |
| transcribing | Esc | | idle | abort engine; `cancelled`; recovery recording deleted |
| transcribing | suspend | | idle | abort engine; recovery recording kept (§4.12) |
| transcribing | text ready | non-empty after §4.5–4.6 | delivering | unregister Esc; if `cutShort`, notice `transcribe_partial` after the delivery message |
| transcribing | text ready | empty | idle | `no_speech` |
| transcribing | engine error | | idle | `transcribe_timeout` (timeout, no_progress); `engine_failed` (engine_missing, model_invalid); `whisper_path_unsupported` (path_unsupported); `transcribe_failed` (crashed); recovery recording kept, then `recording_kept` |
| idle | retry (tray) | a recovery recording is kept | transcribing | new dictationId; transcribe the kept recording (§4.12); paste target = the original one if it still exists |
| delivering | deliver ok | | idle | overlay `done` 1.5 s; history add; keep as last dictation |
| delivering | deliver error | copy ok | idle | overlay `copied` 6 s; history add; keep as last dictation |
| delivering | deliver error | copy fails | idle | `copy_failed`; history add; keep as last dictation |
| delivering | dictate down | | delivering | overlay `busy` |

While recording, every frame from `recorder.onFrames` goes to `transcriber.push`; with live segmentation the
engine may already be working on finished segments.
**Stop** = stop cue; `recorder.stop()`; remember `focus.foregroundTarget()` as the paste target;
`transcriber.finish()` (pre-checks, the tail, the queue, filter and formatter: §4.4.2). "Text ready", "empty" and
"engine error" below are its results; Esc and suspend call `transcriber.abort()`.
On a deliver error the machine itself calls `paste.copy` (both rows above). Leaving **transcribing** by any path
discards the dictation's audio.
**Recovery recording** (§4.12): `recovery.start` runs with `recorder.start`, and every frame also goes to
`recovery.append`. Every path back to idle deletes the recording, except the rows that say it is kept; a
cut-short dictation keeps it too, and shows `recording_kept` after `transcribe_partial`.
**No length limit** (D34). A dictation runs until the user stops it, the microphone is lost, or **silence stop**:
every 5 s the machine reads `transcriber.lastSpeechAt()`, and once nothing has been heard as speech for 3 minutes
(counted from the first frame if nothing has been heard yet), it stops as above, so what was said is transcribed
and delivered as usual. Speech is what the VAD hears; with silence filtering off, a frame peaking at or above
−50 dBFS.
**Staying awake.** While recording, the app holds Electron's `powerSaveBlocker` in `prevent-display-sleep` mode,
so Windows' idle timers neither sleep the laptop nor turn off and lock the screen mid-dictation; while
transcribing and delivering it holds `prevent-app-suspension`. Both are released in idle. Closing the lid or
choosing Sleep still suspends (rows above).
**Cut short.** If a segment fails (`timeout`, `no_progress`, `crashed`) after earlier segments finished, `finish`
returns the earlier segments' text with `cutShort` set to that error, and the rest of the audio is discarded;
the text is delivered as usual, then `transcribe_partial` shows. If no segment finished, it is an engine error
(table).
**Screen lock.** A lock never cancels a dictation (D34). During recording it stops the recording as a dictate press
would, and what was said is transcribed as usual; that dictation is then delivered with `copyOnly`, so the text goes
to the clipboard and into history and is never pasted, even if the session is unlocked again by then. During
transcribing, delivery finds the session locked and copies instead.
Esc is registered only while recording or transcribing (it is taken from other apps for that time).

**Everything else is ignored.** Any (state, event) pair not in the table, and any event that carries an older
dictationId (a `cancelled` result from the engine after Esc, a late `firstFrame`, a dictate up while
transcribing or delivering), is ignored and logged at debug level. Suspend during delivering does not interrupt it.

**Invariants (fast-check, model-based):** at most one recording at a time; every path back to idle has
discarded the dictation's audio from memory, and has deleted its recovery recording unless the row keeps it; at most one `deliver` and one `copy` per dictation; Esc is registered exactly
when the state is recording or transcribing; a power blocker is held exactly when the state is not idle; a
cut-short dictation delivers the segments before the first failure, in order, and nothing after it; no transcript
text ever reaches the Logger.

### 4.2 Shortcut

- **Default** `Ctrl+Shift+Space` (S1b, D26). (It types a non-breaking space in Word if not consumed, and
  VS Code uses it for parameter hints.) Never default to Alt+Shift (keyboard-layout switch).
- **Valid combos** (for `dictate`, `pasteLast`, `cycleLanguage`): one or more modifiers plus exactly one
  non-modifier key, or a single F13–F24 or Pause key.
  Modifier-only combos are not supported.
- **Key-down** comes from Electron `globalShortcut`, which consumes the combo. Registration failure → `in_use`.
- **Key-up** (Windows, hold mode only): while recording, poll `GetAsyncKeyState` every 30 ms; the combo is up
  when any of its keys is released. Repeated key-downs while held (auto-repeat) are dropped. Fallback if S1b fails:
  uiohook-napi, reporting combo matches only, never key codes.
- **Modes:** *toggle* (default): press to start, press again to stop; a second press within 250 ms is key
  bounce and ignored; Esc cancels. *hold* (not in v2.0, D24): record while the shortcut is held. The tap rule applies in
  hold mode only: a hold shorter than the tap threshold (setting 150–1000 ms, default 300) is discarded with the
  hint. Capture starts as soon as the microphone is open; the start cue (§5.6)
  plays on the first audio frame and tells the user when to speak.
- **Esc during hold:** with Ctrl+Shift held, Esc becomes Ctrl+Shift+Esc (Task Manager), so cancel while holding
  is not offered with that combo; Esc works after release. In toggle mode no keys are held, so Esc always works.
- A failed registration at start-up keeps the app running, shows `hotkey_in_use` and opens Settings › General.
- On resume from sleep the app re-registers all shortcuts.

### 4.3 Recording (`desktop/src/recorder`)

- `getUserMedia({ audio: { deviceId, echoCancellation: false, noiseSuppression: false, autoGainControl: false } })`
  in the hidden recorder window; `AudioContext({ sampleRate: 16000 })` (S1b: honoured, the context runs at
  16000 with a 48 kHz microphone; should it ever not, the worklet resamples to 16 kHz itself);
  an AudioWorklet loaded from `app://` converts to 16-bit PCM.
- The renderer posts PCM frames (16 kHz, mono, 16-bit) about every 100 ms to main, which passes them to the
  transcriber (§4.4.2), which keeps in memory only what it still needs for the current dictation (step 1).
- Between dictations the `AudioContext` and its worklet stay running **without** a microphone stream, so that
  only opening the microphone remains at key-down (S1b measured 0.8 to 3.8 s to the first frame when the context
  is suspended and resumed, and 150 to 460 ms for `getUserMedia` alone). The tracks still stop after every
  dictation (§2.3). S14 gets the microphone start as low as it can and measures the parts separately; it may
  open the microphone natively instead of through `getUserMedia` if that is what it takes (D23).
- Levels: peak dBFS per frame, at most 30 per second, for the overlay waveform and the Microphone page meter.
- Device choice: by stored id, then by stored label, then the system default with notice `mic_fallback`.
- No maximum length (D34); a dictation in which nothing is heard as speech for 3 minutes stops by itself
  (silence stop, §4.1).
- Lost microphone: the recorder emits `lost` when the active track ends, when a `devicechange` event removes the
  active device, or when the active track has delivered exact digital zeros for about 1.5 s (S14b sets the value,
  at most 2 s), whichever comes first (D31). Quiet audio that is not exactly zero never counts as lost.
- Microphone permission: `systemPreferences.getMediaAccessStatus('microphone')`; denied → `mic_denied`,
  Settings › Microphone shows "Open privacy settings" (`ms-settings:privacy-microphone`).

### 4.4 Speech: engines and pipeline

**Goal: the fastest and most accurate transcription this laptop can do.** Engines and models are chosen by
measurement (§4.4.1), not by habit. Both candidate engines are built behind `SpeechEngine`, and the user can
switch between installed models. Engines stay loaded ("warm") from start-up until quit or a model change,
because loading a model costs seconds.

#### 4.4.1 Choosing the default (S1a bake-off)

Candidates, all on the demo laptop:
- **Parakeet TDT 0.6B v3**, int8, via sherpa-onnx-node. Handy's default for machines without a graphics card;
  25 European languages including Dutch; punctuation and capitals built in; its cost grows with the length of
  the audio (no fixed 30 s window).
- **whisper.cpp** `base`, `small` and `large-v3-turbo`, quantised (q5 and q8), CPU and BLAS builds, and for short
  audio with and without a reduced audio context (`-ac`). Whisper always processes a 30 s window, so a 5 s clip
  costs about as much as a 30 s one unless `-ac` is used.
- Optional (S1c): GPU builds on the Intel UHD graphics: whisper.cpp with Vulkan or OpenVINO, ONNX Runtime
  DirectML for Parakeet. Expected gain is small on this GPU; measured, not assumed.

Measure on every fixture (§8.3) with the engine warm: word error rate (WER; English and Dutch weighted equally)
and key-release → text time for the 5 s and 30 s clips, with live segmentation (§4.4.2) on and off.
**Rule:** drop candidates that miss the latency limits (5 s clip: median ≤ 1.5 s, goal ≤ 1.0 s; 30 s clip:
median ≤ 2.0 s); of the rest, pick the lowest WER; if two are within 2 WER points (smaller differences are
noise with this few clips), pick the faster. S1a's table goes to Anthony, who confirms or overrides.
Default engine and model: **Parakeet TDT 0.6B v3 int8** (`parakeet-tdt-0.6b-v3-int8`), 4 threads, live
segmentation on, measured by S1a on 2026-12-12 (`spikes/s1a/REPORT.md`): WER 3.1 (English 1.4, Dutch 4.8),
the lowest among the configurations that meet the limits (large-v3-turbo has 1.5 but takes about 40 s on a 5 s
clip); release → text 0.7–0.8 s on the 5 s clips with live segmentation off, 1.6 s on the 30 s clips and 0.5 s on
the 70 s clip with it on (2.4 s on the 30 s clips with it off). No whisper.cpp configuration met both limits: base on BLAS, quality fast, live on, passes the
5 s limit (1.35 s q8, 1.38 s q5) but not the 30 s limit (2.44 s, 2.54 s), and small and large-v3-turbo miss the 5 s
limit (small 7.1 s or more, turbo about 40 s); apart from turbo the lowest whisper WER was 5.5 (small q8, accurate).
This agrees with D27; Anthony confirms or overrides (D32 proposal). S11 still
adds whisper.cpp as a second engine.

The default model, the VAD model and the default engine's runtime are built into the installer, so the demo
works offline.

#### 4.4.2 Pipeline (`core/src/transcribe`, the same for every engine)

1. **Audio stays in memory** (rule §2.3): the recorder streams 16 kHz mono 16-bit frames to main (§4.3).
   **Memory stays flat however long the dictation** (D34), as long as the engine keeps up (§7): with live
   segmentation, a segment's audio is released once its transcript is final (after any language re-run, step 6),
   and audio the segmenter has moved past without a segment is released too, so only the open segment and the
   queue are held. The pre-checks (step 4) and the raw-level cut use running totals (peak, sum of squares, speech
   ms), not the stored audio. With live segmentation off, the audio waits in memory until release (about 115 MB
   per hour of recording): the cost of that setting.
2. **Voice activity detection** runs on the frames as they arrive: Silero VAD through sherpa-onnx, in the main
   process (D29: the `VadStream` contract is synchronous, so it cannot sit behind a process boundary), shared by both
   engines. Speech regions are padded by 200 ms on each side.
   **The VAD hears a gain-normalised copy** of the frames (D30): a streaming gain that follows the recent speech
   level, so a single click (such as the shortcut's key next to a built-in microphone) does not hold it down. The
   gain is capped at +30 dB and does not lift a quiet room into speech. Why: Silero, as pinned, found no speech
   at a −40 dBFS peak (S1d), and built-in microphones speak at −30 to −45 dBFS (#68). Only the VAD's input is
   normalised: the engine, the pre-checks (step 4) and the raw-level cut (step 3) use the original audio.
3. **Segmentation, always.** Every recording reaches the engine in segments, never in one piece: each time a pause
   of at least 500 ms follows at least 3 s of speech (both kept by S1a; other values were not measured), the speech since the last cut becomes a
   segment. A segment never exceeds 28 s: with no pause by then, cut at the quietest 100 ms of its last 3 s.
   Why: S1d found Parakeet silently dropping a whole sentence from a 47 s recording decoded in one piece
   (WER 0.196), while the same audio in pause-separated segments came out at WER 0.01 (D22).
   **Live segmentation** (setting `speech.liveSegments`, default on: S1a measured Parakeet at 1.6 s after release
   on the 30 s clips with it on and 2.4 s with it off, above the 2.0 s limit; the 1.6 s holds only because that
   recording ends in about 1.3 s of silence, since the last cut is decided 500 ms after the last word: released
   within about 0.9 s of the last word, a single long segment takes about 2.0–2.4 s, so the limit is open for
   Anthony) only decides *when* segments go to the
   engine: on, each is queued as soon as it is cut, and the engine works through the queue one segment at a time
   while recording continues, so at key release only the tail is left and long dictations finish almost as fast
   as short ones; off, the same segments are made at release and then transcribed in order. Both give the same
   segments for the same audio.
   With silence filtering off (`audio.vad` false) there are no pauses to cut at: the recording is cut only by the
   28 s rule, at the quietest 100 ms of each segment's last 3 s, measured on the raw audio level.
4. **Pre-checks:** peak below −50 dBFS for the whole recording, or less than 250 ms of speech → `no_speech`,
   engine not run.
5. **Join:** the filter (§4.5) joins the segment transcripts in order; it is told how long the silence before each
   segment was. Then numbers (§4.6a), the formatter (§4.6) and the word list (§4.6b).
6. **Auto language:** if the engine detects a language other than en or nl, that segment is run again, forced to
   whichever of en/nl scored higher if the engine reports probabilities (whisper-server does: `verbose_json`
   `language_probabilities`, keyed by code such as `nl`, while its `language` field is a full name such as
   `dutch`; S1a), otherwise to
   `speech.autoFallback`. Engines that cannot force a language skip this and report
   what they detected (Parakeet can neither be forced nor reports a language: S1d).
7. **Timeouts:** per segment 30 s + 3 × RTF × segment seconds, with RTF from `app/models/measured.json` (written
   by S1a, never regenerated by `pin:models`; 1.0 if unknown). Abort after 60 s without progress where the engine
   reports progress. If the forecast at release exceeds 5 minutes, show `long_forecast`. Esc aborts the queue
   and the running segment.
8. **No prompts:** previous text is never fed back to the engine (it causes repetition loops).

#### 4.4.3 whisper.cpp (`engines/src/whisper`)

- **Binary.** Windows builds are attached to `bNNNN` prereleases of `ggml-org/whisper.cpp`, not to version tags.
  `app/engine/binary.json` pins tag, asset (BLAS `whisper-blas-bin-x64.zip`: S1a measured small at 7.9 s against
  10.4–15.7 s for the CPU asset on a 5 s clip; b5907 was the latest when measured),
  URL and SHA-256. `npm run pin:engine` downloads the chosen asset once and writes `binary.json` with the computed
  hash; `npm run fetch:engine` downloads it into the dev cache and verifies it; the build fails on a mismatch.
  The whole release folder ships unmodified as `<resources>/whisper/` (it loads its backend DLLs from its own
  folder). The VC++ runtime is present on the demo laptop; the installer handles other machines (S21).
- **Process.** A warm `whisper-server` bound to `127.0.0.1` on a free port: started with the app, restarted on a
  model change, killed on quit. Spawned by absolute path with `shell: false`, `cwd` = the engine folder, every
  `GGML_*` variable removed from the environment, never `detached`. Audio is posted from memory as WAV bytes;
  cancel closes the request. If S1a finds the server unusable (no cancel, writes temporary files, or different
  output), fall back to a warm-less `whisper-cli` per segment with files in the dictation's audio folder (§3.6),
  deleted in a `finally`. S1a: the server is usable (no temporary files; `verbose_json` carries every field; a
  closed request is abandoned at the next 30 s window rather than at once), so it stays. But whisper-cli measured
  faster per 5 s clip even with its model load (base 2.75 s against 3.36 s, small 9.4 s against 15.7 s), so S11
  finds the server's extra cost per request before it relies on the server.
- **Arguments.** Always the language (`en`, `nl` or `auto`). Threads 4, the physical cores (S1a: 6 and 8 were no faster).
  Quality `fast` = `-bs 2 -bo 2` (default), `accurate` = `-bs 5 -bo 5`; S1a times both. `--suppress-nst`.
  Timestamps on (so long audio advances by segment), stripped by the parser. No `-ac` by default: S1a found that it
  does not keep WER within 1 point for base (rose by 3.8 to 54 points on the 5 s clips) and large-v3-turbo (0 to
  16.6). For small it did not raise WER (11.6 to 7.7) and, with live segmentation on, met the 5 s limit
  (0.70–1.70 s), but it was only measured on 5 s clips and small without it fails the 30 s limit; S11 decides
  whether small gets `-ac`. Output format: whisper-server `response_format=verbose_json`, the only output with
  `no_speech_prob`/`avg_logprob` and language probabilities; UTF-8 intact (S1a). whisper-cli's JSON also echoes
  the model path, so it is never logged.
- **Non-ASCII paths** (the model path; audio files in cli mode): whisper reads arguments in the system code page,
  and `%LOCALAPPDATA%` contains the user name, so a non-ASCII model path makes whisper-cli and whisper-server crash
  (exit `0xC0000409`; S1a, tested with a folder named `Zoë ünï`). 8.3 short names are not always present (they are
  off on the demo laptop). Starting from the model's folder avoids the crash, but ggml then loads `ggml-cpu-*.dll`
  from that user-writable folder (shown in #84's review), which breaks rule 6, so it is not used: `cwd` is always
  the engine folder (**Process**). Instead, the Whisper engine's `load()` refuses a model whose absolute path has any
  character outside printable ASCII, without starting whisper.cpp, and returns `path_unsupported`; the log records
  the event code only, never the path. The Models page shows Whisper models as unavailable on such a PC, with the
  same message (`whisper_path_unsupported`) and no Download button (S20). A known limit, listed in `app/README.md`
  (S21); Parakeet is not affected. Improvement: #91 (D33). Non-ASCII audio paths work in whisper-cli as they are.
- **Self-test at start-up:** version plus 1 s of silence; log the CPU variant loaded. Failure → `engine_failed`;
  `path_unsupported` → `whisper_path_unsupported`.

#### 4.4.4 Parakeet and VAD (`engines/src/parakeet`, `engines/src/vad`)

- Parakeet runs in the **speech host**: an Electron `utilityProcess` with sherpa-onnx-node (prebuilt win-x64), so a
  native crash cannot take the app down. PCM frames arrive over a MessagePort; nothing touches the disk.
- The VAD runs in the **main process** (D29), through the same sherpa-onnx-node module. A native crash there would
  take the app down, and sherpa prints the model's full path to stderr when it cannot read a model, so:
  - before sherpa opens the VAD model, main checks the file against its catalogue SHA-256 (§4.9). A missing or
    mismatching file gives `model_invalid`, the self-test fails (`engine_failed`), and sherpa never sees the file;
  - every exception from the VAD (`createStream`, `push`, `flush`) is caught. It is logged as an `error` event, the
    dictation ends with `transcribe_failed`, and the app keeps running;
  - the PM opens a `problem` issue the first time a VAD error, or an unexplained end of the main process, shows up
    in a test or in use. That is the signal to revisit D29: make `VadStream` asynchronous and move the VAD into the
    speech host.
- Parakeet model: TDT 0.6B v3 int8 (encoder, decoder, joiner, tokens). VAD model: Silero (`silero_vad.onnx`).
  Sources on Hugging Face: `csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8` at
  `ed5d745623472f97cfc2e6c2916ee248798fc5a8` and `csukuangfj/vad` (`silero_vad.onnx`) at
  `fba88cd2e921609e7675c3aaf51e0b9b295da4bc`; hashes pinned by `pin:models`.
- Threads 4 (S1a: 6 was about 0.1 s faster on the 5 s clips, 8 slower; 4 leaves the other threads to the app).
  Warm memory 0.83–1.2 GB, growing over the first clips to about 1.2 GB on the longest and not growing further in S1a's samples (a long session was not tested). Parakeet writes punctuation and capitals itself; the formatter still runs (it is idempotent).
  It reports no per-segment no-speech probabilities, so filter rule 1 (§4.5) does not apply to it.
- If the speech host crashes, the dictation fails with `transcribe_failed`, the host restarts and the model reloads.
- Self-test at start-up: load + 1 s of silence through VAD and Parakeet. Failure → `engine_failed`.

### 4.5 Transcript filter (`core/src/text/filter`)

Applied to the engine's segments, in this order. Every rule has its own test table.

1. Drop a segment when `noSpeechProb > 0.6` and `avgLogprob < -1` (skip the rule if either is missing).
2. Remove `[…]` spans and `♪` characters everywhere; remove `(…)` and `*…*` only when they are a whole segment.
3. Drop segments containing (case-insensitive) `amara.org`, `subtitles by`, `ondertiteld door`, `ondertiteling door`.
4. If the remaining text, lower-cased without punctuation, is one of `thank you`, `thanks for watching`,
   `thank you for watching`, `you`, `bedankt`, `bedankt voor het kijken`, `dank je wel`, `dank u wel`,
   and speech (or audio, if speech is unknown) was under 1.5 s → empty.
5. Collapse a group of 1–6 words repeated more than 3 times in a row to one occurrence.
6. Join the segments and trim. Empty → `no_speech`. The join runs before rules 4 and 5.

**The join** (`core/src/text/tidy`, D39). With `text.tidy` off it is a single space between segments. On, it repairs
what the cuts and the speaker leave behind. It only leaves words out; it never adds, changes or reorders one
(property test). When it cannot tell, it changes nothing: a stray capital is a smaller fault than a changed word.
- **Fillers** go: um, uh, uhm, erm, ehm, eh, euh, with the punctuation that belonged to them. Kept: "uh-huh", "eh?",
  "UM", "er" (a Dutch word), "oh", "mm".
- **Repeats** of a function word go ("and and", "I I've"), and a cut-off start of one or two consonants before the word
  it starts ("w weighed"). Words people double on purpose stay ("that that", "very very", "had had").
- **A capital right after a cut** becomes lower case when the text before it did not end a sentence and there is
  evidence that the word is ordinary: the dictation also has it in lower case, it is in the built-in list of common
  English and Dutch words, or it has an ending names rarely have. Kept: "I", acronyms, inner capitals, single letters,
  two capitals in a row, and any word the dictation has with a capital in the middle of a sentence.
- **A full stop goes** after a word that never ends a sentence (the, and, because, de, en), and at a cut also after a
  modal verb before a base verb ("I can. Find") after is/are/was/were behind a noun, and after a
  conjunction with only its subject ("because I", "dus ik"). Not after "to", "of" or "for":
  sentences end on those. Three dots at a cut go too. And a full stop at a cut goes when the next segment starts with a
  small letter: there the engine itself heard that the sentence was not finished.
- **A full stop is added** in one case: inside a segment, a filler with a capital between two words, followed by an
  ordinary word with a capital ("eight PM Uh This is" → "eight PM. This is").
- **Paragraphs** (`text.paragraphs`): a blank line at a cut with at least 2.5 s of silence, after a finished sentence, when
  the paragraph so far has at least 50 words. Never when `paste.method` is `type`: a line break is sent as Enter there.
- Where the engine itself split (whisper.cpp), nothing is repaired: it heard both sides.

### 4.6 Text formatting (`core/src/text/format`, on by default)

- Capitalise the first letter, and after `. ! ?` followed by a space, and after a new line, except after the
  abbreviations `e.g.`, `i.e.`, `etc.`, `vs.`, `bijv.`, `o.a.`, `d.w.z.`, `m.a.w.`.
- Remove spaces before `. , ! ? : ;`; collapse repeated spaces; trim each line.
- Never change anything inside a URL, email address, file name or version number. `example.com`, `e.g.`,
  `v2.1.3`, `jan@example.nl` stay exactly as they are. (v1's test that turns `hello.world` into `Hello. World`
  encodes the bug; the new test asserts the opposite.)
- **Spoken commands** (on): "new line" → line break, "new paragraph" → blank line; Dutch "nieuwe regel",
  "nieuwe alinea". Case-insensitive; the command's own punctuation is removed.
- **Spoken punctuation** (off by default, because it breaks ordinary uses of these words): period, full stop,
  comma, question mark, exclamation mark, colon; Dutch punt, komma, vraagteken, uitroepteken, dubbele punt.
- **Trailing space** (on): add one space at the end unless the text ends with a line break.
- Properties (fast-check): formatting is idempotent; URLs, emails and versions in the input appear unchanged.
- The formatter never sees whether a paste will happen; it is a pure function `format(text, settings.text)`.

#### 4.6a Numbers (`core/src/text/numbers`, `text.numbers`, D39)

Runs before the formatter. Spoken numbers from 13 up become digits, in English and Dutch: 40, 5210, 26th, 26e. Years
("twenty twenty seven" → 2027), times after a preposition ("at sixteen thirty six" → 16:36; 19 and 20 only after "at",
because "by twenty twenty seven" is a year), times with AM or PM ("eight twenty three PM" → 8:23 PM), a time the engine wrote as one number ("at 1630 tomorrow" →
16:30; only after "at" or "om", from 13:00 on, and not when something is counted: "at 1650 euros") and percentages of any size (5%). One to twelve stay words, and so does
anything that can be read in more than one way ("three sixty", "twenty five hundred", "de jaren tachtig").

#### 4.6b Word list (`core/src/text/words`, `text.words`, D39)

Runs last. An ordinary list of words: a word on it (`write`) is corrected in other capitals or spacing ("git hub" →
GitHub), unless it is shorter than three letters or an ordinary word; the page says so. A word that comes out as a
different word also needs what Fluister wrote instead (`heard`, otherwise empty), one entry per wrong spelling; the
page asks for it per word.
**Names that sound alike (D40)** need no `heard`: a word with a capital in the middle of a sentence, where the engine
itself heard a name, becomes the listed word when the two sound the same (groups of vowels count as one sound, easily
confused consonants as one letter: "Flouster" and "Thlauster" are both Fluister), or differ by one consonant in a word of
at least seven sounds whose letters are also close ("Flasser"). Never changed: ordinary words, days and months, a word
that is on the list itself, a word next to another name ("Peter Flasser"), a different vowel at the end ("Isabelle" is not
"Isabella"), a word that sounds like two listed words, and listed words of fewer than five sounds or more than one word.
Whole words only, whatever their capitals, with a space or hyphen between parts; never
inside an address, file name or path. One pass, longest first: a result is never replaced again. At most 200 entries of 64 characters,
no control characters. The list is stored in `settings.json`, which is not encrypted, and is never logged (§2 rule 1).

### 4.7 Delivering text (`platform/src/windows/paste`)

`deliver(text, options)` on Windows:

1. Read the current foreground target and whether the session is locked.
2. Return an error, without touching the clipboard, if: method is `copyOnly`; no expected target (`no_target`);
   the foreground differs from the expected target (`target_changed`); the target is elevated or its elevation
   is unknown while Fluister is not elevated (`target_elevated`); the session is locked or on the secure
   desktop (`session_locked`).
3. Wait until no modifier key is physically down, at most 1 s; still down → `modifiers_held`.
4. **clipboard / shiftInsert:** snapshot the clipboard (text/plain, text/html, text/rtf, image/png,
   text/uri-list, raw `Preferred DropEffect`); skip the snapshot if it exceeds 20 MB (the `delivery` log event then has `restore: skipped_large`).
   Write the text in one atomic write together with the opt-out formats: with `paste.clipboardHistory` on, only
   `CanUploadToCloudClipboard` = DWORD 0; with it off, also `ExcludeClipboardContentFromMonitorProcessing` and
   `CanIncludeInClipboardHistory` = DWORD 0. All of them are written using Electron's raw
   format names `electron application/osclipboard;format="…"` (Electron 44+ async clipboard API, main process only:
   `clipboard.write([new ClipboardItem({ … })])` with the DWORD values as `Blob`; verified by S1b). Remember `GetClipboardSequenceNumber`. Send Ctrl+V (or Shift+Insert) with `SendInput`.
   After `restoreDelayMs`, restore the snapshot in one atomic write that also carries the three opt-out
   formats, **only if** the sequence number is unchanged. Formats that cannot be restored (EMF, CF_BITMAP as
   such, OLE links, a pending cut) are listed in `app/README.md` (S21).
5. **type** (opt-in, S23): `SendInput` with `KEYEVENTF_UNICODE`; never reads the clipboard. The setting warns
   that a line break is sent as Enter.
6. `SendInput` cannot report whether the target accepted the keys. The UI therefore says "Done", never "Pasted".

`copy(text)` writes the text with the same opt-out formats as a delivery, and nothing else. The tray item
"Copy last dictation" uses it. The last dictation is kept in main-process memory until quit, even with history off.

### 4.8 History (`core/src/history`)

- Entry: id, time, text, duration, language, model, outcome (`pasted` | `copied`).
- Limit setting: 100 (default), 500 or 0. Oldest entries drop first. Switching to 0 deletes the file.
- Stored in `<userData>/v2/history.bin`, encrypted with Electron's async `safeStorage` (DPAPI on Windows),
  written atomically. If encryption is unavailable: history stays in memory only and the History page says
  `history_unavailable`.
- UI (S22): search, copy, delete one, clear all (with confirmation).

### 4.9 Models (`core/src/models`)

- Catalogue: Parakeet TDT 0.6B v3 int8 (several files), the six v1 Whisper models (S9 reads the file names from
  `ModelSources.swift`) plus any q8 variant S1a found worth keeping, and the Silero VAD model. Each is pinned to a
  commit on Hugging Face (`/resolve/<commit>/…`); Parakeet and VAD sources as in §4.4.4.
- **Hashes are never typed by an agent.** `npm run pin:models` reads `lfs.oid` from the Hugging Face API for
  the pinned commit (or downloads and hashes files hosted elsewhere) and writes `catalog.json`. A missing or
  malformed hash fails the tests.
- Download: write to `<name>.part`, follow only `https:` redirects, verify SHA-256, then rename. A cancel by the
  person deletes the `.part` file. Hash mismatch → delete and `hash_mismatch`; a full disk → `disk_full`.
  Before a download starts, free space is checked against the file's size (S26).
- **Resume (S26, D38):** a download cut off by a network failure, a quit or a crash keeps its `.part` file and a
  sidecar `<name>.part.json` (URL, size and SHA-256 of the pinned catalogue entry). The next attempt asks for the
  rest with `Http.get(url, { from })`: a 206 answer appends; a 200 answer (the server ignored the range) starts
  over from the first byte; any other status is `http_status`. A changed pin, or a sidecar that does not match the
  catalogue entry, deletes both files and starts over. The whole-file SHA-256 check stays as strict as without
  resume, and a resumed file that fails it is deleted with its sidecar.
- Built-in models (in `<resources>/models/`) show as "Built-in" and cannot be deleted.
- Labels: the default model is "Recommended"; models with measured RTF above 0.5 on the demo laptop say
  "Slow on most laptops"; large models are hidden behind "Show all models".

### 4.10 Settings (`core/src/settings`)

One JSON file `<userData>/v2/settings.json` with a `version` field and a migration per version.
Written atomically. Unreadable → renamed to `settings.corrupt-<time>.json`, defaults used, `settings_corrupt`
shown once. A file from a newer version is never overwritten: the app runs on defaults and logs `settings_loaded` with
`newerVersion: true`. Defaults live in `core/src/settings/defaults.ts`; S1a and S1b may change their TBD defaults there.

| Key | Default | Values |
|---|---|---|
| `shortcut.combo` | Ctrl+Shift+Space (S1b) | KeyCombo (§4.2) |
| `shortcut.mode` | `toggle` | toggle, hold |
| `shortcut.tapThresholdMs` | 300 | 150–1000 (hold mode only) |
| `shortcut.pasteLast`, `shortcut.cycleLanguage` | null | KeyCombo or null (S25) |
| `audio.deviceId`, `audio.deviceLabel` | null | |
| `audio.vad` | true | silence filtering; live segmentation needs it; off, segments are cut only by the 28 s rule (§4.4.2) |
| `speech.language` | `en` | en, nl, auto |
| `speech.autoFallback` | `en` | en, nl |
| `speech.model` | `parakeet-tdt-0.6b-v3-int8` (S1a; D27) | catalogue id |
| `speech.quality` | `fast` | fast, accurate (whisper only) |
| `speech.liveSegments` | true (S1a) | transcribe while speaking (§4.4.2); off still segments, at release |
| `text.format`, `text.spokenCommands`, `text.trailingSpace` | true | |
| `text.spokenPunctuation` | false | |
| `text.tidy`, `text.paragraphs`, `text.numbers` | true | §4.5, §4.6a (D39) |
| `text.words` | [] | up to 200 entries `{ heard, write }` (§4.6b, D39) |
| `paste.method` | `clipboard` | clipboard, shiftInsert, type, copyOnly |
| `paste.restoreDelayMs` | 500 | 100–2000 |
| `paste.clipboardHistory` | true | keep dictations in the local Windows clipboard history (Win+V); never the cloud |
| `history.limit` | 100 | 0, 100, 500 |
| `overlay.position` | `bottomCenter` | bottomCenter, nearPointer, off |
| `sounds` | true | |
| `launchAtLogin` | false | (the Welcome window's checkbox starts ticked) |
| `firstRunDone` | false | |
| `closeHintShown` | false | set after the first `still_running` notification |

### 4.11 App lifecycle

- Start: single-instance lock → empty the audio folder, except a recovery recording younger than 24 hours
  (§4.12) → load settings → engine self-test → register shortcuts → tray → offer a kept recovery recording
  (§4.12) → Welcome window if `firstRunDone` is false.
- Closing a window hides it; the first time, the `still_running` notification shows (remembered in `closeHintShown`).
- Quit (tray): abort any dictation, delete its audio and its recovery recording (one kept from an earlier
  failure stays), unregister shortcuts, kill the engine, flush logs.
- Suspend/lock and resume: §4.1, §4.2. On resume the engine server (if used) is health-checked, and a recovery
  recording that a suspend kept is offered (§4.12).

### 4.12 Recovery recording (`core/src/recovery`, D35)

**So that a failure never costs a dictation**, its audio is also kept on disk, encrypted, until the dictation is
delivered.

- **While recording**, main appends the frames to `recording.bin` in the dictation's audio folder (§3.6), about
  once a second. A random AES-256-GCM key per recording is stored in the file's header, wrapped by `safeStorage`
  (DPAPI, as history, §4.8); each chunk is sealed with its own nonce, so a crash loses at most the last second.
  Never plain PCM, never `.wav`.
- **Deleted at once** when the dictation is delivered (pasted, copied, or `copy_failed`: the text is then in
  history), cancelled (Esc, Quit), or found empty (`no_speech`). A lock is not a cancel (D34): its dictation is
  delivered by copy, and the recording is deleted then.
- **Kept** after an engine error or timeout, after a cut-short dictation (§4.1), and when a suspend ends the
  recording or the transcription. After an error, a timeout or a cut short, `recording_kept` shows after the
  message.
- **Retry:** the tray item "Retry last recording" (§5.3), enabled in idle while a recording is kept, transcribes
  it with the current model and delivers as usual: to the original paste target if it still exists, otherwise
  by copying. Segments whose text is still in memory (from a failed or cut-short dictation in this run) are not
  transcribed again: the recording is segmented again (same audio, same segments, §4.4.2) and only the rest go
  to the engine, so after a cut-short dictation the retry delivers only the missing end. A failed retry keeps
  the recording.
- **After a crash, power loss or reboot**, or after a resume when a suspend kept a recording, the app shows a
  message box (`recovery_offer`; buttons Transcribe, Later, Discard). Transcribe runs the whole recording and
  copies the text (clipboard and history, overlay `copied`); Later keeps it for the tray item; Discard deletes it.
- **Retention:** at most one kept recording (keeping a newer one deletes the older). It is deleted after a
  successful retry or Transcribe, after Discard, and 24 hours after it started (checked at start-up and every
  hour).
- **Never in the way:** without encryption (`safeStorage` unavailable) there is no recovery recording, as with
  history (§4.8). If a write fails (`disk_full`, `io`), the file is deleted and the dictation goes on in memory
  only, with notice `backup_failed` once.
- **Disk use:** about 115 MB per hour of recording, until delivery.
- **What the encryption protects:** other Windows accounts, and a disk read offline. Like history, it does not
  protect against a program running as the same user.

## 5. Interface

### 5.1 Design foundation (S10)

- Fluent UI React v9 and `@fluentui/react-icons` only. Colours, sizes and spacing come from
  `desktop/src/ui/tokens.ts` (lint rejects hex colours anywhere else).
- Font `"Segoe UI Variable", "Segoe UI", system-ui`; sizes 12/14/20/28; spacing 4/8/12/16/24/32;
  radius 4 (controls) and 8 (cards, overlay). One accent colour. Text contrast ≥ 4.5:1, non-text ≥ 3:1.
- Theme follows the system (light, dark, high contrast / forced colours). No Mica or acrylic.
- Brand: an original SVG mark in `assets/brand/`; `npm run make:icons` builds `app.ico` (16–256 px) and the tray
  icons for idle, recording, writing and error, each in light, dark and high contrast. States differ by
  shape, not only colour. Tray tooltip: "Fluister – ready" / "– recording" / "– writing".
- Dev-only gallery page showing every component and state in light, dark and forced colours.

### 5.2 Overlay (S17)

- One hidden window, reused: `frame: false`, `transparent: true`, `focusable: false`, `skipTaskbar: true`,
  `resizable: false`, `type: 'toolbar'`, `setAlwaysOnTop(true, 'screen-saver')`, `setIgnoreMouseEvents(true)`.
  Shown only with `showInactive()`; never `show()` or `focus()`.
- Placed on the display nearest the pointer at dictation start. Bottom centre: 16 DIP above the work area's
  bottom. Near pointer: 20 DIP below the pointer, kept inside the work area. Re-placed on display changes.
- Size 260 × 52 DIP; errors 360 wide, up to 3 lines. 1 px solid border. Root has `role="status"`.
- Every state has text: "Recording 0:12" (m:ss; h:mm:ss from one hour on) + waveform + EN/NL/AUTO badge, "Writing…" (with percent when known),
  "Done", the copied message, errors, hints. Done shows 1.5 s; errors 6 s or until the next dictation.
- Animations ≤ 150 ms, none under reduced motion. Forced colours use system colours (CanvasText, Highlight).
- Out of scope: exclusive full-screen games.

### 5.3 Tray

Left click opens Settings. Menu, in order: status line (disabled), Copy last dictation (disabled when none),
Retry last recording (only while a recovery recording is kept, §4.12), Language ▸ (English / Nederlands / Auto), Model ▸ (installed models), History… (from S22), Settings…,
Open log folder, Quit Fluister.

### 5.4 Settings window (S18)

Framed, 860 × 600 DIP (minimum 640 × 480), one instance. Left navigation; each page has one `h1`, and focus
moves to it on navigation.

| Page | Contents | States to design |
|---|---|---|
| General | shortcut (keycaps + Change), mode, tap threshold (hold only), launch at sign-in, sounds, overlay position | capturing, `hotkey_in_use` inline, `hotkey_invalid` inline |
| Speech | language, auto fallback, quality (whisper only), transcribe while speaking, current model (link to Models) | |
| Microphone | device list, live level meter, silence filtering (VAD) | no microphone, permission denied (button to privacy settings) |
| Text | formatting, spoken commands, spoken punctuation, tidying, paragraphs, numbers, word list (D39), trailing space, keep in clipboard history; paste method and delay from S23 | |
| Models (S20) | catalogue with size, labels, Download / Cancel / Delete / Use | not downloaded, downloading (% + MB + Cancel), verifying, ready, active, failed + Retry, disk full |
| History (S22) | search, list, copy, delete, Clear all | empty ("No dictations yet. Press {shortcut} and speak."), no results, turned off, unavailable |
| About | version + commit, licences, open log folder | |

Destructive actions ("Clear all", "Delete model") ask for confirmation. Status changes use `role="status"`,
errors `role="alert"`. An error that needs a setting opens the matching page.

### 5.5 Welcome window (S19)

Shown on first run: language (English / Nederlands / Auto), the shortcut as keycaps (press to start and stop)
and Change, a practice text box ("Try it here"), "Start Fluister when I sign in" (ticked), Done.
Done sets `firstRunDone`. Dictating into the practice box uses the normal pipeline.

### 5.6 Sounds and notifications

- Four original cues (start, stop, done, error), ≤ 200 ms, generated by `npm run make:sounds`, played from the
  recorder window (S14 provides `playCue(name)`; S16 decides when). The start cue plays on the first audio frame. Setting `sounds` turns them all off.
- When `app.isAccessibilitySupportEnabled()` is true, errors and the copied message are also shown as
  Windows notifications, because screen readers do not hear a background overlay. Focus never moves.

### 5.7 Messages (`core/src/strings/`)

All user-facing text lives in `core/src/strings/`: `messages.ts` (this table; its keys form `MessageCode`) plus one
file per UI area: `overlay.ts` (S17), `tray.ts` (S16), `settings.ts` (S18), `models.ts` (S20), `history.ts` (S22),
`welcome.ts` (S19), `recovery.ts` (S33), merged by `en.ts`. S3 creates every file; each owner fills its own. Lint forbids string
literals in JSX. English only.
Status texts ≤ 40 characters; errors ≤ 120 characters. Tone: plain, calm, says what to do next, no blame.
Core emits codes; desktop renders the text.

| Code | Text |
|---|---|
| `model_missing` | No speech model yet. Opening Models… |
| `mic_denied` | Windows is blocking the microphone. Opening Microphone settings… |
| `mic_unavailable` | No microphone found. Plug one in or pick one in Settings. |
| `mic_not_responding` | The microphone isn't responding. Try again or pick another in Settings. |
| `mic_lost` | The microphone disconnected. Writing what was recorded. |
| `mic_fallback` | Using the default microphone – '{name}' was disconnected. (name cut to 20 characters) |
| `no_speech` | Didn't hear anything. Check the microphone in Settings. |
| `tap_hint` | Hold the shortcut while you speak. |
| `busy` | Still writing the last one… |
| `cancelled` | Cancelled. |
| `long_forecast` | This will take about {minutes} min. |
| `transcribe_timeout` | That took too long. Try again or pick a faster model. |
| `transcribe_failed` | Couldn't write that down. |
| `transcribe_partial` | The last part couldn't be written down. |
| `silence_stop` | Stopped: nothing heard for 3 minutes. |
| `recording_kept` | Recording kept: Retry is in the tray. |
| `backup_failed` | Couldn't keep a backup of this recording. It goes on as normal. |
| `recovery_offer` | Fluister found an unfinished dictation from {time} ({length}). Transcribe it? |
| `engine_failed` | The speech engine didn't start. The log folder has details. |
| `whisper_path_unsupported` | Whisper can't run on this PC: the Windows user folder has letters like é or ü. Use a Parakeet model instead. |
| `done` | Done |
| `copied` | Copied – press Ctrl+V to paste |
| `hotkey_in_use` | {shortcut} is used by another app. Pick another shortcut. |
| `hotkey_invalid` | Use one or more modifier keys plus one other key. |
| `download_failed` | Download failed. Check the connection and try again. |
| `hash_mismatch` | The download was damaged and has been deleted. Try again. |
| `disk_full` | Not enough disk space for this model. |
| `settings_corrupt` | Settings couldn't be read and were reset. The old file was kept. |
| `history_unavailable` | History is off: Windows couldn't protect the file. |
| `still_running` | Fluister is still running. Find it in the system tray. |
| `copy_failed` | The clipboard was busy. Use Copy last dictation in the tray. |

### 5.8 Accessibility

- WCAG 2.2 AA for every window. Everything works by keyboard; visible 2 px focus ring with ≥ 3:1 contrast;
  targets ≥ 24 × 24 px; every control has an accessible name; `lang="en"` on every page.
- Works at 200 % text size and in forced colours without clipped text at the minimum window size.
- Toggle is the default, so nobody has to hold keys; a single F13–F24 or Pause key is also a valid shortcut.

## 6. Logging (`core/src/log`)

JSON lines in `app.getPath('logs')/fluister.log`, rotated at 5 MB, three files kept including the current one.
Every record: `ts`, `level`, `event`, and `dictationId` for dictation events. Fields are allowlisted per event
in the `LogEvent` schema; anything else is dropped.

Events: `app_start` (version, commit, os, arch, packaged, testHook), `engine_selftest` (ok, cpuVariant, ms),
`hotkey_registered` / `hotkey_failed` (id, combo, error), `recording_started` (fallback),
`recording_first_frame` (ms), `recording_stopped` (durationMs, peakDbfs, reason),
`transcription_started` (engine, model, language, quality, liveSegments), `transcription_finished` (ms, rtf, chars,
segmentsDropped, detectedLanguage, languageProbability, speechMs, rmsDbfs, vadGainDb; speechMs = speech the VAD
found, rmsDbfs = RMS level of the whole raw recording, which a key click hardly moves, vadGainDb = the largest gain
applied to the VAD's input; together they tell a quiet microphone from a pipeline fault), `delivery` (method, result, error, restore,
waitModifiersMs; restore = restored, skipped_changed, skipped_large or none), `download_started` / `download_finished` (model, bytes, ms, result), `settings_loaded`
(version, migrated, corrupt, newerVersion), `power` (onBattery, event), `segment_transcribed` (index, audioMs, ms, queueLength), `speech_host_restarted`, `error` (code, name, stack frames).

## 7. Performance targets (demo laptop, plugged in, median / p95 of 10 runs)

| Measure | Target |
|---|---|
| 5 s dictation, default model: key release → Ctrl+V sent | goal ≤ 1.0 s median; limit 1.5 s median, 2.0 s p95 |
| 30 s dictation, default model | ≤ 2.0 s median |
| 60 s dictation with pauses, live segmentation on | ≤ 2.0 s median after release |
| 10 min dictation (a test length, not a limit: D34) | the engine keeps up while speaking; ≤ 3 s after release |
| 60 min dictation, live segmentation on | memory flat: main's heap within 50 MB of a 1 min dictation's; ≤ 3 s after release |
| other models | measured and shown on the Models page; "slow" above 3 s for a 5 s dictation |
| key-down → first audio frame | goal ≤ 200 ms; ≤ 400 ms only if S14 shows that this is the floor (D23) |
| key release → overlay shows "Writing…" | ≤ 100 ms |
| first dictation after app start | ≤ warm time + 2 s |
| idle CPU (5 minutes) | ≤ 0.5 % |
| idle memory, excluding the engine | ≤ 300 MB |

These are goals to beat, not ceilings. S1a reports what each candidate achieves; if a limit is out of reach for
every candidate, S1a proposes new numbers in its spec pull request.

## 8. Testing

### 8.1 Definition of done

`npm run verify` exits 0. It runs, in order: type check, lint, `test:unit`, `test:contract`, `test:e2e`,
`build:dir`, `test:packaged`. `npm run verify:core` runs type check, lint, `test:unit` and `test:contract`
(for cloud sessions). Windows CI runs `verify` on every pull request, plus `test:engine`. macOS CI runs type check and unit tests on
`main` only (until S29). "Done when" in a slice lists commands and named test files; anything only a
person can check goes in that slice's manual check (§8.6).

**npm scripts.** S2 registers all of them in `app/package.json`, each running `app/scripts/<name>.mjs`; a stub
exits 1 with "not built yet (SNN)" until its owner replaces it. `verify`, `verify:core`, `test:*`, `build`,
`build:dir` (S2) · `dist` (S21) · `pin:engine`, `fetch:engine` (S11) · `pin:models`, `fetch:models` (S9) ·
`make:icons` (S10) · `make:sounds` (S16).

### 8.2 Test tiers

| Script | What | Where |
|---|---|---|
| `test:unit` | core logic, parsers, adapters with fakes; < 60 s | everywhere |
| `test:contract` | one shared suite per port, run against the fake and each real implementation | everywhere (real Windows parts: Windows only) |
| `test:engine` | real engines on fixtures: whisper `tiny`/`base`, Parakeet and VAD when cached; models cached by hash | Windows CI and locally |
| `test:e2e` | Playwright `_electron` with fakes via test mode (§3.4); < 10 tests per file, suite < 5 min | Windows CI and locally |
| `test:packaged` | starts the `build:dir` output: smoke, fuses, test-hook gate | Windows CI and locally |
| `test:local` | real shortcut, paste, microphone; opt-in | this laptop only |
| `test:visual` | screenshots of the gallery, Welcome, Settings and overlay against committed baselines (§8.7) | Windows CI only, in the end-to-end stage |

Shared contract suites live in `core/src/contracts/suites/` as functions that take a factory; each package
runs them from its own test file. The local HTTP test server lives in `app/test-support/`.
`test:local` tests first prove the environment works (e.g. a key sent to our own window arrives); if not,
they report `ENVIRONMENT-SKIPPED` and never pass silently. Lint fails on `.only` and on `.skip` outside `test:local`.
No `waitForTimeout`: wait with `expect.poll` on test-hook state or log events. One retry with trace on CI.
Coverage: `core` ≥ 90 % lines / 85 % branches. A pull request that lowers a threshold or edits a fixture's
expected text must say why in its description.

### 8.3 Fixtures

`app/fixtures/audio/manifest.json` lists every clip: file, language, source, licence, expected text, maximum
word error rate. Public clip: `app/fixtures/audio/jfk.wav` (English), copied by S2 from the whisper.cpp
submodule (`vendor/whisper.cpp/samples/`), because worktrees do not check out submodules. Anthony's recordings
stay **outside the repository** (it is public, and worktrees do not share ignored files):
`%USERPROFILE%\Documents\fluister-fixtures\`, overridable with `FLUISTER_PRIVATE_FIXTURES`. The manifest
lists them with `private: true`; tests that need them report `ENVIRONMENT-SKIPPED` when they are absent.

Recordings (any quiet room, normal voice; WAV if Sound Recorder offers it):
`en-5s`, `nl-5s`, `en-30s`, `nl-30s`, `en-70s-pauses` (three pauses of about 3 s), `silence-10s`.
The texts to read are in `app/fixtures/audio/SCRIPTS.md` (S2 writes it from §8.3a).

**§8.3a Scripts.**
- en-5s: "Please send the quarterly report to Maria before Friday, thanks."
- nl-5s: "Ik heb één idee voor het café, en twee ideeën voor de demo."
- en-30s: "This morning I took the half past eight train. It was delayed, so I had a coffee on the platform
  and read my email. After that I walked to the office. It was raining a little, but that didn't matter.
  At ten I had a meeting about the planning for next week."
- en-70s-pauses: the en-30s text; pause 3 s; "The meeting ran long. We agreed to move the launch by one week
  and to test the new version with five customers first."; pause 3 s; "In the afternoon I wrote the summary,
  sent it to the team, and booked a room for Thursday at two."; pause 3 s; "Send me a message if anything changes."
- nl-30s: "Vanochtend heb ik de trein van half negen genomen. Hij was vertraagd, dus ik heb op het perron
  een kop koffie gedronken en mijn e-mail gelezen. Daarna ben ik naar kantoor gelopen. Het regende een beetje,
  maar dat maakte niet uit. Om tien uur had ik een overleg over de planning voor volgende week."

Engine tests compare word error rate against the manifest; most engine-adjacent tests use
`fixtures/fake-whisper.mjs`, which records its arguments and can sleep, print progress, fail or hang.

### 8.4 What must be tested (beyond each slice's own list)

- State machine: every table cell in §4.1 and the invariants.
- Security: the e2e suite checks the `webPreferences` and CSP of every window, blocked navigation and
  `window.open`; a script reads the packaged fuses; the packaged build started with `FLUISTER_TEST=1` logs
  `testHook: false`.
- Hard rules 6–8: the engine path resolver refuses anything outside `<resources>/whisper/` (S11); the history
  file's bytes never contain a planted marker in plain text (S5); lint bans `crashReporter`, proven by a fixture (S2).
- Downloader: a local test server (`127.0.0.1:0`) with routes ok, slow, drop, wrong hash, 404, http redirect,
  no content-length. Progress only increases and ends at 1; the final file appears only after the hash check.
- Delivery: every branch of §4.7 with fake Win32 ports; `type` and `copyOnly` read the clipboard zero times;
  every write carries the opt-out formats §4.7 requires for the `paste.clipboardHistory` value, with both values tested.

### 8.5 Privacy test (e2e, required)

A fake dictation produces a unique marker; another marker sits on the fake clipboard; a third is in an engine
error message. Run it through success, empty, engine error, timeout, cancel, failed paste and corrupt history.
Then search the test root (settings, history, logs including rotated ones, audio, temp), crash dumps,
stdout/stderr and the renderer consoles: no marker may appear in plain text, and no `.wav` may remain.
The fake recording carries a known PCM pattern. After success, empty, cancel and failed paste the audio folder is
empty; after an engine error or timeout it holds only that dictation's `recording.bin`, in which neither the PCM
pattern nor a marker appears; after a retry, a Discard, or 24 hours on the fake clock, it is empty again.
With history off, no history file exists.

### 8.6 Manual checks

Each slice that touches hardware or visuals writes `docs/v2/manual-checks/SNN.md`: at most 8 steps and
10 minutes, run from the pull request's `win-unpacked.zip` artifact, as a table Step | Expected | Log evidence,
using the fixed phrases from §8.3a. Anthony posts the result as a pull request comment.

### 8.7 Visual checks (D37)

`test:visual` compares screenshots with Playwright's `toHaveScreenshot` against baseline images committed in
`app/e2e/visual/`, so a change to how the app looks shows up as a before-and-after diff.
- **What:** the gallery (every shared component and state, §5.1) in light, dark and high contrast; the Welcome
  window; each Settings page; the overlay's states where its test harness can show them.
- **Where:** baselines are made and compared only on the Windows CI runner, because fonts and graphics differ
  between machines. The end-to-end stage runs `test:visual` after `test:e2e`. Locally, `test:e2e` leaves the
  visual checks out and says so in one line; `npm run test:visual` off CI writes the screenshots to
  `test-results/visual-local/` for a look and compares nothing. Selection is by configuration, never `.skip`.
- **Stable pictures:** a fixed window size, scale factor 1, animations and the text caret off, data from the fakes
  and the fake clock; anything that still changes between runs (a version, a date, a device name) is masked. One
  small tolerance, set in one place, lets anti-aliasing through and still catches a 1-pixel border or a changed
  colour token.
- **When a screenshot differs or is missing,** the stage fails, and its `test-reports-e2e` artifact holds the
  actual, expected and diff images. An intentional UI change updates its baselines in the same pull request:
  download that artifact, run `npm run visual:accept -- <folder>`, and commit the new images in a commit of
  their own. The pull request summary names each changed screen and why; a reviewer sends back a baseline change
  that the summary does not explain. Any slice may update the baselines of the screens its change alters, though
  `app/e2e/visual/` is S34's: the images only, never the visual tests, masks or tolerance.
- If an update of the CI runner image shifts every screenshot, one pull request updates all baselines and says so.

## 9. Engineering rules

- `npm ci` with the committed lockfile. Install scripts are allowed only for packages on a short list in
  `app/package.json` (at least `electron`); use npm's script allowlist if the installed npm has one.
- A new dependency needs a line in the pull request's plan: purpose, licence, last release, install scripts.
- Never commit binaries, models, audio (except public fixtures), secrets or `.claude/worktrees/`. The screenshot
  baselines in `app/e2e/visual/` (§8.7) are the one exception for images; they stay under 5 MB in total.
- CI caches npm, the pinned engine and the `tiny`/`base` models by hash.
- `build:dir` (electron-builder `--dir`) is the must-have demo build; the NSIS installer (S21) is the nice-to-have.
  `asarUnpack: ["**/*.node", "**/*.dll"]`; engine and built-in models copied by an electron-builder `afterPack` hook
  (`app/scripts/package-smoke.mjs`), because the dev cache path and the pinned engine are only known at build time: the
  engine is unpacked fresh from the cached zip after its pinned size and SHA-256 are checked again, the models are checked
  against `models/catalog.json`, and the build fails on any mismatch or missing file.
- The Fluister icon (`assets/brand/app.ico`, §5) is the icon of `Fluister.exe` (`win.icon`) and of the installer and
  uninstaller (NSIS `installerIcon`, `uninstallerIcon`), so the Start menu, the taskbar, Startup apps and Installed
  apps show it; the exe's version info names Fluister. Electron's default icon never ships. In a dev run the window
  shows `electron.exe`'s icon and name; that is expected.
- Windows 11 Smart App Control may block unsigned executables. On the demo laptop it reads as **off**
  (registry value `VerifiedAndReputablePolicyState` = 0 on 2026-12-08, which should mean off; S1b confirms in Windows Security). Build the demo installer on the demo laptop.
- Licences: whisper.cpp (MIT), Whisper weights (MIT), Silero VAD (MIT, verified D36), Parakeet (CC-BY-4.0, needs
  attribution), Electron/Chromium notices. S21 generates the About › Licences list.

## 10. macOS profile (S29, later)

Not built before the demo, but nothing in Windows code may make it harder.
Apple Developer ID signing and notarisation (hardened runtime); entitlement `com.apple.security.device.audio-input`;
`NSMicrophoneUsageDescription`; whisper built from source per architecture with Metal, signed via `mac.sign.binaries`;
universal build; `app.dock.hide()`; overlay `type: 'panel'` to float over full-screen apps; permissions
microphone, accessibility (paste) and input monitoring (key-up). Default shortcut TBD(S29): Control+Space switches
input source on macOS, and macOS 15 rejects Option-only shortcuts.

## 11. Open items

| Item | Owner |
|---|---|
| Default engine and model, live segmentation defaults, whisper server vs cli, threads, asset, `-ac`, output format, non-ASCII paths, language probabilities, timings | S1a |
| Parakeet and VAD model sources, sherpa-onnx runner, whether Parakeet can force a language | S1d |
| GPU builds (optional) | S1c |
| Default shortcut, Esc behaviour, clipboard raw formats, 16 kHz AudioContext, worklet from `app://`, Smart App Control (UNVERIFIED claims in §3.4, §4.3, §4.7) | S1b |
| ~~Licences marked UNVERIFIED (§9)~~ resolved by S21, D36 | S21 |
| Catalogue commit and hashes | S9 |
| VC++ runtime for other machines: v2.0 checks and shows a message with the link (D36); app-local DLLs later | later |
| macOS default shortcut | S29 |
