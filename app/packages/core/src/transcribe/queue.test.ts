// S30: the engine queue (SPEC §4.4.2 steps 3 and 7): order, one at a time, abort mid-queue, engine error mid-queue,
// time limits from the injected clock.
import { describe, expect, it } from 'vitest';
import type { EngineError } from '../contracts/engine';
import { FakeClock } from '../contracts/fakes/clock';
import type { Result } from '../contracts/types';
import { SerialQueue, type QueueTask } from './queue';

/** A task the test settles by hand. */
interface Manual {
  task: QueueTask<string>;
  started: boolean;
  signal: AbortSignal | null;
  progress: ((f: number) => void) | null;
  resolve(r: Result<string, EngineError>): void;
}

function manual(timeoutMs = 10_000): Manual {
  let resolve!: (r: Result<string, EngineError>) => void;
  const m: Manual = {
    started: false,
    signal: null,
    progress: null,
    resolve: (r) => resolve(r),
    task: {
      timeoutMs,
      run: (signal, progress) => {
        m.started = true;
        m.signal = signal;
        m.progress = progress;
        return new Promise((r) => {
          resolve = r;
        });
      },
    },
  };
  return m;
}

const ok = (v: string): Result<string, EngineError> => ({ ok: true, value: v });
const tick = () => new Promise((r) => setTimeout(r, 0));

function setup() {
  const clock = new FakeClock();
  const log: string[] = [];
  const q = new SerialQueue<string>(clock, 60_000, {
    started: (i) => log.push(`start ${i}`),
    finished: (i, ms, waiting) => log.push(`done ${i} ${ms}ms waiting ${waiting}`),
    progress: (i, f) => log.push(`progress ${i} ${f}`),
  });
  return { clock, log, q };
}

describe('SerialQueue', () => {
  it('runs tasks one at a time, in order, and returns the results in order', async () => {
    const { q, log, clock } = setup();
    const [a, b, c] = [manual(), manual(), manual()];
    q.add(a.task);
    q.add(b.task);
    expect(a.started).toBe(true);
    expect(b.started).toBe(false);
    clock.advance(100);
    a.resolve(ok('a'));
    await tick();
    expect(b.started).toBe(true);
    q.add(c.task);
    expect(c.started).toBe(false);
    b.resolve(ok('b'));
    await tick();
    expect(c.started).toBe(true);
    const done = q.close();
    c.resolve(ok('c'));
    expect(await done).toEqual({ ok: true, value: ['a', 'b', 'c'] });
    expect(log).toEqual([
      'start 0',
      'done 0 100ms waiting 1',
      'start 1',
      'done 1 0ms waiting 1',
      'start 2',
      'done 2 0ms waiting 0',
    ]);
    expect(q.size).toBe(3);
    expect(q.done).toBe(3);
  });

  it('never runs two tasks at once, even when results arrive out of order', async () => {
    const { q } = setup();
    let running = 0;
    let most = 0;
    const order: number[] = [];
    for (let i = 0; i < 5; i++) {
      q.add({
        timeoutMs: 10_000,
        run: async () => {
          running++;
          most = Math.max(most, running);
          await new Promise((r) => setTimeout(r, 5 - i));
          order.push(i);
          running--;
          return ok(String(i));
        },
      });
    }
    expect(await q.close()).toEqual({ ok: true, value: ['0', '1', '2', '3', '4'] });
    expect(most).toBe(1);
    expect(order).toEqual([0, 1, 2, 3, 4]);
  });

  it('close() on an empty queue resolves at once with no results', async () => {
    const { q } = setup();
    expect(await q.close()).toEqual({ ok: true, value: [] });
  });

  it('abort mid-queue cancels the running task, never starts the rest, and reports cancelled', async () => {
    const { q } = setup();
    const [a, b, c] = [manual(), manual(), manual()];
    q.add(a.task);
    q.add(b.task);
    q.add(c.task);
    a.resolve(ok('a'));
    await tick();
    const done = q.close();
    q.abort();
    expect(b.signal?.aborted).toBe(true);
    expect(await done).toEqual({ ok: false, error: 'cancelled' });
    b.resolve(ok('late')); // ignored
    await tick();
    expect(c.started).toBe(false);
    q.add(manual().task); // ignored after abort
    expect(q.size).toBe(3);
  });

  it('an engine error mid-queue stops the queue with that error', async () => {
    const { q } = setup();
    const [a, b, c] = [manual(), manual(), manual()];
    q.add(a.task);
    q.add(b.task);
    q.add(c.task);
    a.resolve(ok('a'));
    await tick();
    b.resolve({ ok: false, error: 'crashed' });
    expect(await q.close()).toEqual({ ok: false, error: 'crashed' });
    expect(b.signal?.aborted).toBe(true);
    expect(c.started).toBe(false);
  });

  it('a task that throws or rejects counts as crashed', async () => {
    const { q } = setup();
    q.add({ timeoutMs: 1000, run: () => Promise.reject(new Error('boom')) });
    expect(await q.close()).toEqual({ ok: false, error: 'crashed' });
    const second = setup().q;
    second.add({
      timeoutMs: 1000,
      run: () => {
        throw new Error('sync boom');
      },
    });
    expect(await second.close()).toEqual({ ok: false, error: 'crashed' });
  });

  it('aborts a task that runs past its time limit with timeout', async () => {
    const { q, clock } = setup();
    const a = manual(5000);
    q.add(a.task);
    const done = q.close();
    clock.advance(4999);
    expect(a.signal?.aborted).toBe(false);
    clock.advance(1);
    expect(a.signal?.aborted).toBe(true);
    expect(await done).toEqual({ ok: false, error: 'timeout' });
    expect(clock.pending()).toBe(0);
  });

  it('aborts after 60 s without progress, once the task has reported progress', async () => {
    const { q, clock, log } = setup();
    const a = manual(1_000_000);
    q.add(a.task);
    const done = q.close();
    clock.advance(100_000); // no progress reported yet: no limit
    expect(a.signal?.aborted).toBe(false);
    a.progress?.(0.2);
    clock.advance(59_000);
    a.progress?.(1.7); // clamped to 1, and re-arms the limit
    clock.advance(59_000);
    expect(a.signal?.aborted).toBe(false);
    clock.advance(1000);
    expect(await done).toEqual({ ok: false, error: 'no_progress' });
    expect(log).toContain('progress 0 0.2');
    expect(log).toContain('progress 0 1');
    expect(clock.pending()).toBe(0);
  });

  it('clears its timers when a task finishes in time, and ignores progress after that', async () => {
    const { q, clock, log } = setup();
    const a = manual(5000);
    q.add(a.task);
    a.progress?.(0.5);
    a.resolve(ok('a'));
    await tick();
    expect(clock.pending()).toBe(0);
    a.progress?.(0.9);
    expect(log.filter((l) => l.startsWith('progress'))).toEqual(['progress 0 0.5']);
    expect(await q.close()).toEqual({ ok: true, value: ['a'] });
  });

  it('a result that arrives after the timeout is ignored', async () => {
    const { q, clock } = setup();
    const [a, b] = [manual(1000), manual()];
    q.add(a.task);
    q.add(b.task);
    clock.advance(1000);
    a.resolve(ok('late'));
    expect(await q.close()).toEqual({ ok: false, error: 'timeout' });
    expect(b.started).toBe(false);
  });
});
