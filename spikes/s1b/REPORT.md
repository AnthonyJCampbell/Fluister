# S1b: Desktop spike, report

Builder run: 2026-12-08, demo laptop (Windows 11 Pro 26H2, build 26300, i7-10510U), from a background agent session.
SPEC commit read: `abc3ca2`. Spike: Electron **45.6.0** (see §1), electron-builder 26.18.0 `--dir`, koffi 3.4.1,
SPEC §3.7 fuses on, all windows sandboxed, SPEC §3.7 CSP on every page, renderers served from `app://spike/`.

**Raw data** (all in `raw/`; logs hold only booleans, counts, timings and fixed names):

| File | What |
|---|---|
| `s1b-auto-2026-12-08T17-17-23-591Z.jsonl` | packaged run A (`npm run auto`) |
| `s1b-auto-2026-12-08T17-21-25-167Z.jsonl` | packaged run B |
| `s1b-auto-2026-12-08T17-21-56-028Z.jsonl` | packaged run C (another window took the foreground after 2 pastes) |
| `s1b-holder-*.jsonl` | the helper instance that holds the combos for the `in_use` test |
| `playwright-attach.jsonl`, `s1b-attach-*.jsonl` | Playwright `_electron.launch` against packaged and dev builds |
| `electron-version-check.txt` | renderer start per Electron version (`scripts/mini/main.js`) |

**Status legend:** ✅ verified by the builder on this laptop · ⏳ needs Anthony's CHECKLIST.md step · ⚠️ finding that
changes a later slice.

Synthetic input caveat: the builder's key probes use `SendInput`, which also updates `GetAsyncKeyState` and triggers
`RegisterHotKey`. That proves the code paths, not a physical keyboard; CHECKLIST steps 1–4 and 12 cover real keys.

## 1. ⚠️ Electron 45.6.1 renderers crash on this laptop; 45.6.0 works

Every renderer of Electron 45.6.1 (the current `latest`) dies at start with `0x80000003` (a Chromium CHECK; Windows
Error Reporting shows the same fault offset `0x6cedc02` each time: observed, not recorded), even for a one-window app with a `data:` URL.
44.12.1, 45.0.0, 45.5.0 and 45.6.0 load the same app normally. A fresh `--force` download of 45.6.1 has the same
hash and crashes the same way; `--jitless` and `--disable-gpu` do not help; the session is not in a job object
(`scripts/diag-job.mjs`; observed, not recorded). Evidence for the version results: `raw/electron-version-check.txt`.

Not yet known: whether this happens in an interactive session too (CHECKLIST 0a), or is specific to how background
agents are started (their process tree starts at `WmiPrvSE.exe`: observed, not recorded).
**Recommendation for S2:** pin `electron` to **45.6.0** exactly and do not take 45.6.1 until a later patch is shown to
start here. SPEC §3.1 allows this ("45.x, exact version pinned").

## 2. Results per probe

