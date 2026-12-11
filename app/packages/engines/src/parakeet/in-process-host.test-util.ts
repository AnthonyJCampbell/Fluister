// Test helper: a "host process" that runs the host loop in this process over a Node MessageChannel, so engine and
// contract tests exercise the real protocol, structured clone included, without Electron. Only tests import this.
import { MessageChannel } from 'node:worker_threads';
import { runSpeechHost, type SherpaHostModule } from './host';
import type { HostProcess } from './supervisor';

export function inProcessHost(loadSherpa: () => SherpaHostModule): HostProcess {
  const { port1, port2 } = new MessageChannel();
  const exitListeners: (() => void)[] = [];
  let alive = true;
  runSpeechHost(
    {
      post: (m) => {
        if (alive) port2.postMessage(m);
      },
      onMessage: (l) => port2.on('message', l),
    },
    loadSherpa,
  );
  return {
    post: (m) => port1.postMessage(m),
    onMessage: (l) => port1.on('message', l),
    onExit: (l) => exitListeners.push(l),
    kill() {
      if (!alive) return;
      alive = false;
      port1.close();
      port2.close();
      setImmediate(() => exitListeners.forEach((l) => l()));
    },
  };
}
