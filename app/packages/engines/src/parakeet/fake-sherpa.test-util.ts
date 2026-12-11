// Test helper: a stand-in for sherpa-onnx-node with the shape the host uses. The recogniser "hears" any audio that is
// not silent and answers with a fixed text after `decodeMs`; a model path containing "missing" fails to load.
// Used by unit and contract tests and by the host-restart e2e's fake worker. Never shipped.
import type { SherpaVadHandle } from '../vad/sherpa-vad';
import type { SherpaHostModule, SherpaRecognizer, SherpaStream } from './host';

export const FAKE_TEXT = 'Fake Parakeet heard you.';

export interface FakeSherpaOptions {
  /** How long a decode takes (default 5 ms). Read at each decode, so tests may change it. */
  decodeMs?: () => number;
  text?: string;
}

export function fakeSherpa(options: FakeSherpaOptions = {}): SherpaHostModule & { decodes: number } {
  const mod = {
    decodes: 0,
    OfflineRecognizer: {
      async createAsync(config: { modelConfig: { tokens: string; transducer: Record<string, string> } }) {
        const paths = [config.modelConfig.tokens, ...Object.values(config.modelConfig.transducer)];
        if (paths.some((p) => p.includes('missing'))) throw new Error('cannot open model');
        const recognizer: SherpaRecognizer = {
          createStream() {
            const s = { heard: false } as SherpaStream & { heard: boolean };
            s.acceptWaveform = ({ samples }) => {
              s.heard = samples.some((x) => x !== 0);
            };
            return s;
          },
          async decodeAsync() {
            mod.decodes++;
            await new Promise((resolve) => setTimeout(resolve, options.decodeMs?.() ?? 5));
          },
          getResult: (s) => ({
            text: (s as SherpaStream & { heard: boolean }).heard ? (options.text ?? FAKE_TEXT) : '',
          }),
        };
        return recognizer;
      },
    },
    Vad: class implements SherpaVadHandle {
      constructor(config: { sileroVad: { model: string } }) {
        if (config.sileroVad.model.includes('missing')) throw new Error('cannot open model');
      }
      acceptWaveform(): void {}
      isEmpty = () => true;
      isDetected = () => false;
      front(): { start: number; samples: Float32Array } {
        throw new Error('empty');
      }
      pop(): void {}
      flush(): void {}
    },
  };
  return mod;
}
