// Test-only speech host worker for host-restart.e2e.ts, bundled by that test: the real host loop with the stand-in
// for sherpa-onnx. Each decode of non-silent audio takes FLUISTER_FAKE_DECODE_MS (read when the process
// starts), so the self-test (silence) stays quick.
import { fakeSherpa } from '@fluister/engines/parakeet/fake-sherpa.test-util';
import { runSpeechHost } from '@fluister/engines/parakeet/host';
import { CONNECT_MESSAGE } from '@fluister/engines/parakeet/protocol';

const decodeMs = Number(process.env['FLUISTER_FAKE_DECODE_MS'] ?? '5');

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
    () => fakeSherpa({ decodeMs: (heard) => (heard ? decodeMs : 5) }),
  );
  port.start();
});
