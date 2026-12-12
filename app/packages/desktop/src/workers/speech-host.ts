// utilityProcess entry of the speech host (SPEC §4.4.4), built to dist/workers/speech-host.cjs. Main sends one
// connect message carrying a MessagePort; the host loop (engines/src/parakeet/host.ts) serves that port.
// sherpa-onnx-node is loaded on the first model load, so a missing native module is an answer (engine_missing),
// not a crash.
import { runSpeechHost, type SherpaHostModule } from '@fluister/engines/parakeet/host';
import { CONNECT_MESSAGE } from '@fluister/engines/parakeet/protocol';

process.parentPort.once('message', (event) => {
  const port = event.ports[0];
  if (event.data !== CONNECT_MESSAGE || port === undefined) {
    process.exit(1);
    return;
  }
  runSpeechHost(
    {
      post: (message) => port.postMessage(message),
      onMessage: (listener) => port.on('message', (e) => listener(e.data)),
    },
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- native module, loaded lazily on purpose
    () => require('sherpa-onnx-node') as SherpaHostModule,
  );
  port.start();
});
