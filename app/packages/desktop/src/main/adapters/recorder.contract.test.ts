// The S3 Recorder contract suite (SPEC §3.3, §8.2) against S14's real adapter, page session and worklet core, joined
// by an in-memory IPC with a fake microphone. recorder.e2e.ts runs the same path in Chromium with its fake device.
import { recorderSuite } from '@fluister/core/contracts/suites/index';
import { describe, it } from 'vitest';
import { createSim } from '../../../../../test-support/recorder-sim';

recorderSuite({ describe, it }, () => {
  const sim = createSim();
  return {
    recorder: sim.recorder,
    produce: (ms) => sim.produce(ms),
    async loseMic() {
      sim.tracks.at(-1)?.unplug();
      await sim.produce(0);
    },
    cleanup: () => sim.recorder.dispose(),
  };
});
