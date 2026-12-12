// The shared SpeechEngine and Vad contract suites against the fakes (SLICES S3 "Done when").
import { toneFrame } from '@fluister/core/contracts/fakes/index';
import { speechEngineSuite, vadSuite } from '@fluister/core/contracts/suites/index';
import { describe, it } from 'vitest';
import { FakeSpeechEngine } from './speech-engine';
import { FakeVad } from './vad';

const t = { describe, it };

speechEngineSuite(t, () => ({
  engine: new FakeSpeechEngine(),
  model: { id: 'base-q5_1', engine: 'whisper', files: ['builtin/base-q5_1/ggml-base-q5_1.bin'], builtIn: true },
  speech: { samples: toneFrame(1000, 8000), sampleRate: 16000 },
}));

vadSuite(t, () => ({ vad: new FakeVad(), speech: toneFrame(1000, 8000), silence: new Int16Array(16000) }));
