// The hidden recorder window (SPEC §3.5, §4.3). At load it starts a 16 kHz AudioContext and the PCM worklet and keeps
// both running for the life of the app, without a microphone: S1b measured 0.8–3.8 s to the first frame when the
// context is suspended and resumed, so only getUserMedia is left at key-down (D23). It also plays the cues (§5.6).
import workletUrl from './worklet.ts?worker&url';
import { cueSamples, type CueName } from './cues';
import { SAMPLE_RATE } from './pcm';
import { PROCESSOR_NAME, type FromWorklet, type ToWorklet } from './protocol';
import { RecorderSession, type SessionBridge, type StreamLike } from './session';

interface Bridge extends SessionBridge {
  onStart(l: (p: { dictationId: string; device: { id: string | null; label: string | null } }) => void): void;
  onStop(l: (p: { dictationId: string }) => void): void;
  onCancel(l: (p: { dictationId: string }) => void): void;
  onListDevices(l: (p: { requestId: number }) => void): void;
  onPlayCue(l: (p: { name: CueName }) => void): void;
  ready(sampleRate: number, worklet: boolean): void;
  audioState(state: AudioContextState): void;
  cuePlayed(name: CueName, played: boolean): void;
}
const bridge = (window as unknown as { fluisterRecorder: Bridge }).fluisterRecorder;

/** §4.3: raw microphone, no browser processing. */
const AUDIO_CONSTRAINTS = { echoCancellation: false, noiseSuppression: false, autoGainControl: false } as const;

async function setUp(): Promise<{ ctx: AudioContext; node: AudioWorkletNode | null; mute: GainNode }> {
  const ctx = new AudioContext({ sampleRate: SAMPLE_RATE, latencyHint: 'interactive' });
  // The context must keep running between dictations; resume it if Chromium ever suspends it.
  ctx.addEventListener('statechange', () => {
    bridge.audioState(ctx.state);
    if (ctx.state === 'suspended') void ctx.resume();
  });
  // A silent path to the destination: while the worklet is connected to it, the audio thread pulls the worklet.
  const mute = ctx.createGain();
  mute.gain.value = 0;
  mute.connect(ctx.destination);
  try {
    await ctx.audioWorklet.addModule(workletUrl);
  } catch {
    return { ctx, node: null, mute };
  }
  // Mono by down-mixing in the graph, so the worklet reads one channel whatever the microphone delivers.
  const node = new AudioWorkletNode(ctx, PROCESSOR_NAME, {
    numberOfInputs: 1,
    numberOfOutputs: 1,
    outputChannelCount: [1],
    channelCount: 1,
    channelCountMode: 'explicit',
    channelInterpretation: 'speakers',
  });
  if (ctx.state !== 'running') await ctx.resume().catch(() => undefined);
  return { ctx, node, mute };
}

void setUp().then(({ ctx, node, mute }) => {
  // The worklet joins the graph only while a dictation uses it. The context itself keeps running (resuming it is the
  // slow part, S1b), but between dictations the audio thread then makes no JavaScript calls: with the worklet always
  // pulled, the idle page cost about 1.4 CPU-seconds a minute on the demo laptop.
  let users = 0;
  const join = () => {
    if (node !== null && users++ === 0) node.connect(mute);
  };
  const leave = () => {
    if (node === null || users === 0) return;
    if (--users === 0) node.disconnect();
  };
  const session = new RecorderSession({
    bridge,
    openMic: (deviceId) =>
      navigator.mediaDevices.getUserMedia({
        audio: deviceId === null ? { ...AUDIO_CONSTRAINTS } : { ...AUDIO_CONSTRAINTS, deviceId: { exact: deviceId } },
      }) as Promise<unknown> as Promise<StreamLike>,
    enumerate: () => navigator.mediaDevices.enumerateDevices(),
    onDeviceChange: (fn) => navigator.mediaDevices.addEventListener('devicechange', fn),
    connect: (stream) => {
      if (node === null) return () => undefined;
      join(); // left again when the worklet reports this dictation 'ended' (after its last frame)
      const source = ctx.createMediaStreamSource(stream as unknown as MediaStream);
      source.connect(node);
      return () => source.disconnect();
    },
    post: (msg: ToWorklet) => node?.port.postMessage(msg),
    now: () => performance.now(),
    setTimeout: (fn, ms) => {
      const t = window.setTimeout(fn, ms);
      return () => window.clearTimeout(t);
    },
  });
  if (node !== null) {
    node.port.onmessage = (e: MessageEvent<FromWorklet>) => {
      if (e.data.type === 'ended') leave();
      session.onWorklet(e.data);
    };
  }

  const cueBuffers = new Map<CueName, AudioBuffer>();
  function playCue(name: CueName): void {
    try {
      let buffer = cueBuffers.get(name);
      if (buffer === undefined) {
        const samples = cueSamples(name, ctx.sampleRate);
        buffer = ctx.createBuffer(1, samples.length, ctx.sampleRate);
        buffer.copyToChannel(samples, 0);
        cueBuffers.set(name, buffer);
      }
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.connect(ctx.destination);
      src.addEventListener('ended', () => src.disconnect());
      src.start();
      bridge.cuePlayed(name, true);
    } catch {
      bridge.cuePlayed(name, false);
    }
  }

  bridge.onStart((p) => void session.start(p.dictationId, p.device));
  bridge.onStop((p) => void session.stop(p.dictationId));
  bridge.onCancel((p) => session.cancel(p.dictationId));
  bridge.onListDevices((p) => void session.listDevices(p.requestId));
  bridge.onPlayCue((p) => playCue(p.name));
  bridge.ready(ctx.sampleRate, node !== null);
  bridge.audioState(ctx.state);
});
