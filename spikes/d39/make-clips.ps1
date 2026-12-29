# Speaks the synthetic clips of clips.mjs with the built-in Windows voices, 16 kHz mono. Usage: make-clips.ps1 -Dir <folder with *.ssml>
param([Parameter(Mandatory)][string]$Dir)
Add-Type -AssemblyName System.Speech
$format = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(16000, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono)
foreach ($file in Get-ChildItem $Dir -Filter *.ssml) {
  $voice = New-Object System.Speech.Synthesis.SpeechSynthesizer
  $voice.SetOutputToWaveFile([IO.Path]::ChangeExtension($file.FullName, '.wav'), $format)
  $voice.SpeakSsml([IO.File]::ReadAllText($file.FullName))
  $voice.Dispose()
}
