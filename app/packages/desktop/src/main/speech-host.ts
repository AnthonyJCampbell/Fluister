// The speech host (SPEC §3.5, §4.4.4): VAD and Parakeet in an Electron utilityProcess, so a native crash cannot take
// the app down. This file forks it, hands it one end of a MessageChannelMain, and keeps it running through
// superviseHost (restart after a crash, `speech_host_restarted` in the log, a crash-loop limit).
//
// The worker is dist/workers/speech-host.cjs (src/workers/speech-host.ts). Its stdout and stderr are ignored: native
// code may print, and nothing may reach the console (rule §2.1).
//
// S16 wires it: `const host = createSpeechHost({ workerPath: speechHostWorkerPath(appRoot), logger })`,
// `host.start()`, `new ParakeetEngine(host, …)`, and `host.stop()` on quit.
import path from 'node:path';
import type { Logger } from '@fluister/core/contracts/ports';
import { CONNECT_MESSAGE } from '@fluister/engines/parakeet/protocol';
import { type HostProcess, superviseHost, type SupervisedHost } from '@fluister/engines/parakeet/supervisor';
import { MessageChannelMain, utilityProcess } from 'electron';

export const SPEECH_HOST_SERVICE_NAME = 'Fluister speech host';

/** dist/workers/speech-host.cjs next to the built main (inside app.asar when packaged; Electron reads it there). */
export function speechHostWorkerPath(appRoot: string): string {
  return path.join(appRoot, 'dist', 'workers', 'speech-host.cjs');
}

export interface ForkOptions {
  workerPath: string;
  /** Environment for the worker (default: this process's). */
  env?: Record<string, string>;
}

/** Forks one host process and connects to it over a fresh MessageChannelMain. */
export function forkSpeechHost(options: ForkOptions): HostProcess {
  const child = utilityProcess.fork(options.workerPath, [], {
    serviceName: SPEECH_HOST_SERVICE_NAME,
    stdio: 'ignore',
    ...(options.env === undefined ? {} : { env: options.env }),
  });
  const { port1, port2 } = new MessageChannelMain();
  // Listen before start(): a port delivers what it queued as soon as it starts.
  const listeners: ((data: unknown) => void)[] = [];
  port1.on('message', (event) => listeners.forEach((l) => l(event.data)));
  port1.start();
  child.postMessage(CONNECT_MESSAGE, [port2]);
  let exited = false;
  return {
    get pid() {
      return child.pid;
    },
    post: (message) => port1.postMessage(message),
    onMessage: (listener) => void listeners.push(listener),
    onExit(listener) {
      child.once('exit', () => {
        exited = true;
        port1.close();
        listener();
      });
    },
    kill() {
      if (!exited) child.kill();
    },
  };
}

export interface SpeechHostOptions extends ForkOptions {
  logger: Logger;
  /** For tests: how a host is started (default forkSpeechHost). */
  spawn?: () => HostProcess;
}

/** The supervised speech host. Call start() once at start-up and stop() on quit. */
export function createSpeechHost(options: SpeechHostOptions): SupervisedHost {
  return superviseHost({
    spawn: options.spawn ?? (() => forkSpeechHost(options)),
    onRestart: () => options.logger.event('speech_host_restarted'),
    // The engine then answers `crashed`, which the dictation shows as transcribe_failed.
    onGiveUp: () => options.logger.error('crashed'),
  });
}