| Probe | Result | Evidence | |
|---|---|---|---|
| `globalShortcut` registers Ctrl+Shift+Space, Ctrl+Alt+Space, Ctrl+Shift+F12 | `true` for all three, A/B/C | `auto.shortcut_register` | ✅ |
| `in_use` when another app holds the combo | a second process holding the combos (`holder.registered` all `true`) makes `register` return **`false`** for all three; after it exits, `true` again | `auto.in_use`, `auto.after_holder_exit` | ✅ |
| Combo consumed | after Ctrl+Shift+Space + 5 repeats + release, the focused textarea in our window is empty (no space, no U+00A0) | `auto.keys.padLength: 0` A/B/C | ✅ (own window) · ⏳ Word: step 1 |
| Key-down latency | shortcut callback 26 / 52 / 25 ms after the injected key-down | `auto.keys.shortcutFiredMs` | ✅ |
| Auto-repeat | `globalShortcut` **fires again for every repeated key-down** (5 of 5 in A/B/C); repeats must be dropped (SPEC §4.2 already says so) | `shortcut.repeat`, `repeatsWhileHeld: 5` | ✅ |
| Key-up polling (`GetAsyncKeyState`, 30 ms) | Ctrl released before Space is detected, `released: ["CONTROL"]`, 8 / 21 / 4 ms after the release | `auto.keys.keyupDetected` | ✅ · ⏳ physical keys: step 2 |
| Key-up with an elevated window focused | not run (needs UAC) | — | ⏳ step 3 |
| Esc while holding Ctrl+Shift | `Control+Shift+Escape` **cannot be registered** (`false`); it belongs to Windows (Task Manager). `Escape` and `Control+Alt+Escape` register. | `auto.extra_register` | ✅ registration · ⏳ behaviour: step 4 |
| SendInput Ctrl+V ×20, full SPEC §4.7 cycle (snapshot, opt-out write, sequence number, paste, restore if unchanged) | own Chromium textarea: **20/20 exact** in A and B. In C another (non-elevated) window came to the front after 2 pastes; the foreground check skipped the other 18 instead of pasting into it. The restore at the end of each paste cycle ran with an empty snapshot (`cleared`). | `auto.paste_result`, `paste` | ✅ · ⏳ Notepad, Chrome, Word, Terminal, elevated Notepad: step 5 |
| Ctrl+V while Shift is held | Chromium textarea: text arrives (Ctrl+Shift+V = paste as plain text) | `auto.paste_variant shiftHeld` A/B | ✅ · ⏳ other apps: step 6 |
| Shift+Insert | ⚠️ arrives **only** when Insert is sent with `KEYEVENTF_EXTENDEDKEY`; without it Windows treats it as numpad 0 and nothing is pasted | `auto.paste_variant shiftInsert` / `shiftInsertNoExt` A/B | ✅ |
| `KEYEVENTF_UNICODE` "één ideeën café" | exact, 30 events (15 chars × down/up) | `auto.unicode_result.exact: true` A/B | ✅ · ⏳ other apps: step 7 |
| Clipboard API in Electron 45 | the old sync calls (`readHTML`, `readRTF`, `readImage`, `writeBuffer`, `readBuffer`, `availableFormats`) **no longer exist**; the API is async: `read`, `write`, `has`, `readText`, `writeText`, `clear` with `ClipboardItem` | `env.legacyClipboardApi: []` | ✅ |
| Atomic write with the three opt-out formats via `electron application/osclipboard;format="…"` | one `clipboard.write([new ClipboardItem({'text/plain': text, <3 raw formats>: Blob(DWORD 0)})])` puts all of them on the clipboard together; each opt-out format reads back as 4 bytes, value 0 | `clipboard.roundtrip.optOut`, `rawAfterWrite` | ✅ · ⏳ Win+V: step 9 |
| Snapshot/restore: text, HTML, RTF, PNG, file list (CF_HDROP + Preferred DropEffect) | all five restore with **identical bytes** for every watched raw format, nothing missing, A/B/C. A file list reads back as `text/uri-list` + `electron application/osclipboard;format="Preferred DropEffect"`; writing those back recreates `CF_HDROP`. The restore also carries the opt-out formats. | `clipboard.roundtrip` (`missingAfterRestore: []`, `changedBytes: []`) | ✅ (seeded by the spike) · ⏳ real Word/Chrome/Explorer content, pending cut: step 8 |
| Snapshot and write time | snapshot 1–6 ms (12 once), write 1–6 ms, with an empty clipboard | `paste.snapshotMs`, `writeMs` | ✅ |
| `GetClipboardSequenceNumber` | changes on every write; unchanged after a paste, so restore runs | `seqChangedByWrite: true`, `seqChangedAfterPaste: false` | ✅ |
| Foreground window and elevation via koffi | `GetForegroundWindow` + `OpenProcess(QUERY_LIMITED)` + `OpenProcessToken` + `TokenElevation` work for non-elevated windows; the spike itself is not elevated | `paste.fgElevated: false`, `env.selfElevated: false` | ✅ · ⏳ elevated: steps 3, 5 |
| Session lock detection | input desktop name readable (`Default` while unlocked); `powerMonitor` lock events wired | `env.inputDesktop`, `session.input_desktop` | ✅ unlocked · ⏳ locked: step 10 |
| `AudioContext({ sampleRate: 16000 })` | **honoured**: context reports 16000 while the microphone track runs at 48000 Hz, 2 channels | `rec.context.actual: 16000`, `rec.started` | ✅ |
| AudioWorklet from `app://` under the SPEC CSP | loads (`script-src 'self'` covers it), 11–48 ms | `rec.worklet.ok: true` | ✅ |
| Frames to main every 100 ms | 1600 Int16 samples per frame (16 kHz × 100 ms); gap median 93–110 ms, max ≤ 111 ms; rough rate per run 16 149–17 050 samples/s (timed from the first frame, so slightly high) | `rec.summary` | ✅ |
| Tracks stopped after stop | all tracks `ended` in the renderer 1–3 ms after the stop command, 4–29 ms after main sent it | `rec.stopped` | ✅ |
| Start → first frame | see §3: **over the 200 ms target** | `rec.first_sample`, `rec.first_frame` | ✅ measured |
| koffi from `app.asar.unpacked` | loads in the packaged app; the `.node` comes from `@koromix/koffi-win32-x64` (an optional dependency), unpacked by `asarUnpack: ["**/*.node"]` | `koffi.loaded`, `env.koffiInAsar`, `koffiNativeUnpacked` | ✅ |
| Playwright `_electron` against the packaged build | **cannot attach**: `launch` times out after 20 s (inspect fuse off). Against the dev build it attaches in 2 s and `app.isPackaged` is `false`. | `playwright-attach.jsonl` | ✅ |
| Smart App Control and the unsigned exe | registry `VerifiedAndReputablePolicyState` = 0; the unsigned packaged exe ran every time | `env.smartAppControlState: 0`, `unsignedExeRan: true` | ✅ · ⏳ Windows Security UI: step 13 |
| Sticky Keys | off on this laptop (flags 510: available, hotkey active); with Sticky Keys on: not run | `env.stickyKeys` | ⏳ step 12 |

