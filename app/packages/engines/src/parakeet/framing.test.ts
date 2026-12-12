// SLICES S24: framing of the speech-host messages (protocol.ts).
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  FRAME_SAMPLES,
  FrameAssembler,
  MAX_AUDIO_SAMPLES,
  parseFromHost,
  parseToHost,
  toFloat32,
  toFrames,
  type ToHost,
} from './protocol';

type Audio = Extract<ToHost, { type: 'audio' }>;
type Close = Extract<ToHost, { type: 'transcribe' }>;

const split = (msgs: ToHost[]) => ({
  frames: msgs.filter((m): m is Audio => m.type === 'audio'),
  close: msgs.find((m): m is Close => m.type === 'transcribe')!,
});

function reassemble(msgs: ToHost[]): Int16Array | null {
  const a = new FrameAssembler();
  for (const m of msgs) {
    const parsed = parseToHost(structuredClone(m));
    if (parsed === null) throw new Error(`did not parse: ${m.type}`);
    if (parsed.type === 'audio' && !a.add(parsed)) return null;
    if (parsed.type === 'transcribe') return a.take(parsed);
  }
  return null;
}

describe('toFrames', () => {
  it('cuts audio into frames of at most 1 s, numbered from 0, then closes with the length', () => {
    const msgs = toFrames(7, new Int16Array(FRAME_SAMPLES * 2 + 5));
    const { frames, close } = split(msgs);
    expect(frames.map((f) => [f.seq, f.samples.length])).toEqual([
      [0, FRAME_SAMPLES],
      [1, FRAME_SAMPLES],
      [2, 5],
    ]);
    expect(msgs[msgs.length - 1]).toEqual({ type: 'transcribe', id: 7, frames: 3, length: FRAME_SAMPLES * 2 + 5 });
    expect(close.id).toBe(7);
  });

  it('sends no frame for empty audio', () => {
    expect(toFrames(1, new Int16Array(0))).toEqual([{ type: 'transcribe', id: 1, frames: 0, length: 0 }]);
  });

  it('gives every frame its own buffer, not a view of the whole recording', () => {
    const audio = new Int16Array(FRAME_SAMPLES * 3);
    for (const f of split(toFrames(1, audio)).frames) expect(f.samples.buffer.byteLength).toBe(f.samples.byteLength);
  });

  it('round-trips any audio through structured clone and the assembler', () => {
    fc.assert(
      fc.property(
        fc.array(fc.integer({ min: -32768, max: 32767 }), { maxLength: 5000 }),
        fc.integer({ min: 1, max: 2000 }),
        (xs, size) => {
          const audio = Int16Array.from(xs);
          expect(reassemble(toFrames(3, audio, size))).toEqual(audio);
        },
      ),
    );
  });
});

describe('FrameAssembler', () => {
  const audio = Int16Array.from({ length: 2500 }, (_, i) => i);

  it('refuses a missing frame', () => {
    const msgs = toFrames(1, audio, 1000);
    expect(reassemble(msgs.filter((m) => !(m.type === 'audio' && m.seq === 1)))).toBeNull();
  });

  it('refuses frames out of order', () => {
    const msgs = toFrames(1, audio, 1000);
    [msgs[0], msgs[1]] = [msgs[1]!, msgs[0]!];
    expect(reassemble(msgs)).toBeNull();
  });

  it('refuses a length that does not match the frames', () => {
    const { frames, close } = split(toFrames(1, audio, 1000));
    const a = new FrameAssembler();
    for (const f of frames) a.add(f);
    expect(a.take({ ...close, length: close.length - 1 })).toBeNull();
    expect(a.size).toBe(0);
  });

  it('keeps requests apart', () => {
    const a = new FrameAssembler();
    const one = split(toFrames(1, Int16Array.of(1, 2, 3), 2));
    const two = split(toFrames(2, Int16Array.of(9, 8), 2));
    for (const f of [one.frames[0]!, two.frames[0]!, one.frames[1]!]) expect(a.add(f)).toBe(true);
    expect(a.take(two.close)).toEqual(Int16Array.of(9, 8));
    expect(a.take(one.close)).toEqual(Int16Array.of(1, 2, 3));
    expect(a.size).toBe(0);
  });

  it('refuses more audio than the limit', () => {
    const a = new FrameAssembler();
    const frame = new Int16Array(FRAME_SAMPLES);
    let seq = 0;
    for (; seq * FRAME_SAMPLES < MAX_AUDIO_SAMPLES; seq++)
      expect(a.add({ type: 'audio', id: 1, seq, samples: frame })).toBe(true);
    expect(a.add({ type: 'audio', id: 1, seq, samples: frame })).toBe(false);
    expect(a.size).toBe(0);
  });

  it('clear() forgets everything', () => {
    const a = new FrameAssembler();
    a.add({ type: 'audio', id: 1, seq: 0, samples: Int16Array.of(1) });
    a.clear();
    expect(a.size).toBe(0);
  });
});

