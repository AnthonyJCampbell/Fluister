// SLICES S11: the argument builder (SPEC §4.4.3 with S1a's answers).
import fc from 'fast-check';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { cliArgs, inferenceFields, QUALITY, serverArgs, VERSION_ARGS, WHISPER_THREADS } from './args';
import { engineEnv, isPathSupported, processLaunch, spawnOptions } from './process';

const flag = (args: string[], name: string) => {
  const i = args.indexOf(name);
  return i < 0 ? undefined : args[i + 1];
};

describe('whisper-server arguments', () => {
  const args = serverArgs({ modelArg: 'ggml-base-q5_1.bin', port: 51234 });

  it('binds to the loopback address on the given port', () => {
    expect(flag(args, '--host')).toBe('127.0.0.1');
    expect(flag(args, '--port')).toBe('51234');
  });

  it('loads the model, with 4 threads (S1a)', () => {
    expect(flag(args, '-m')).toBe('ggml-base-q5_1.bin');
    expect(flag(args, '-t')).toBe(String(WHISPER_THREADS));
    expect(WHISPER_THREADS).toBe(4);
  });

  it('suppresses non-speech tokens, turns off language probabilities and prints progress', () => {
    expect(args).toContain('--suppress-nst');
    expect(args).toContain('-nlp');
    expect(args).toContain('-pp');
  });

  it('never shrinks the audio context, never turns timestamps off, never converts through ffmpeg', () => {
    for (const a of ['-ac', '--audio-ctx', '-nt', '--no-timestamps', '--convert', '--tmp-dir'])
      expect(args).not.toContain(a);
  });

  it('refuses a port that is not one', () => {
    for (const port of [0, -1, 65536, 1.5, Number.NaN]) {
      expect(() => serverArgs({ modelArg: 'm.bin', port })).toThrow(RangeError);
    }
  });
});

describe('request fields', () => {
  it('always carry the language, for every language and quality', () => {
    fc.assert(
      fc.property(
        fc.constantFrom('en', 'nl', 'auto' as const),
        fc.constantFrom('fast', 'accurate' as const),
        (language, quality) => {
          const fields = new Map(inferenceFields({ language, quality }));
          expect(fields.get('language')).toBe(language);
          expect(fields.get('response_format')).toBe('verbose_json');
        },
      ),
    );
  });

  it('fast = beam 2, best of 2; accurate = beam 5, best of 5', () => {
    const fast = new Map(inferenceFields({ language: 'en', quality: 'fast' }));
    const accurate = new Map(inferenceFields({ language: 'nl', quality: 'accurate' }));
    expect([fast.get('beam_size'), fast.get('best_of')]).toEqual(['2', '2']);
    expect([accurate.get('beam_size'), accurate.get('best_of')]).toEqual(['5', '5']);
    expect(QUALITY).toEqual({ fast: { beam: 2, best: 2 }, accurate: { beam: 5, best: 5 } });
  });

  it('keep timestamps on, suppress non-speech, start at temperature 0, and send no prompt', () => {
    const fields = inferenceFields({ language: 'en', quality: 'fast' });
    const map = new Map(fields);
    expect(map.get('no_timestamps')).toBe('false');
    expect(map.get('suppress_non_speech')).toBe('true');
    expect(map.get('temperature')).toBe('0');
    expect(fields.map(([k]) => k)).not.toContain('prompt'); // §4.4.2 step 8: no previous text fed back
    expect(fields.map(([k]) => k)).not.toContain('audio_ctx');
  });
});

describe('whisper-cli arguments (fallback)', () => {
  const base = { modelArg: 'ggml-small-q5_1.bin', wavPath: 'C:\\audio\\d1\\segment.wav' };

  it('always pass the language', () => {
    for (const language of ['en', 'nl', 'auto'] as const) {
      expect(flag(cliArgs({ ...base, language, quality: 'fast' }), '-l')).toBe(language);
    }
  });

  it('pass model, file, threads, quality, --suppress-nst and progress; no -ac, timestamps on', () => {
    const args = cliArgs({ ...base, language: 'nl', quality: 'accurate' });
    expect(flag(args, '-m')).toBe(base.modelArg);
    expect(flag(args, '-f')).toBe(base.wavPath);
    expect(flag(args, '-t')).toBe('4');
    expect(flag(args, '-bs')).toBe('5');
    expect(flag(args, '-bo')).toBe('5');
    expect(args).toContain('--suppress-nst');
    expect(args).toContain('-pp');
    for (const a of ['-ac', '-nt', '--prompt', '-of', '-oj', '-otxt']) expect(args).not.toContain(a);
    expect(flag(cliArgs({ ...base, language: 'en', quality: 'fast' }), '-bs')).toBe('2');
  });

  it('asks for the version with --version', () => {
    expect([...VERSION_ARGS]).toEqual(['--version']);
  });
});

describe('process launch', () => {
  const engineDir = path.join('C:', 'Program Files', 'Fluister', 'resources', 'whisper');
  const model = path.join(
    'C:',
    'Users',
    'Zoë ünï',
    'AppData',
    'Local',
    'Fluister',
    'models',
    'base-q5_1',
    'ggml-base-q5_1.bin',
  );

  it('cwd is always the engine folder and -m the absolute model path (D33, rule 6)', () => {
    expect(processLaunch(engineDir, model)).toEqual({ cwd: engineDir, modelArg: model });
    const ascii = path.join('C:', 'Users', 'anthony', 'AppData', 'Local', 'Fluister', 'models', 'x', 'ggml-x.bin');
    expect(processLaunch(engineDir, ascii)).toEqual({ cwd: engineDir, modelArg: ascii });
  });

  it('supports only paths of printable ASCII (D33)', () => {
    expect(isPathSupported('C:\\Users\\anthony\\AppData\\Local\\Fluister\\models\\base-q5_1\\ggml-base-q5_1.bin')).toBe(
      true,
    );
    expect(isPathSupported('C:\\Program Files (x86)\\a~b_c-d!@#$%^&()+=[]{};,.bin')).toBe(true);
    expect(isPathSupported(model)).toBe(false); // Zoë ünï
    const bad = ['C:\\Users\\José\\m.bin', 'C:\\用户\\m.bin', 'C:\\a\tb.bin', 'C:\\a\nb.bin', 'C:\\a\u007fb.bin', ''];
    for (const p of bad) {
      expect(isPathSupported(p), JSON.stringify(p)).toBe(false);
    }
  });

  it('removes every GGML_* variable, whatever its case, and keeps the rest', () => {
    const env = engineEnv({
      PATH: 'p',
      GGML_NTHREADS: '9',
      ggml_backend: 'x',
      Ggml_Foo: 'y',
      SYSTEMROOT: 'C:\\Windows',
      EMPTY: undefined,
    });
    expect(env).toEqual({ PATH: 'p', SYSTEMROOT: 'C:\\Windows' });
  });

  it('never uses a shell, never detaches, hides the window and pipes stdout and stderr', () => {
    const o = spawnOptions('C:\\x', { A: '1' });
    expect(o).toMatchObject({ cwd: 'C:\\x', env: { A: '1' }, shell: false, detached: false, windowsHide: true });
    expect(o.stdio).toEqual(['ignore', 'pipe', 'pipe']);
  });
});
