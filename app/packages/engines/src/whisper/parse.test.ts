// SLICES S11: the output parser. The verbose_json and stderr samples are trimmed copies of what whisper.cpp b5907
// (1.9.6) printed for the public jfk.wav; the non-ASCII ones are synthetic.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  languageCode,
  parseCliLanguage,
  parseCliText,
  parseCpuVariant,
  parseProgress,
  parseVersion,
  parseVerboseJson,
  saysModelFailed,
} from './parse';
import { encodeWav } from './wav';

const JFK_VERBOSE = JSON.stringify({
  task: 'transcribe',
  language: 'english',
  duration: 11.0,
  text: ' And so, my fellow Americans, ask not what your country can\n do for you, ask what you can do for your country.\n',
  segments: [
    {
      id: 0,
      text: ' And so, my fellow Americans, ask not what your country can',
      start: 0.0,
      end: 6.640000000000001,
      tokens: [400, 370, 11],
      words: [{ word: ' And', start: 0.32, end: 0.37, t_dtw: -1, probability: 0.72 }],
      temperature: 0.0,
      avg_logprob: -0.2079775631427765,
      no_speech_prob: 0.05581430718302727,
    },
    {
      id: 1,
      text: ' do for you, ask what you can do for your country.',
      start: 6.640000000000001,
      end: 10.96,
      tokens: [360],
      words: [],
      temperature: 0.0,
      avg_logprob: -0.15,
      no_speech_prob: 0.01,
    },
  ],
  detected_language: 'english',
  detected_language_probability: 0.9514145255088806,
  language_probabilities: { en: 0.9514145255088806, nl: 0.01, de: 0.005 },
});

describe('verbose_json (whisper-server)', () => {
  it('gives segments with text, no-speech probability and average log-probability', () => {
    const r = parseVerboseJson(JFK_VERBOSE);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.segments).toEqual([
      {
        text: 'And so, my fellow Americans, ask not what your country can',
        noSpeechProb: 0.05581430718302727,
        avgLogprob: -0.2079775631427765,
      },
      { text: 'do for you, ask what you can do for your country.', noSpeechProb: 0.01, avgLogprob: -0.15 },
    ]);
  });

  it('turns the language name into its code and keeps the detection probability', () => {
    const r = parseVerboseJson(JFK_VERBOSE);
    expect(r.ok && r.value.language).toBe('en');
    expect(r.ok && r.value.languageProbability).toBeCloseTo(0.9514, 3);
    expect(r.ok && r.value.speechMs).toBeNull();
  });

  it('works with -nlp (no probabilities): language only', () => {
    const r = parseVerboseJson(
      JSON.stringify({ task: 'transcribe', language: 'dutch', duration: 2, segments: [{ text: ' Hallo.' }] }),
    );
    expect(r).toEqual({ ok: true, value: { language: 'nl', speechMs: null, segments: [{ text: 'Hallo.' }] } });
  });

  it('takes the top probability when only language_probabilities is there', () => {
    const r = parseVerboseJson(
      JSON.stringify({ language: 'dutch', segments: [], language_probabilities: { nl: 0.83, en: 0.1 } }),
    );
    expect(r.ok && r.value.languageProbability).toBe(0.83);
  });

  it('keeps non-ASCII text intact (UTF-8)', () => {
    const text = ' Ik heb één idee voor het café, en twee ideeën — Zoë ünï.';
    const r = parseVerboseJson(JSON.stringify({ language: 'dutch', segments: [{ text, no_speech_prob: 0.1 }] }));
    expect(r.ok && r.value.segments[0]?.text).toBe('Ik heb één idee voor het café, en twee ideeën — Zoë ünï.');
  });

  it('strips no text of its own: timestamps are fields, not text; newlines and runs of spaces collapse', () => {
    const r = parseVerboseJson(
      JSON.stringify({ language: 'english', segments: [{ text: '  Hello\n  world  ', start: 1, end: 2 }] }),
    );
    expect(r.ok && r.value.segments).toEqual([{ text: 'Hello world' }]);
  });

  it('drops empty segments and gives no segments for silence', () => {
    const r = parseVerboseJson(JSON.stringify({ language: 'english', segments: [{ text: '   ' }, { text: '' }] }));
    expect(r.ok && r.value.segments).toEqual([]);
  });

  it('leaves out scores that are missing or not finite numbers', () => {
    const r = parseVerboseJson(
      JSON.stringify({ language: 'english', segments: [{ text: 'a', no_speech_prob: 'x', avg_logprob: null }] }),
    );
    expect(r.ok && r.value.segments).toEqual([{ text: 'a' }]);
  });

  it('calls everything else garbage', () => {
    for (const body of [
      '',
      'not json{',
      'Invalid request',
      '<html>error</html>',
      'null',
      '[]',
      '{"text":"only text"}',
      '{"segments":"x"}',
      '{"segments":[1]}',
      '{"segments":[{"text":5}]}',
      '{"error":"failed to process audio"}',
    ]) {
      expect(parseVerboseJson(body), body).toEqual({ ok: false, error: 'garbage' });
    }
  });

  it('never throws on any input', () => {
    fc.assert(
      fc.property(fc.oneof(fc.string(), fc.json()), (s) => {
        const r = parseVerboseJson(s);
        expect(typeof r.ok).toBe('boolean');
      }),
    );
  });
});

