// The messages between main and the speech host (SPEC §4.4.4). Both sides validate everything they receive: a
// message that does not parse is dropped, never acted on. PCM travels as numbered frames of at most FRAME_SAMPLES
// (1 s), so no single message is large; the host reassembles them and checks that none is missing.
import type { EngineError } from '@fluister/core/contracts/engine';

export const SAMPLE_RATE = 16000;
/** The first message from main to a new host process; it carries the MessagePort the host serves. */
export const CONNECT_MESSAGE = 'fluister-speech-host-connect';
/** Samples per audio frame: 1 s at 16 kHz. */
export const FRAME_SAMPLES = SAMPLE_RATE;
/** The longest audio one request may carry (10 minutes); anything longer is refused as invalid. */
export const MAX_AUDIO_SAMPLES = SAMPLE_RATE * 600;

/** Absolute paths of the model files, resolved by main (renderers never pass paths, §3.7). */
export interface ParakeetFiles {
  encoder: string;
  decoder: string;
  joiner: string;
  tokens: string;
}

export type ToHost =
  | { type: 'load'; id: number; files: ParakeetFiles; vadModel: string | null; threads: number }
  | { type: 'audio'; id: number; seq: number; samples: Int16Array }
  | { type: 'transcribe'; id: number; frames: number; length: number }
  | { type: 'selfTest'; id: number }
  | { type: 'unload'; id: number };

export type HostError =
  Extract<EngineError, 'engine_missing' | 'model_invalid' | 'crashed'> | 'not_loaded' | 'bad_request';

export type FromHost =
  | { type: 'ready' }
  | { type: 'loaded'; id: number; ms: number }
  | { type: 'transcribed'; id: number; text: string; ms: number }
  | { type: 'selfTested'; id: number; ms: number }
  | { type: 'unloaded'; id: number }
  | { type: 'failed'; id: number; error: HostError };

const HOST_ERRORS: readonly HostError[] = ['engine_missing', 'model_invalid', 'crashed', 'not_loaded', 'bad_request'];

type Obj = Record<string, unknown>;
const isObj = (x: unknown): x is Obj => typeof x === 'object' && x !== null && !Array.isArray(x);
const isId = (x: unknown): x is number => typeof x === 'number' && Number.isSafeInteger(x) && x >= 0;
const isCount = (x: unknown, max: number): x is number => isId(x) && x <= max;
const isMs = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x) && x >= 0;
const isPath = (x: unknown): x is string => typeof x === 'string' && x.length > 0 && x.length < 4096;

function parseFiles(x: unknown): ParakeetFiles | null {
  if (!isObj(x)) return null;
  const { encoder, decoder, joiner, tokens } = x;
  if (!isPath(encoder) || !isPath(decoder) || !isPath(joiner) || !isPath(tokens)) return null;
  return { encoder, decoder, joiner, tokens };
}

/**
 * Structured clone keeps an Int16Array an Int16Array, but a frame may also arrive as a plain ArrayBuffer or another
 * view after a transport that does not preserve the type; anything else is rejected.
 */
function parseSamples(x: unknown): Int16Array | null {
  if (x instanceof Int16Array) return x;
  if (ArrayBuffer.isView(x) && x.byteLength % 2 === 0) {
    return new Int16Array(x.buffer.slice(x.byteOffset, x.byteOffset + x.byteLength));
  }
  if (x instanceof ArrayBuffer && x.byteLength % 2 === 0) return new Int16Array(x);
  return null;
}

/** A message main sent to the host, or null if it is not one. */
export function parseToHost(x: unknown): ToHost | null {
  if (!isObj(x) || !isId(x['id'])) return null;
  const id = x['id'];
  switch (x['type']) {
    case 'load': {
      const files = parseFiles(x['files']);
      const vadModel = x['vadModel'] === null ? null : isPath(x['vadModel']) ? x['vadModel'] : undefined;
      const threads = x['threads'];
      if (files === null || vadModel === undefined || !isCount(threads, 64) || threads < 1) return null;
      return { type: 'load', id, files, vadModel, threads };
    }
    case 'audio': {
      const samples = parseSamples(x['samples']);
      if (!isCount(x['seq'], MAX_AUDIO_SAMPLES) || samples === null || samples.length > FRAME_SAMPLES) return null;
      return { type: 'audio', id, seq: x['seq'], samples };
    }
    case 'transcribe': {
      const frames = x['frames'];
      const length = x['length'];
      if (!isCount(frames, MAX_AUDIO_SAMPLES) || !isCount(length, MAX_AUDIO_SAMPLES)) return null;
      return { type: 'transcribe', id, frames, length };
    }
    case 'selfTest':
      return { type: 'selfTest', id };
    case 'unload':
      return { type: 'unload', id };
    default:
      return null;
  }
}