## 3. Start → first audio frame (packaged, A/B/C; ms)

Measured from main's start command (in the app: the shortcut callback). The AudioContext and worklet are created at
start-up, as SPEC §3.5 plans for the hidden recorder window.

| | getUserMedia | first sample in the worklet | first 100 ms frame in main |
|---|---|---|---|
| first recording after start-up (A, B, C) | 376, 490, 443 | 389, 510, 445 | 482, 600, 537 |
| later recordings (A, A, B, B, C, C) | 156, 164, 116, 268, 142, 226 | 260, 237, 178, 434, 227, 346 | 339, 328, 259, 524, 307, 436 |
| median, later recordings | 160 | 249 | 334 |

`getUserMedia` alone takes 116–268 ms here, so the SPEC §7 target "key-down → first audio frame ≤ 200 ms" is out of
reach while the microphone may only be open during recording (rule §2.3). Audio from key-down until `getUserMedia`
resolves is **not captured**: the first sample reached the worklet 178–510 ms after the start command in these runs,
so speech in that gap is missing from the recording. What can be won: post the first frame as soon as audio arrives
instead of after 100 ms (saves about 80 ms of delay; it does not recover the gap). The number in §7 is S1a's to change
(AGENTS §5); see the PR's Spec questions.

## 4. Recommended default shortcut

**Ctrl+Shift+Space** stays the default.

- It registers, `in_use` is detected when another app holds it, it is consumed (nothing reaches the focused field),
  the callback fires in 25–52 ms, and key-up polling sees Ctrl released before Space (synthetic input); other release
  orders pending CHECKLIST step 2.
- Its one weakness is known and accepted in SPEC §4.2: with Ctrl+Shift held, Esc is Ctrl+Shift+Esc, which Windows
  keeps (registration fails). That only matters in hold mode; toggle is the default (D13), and there Esc can be
  registered (behaviour pending CHECKLIST step 4).
- **Ctrl+Alt+Space** is the best alternative to suggest when the default is in use: it registers, and
  Ctrl+Alt+Esc can be registered for cancel-while-holding (behaviour pending CHECKLIST step 4). Against it: Ctrl+Alt
  is AltGr on many European layouts.
- Not yet confirmed: no non-breaking space in **Word** (CHECKLIST step 1). If Word shows one, this recommendation
  flips to Ctrl+Alt+Space and the spec PR is updated.

## 5. What later slices should take from this

- **S2:** pin Electron 45.6.0 (§1). npm 11 blocks install scripts until approved in `allowScripts` in package.json;
  koffi's own `install` script produced nothing here (its binary comes from `@koromix/koffi-win32-x64`), and
  Electron 45 fetches its binary with `npx install-electron`, not a postinstall. electron-builder pulls in
  `electron-winstaller`, whose install script can be denied for `--dir` builds.
  Local GUI tests started from a background agent may hit §1's crash; check before trusting a red e2e run.
- **S12:** drop `globalShortcut` repeats while a combo is held; polling every 30 ms works; `Control+Shift+Escape`
  cannot be registered.
- **S13:** use the async `clipboard.read()` / `clipboard.write([ClipboardItem])` API; DWORD 0 as a `Blob` works for
  the opt-out formats; file lists survive as `text/uri-list` + raw `Preferred DropEffect`; send Insert with
  `KEYEVENTF_EXTENDEDKEY` for shiftInsert; the `INPUT` struct is 40 bytes on x64.
- **S14:** keep the AudioContext and worklet warm from start-up; do not resample in the worklet (Chromium already
  delivers 16 kHz); consider posting the first frame early (§3).
- **S16:** the packaged-build test must use the log (Playwright cannot attach), as SPEC §3.4 already says.
- **S14, S16:** nothing is captured between key-down and `getUserMedia` resolving (first sample 178–510 ms after the
  start command, §3). Do not assume that words spoken right at key-down are in the recording.
## 6. Not verified by the builder

Everything marked ⏳ above (CHECKLIST.md). Also: the microphone with speech (the builder's runs captured room sound
only), whether 45.6.1 crashes in an interactive session, behaviour on battery power. In the paste cycle: restoring
real content after a paste (every snapshot was empty, so the restore was `cleared`) and the changed-sequence branch
(`skipped_changed`) were not exercised.
