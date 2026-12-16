; Fluister NSIS additions (SLICES S21, SPEC §9, §11). Included by electron-builder.yml `nsis.include`.
; Per-user install: nothing here needs administrator rights, and nothing here writes to HKLM.

; Visual C++ runtime (SPEC §11, S21 Spec question 1). whisper.cpp and sherpa-onnx need the x64 v14 runtime, which is
; present on the demo laptop. This only checks for it and tells the person where to get it; it installs nothing and
; never stops the install.
!macro customInstall
  SetRegView 64
  ReadRegDWORD $0 HKLM "SOFTWARE\Microsoft\VisualStudio\14.0\VC\Runtimes\X64" "Installed"
  SetRegView lastused
  ${If} $0 != 1
    ${IfNot} ${Silent}
      MessageBox MB_OK|MB_ICONINFORMATION "Fluister needs the Microsoft Visual C++ Redistributable (x64), which this computer does not seem to have.$\r$\n$\r$\nInstall it from https://aka.ms/vs/17/release/vc_redist.x64.exe if Fluister does not start."
    ${EndIf}
  ${EndIf}
!macroend

; Uninstall removes the program, the Start-menu entry, and the launch-at-sign-in value the app writes when
; "launch at login" is on. It never deletes the person's data (settings, history, downloaded models):
; `deleteAppDataOnUninstall` is false in electron-builder.yml.
!macro customUnInstall
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "Fluister"
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "electron.app.Fluister"
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "com.fluister.desktop"
!macroend