describe('language codes', () => {
  it('maps whisper names and codes; unknown gives ""', () => {
    expect(languageCode('english')).toBe('en');
    expect(languageCode('Dutch')).toBe('nl');
    expect(languageCode('nl')).toBe('nl');
    expect(languageCode('haitian creole')).toBe('ht');
    expect(languageCode('klingon')).toBe('');
    expect(languageCode(undefined)).toBe('');
    expect(languageCode(3)).toBe('');
  });
});

describe('cli text (whisper-cli fallback)', () => {
  it('strips the timestamps and keeps one segment per line', () => {
    const out =
      '\n[00:00:00.000 --> 00:00:06.640]   And so, my fellow Americans, ask not what your country can\r\n' +
      '[00:00:06.640 --> 00:00:10.960]   do for you, ask what you can do for your country.\n';
    expect(parseCliText(out)).toEqual({
      ok: true,
      value: [
        { text: 'And so, my fellow Americans, ask not what your country can' },
        { text: 'do for you, ask what you can do for your country.' },
      ],
    });
  });

  it('keeps non-ASCII text and long timestamps (over 99 hours is not a concern, but 3-digit hours parse)', () => {
    const r = parseCliText('[100:00:00.000 --> 100:00:01.000]   één café\n');
    expect(r).toEqual({ ok: true, value: [{ text: 'één café' }] });
  });

  it('gives no segments for empty output', () => {
    expect(parseCliText('')).toEqual({ ok: true, value: [] });
    expect(parseCliText('\n\n')).toEqual({ ok: true, value: [] });
    expect(parseCliText('[00:00:00.000 --> 00:00:01.000]   \n')).toEqual({ ok: true, value: [] });
  });

  it('calls output with other lines garbage', () => {
    for (const out of [
      'hello',
      '\u0000\u0001binary',
      '[00:00 --> 00:01] x',
      'error: failed\n[00:00:00.000 --> 00:00:01.000] x',
    ]) {
      expect(parseCliText(out), JSON.stringify(out)).toEqual({ ok: false, error: 'garbage' });
    }
  });
});

describe('stderr lines', () => {
  it('reads progress as a fraction', () => {
    expect(parseProgress('whisper_print_progress_callback: progress =  36%')).toBe(0.36);
    expect(parseProgress('whisper_print_progress_callback: progress = 100%')).toBe(1);
    expect(parseProgress('whisper_print_progress_callback: progress = 0%')).toBe(0);
    expect(parseProgress('whisper_init_state: kv self size  =    6.29 MB')).toBeNull();
    expect(parseProgress('progress = 250%')).toBeNull();
  });

  it('reads the CPU variant without the path', () => {
    const stderr =
      'load_backend: loaded BLAS backend from C:\\Users\\Zoë ünï\\AppData\\Local\\x\\ggml-blas.dll\n' +
      'load_backend: loaded CPU backend from C:\\Users\\Zoë ünï\\AppData\\Local\\x\\ggml-cpu-haswell.dll\n';
    expect(parseCpuVariant(stderr)).toBe('haswell');
    expect(parseCpuVariant('load_backend: loaded CPU backend from C:\\x\\ggml-cpu.dll')).toBe('cpu');
    expect(parseCpuVariant('nothing here')).toBeNull();
  });

  it("reads whisper-cli's auto-detected language", () => {
    expect(parseCliLanguage('whisper_full_with_state: auto-detected language: en (p = 0.951415)')).toEqual({
      language: 'en',
      probability: 0.951415,
    });
    expect(parseCliLanguage('main: processing … lang = nl')).toBeNull();
  });

  it('reads the version', () => {
    expect(parseVersion('whisper.cpp version: 1.9.6\n')).toBe('1.9.6');
    expect(parseVersion('whisper.cpp fake 0.0.0 (fluister test fixture)')).toBe('0.0.0');
    expect(parseVersion('usage: …')).toBeNull();
  });

  it("recognises the server's model errors", () => {
    expect(saysModelFailed('whisper_init_from_file_with_params_no_state: failed to load model')).toBe(true);
    expect(saysModelFailed('error: failed to initialize whisper context')).toBe(true);
    expect(saysModelFailed('whisper server listening at http://127.0.0.1:8080')).toBe(false);
  });
});

describe('WAV encoding', () => {
  it('writes a 44-byte PCM header and little-endian samples', () => {
    const wav = encodeWav({ samples: Int16Array.from([0, 1, -1, 32767, -32768]), sampleRate: 16000 });
    const v = new DataView(wav.buffer);
    const ascii = (a: number, n: number) => String.fromCharCode(...wav.subarray(a, a + n));
    expect(ascii(0, 4)).toBe('RIFF');
    expect(ascii(8, 4)).toBe('WAVE');
    expect(ascii(36, 4)).toBe('data');
    expect(v.getUint32(4, true)).toBe(36 + 10);
    expect(v.getUint16(22, true)).toBe(1);
    expect(v.getUint32(24, true)).toBe(16000);
    expect(v.getUint16(34, true)).toBe(16);
    expect(v.getUint32(40, true)).toBe(10);
    expect([0, 1, 2, 3, 4].map((i) => v.getInt16(44 + 2 * i, true))).toEqual([0, 1, -1, 32767, -32768]);
  });
});
