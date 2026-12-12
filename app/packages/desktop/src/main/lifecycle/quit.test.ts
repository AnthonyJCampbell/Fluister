// SPEC §4.11 quit: the microphone closes first, whatever hangs afterwards, and the process ends in any case.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QUIT_TIMING, runQuit, type QuitSteps } from './quit';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function steps(over: Partial<QuitSteps> = {}) {
  const calls: string[] = [];
  const all: QuitSteps = {
    closeMicrophone: () => void calls.push('closeMicrophone'),
    work: async () => void calls.push('work'),
    finish: () => void calls.push('finish'),
    exit: () => void calls.push('exit'),
    onError: () => void calls.push('error'),
    ...over,
  };
  return { all, calls };
}

describe('runQuit', () => {
  it('closes the microphone before the rest, then finishes', async () => {
    const { all, calls } = steps();
    runQuit(all);
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toEqual(['closeMicrophone', 'work', 'finish']);
  });

  it('work that hangs: the microphone is closed at once, finish after the timeout, exit after the deadline', async () => {
    const { all, calls } = steps({ work: () => new Promise<void>(() => undefined) });
    runQuit(all);
    expect(calls).toEqual(['closeMicrophone']);
    await vi.advanceTimersByTimeAsync(QUIT_TIMING.workTimeoutMs);
    expect(calls).toEqual(['closeMicrophone', 'finish']);
    // finish() (app.quit) did not end the process: the deadline does.
    await vi.advanceTimersByTimeAsync(QUIT_TIMING.exitAfterMs - QUIT_TIMING.workTimeoutMs);
    expect(calls).toEqual(['closeMicrophone', 'finish', 'exit']);
  });

  it('a microphone that cannot be closed is reported and does not stop the quit', async () => {
    const { all, calls } = steps({
      closeMicrophone: () => {
        throw new Error('boom');
      },
    });
    runQuit(all);
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toEqual(['error', 'work', 'finish']);
  });
});
