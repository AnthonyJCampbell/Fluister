// SLICES S11: the shared SpeechEngine contract suite against WhisperEngine: with the fake whisper-server and with
// fake-whisper (always run), and with the real whisper-server and base model when they are in the dev cache.
import path from 'node:path';
import type { InstalledModel, Pcm } from '@fluister/core/contracts/engine';
import { speechEngineSuite } from '@fluister/core/contracts/suites/index';
import { describe, it } from 'vitest';
import { clipPath, ENVIRONMENT_SKIPPED, getClip } from '../../../../test-support/fixtures';
import { readWav16k } from '../vad/engine-files.test-util';
import { WhisperEngine } from './engine';
import { cachedEngineDir, cachedWhisperModel } from './real-engine.test-util';
import { makeRig } from './whisper.fake-binary.test-util';

const tone: Pcm = {
  samples: Int16Array.from({ length: 16000 }, (_, i) => Math.round(8000 * Math.sin(i / 5))),
  sampleRate: 16000,
};

describe('WhisperEngine (server) with a fake whisper-server', () => {
  speechEngineSuite({ describe, it }, () => {
    const rig = makeRig();
    // The fake answers after 300 ms, so "aborted while working" really aborts a running request.
    rig.control({ sleepMs: 300 });
    return { engine: new WhisperEngine(rig.options()), model: rig.model, speech: tone, cleanup: () => rig.cleanup() };
  });
});

describe('WhisperEngine (cli fallback) with fake-whisper', () => {
  speechEngineSuite({ describe, it }, () => {
    const rig = makeRig();
    return {
      engine: new WhisperEngine(rig.options({ mode: 'cli', env: { FAKE_WHISPER_SLEEP_MS: '300' } })),
      model: rig.model,
      speech: tone,
      cleanup: () => rig.cleanup(),
    };
  });
});

describe('WhisperEngine (server) with the real engine and base model', () => {
  const engineDir = cachedEngineDir();
  const base = cachedWhisperModel('base-q5_1');
  const jfk = clipPath(getClip('jfk'));
  const t = {
    describe,
    it: (name: string, fn: () => void | Promise<void>) =>
      it(
        name,
        async (ctx) => {
          if (engineDir === null || base === null || jfk === null) {
            const note = `${ENVIRONMENT_SKIPPED}: whisper engine or base-q5_1 not in the dev cache (npm run fetch:engine, fetch:models)`;
            console.warn(note);
            ctx.skip(note);
          }
          await fn();
        },
        180_000,
      ),
  };
  speechEngineSuite(t, () => ({
    engine: new WhisperEngine({
      mode: 'server',
      engineDir: engineDir!,
      resolveFile: (_m: InstalledModel, f: string) => path.join(base!.root, f),
    }),
    model: base!.model,
    speech: { samples: readWav16k(jfk!), sampleRate: 16000 },
  }));
});
