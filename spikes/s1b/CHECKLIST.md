# S1b checklist (Anthony, about 30 minutes)

The builder already ran everything that needs no person (`npm run auto`, see REPORT.md). This list covers what only
a person at the keyboard can check: real keys, other apps, the elevated window, Win+V, the lock screen and the
microphone with your voice. Each probe writes one JSON line to the log; you only have to note what you **see**.

## 0. Set-up (5 min, once)

In a terminal **you** opened (not from an agent), in the repository:

```
cd spikes\s1b
npm ci
npx install-electron
npm run dist
```

0a. **Electron 45.6.1 check (1 min).** In the builder's session every Electron 45.6.1 window crashed at once; 45.6.0
works (REPORT.md §1). Is that this laptop, or only the background session? Run:

```
npm install --prefix .diag\e4561 electron@45.6.1
cd .diag\e4561
npx install-electron
cd ..\..
.diag\e4561\node_modules\electron\dist\electron.exe scripts\mini\main.js
```

It prints `MINI loaded …` or `MINI gone crashed …`. Write down which.

0b. Run `npm run auto` once (1 min; don't touch mouse or keyboard while the test window is open). It should end
with `exit 0`. This repeats the builder's run from an interactive session.

0c. Start the packaged spike:

```
& "dist\win-unpacked\Fluister Spike.exe"
```

The test window shows the log lines live. The log file is in
`%LOCALAPPDATA%\Fluister-dev\s1b\` (newest `s1b-manual-*.jsonl`).

## 1. Checks

Probe shortcuts (work in any app): **Ctrl+Alt+F7** paste ×20 · **Ctrl+Alt+F8** Ctrl+V with Shift held ·
**Ctrl+Alt+F9** type "één ideeën café" · **Ctrl+Alt+F10** clipboard round trip · **Ctrl+Alt+F11** Shift+Insert.
On this laptop the F-keys may need **Fn**. The dictate shortcut is chosen in the test window (default Ctrl+Shift+Space).

| # | Do | Expected | Log evidence | Result |
|---|---|---|---|---|
| 1 | Word: new document, turn on ¶ (show marks). Press **Ctrl+Shift+Space** twice. In the test window pick **Ctrl+Alt+Space**, back to Word, press it twice. Same for **Ctrl+Shift+F12**. | Nothing appears in Word (no `°` non-breaking space, no space). | `shortcut.down` per press | |
| 2 | Any app: hold **Ctrl+Shift+Space** for 3 s, then release **Ctrl first**. Again, releasing **Space first**. | — | `keyup.detected` with `released` = the key you let go, `heldMs` ≈ 3000, `repeatsWhileHeld` > 0 | |
| 3 | Open Notepad **as administrator**, click in it. Repeat step 2 there. | Same as step 2. | `shortcut.down` with `fgElevated: true`, then `keyup.detected` | |
| 4 | Press Ctrl+Shift+Space once (recording starts). **Hold Ctrl+Shift and press Esc.** Release all, then press **Esc** alone. | First: Task Manager probably opens. Second: recording cancelled. | first: nothing or `esc.pressed`; second: `esc.pressed` + `rec.cancelled` | |
| 5 | Paste ×20: click into **Notepad**, press Ctrl+Alt+F7, hands off for 8 s. Repeat in **Chrome** (the address bar), **Word**, **Windows Terminal** (don't press Enter afterwards), **Notepad as administrator**. | `S1b-01 S1b-02 … S1b-20` in each, nothing in the elevated Notepad. Clipboard afterwards: what it was before. | 20× `paste` with `sent: 4`; elevated: `fgElevated: true` | |
| 6 | In Notepad, Word and Chrome: **Ctrl+Alt+F8** (Ctrl+V with Shift held), then **Ctrl+Alt+F11** (Shift+Insert). | Note what each app does (pastes, pastes plain, nothing, other). | `paste` with `keys: shiftHeld` / `shiftInsert` | |
| 7 | In Notepad, Word, Chrome and Terminal: **Ctrl+Alt+F9**. | `één ideeën café` exactly. | `type.unicode` `sent: 30` | |
| 8 | Clipboard round trip with real content. (a) Copy formatted text in Word → Ctrl+Alt+F10 → paste into Word. (b) In Chrome right-click an image → Copy image → Ctrl+Alt+F10 → paste into Paint. (c) In Explorer copy two files → Ctrl+Alt+F10 → paste into another folder. (d) In Explorer **cut** a file → Ctrl+Alt+F10 → paste elsewhere. | (a)–(c) paste as normal. (d) note: moved, copied, or nothing. | `clipboard.roundtrip` with `missingAfterRestore: []`, `changedBytes: []` | |
| 9 | Make sure clipboard history is on (Win+V). Click **Copy "S1b history check"** in the test window, then do step 5 once more in Notepad. Press **Win+V**. | No `S1b` item in the history list. | `clipboard.optout_write` all three `present(4B,0)` | |
| 10 | Press **Win+L**, sign back in. | — | `power.event` `lock-screen` then `unlock-screen`, with `inputDesktop` names | |
| 11 | Microphone: press Ctrl+Shift+Space, say "Please send the quarterly report to Maria before Friday, thanks.", press it again. Three times. | — | `rec.first_frame` (ms), `rec.summary` (`samplesPerSecSinceFirst` ≈ 16000), `rec.stopped` `allEnded: true` | |
| 12 | Turn on Sticky Keys (Settings › Accessibility › Keyboard). Press Ctrl, then Shift, then Space, one at a time. Then turn Sticky Keys off. | Recording starts (or not: note which). | `shortcut.down`, `keyup.detected` with `sticky: true` | |
| 13 | Windows Security › App & browser control › **Smart App Control**. | Note the state shown (Off / On / Evaluation). | `env.smartAppControlState` (0 = off) | |

## 2. Report back

Post a comment on the S1b pull request: step numbers with pass/fail and anything odd, plus the 0a line.
Leave the log file where it is: the next builder session copies it into `spikes/s1b/raw/` (it holds only booleans,
counts, timings and fixed names). Close the spike with its window's close button.
