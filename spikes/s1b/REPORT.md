# S1b: Desktop spike, report

Two runs on the demo laptop (Windows 11 Pro 26H2, build 26300, i7-10510U), both with the packaged spike:

- **Builder run**, 2026-12-08, from a background agent session: everything that needs no person (`npm run auto`).
- **Anthony's run**, 2026-12-10, in a PowerShell window he opened himself: CHECKLIST.md (results posted on PR #40).

SPEC commit read: `abc3ca2`. Spike: Electron **45.6.0** (see §1), electron-builder 26.18.0 `--dir`, koffi 3.4.1,
SPEC §3.7 fuses on, all windows sandboxed, SPEC §3.7 CSP on every page, renderers served from `app://spike/`.

**Raw data** (all in `raw/`; logs hold only booleans, counts, timings and fixed names):

| File | What |
|---|---|
| `s1b-auto-2026-12-08T17-17-23-591Z.jsonl` | builder, packaged run A (`npm run auto`) |
| `s1b-auto-2026-12-08T17-21-25-167Z.jsonl` | builder, packaged run B |
| `s1b-auto-2026-12-08T17-21-56-028Z.jsonl` | builder, packaged run C (another window took the foreground after 2 pastes) |
| `s1b-holder-*.jsonl` | the helper instance that holds the combos for the `in_use` test |
| `playwright-attach.jsonl`, `s1b-attach-*.jsonl` | Playwright `_electron.launch` against packaged and dev builds |
| `electron-version-check.txt` | renderer start per Electron version in the agent session (`scripts/mini/main.js`) |
| `s1b-auto-2026-12-10T10-46-25-268Z.jsonl` | Anthony, CHECKLIST 0b (`npm run auto` from his own terminal; another window took the foreground after 2 pastes, so 22 probes were skipped (21 pastes and the typing probe) and the unicode result is not exact) |
| `s1b-manual-2026-12-10T10-50-21-709Z.jsonl` | Anthony, CHECKLIST steps 1–13 (manual mode, 514 lines) |

**Status legend:** ✅ verified on this laptop · ❌ failed · ⚠️ finding that changes a later slice ·
👁 seen by Anthony and recorded in his PR #40 comment, **not in the logs** (a row can have both: logged part and seen part).
**A/B/C** = builder runs; **M** = Anthony's manual log; "step n" = CHECKLIST step.

How Anthony's run departed from the checklist (from his PR comment): Word is not installed, so Google Docs in Firefox
stood in for Word and Firefox for Chrome; the laptop's F-keys are system keys (F12 sleeps the laptop), so the probes ran
from the test window's buttons; `Control+Alt+F8` and `Control+Alt+F11` did not register (`probe.register ok:false`,
held by another program); **Handy** (another dictation app) was running with the same Ctrl+Shift+Space shortcut
until he stopped it; `npm.cmd`/`npx.cmd` instead of `npm` (PowerShell execution policy, not changed).

## 1. ⚠️ Electron 45.6.1 renderers crash in background agent sessions; 45.6.0 works everywhere

In the builder's background session, every renderer of Electron 45.6.1 died at start with `0x80000003` (a Chromium
CHECK; Windows Error Reporting showed the same fault offset `0x6cedc02` each time: observed, not recorded), even for a
one-window app with a `data:` URL. 44.12.1, 45.0.0, 45.5.0 and 45.6.0 loaded the same app normally. A fresh `--force`
download of 45.6.1 had the same hash and crashed the same way; `--jitless` and `--disable-gpu` did not help; the
session was not in a job object (`scripts/diag-job.mjs`; observed, not recorded). Evidence:
`raw/electron-version-check.txt`.