/** A message the host sent to main, or null if it is not one. */
export function parseFromHost(x: unknown): FromHost | null {
  if (!isObj(x)) return null;
  if (x['type'] === 'ready') return { type: 'ready' };
  if (!isId(x['id'])) return null;
  const id = x['id'];
  switch (x['type']) {
    case 'loaded':
      return isMs(x['ms']) ? { type: 'loaded', id, ms: x['ms'] } : null;
    case 'transcribed':
      return typeof x['text'] === 'string' && isMs(x['ms'])
        ? { type: 'transcribed', id, text: x['text'], ms: x['ms'] }
        : null;
    case 'selfTested':
      return isMs(x['ms']) ? { type: 'selfTested', id, ms: x['ms'] } : null;
    case 'unloaded':
      return { type: 'unloaded', id };
    case 'failed':
      return HOST_ERRORS.includes(x['error'] as HostError)
        ? { type: 'failed', id, error: x['error'] as HostError }
        : null;
    default:
      return null;
  }
}

/** Splits audio for request `id` into frames, followed by the transcribe message that closes them. */
export function toFrames(id: number, samples: Int16Array, frameSamples = FRAME_SAMPLES): ToHost[] {
  const out: ToHost[] = [];
  let seq = 0;
  for (let at = 0; at < samples.length; at += frameSamples) {
    // slice, not subarray: each frame owns its bytes, so posting it never copies the whole recording.
    out.push({ type: 'audio', id, seq: seq++, samples: samples.slice(at, at + frameSamples) });
  }
  out.push({ type: 'transcribe', id, frames: seq, length: samples.length });
  return out;
}

/**
 * Host side: collects the frames of each request and hands back the whole audio once its transcribe message
 * arrives. Frames must arrive in order, without gaps, and add up to the announced length.
 */
export class FrameAssembler {
  private readonly pending = new Map<number, { frames: Int16Array[]; length: number }>();

  /** Adds a frame. Returns false (and drops the request's frames) when it is out of order or too much audio. */
  add(msg: Extract<ToHost, { type: 'audio' }>): boolean {
    const p = this.pending.get(msg.id) ?? { frames: [], length: 0 };
    if (msg.seq !== p.frames.length || p.length + msg.samples.length > MAX_AUDIO_SAMPLES) {
      this.pending.delete(msg.id);
      return false;
    }
    p.frames.push(msg.samples);
    p.length += msg.samples.length;
    this.pending.set(msg.id, p);
    return true;
  }

  /** The request's audio, or null when frames are missing or the length does not match. Forgets the request. */
  take(msg: Extract<ToHost, { type: 'transcribe' }>): Int16Array | null {
    const p = this.pending.get(msg.id) ?? { frames: [], length: 0 };
    this.pending.delete(msg.id);
    if (p.frames.length !== msg.frames || p.length !== msg.length) return null;
    const out = new Int16Array(p.length);
    let at = 0;
    for (const f of p.frames) {
      out.set(f, at);
      at += f.length;
    }
    return out;
  }

  /** Requests with frames still waiting for their transcribe message. */
  get size(): number {
    return this.pending.size;
  }

  clear(): void {
    this.pending.clear();
  }
}

/** 16-bit PCM to the float samples sherpa-onnx expects, in [-1, 1). */
export function toFloat32(samples: Int16Array): Float32Array {
  const out = new Float32Array(samples.length);
  for (let i = 0; i < samples.length; i++) out[i] = samples[i]! / 32768;
  return out;
}
