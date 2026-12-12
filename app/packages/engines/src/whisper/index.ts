// whisper.cpp behind the SpeechEngine port (SPEC §4.4.3).
export { WhisperEngine, type AudioFiles, type SpawnFn, type WhisperEngineOptions } from './engine';
export { ENGINE_EXES, packagedEngineDir, resolveEngineExe, type EngineExe } from './engine-path';
export { CWD_METHOD, processLaunch, type CwdMethod } from './process';
export { WHISPER_THREADS } from './args';
