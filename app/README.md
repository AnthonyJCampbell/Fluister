# Fluister

Local speech-to-text dictation for Windows. Press a shortcut, speak, press it again, and the text is pasted into the
window you were in. The speech is recognised on this computer; nothing is sent anywhere.

## Install

1. Run `Fluister-Setup-<version>.exe`. It installs for your own account only (no administrator rights), into
   `%LOCALAPPDATA%\Programs\Fluister` unless you pick another folder, and adds a Start-menu entry.
2. The installer contains the default speech model (Parakeet) and the voice-activity model, so dictation works
   straight away, offline. More models can be downloaded from Settings > Models.
3. Windows may warn about an unknown publisher: the installer is not code-signed yet.
4. Fluister needs the Microsoft Visual C++ Redistributable (x64). Most computers have it. If Fluister does not
   start, install it from <https://aka.ms/vs/17/release/vc_redist.x64.exe>. The installer tells you when it cannot
   find it.

To remove Fluister, use Settings > Apps > Installed apps. Uninstalling removes the program, the Start-menu entry and
the "launch at login" entry. Your settings, history and downloaded models stay in `%APPDATA%\Fluister`; delete that
folder yourself if you want them gone.

## Use

- **Dictate:** press the shortcut (default Ctrl+Shift+Space) once to start, once to stop. The text is pasted into the
  window that was in front when you pressed it. If another window is in front by then, the text is only copied.
- **Settings:** the tray icon opens them: shortcut, microphone, language, models, history, launch at login.
- **Logs:** Settings > About > Open log folder.

## Known limits

- **Clipboard:** Fluister puts the dictated text on the clipboard and pastes it. Your previous clipboard is restored
  afterwards, but only for text and formats Windows can hand back as plain data. Contents that cannot be restored are
  lost: images in unusual formats, files copied in Explorer, and anything an application renders on demand
  (delayed rendering, for example some Office and design-tool formats).
- **Whisper and non-ASCII folders:** the Whisper models (optional downloads) cannot run when the path of your
  Windows user folder contains letters such as é or ü, because whisper.cpp crashes on such paths. Fluister then says
  so instead of starting. Use a Parakeet model instead: the default one is not affected (SPEC §4.4.3, D33).
- **Windows only** for now. Windows 11 Smart App Control may block the unsigned installer.
- **Languages:** Parakeet cannot be told which language to expect; it detects it itself.

## Build the installer (developers)

`cd app && npm ci && npm run fetch:engine && npm run fetch:models && npm run dist` writes
`packages/desktop/release/Fluister-Setup-<version>.exe`. Licence data for About > Licences comes from
`scripts/licences.mjs` (`node scripts/licences.mjs` regenerates `build/installer/licences.json`).
`npm run test:local` includes `e2e/installer/installer.local.test.ts`, which installs to a temp folder, starts, runs the
self-tests and uninstalls; it skips when Fluister is already installed on the machine.
