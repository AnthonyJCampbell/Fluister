// The watch on the VAD in the main process (SPEC §4.4.4, D29). Silero runs through sherpa-onnx-node in main, where a
// native crash would take the app down and sherpa prints a model's full path to stderr when it cannot read it. So:
//  - before sherpa opens the VAD model, the file is checked against its catalogue size and SHA-256 (openCheckedVad);
//    a missing or mismatching file is `model_invalid` and sherpa is never loaded or given the path;
//  - every exception from the VAD (createStream, push, flush) is caught, logged as an `error` event, and the dictation
//    ends with `crashed`, which the state machine shows as transcribe_failed; the app keeps running (createVadWatch).
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import type { Hasher, Logger, Transcriber, Vad, VadEvent, VadStream } from '@fluister/core/contracts/ports';
import type { Result } from '@fluister/core/contracts/types';
import { SherpaVad, type SherpaVadModule } from '@fluister/engines/vad/index';

export interface CheckedVadOptions {
  /** Absolute path of silero_vad.onnx. Never logged. */
  modelPath: string;
  /** From the catalogue entry `silero-vad` (§4.9). */
  expected: { sha256: string; size: number };
  hasher: Hasher;
  /** Loads sherpa-onnx-node; called only after the model passed the check. */
  sherpa: () => SherpaVadModule;
}

/** Whether the file has the expected size and SHA-256. Any read error counts as a mismatch. */
export async function matchesCatalogue(
  file: string,
  expected: { sha256: string; size: number },
  hasher: Hasher,
): Promise<boolean> {
  try {
    const s = await stat(file);
    if (!s.isFile() || s.size !== expected.size) return false;
    const h = hasher.sha256();
    for await (const chunk of createReadStream(file)) h.update(chunk as Buffer);
    return h.digest() === expected.sha256.toLowerCase();
  } catch {
    return false;
  }
}

/** One second at 16 kHz, for the self-test at start-up. */
const SELF_TEST_SAMPLES = 16_000;

/** Fixed text only (rule §2.1): no path, no sherpa output. */
const INVALID_MESSAGE = 'VAD model does not match the catalogue';

/**
 * Checks the VAD model, then hands it to sherpa. The check runs again before every stream, because the file can be
 * replaced while the app runs; sherpa only ever sees a file that matched a moment before.
 * Opening it also runs one second of silence through it (the VAD's self-test): a sherpa that cannot load or run is
 * `engine_failed` at start-up, not a failure of the first dictation.
 */
export async function openCheckedVad(
  options: CheckedVadOptions,
): Promise<Result<Vad, 'model_invalid' | 'engine_failed'>> {
  if (!(await matchesCatalogue(options.modelPath, options.expected, options.hasher))) {
    return { ok: false, error: 'model_invalid' };
  }
  let inner: SherpaVad | null = null;
  const vad: Vad = {
    async createStream(): Promise<VadStream> {
      if (!(await matchesCatalogue(options.modelPath, options.expected, options.hasher))) {
        throw new Error(INVALID_MESSAGE);
      }
      inner ??= new SherpaVad({ sherpa: options.sherpa(), model: options.modelPath });
      return inner.createStream();
    },
  };
  try {
    const stream = await vad.createStream();
    stream.push(new Int16Array(SELF_TEST_SAMPLES));
    stream.flush();
    stream.dispose();
  } catch {
    // Nothing from the exception is passed on: sherpa's messages can name the model's path (rule §2.1).
    return { ok: false, error: 'engine_failed' };
  }
  return { ok: true, value: vad };
}

export interface VadWatch {
  /** Wraps the VAD so that none of its exceptions escapes; a failure marks the current dictation. */
  vad(vad: Vad): Vad;
  /** Wraps the pipeline: a dictation whose VAD failed (or whose finish threw) ends with `crashed`. */
  transcriber(inner: Transcriber): Transcriber;
}

const deadStream: VadStream = { push: () => [], flush: () => [], dispose: () => undefined };

export function createVadWatch(logger: Logger): VadWatch {
  /** Bumped by every begin(), so a late failure of an older dictation's stream does not mark the new one. */
  let generation = 0;
  let failedGeneration = -1;

  function failed(gen: number, err: unknown): void {
    if (failedGeneration === gen) return; // logged once per dictation
    failedGeneration = gen;
    logger.error('transcribe_failed', err);
  }

  function guardStream(stream: VadStream, gen: number): VadStream {
    let broken = false;
    const guard = (fn: () => VadEvent[]): VadEvent[] => {
      if (broken) return [];
      try {
        return fn();
      } catch (err) {
        broken = true;
        failed(gen, err);
        try {
          stream.dispose();
        } catch {
          // Already failing; nothing more to do with it.
        }
        return [];
      }
    };
    return {
      push: (samples) => guard(() => stream.push(samples)),
      flush: () => guard(() => stream.flush()),
      dispose() {
        if (broken) return;
        try {
          stream.dispose();
        } catch (err) {
          failed(gen, err);
        }
      },
    };
  }

  return {
    vad(vad) {
      return {
        async createStream() {
          const gen = generation;
          try {
            return guardStream(await vad.createStream(), gen);
          } catch (err) {
            failed(gen, err);
            return deadStream;
          }
        },
      };
    },
    transcriber(inner) {
      return {
        begin(dictationId, options) {
          generation += 1;
          inner.begin(dictationId, options);
        },
        push: (samples) => inner.push(samples),
        async finish(signal, onProgress) {
          const gen = generation;
          let result: Awaited<ReturnType<Transcriber['finish']>>;
          try {
            result = await inner.finish(signal, onProgress);
          } catch (err) {
            failed(gen, err);
            return { ok: false, error: 'crashed' };
          }
          if (failedGeneration === gen && !(result.ok === false && result.error === 'cancelled')) {
            return { ok: false, error: 'crashed' };
          }
          return result;
        },
        abort: () => inner.abort(),
        lastSpeechAt: () => inner.lastSpeechAt(),
      };
    },
  };
}
