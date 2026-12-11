// SLICES S24: the shared SpeechEngine contract suite against ParakeetEngine, through the real host loop and protocol:
// once with a stand-in for sherpa-onnx (always runs) and once with the real model (when it is in the dev cache).
import path from 'node:path';
import type { InstalledModel } from '@fluister/core/contracts/engine';
import { speechEngineSuite } from '@fluister/core/contracts/suites/index';
import { describe, it } from 'vitest';
import { clipPath, ENVIRONMENT_SKIPPED, getClip } from '../../../../test-support/fixtures';
import {
  cachedSpeechModels,
  loadSherpa,
  PARAKEET_FILES,
  PARAKEET_ID,
  readWav16k,
  STUB_VAD_MODEL,
} from '../vad/engine-files.test-util';
import { ParakeetEngine } from './engine';
import { fakeSherpa } from './fake-sherpa.test-util';
import type { SherpaHostModule, SherpaRecognizer } from './host';
import { inProcessHost } from './in-process-host.test-util';
import { superviseHost } from './supervisor';

const model: InstalledModel = {
  id: PARAKEET_ID,
  engine: 'parakeet',
  files: PARAKEET_FILES.map((f) => `${PARAKEET_ID}/${f}`),
  builtIn: false,
};

function harness(sherpa: () => SherpaHostModule, root: string, vad: string | null, speech: Int16Array) {
  const host = superviseHost({ spawn: () => inProcessHost(sherpa) });
  host.start();
  return {
    engine: new ParakeetEngine(host, {
      resolveFile: (_m: InstalledModel, f: string) => path.join(root, f),
      vadModel: vad,
      threads: 4,
    }),
    model,
    speech: { samples: speech, sampleRate: 16000 as const },
    cleanup: () => host.stop(),
  };
}

describe('ParakeetEngine with a stand-in for sherpa-onnx', () => {
  const tone = Int16Array.from({ length: 16000 }, (_, i) => Math.round(8000 * Math.sin(i / 5)));
  speechEngineSuite({ describe, it }, () => harness(() => fakeSherpa(), 'C:\\models', STUB_VAD_MODEL, tone));
});

describe('ParakeetEngine with the real model', () => {
  const cached = cachedSpeechModels();
  const jfk = clipPath(getClip('jfk'));
  // Loading Parakeet takes about 10 s: every test shares one recogniser, as a warm engine would.
  const recognizers = new Map<string, Promise<SherpaRecognizer>>();
  const sherpa = (): SherpaHostModule => {
    const real = loadSherpa<SherpaHostModule>();
    return {
      ...real,
      Vad: real.Vad,
      OfflineRecognizer: {
        createAsync(config) {
          const key = JSON.stringify(config);
          if (!recognizers.has(key)) recognizers.set(key, real.OfflineRecognizer.createAsync(config));
          return recognizers.get(key)!;
        },
      },
    };
  };
  const t = {
    describe,
    it: (name: string, fn: () => void | Promise<void>) =>
      it(
        name,
        async (ctx) => {
          if (cached === null || jfk === null) {
            const note = `${ENVIRONMENT_SKIPPED}: Parakeet or the VAD not in the dev cache (npm run fetch:models)`;
            console.warn(note);
            ctx.skip(note);
          }
          await fn();
        },
        180_000,
      ),
  };
  speechEngineSuite(t, () => harness(sherpa, cached!.root, cached!.vad, readWav16k(jfk!)));
});
