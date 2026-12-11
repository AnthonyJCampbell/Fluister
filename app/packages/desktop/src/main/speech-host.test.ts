// createSpeechHost: what it logs (SPEC §6: speech_host_restarted, nothing else from the host), and the worker path.
import path from 'node:path';
import type { HostProcess } from '@fluister/engines/parakeet/supervisor';
import { describe, expect, it, vi } from 'vitest';
import { createSpeechHost, speechHostWorkerPath } from './speech-host';

function fakeProcess() {
  const exits: (() => void)[] = [];
  const proc: HostProcess = {
    post: () => undefined,
    onMessage: () => undefined,
    onExit: (l) => void exits.push(l),
    kill: () => undefined,
  };
  return { proc, die: () => exits.forEach((l) => l()) };
}

describe('createSpeechHost', () => {
  it('logs speech_host_restarted for each restart, and an error once when it gives up', () => {
    const logger = { event: vi.fn(), error: vi.fn() };
    const procs: ReturnType<typeof fakeProcess>[] = [];
    const host = createSpeechHost({
      workerPath: 'unused',
      logger,
      spawn: () => {
        const p = fakeProcess();
        procs.push(p);
        return p.proc;
      },
    });
    host.start();
    procs[0]!.die();
    expect(logger.event.mock.calls).toEqual([['speech_host_restarted']]);
    for (let i = 1; i < 5; i++) procs[i]!.die();
    expect(logger.event).toHaveBeenCalledTimes(4);
    expect(logger.error.mock.calls).toEqual([['crashed']]);
    expect(host.stopped()).toBe(true);
  });

  it('finds the worker next to the built main', () => {
    expect(speechHostWorkerPath(path.join('C:', 'app'))).toBe(
      path.join('C:', 'app', 'dist', 'workers', 'speech-host.cjs'),
    );
  });
});