describe('parseToHost', () => {
  const files = { encoder: 'C:\\m\\e.onnx', decoder: 'C:\\m\\d.onnx', joiner: 'C:\\m\\j.onnx', tokens: 'C:\\m\\t.txt' };

  it('accepts every well-formed message', () => {
    const msgs: ToHost[] = [
      { type: 'load', id: 1, files, vadModel: 'C:\\m\\silero_vad.onnx', threads: 4 },
      { type: 'load', id: 1, files, vadModel: null, threads: 1 },
      { type: 'audio', id: 2, seq: 0, samples: Int16Array.of(1, -1) },
      { type: 'transcribe', id: 2, frames: 1, length: 2 },
      { type: 'selfTest', id: 3 },
      { type: 'unload', id: 4 },
    ];
    for (const m of msgs) expect(parseToHost(structuredClone(m))).toEqual(m);
  });

  it('turns other views and ArrayBuffers of even length into Int16Array', () => {
    const bytes = new Uint8Array([1, 0, 255, 255]);
    expect(parseToHost({ type: 'audio', id: 1, seq: 0, samples: bytes })).toEqual({
      type: 'audio',
      id: 1,
      seq: 0,
      samples: Int16Array.of(1, -1),
    });
    expect(parseToHost({ type: 'audio', id: 1, seq: 0, samples: bytes.buffer })).not.toBeNull();
  });

  it('rejects anything malformed', () => {
    const bad: unknown[] = [
      null,
      'load',
      [],
      { type: 'load' },
      { type: 'nope', id: 1 },
      { type: 'selfTest', id: -1 },
      { type: 'selfTest', id: 1.5 },
      { type: 'load', id: 1, files, vadModel: null, threads: 0 },
      { type: 'load', id: 1, files, vadModel: null, threads: 65 },
      { type: 'load', id: 1, files, vadModel: 3, threads: 4 },
      { type: 'load', id: 1, files: { ...files, tokens: '' }, vadModel: null, threads: 4 },
      { type: 'load', id: 1, files: 'C:\\m', vadModel: null, threads: 4 },
      { type: 'audio', id: 1, seq: 0, samples: [1, 2] },
      { type: 'audio', id: 1, seq: 0, samples: new Uint8Array(3) },
      { type: 'audio', id: 1, seq: -1, samples: new Int16Array(1) },
      { type: 'audio', id: 1, seq: 0, samples: new Int16Array(FRAME_SAMPLES + 1) },
      { type: 'transcribe', id: 1, frames: 1 },
      { type: 'transcribe', id: 1, frames: 1, length: MAX_AUDIO_SAMPLES + 1 },
    ];
    for (const m of bad) expect(parseToHost(m)).toBeNull();
  });
});

describe('parseFromHost', () => {
  it('accepts every well-formed message', () => {
    const msgs = [
      { type: 'ready' },
      { type: 'loaded', id: 1, ms: 8000 },
      { type: 'transcribed', id: 2, text: 'And so, my fellow Americans', ms: 3600 },
      { type: 'selfTested', id: 3, ms: 500 },
      { type: 'unloaded', id: 4 },
      { type: 'failed', id: 5, error: 'model_invalid' },
    ];
    for (const m of msgs) expect(parseFromHost(m)).toEqual(m);
  });

  it('rejects anything malformed', () => {
    const bad: unknown[] = [
      undefined,
      { type: 'loaded', id: 1 },
      { type: 'loaded', id: 1, ms: -1 },
      { type: 'loaded', id: 1, ms: Number.NaN },
      { type: 'transcribed', id: 1, text: 5, ms: 1 },
      { type: 'failed', id: 1, error: 'oops' },
      { type: 'failed', id: 1, error: 'timeout' },
      { type: 'other', id: 1 },
      { type: 'unloaded' },
    ];
    for (const m of bad) expect(parseFromHost(m)).toBeNull();
  });
});

describe('toFloat32', () => {
  it('scales 16-bit samples to [-1, 1)', () => {
    expect(Array.from(toFloat32(Int16Array.of(0, 16384, -32768, 32767)))).toEqual([0, 0.5, -1, 32767 / 32768]);
  });
});
