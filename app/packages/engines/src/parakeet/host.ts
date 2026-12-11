// The speech host's message loop (SPEC §4.4.4). It runs inside the Electron utilityProcess
// (desktop/src/workers/speech-host.ts), so a native crash in sherpa-onnx cannot take the app down. It holds the warm
// Parakeet recogniser, receives PCM frames over a MessagePort, and touches the disk only to read model files.
// It never writes to stdout/stderr and never puts text or audio in an error (rule §2.1).
import type { SherpaVadModule } from '../vad/sherpa-vad';
import { SherpaVad } from '../vad/sherpa-vad';
import {
  FrameAssembler,
  type FromHost,
  type HostError,
  parseToHost,
  SAMPLE_RATE,
  toFloat32,
  type ToHost,
} from './protocol';

export interface SherpaStream {
  acceptWaveform(wave: { samples: Float32Array; sampleRate: number }): void;
}

export interface SherpaRecognizer {
  createStream(): SherpaStream;
  decodeAsync(stream: SherpaStream): Promise<unknown>;
  getResult(stream: SherpaStream): { text: string };
}

export interface SherpaRecognizerConfig {
  featConfig: { sampleRate: number; featureDim: number };
  modelConfig: {
    transducer: { encoder: string; decoder: string; joiner: string };
    tokens: string;
    modelType: 'nemo_transducer';
    numThreads: number;
    provider: 'cpu';
    debug: boolean;
  };
}

/** The part of sherpa-onnx-node the host uses. */
export interface SherpaHostModule extends SherpaVadModule {
  OfflineRecognizer: { createAsync(config: SherpaRecognizerConfig): Promise<SherpaRecognizer> };
}

/** Both ends of the host's MessagePort, as plain callbacks (Electron's MessagePortMain or Node's MessagePort). */
export interface HostPort {
  post(message: FromHost): void;
  onMessage(listener: (data: unknown) => void): void;
}

/** The recogniser config S1d measured with (spikes/s1d/lib/parakeet.mjs). */
export function recognizerConfig(
  files: Extract<ToHost, { type: 'load' }>['files'],
  threads: number,
): SherpaRecognizerConfig {
  return {
    featConfig: { sampleRate: SAMPLE_RATE, featureDim: 80 },
    modelConfig: {
      transducer: { encoder: files.encoder, decoder: files.decoder, joiner: files.joiner },
      tokens: files.tokens,
      modelType: 'nemo_transducer',
      numThreads: threads,
      provider: 'cpu',
      debug: false,
    },
  };
}

/**
 * Starts the loop: answers every request on `port`, one at a time, in arrival order. `loadSherpa` is called on the
 * first load; if it throws, every load fails with `engine_missing`.
 */
export function runSpeechHost(port: HostPort, loadSherpa: () => SherpaHostModule, now: () => number = Date.now): void {
  const frames = new FrameAssembler();
  let sherpa: SherpaHostModule | null = null;
  let recognizer: SherpaRecognizer | null = null;
  let vadModel: string | null = null;
  // Requests run one after the other: one decode at a time on the recogniser.
  let queue: Promise<void> = Promise.resolve();

  const fail = (id: number, error: HostError): FromHost => ({ type: 'failed', id, error });

  async function decode(audio: Int16Array): Promise<string> {
    const stream = recognizer!.createStream();
    stream.acceptWaveform({ samples: toFloat32(audio), sampleRate: SAMPLE_RATE });
    await recognizer!.decodeAsync(stream);
    return recognizer!.getResult(stream).text.trim();
  }

  async function handle(msg: Exclude<ToHost, { type: 'audio' }>, audio: Int16Array | null): Promise<FromHost> {
    const started = now();
    const ms = () => Math.max(0, now() - started);
    switch (msg.type) {
      case 'load': {
        recognizer = null;
        vadModel = null;
        try {
          sherpa ??= loadSherpa();
        } catch {
          return fail(msg.id, 'engine_missing');
        }
        try {
          recognizer = await sherpa.OfflineRecognizer.createAsync(recognizerConfig(msg.files, msg.threads));
          if (msg.vadModel !== null) await new SherpaVad({ sherpa, model: msg.vadModel }).createStream();
          vadModel = msg.vadModel;
        } catch {
          recognizer = null;
          return fail(msg.id, 'model_invalid');
        }
        return { type: 'loaded', id: msg.id, ms: ms() };
      }
      case 'transcribe': {
        if (audio === null) return fail(msg.id, 'bad_request');
        if (recognizer === null) return fail(msg.id, 'not_loaded');
        if (audio.length === 0) return { type: 'transcribed', id: msg.id, text: '', ms: 0 };
        try {
          return { type: 'transcribed', id: msg.id, text: await decode(audio), ms: ms() };
        } catch {
          return fail(msg.id, 'crashed');
        }
      }
      case 'selfTest': {
        if (recognizer === null) return fail(msg.id, 'not_loaded');
        // §4.4.4: 1 s of silence through the VAD and Parakeet.
        const silence = new Int16Array(SAMPLE_RATE);
        try {
          if (vadModel !== null && sherpa !== null) {
            const stream = await new SherpaVad({ sherpa, model: vadModel }).createStream();
            stream.push(silence);
            stream.flush();
            stream.dispose();
          }
          await decode(silence);
        } catch {
          return fail(msg.id, 'crashed');
        }
        return { type: 'selfTested', id: msg.id, ms: ms() };
      }
      case 'unload':
        recognizer = null;
        vadModel = null;
        frames.clear();
        return { type: 'unloaded', id: msg.id };
    }
  }

  port.onMessage((data) => {
    const msg = parseToHost(data);
    if (msg === null) {
      // A malformed request still gets an answer when it carries an id, so main never waits for nothing.
      const id = (data as { id?: unknown } | null)?.id;
      if (typeof id === 'number' && Number.isSafeInteger(id) && id >= 0) port.post(fail(id, 'bad_request'));
      return;
    }
    if (msg.type === 'audio') {
      frames.add(msg);
      return;
    }
    // Reassemble now, in arrival order; decode when the queue reaches it.
    const audio = msg.type === 'transcribe' ? frames.take(msg) : null;
    queue = queue.then(async () => port.post(await handle(msg, audio))).catch(() => undefined);
  });
  port.post({ type: 'ready' });
}