**In Anthony's interactive session 45.6.1 loads** (CHECKLIST 0a: `MINI loaded sandbox=true`, from his PR comment).
So the crash depends on how background agents are started (their process tree starts at `WmiPrvSE.exe`: observed,
not recorded), not on the laptop alone.
**Recommendation for S2:** pin `electron` to **45.6.0** exactly. Users would be fine with 45.6.1, but the agents that
build and test this app locally run in exactly the context where it crashes. SPEC §3.1 allows this ("45.x, exact
version pinned").

## 2. Results per probe

| Probe | Result | Evidence | |
|---|---|---|---|
| `globalShortcut` registers Ctrl+Shift+Space, Ctrl+Alt+Space, Ctrl+Shift+F12 | `true` for all three in A/B/C and in Anthony's 0b. Ctrl+Shift+F12 is unusable on this laptop: F12 is its sleep key (step 1). | `auto.shortcut_register` | ✅ |
| `in_use` when another app holds the combo | a second process holding the combos (`holder.registered` all `true`) makes `register` return **`false`** for all three; after it exits, `true` again | `auto.in_use`, `auto.after_holder_exit` | ✅ |
| ⚠️ Another app reacting to the same combo | Handy, set to Ctrl+Shift+Space, fired alongside the spike although `RegisterHotKey` consumed the combo (it reads keys through a low-level keyboard hook) (step 1) | PR #40 comment | 👁 |
| Combo consumed | own window: textarea empty after Ctrl+Shift+Space + 5 repeats (A/B/C). Google Docs: nothing appears for Ctrl+Shift+Space and Ctrl+Alt+Space (step 1). Word itself: not available. | `auto.keys.padLength: 0`; M `shortcut.down`; nothing in Docs: PR #40 comment | ✅ own window · 👁 Docs |
| Key-down latency | shortcut callback 26 / 52 / 25 ms after the injected key-down (A/B/C); 98 ms in Anthony's 0b | `auto.keys.shortcutFiredMs` | ✅ |
| Auto-repeat | `globalShortcut` **fires again for every repeated key-down**: 5 of 5 in A/B/C; 102 and 55 repeats in 3.7 s and 2.2 s holds (step 2). Repeats must be dropped (SPEC §4.2 says so). | `shortcut.repeat`, `repeatsWhileHeld` | ✅ |
| Key-up polling (`GetAsyncKeyState`, 30 ms) | physical keys: release order seen as it happened (`released: ["CONTROL"]` after 3688 ms, `["SPACE"]` after 2241 ms; step 2). With Ctrl released first, the still-held Space typed spaces into the app (step 2). Toggle taps: `released: ["SPACE"]` after 100–342 ms. | M `keyup.detected`; spaces in the app: PR #40 comment | ✅ · 👁 typed spaces · hold mode only |
| ⚠️ Key-up with an elevated window in front | `GetAsyncKeyState` reports **no keys down** while an elevated window is in front (`keysDown: []`), so "released" fires 30–39 ms after key-down. Toggle works (the shortcut itself arrives, `fgElevated: true`); hold mode would stop at once. | M `shortcut.down`, `keyup.detected` (step 3) | ✅ |
| Esc while holding Ctrl+Shift | `Control+Shift+Escape` **cannot be registered** (`false`); Windows keeps it. `Escape` and `Control+Alt+Escape` register. | `auto.extra_register` | ✅ |
| Esc in toggle mode | from Google Docs: `esc.pressed`, then `rec.cancelled` (step 4). On a first try with the elevated Notepad / Task Manager in front, Esc did not reach the spike at all (cause unknown). | M `esc.pressed`, `rec.cancelled`; which window was in front: PR #40 comment | ✅ · 👁 ⚠️ elevated front window |
| SendInput Ctrl+V ×20, full SPEC §4.7 cycle | own textarea **20/20 exact** in A and B (in C another window came to the front after 2 pastes and the foreground check skipped the other 18; the same happened in 0b). Notepad, Firefox address bar, Google Docs, Windows Terminal: **20/20** each; the user's clipboard was back afterwards (step 5). | `auto.paste_result`; M 124 non-elevated `paste`, all `restored: written`; arrival in other apps and the clipboard being back: PR #40 comment | ✅ own window and sends · 👁 arrival |
| ⚠️ Paste into an elevated window | elevated Notepad: nothing arrives, yet every `SendInput` returns `sent: 4`, `sendErr: 0` (20 pastes). The failure is silent, so the `target_elevated` check before pasting is the only protection. | M 20 `paste` with `fgElevated: true`; nothing arriving: PR #40 comment | ✅ sends · 👁 nothing arrives |
| Ctrl+V while Shift is held | Chromium textarea: text arrives (A/B). Other apps: not tried (hold mode only; step 6). | `auto.paste_variant shiftHeld` | ✅ own window |
| Shift+Insert | ⚠️ arrives **only** when Insert is sent with `KEYEVENTF_EXTENDEDKEY`; without it Windows treats it as numpad 0 (A/B). With the flag it pastes in Notepad, Google Docs and Firefox (step 6). | `auto.paste_variant shiftInsert` / `shiftInsertNoExt`; other apps: PR #40 comment | ✅ own window · 👁 other apps |
| `KEYEVENTF_UNICODE` "één ideeën café" | exact in the own window (A/B), Notepad, Google Docs, Firefox. ❌ **Windows Terminal: nothing appears**, although `SendInput` reports `sent: 30` and the Terminal is not elevated (step 7). | `auto.unicode_result`; M `type.unicode` ×4; what appeared in other apps: PR #40 comment | ✅ own window · 👁 other apps · 👁 ❌ Terminal |
| Clipboard API in Electron 45 | the old sync calls (`readHTML`, `readRTF`, `readImage`, `writeBuffer`, `readBuffer`, `availableFormats`) **no longer exist**; the API is async: `read`, `write`, `has`, `readText`, `writeText`, `clear` with `ClipboardItem` | `env.legacyClipboardApi: []` | ✅ |
| Atomic write with the three opt-out formats via `electron application/osclipboard;format="…"` | one `clipboard.write([new ClipboardItem({'text/plain': text, <3 raw formats>: Blob(DWORD 0)})])` puts all of them on the clipboard together; each reads back as 4 bytes, value 0. Win+V history showed **no** S1b item after the opt-out write and 20 pastes (step 9). **Anthony's decision** (PR #40 comment, with his personal sign-off): local Win+V history is allowed, as a setting that defaults to on; `CanUploadToCloudClipboard` stays 0. This changes SPEC §2 and is for the PM; nothing is changed here. | `clipboard.roundtrip.optOut`; M `clipboard.optout_write`; Win+V history: PR #40 comment | ✅ formats · 👁 history |
| Snapshot/restore, content seeded by the spike (text, HTML, RTF, PNG, file list) | **identical bytes** for every watched raw format, nothing missing (A/B/C). A file list reads back as `text/uri-list` + raw `Preferred DropEffect`; writing those back recreates `CF_HDROP`. | `clipboard.roundtrip` | ✅ |
| ⚠️ Snapshot/restore, real content (step 8) | every case **pastes correctly afterwards** (copied text into Docs, a Firefox image into Docs, two copied files, a cut file which then **moved**), but the bytes are not always identical: `HTML Format` changed (the second text copy; the image; it was unchanged for the first text copy, which came from a Chromium-based source), `PNG`, `CF_DIB`, `CF_DIBV5` changed (image); missing after restore: `application/x-moz-nativeimage` (image), `FileContents`, `FileNameW` (files). Unchanged: `CF_UNICODETEXT`, `CF_HDROP`, `Preferred DropEffect`, `Shell IDList Array`. Likely cause (not verified): Electron rewrites the HTML header and re-encodes images, and only reads formats it can name. **For the PM:** SPEC §4.7 lists "a pending cut" among the formats that cannot be restored, but in step 8(d) the cut file still moved after the restore (👁). SPEC is not changed here. | M `clipboard.roundtrip` ×5; what pasted afterwards: PR #40 comment | 👁 pastes · ⚠️ bytes |
| Snapshot and write time | empty clipboard (A/B/C): snapshot 1–6 ms (12 once), write 1–6 ms. Real content (M, 144 pastes): snapshot 4–151 ms (median 26), write 1–10 ms | `paste.snapshotMs`, `writeMs` | ✅ |
| `GetClipboardSequenceNumber` | changes on every write; unchanged after a paste, so restore runs | `seqChangedByWrite: true`, `seqChangedAfterPaste: false` | ✅ |
| Foreground window and elevation via koffi | `GetForegroundWindow` + `OpenProcess(QUERY_LIMITED)` + `OpenProcessToken` + `TokenElevation` report `true` for the elevated Notepad and `false` otherwise; the spike itself is not elevated | `paste.fgElevated`, `env.selfElevated: false` | ✅ |
| ⚠️ Session lock detection | `powerMonitor` events all fire: per cycle `lock-screen` and `unlock-screen` **twice**, `suspend` and `resume` **once** (step 10; all 3 cycles were sleep/wake). The input desktop cannot be opened at the moment of locking (`err: 5`), but reads `Default` again 2 s later while still locked: use the `powerMonitor` events, not the desktop name, as the lock signal. The shortcut re-registered on `resume`. | M `lock-screen`, `suspend`, `resume`, `unlock-screen` (each event is logged twice, at once and 2 s later) | ✅ |
| `AudioContext({ sampleRate: 16000 })` | **honoured**: context reports 16000 while the microphone track runs at 48000 Hz, 2 channels | `rec.context.actual: 16000`, `rec.started` | ✅ |
| AudioWorklet from `app://` under the SPEC CSP | loads (`script-src 'self'` covers it), 11–48 ms | `rec.worklet.ok: true` | ✅ |
| Frames to main every 100 ms | 1600 Int16 samples per frame; gap median 93–110 ms, max ≤ 111 ms (A/B/C). With speech (step 11): 15 980–16 306 samples/s, except one recording at 10 797/s, made while Handy was transcribing (👁). | `rec.summary`; Handy: PR #40 comment | ✅ |
| Tracks stopped after stop | all tracks `ended` 3–39 ms after main sent the stop (A/B/C and M) | `rec.stopped` | ✅ |
| Start → first frame | ❌ far over the 200 ms target; see §3 | `rec.first_sample`, `rec.first_frame` | ❌ |
| koffi from `app.asar.unpacked` | loads in the packaged app; the `.node` comes from `@koromix/koffi-win32-x64` (an optional dependency), unpacked by `asarUnpack: ["**/*.node"]` | `koffi.loaded`, `env.koffiInAsar`, `koffiNativeUnpacked` | ✅ |
| Playwright `_electron` against the packaged build | **cannot attach**: `launch` times out after 20 s (inspect fuse off). Against the dev build it attaches in 2 s and `app.isPackaged` is `false`. | `playwright-attach.jsonl` | ✅ |
| Smart App Control and the unsigned exe | registry `VerifiedAndReputablePolicyState` = 0 in every run; the unsigned packaged exe ran every time. What Windows Security shows (step 13) was not reported. | `env.smartAppControlState: 0`, `unsignedExeRan: true` | ✅ |
| Sticky Keys | on, with Ctrl, Shift, Space pressed one at a time: the shortcut fires and recording starts and stops (`keysDown: ["SPACE"]`, `sticky: true`; step 12) | M `shortcut.down`, `keyup.detected` | ✅ |

## 3. ❌ Start → first audio frame (packaged; ms)

Measured from main's start command (in the app: the shortcut callback). The AudioContext and worklet are created at
start-up. The spike **suspends the AudioContext after every recording** and resumes it at the next start
(`src/renderer/recorder.js`). The "resume + graph" column covers `ctx.resume()` and building the source and worklet
nodes together; the two were not timed separately.

| | getUserMedia | resume + graph (`totalMs − getUserMediaMs`) | first sample in the worklet | first 100 ms frame in main |
|---|---|---|---|---|
| builder, first recording (A, B, C) | 376, 490, 443 | 3, 14, 1 | 389, 510, 445 | 482, 600, 537 |
| builder, later recordings (A, A, B, B, C, C) | 156, 164, 116, 268, 142, 226 | 97, 67, 53, 164, 80, 110 | 260, 237, 178, 434, 227, 346 | 339, 328, 259, 524, 307, 436 |
| Anthony, first recording (M) | 344 | 1 | 348 | 490 |
| Anthony, later recordings (M, 10) | 147–456, median 250 | **696–3334** | 848–3794 | **925–3863**, median 1597 |

- `getUserMedia` itself costs 116–490 ms on this laptop. That alone puts the SPEC §7 target (≤ 200 ms) out of reach
  while the microphone may only be open during recording (rule §2.3).
- Resume + graph, by the microphone track's format:
  - 48 kHz, 2 channels: 178–196 ms in Anthony's `npm run auto` (CHECKLIST 0b) and 696–769 ms in his manual run
    (M, the 3 later recordings before the first sleep).
  - 16 kHz, 1 channel (M, the 7 later recordings after the first sleep): 1132–3334 ms, also when only 2–8 s had passed
    since the previous recording.

  The track format changed after the first sleep, and the slow starts are on the new format. The cause of the delay is
  **not isolated**. In the builder's runs (48 kHz, 2 channels, about 1 s between recordings) it took ≤ 164 ms, and a
  first recording, whose context had not been suspended, took 1 ms (M; 490 ms to first frame).
- Audio from key-down until the first sample is **not captured**: speech in that gap is missing from the recording
  (one recording in step 11 kept 2.4 s of 6.3 s; it was the slowest start, 3863 ms).
- Anthony's decision on this (PR #40 comment, with his personal sign-off; for the PM to turn into a spec PR, not
  changed here): the microphone must not stay open; keep the audio engine (AudioContext + worklet) running without the
  microphone, so only the microphone open remains, and make that as fast as possible (for example a native capture
  path instead of `getUserMedia`). About 400 ms is acceptable only as a fallback, if that turns out to be the floor.

