// Preload of the hidden recorder window: named functions only (SPEC §3.7). Main validates every payload it receives
// (shared/ipc/recorder.ts) and every command it sends.
import { contextBridge, ipcRenderer } from 'electron';

type Device = { id: string | null; label: string | null };
type Cue = 'start' | 'stop' | 'done' | 'error';
type StartResult =
  | { ok: true; value: { usedFallback: boolean; fallbackLabel: string | null } }
  | { ok: false; error: 'mic_denied' | 'mic_unavailable' };
type StopResult = { ok: true; value: { durationMs: number; peakDbfs: number } } | { ok: false; error: 'no_audio' };

function on<T>(channel: string, listener: (payload: T) => void): void {
  ipcRenderer.on(channel, (_event, payload: T) => listener(payload));
}

contextBridge.exposeInMainWorld('fluisterRecorder', {
  // main → page
  onStart: (l: (p: { dictationId: string; device: Device }) => void) => on('recorder:start', l),
  onStop: (l: (p: { dictationId: string }) => void) => on('recorder:stop', l),
  onCancel: (l: (p: { dictationId: string }) => void) => on('recorder:cancel', l),
  onListDevices: (l: (p: { requestId: number }) => void) => on('recorder:listDevices', l),
  onPlayCue: (l: (p: { name: Cue }) => void) => on('recorder:playCue', l),

  // page → main
  ready: (sampleRate: number, worklet: boolean) => ipcRenderer.send('recorder:ready', { sampleRate, worklet }),
  started: (dictationId: string, result: StartResult) => ipcRenderer.send('recorder:started', { dictationId, result }),
  firstFrame: (dictationId: string) => ipcRenderer.send('recorder:firstFrame', { dictationId }),
  frames: (dictationId: string, samples: Int16Array) => ipcRenderer.send('recorder:frames', { dictationId, samples }),
  level: (dictationId: string, peakDbfs: number) => ipcRenderer.send('recorder:level', { dictationId, peakDbfs }),
  lost: (dictationId: string) => ipcRenderer.send('recorder:lost', { dictationId }),
  stopped: (dictationId: string, result: StopResult) => ipcRenderer.send('recorder:stopped', { dictationId, result }),
  devices: (requestId: number, devices: { id: string; label: string }[]) =>
    ipcRenderer.send('recorder:devices', { requestId, devices }),
  timing: (t: {
    dictationId: string;
    devicesMs: number;
    getUserMediaMs: number;
    graphMs: number;
    firstSampleMs: number;
    commandAt: number;
    trackSampleRate: number | null;
    trackChannels: number | null;
  }) => ipcRenderer.send('recorder:timing', t),
  micClosed: (dictationId: string, tracksEnded: boolean, ms: number) =>
    ipcRenderer.send('recorder:micClosed', { dictationId, tracksEnded, ms }),
  audioState: (state: 'running' | 'suspended' | 'closed') => ipcRenderer.send('recorder:audioState', { state }),
  cuePlayed: (name: Cue, played: boolean) => ipcRenderer.send('recorder:cuePlayed', { name, played }),
});
