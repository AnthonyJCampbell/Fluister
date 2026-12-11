// SLICES S24: the shared Vad contract suite against SherpaVad with the real Silero model (when cached).
import { vadSuite } from '@fluister/core/contracts/suites/index';
import { describe, it } from 'vitest';
import { clipPath, ENVIRONMENT_SKIPPED, getClip } from '../../../../test-support/fixtures';
import { cachedModelFile, loadSherpa, readWav16k, VAD_ID } from './engine-files.test-util';
import { SherpaVad, type SherpaVadModule } from './sherpa-vad';

const model = cachedModelFile(VAD_ID, 'silero_vad.onnx');
const jfk = clipPath(getClip('jfk'));

describe('SherpaVad (Silero, real model)', () => {
  // Tests never pass silently without their model (SPEC §8.2): each one reports ENVIRONMENT-SKIPPED instead.
  const t = {
    describe,
    it: (name: string, fn: () => void | Promise<void>) =>
      it(name, async (ctx) => {
        if (model === null || jfk === null) {
          const note = `${ENVIRONMENT_SKIPPED}: silero_vad.onnx not in the dev cache (npm run fetch:models)`;
          console.warn(note);
          ctx.skip(note);
        }
        await fn();
      }),
  };
  vadSuite(t, () => ({
    vad: new SherpaVad({ sherpa: loadSherpa<SherpaVadModule>(), model: model! }),
    // "And so, my fellow Americans": the first 2.4 s of jfk.wav.
    speech: readWav16k(jfk!).subarray(0, 16000 * 2.4),
    silence: new Int16Array(16000),
  }));
});