## 4. Recommended default shortcut

**Ctrl+Shift+Space** stays the default.

- It registers, `in_use` is detected when another process holds it, it is consumed (nothing reached the spike's own
  field, nor Google Docs 👁), the callback fires in 25–98 ms, and it works with Sticky Keys on.
- Its one weakness, Ctrl+Shift+Esc belonging to Windows, only matters in hold mode; Anthony wants toggle only
  (PR #40 comment), and there Esc cancels (step 4).
- **Ctrl+Alt+Space** is the alternative to suggest when the default is in use: it registers and is consumed (step 1).
  Against it: Ctrl+Alt is AltGr on many European layouts.
- **Ctrl+Shift+F12** is out: F12 is the sleep key on this laptop (Anthony: "Get rid of it").
- Word itself was not available; Google Docs showed no stray character (👁). The Word check from SPEC §4.2 remains
  open for a machine with Word.

## 5. What later slices should take from this

- **S2:** pin Electron 45.6.0 (§1). npm 11 blocks install scripts until approved in `allowScripts` in package.json;
  koffi's own `install` script produced nothing here (its binary comes from `@koromix/koffi-win32-x64`), and
  Electron 45 fetches its binary with `npx install-electron`, not a postinstall. electron-builder pulls in
  `electron-winstaller`, whose install script can be denied for `--dir` builds. On this laptop PowerShell blocks
  `npm.ps1`; instructions for Anthony should say `npm.cmd`.
- **S12:** drop `globalShortcut` repeats; re-register on `resume` (works); other apps with a low-level hook can still
  react to the same combo (consider a hint); with an elevated window in front `GetAsyncKeyState` sees no keys, so any
  key-up logic must not run there; Esc did not arrive once with elevated windows in front (unexplained);
  `Control+Shift+Escape` cannot be registered; offer no F12 combos.
- **S13:** use the async `clipboard.read()` / `clipboard.write([ClipboardItem])` API; DWORD 0 as a `Blob` works for
  the opt-out formats; Anthony has decided on a setting for local Win+V history (default on;
  `CanUploadToCloudClipboard` = 0 always), which needs the PM's spec change first; real content restores so that it pastes, but not byte for byte, and some formats
  (`FileContents`, `FileNameW`, Firefox's native image) are lost (list them in `app/README.md`, S21); paste into an
  elevated window fails silently; send Insert with `KEYEVENTF_EXTENDEDKEY`; the `INPUT` struct is 40 bytes on x64;
  use `powerMonitor` lock events (`lock-screen` and `unlock-screen` fire twice) rather than the input desktop name.
- **S14:** do not suspend the AudioContext between dictations (the cheap fix, not yet measured); time
  `getUserMedia`, `resume()`, graph start and first frame separately, with both a 48 kHz stereo and a 16 kHz mono input
  track (§3); post the first frame early; do not resample in the worklet (Chromium delivers 16 kHz).
- **S16:** the packaged-build test must use the log (Playwright cannot attach), as SPEC §3.4 says.
- **S23 (type mode):** `KEYEVENTF_UNICODE` did not reach Windows Terminal; find out why before offering type mode there.

## 6. Not verified

- Word itself (not installed); Chrome itself (Firefox stood in).
- Ctrl+V with Shift held in other apps than the spike's own window (skipped as hold-mode only).
- Paint as a paste target for the image (Google Docs was used).
- Win+L lock without sleep (every lock cycle in step 10 was a sleep/wake).
- The Smart App Control state shown in Windows Security (SPEC §9 says S1b confirms it there); only the registry value was
  read.
- Why `KEYEVENTF_UNICODE` does not reach Windows Terminal, and why Esc once did not arrive with elevated windows in front.
- The changed-sequence branch of the paste cycle (`skipped_changed`) was never exercised.
- The "observed, not recorded" items in §1. Battery power (all runs plugged in).
