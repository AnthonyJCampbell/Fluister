// SPEC §4.4.2 steps 3 and 7: the engine works through the segments strictly in order, one at a time, while
// recording continues. Each task gets a time limit and (once it reports progress) a no-progress limit from the
// injected Clock. The first engine error stops the queue; abort cancels the running task and drops the rest.
import type { EngineError } from '../contracts/engine';
import type { Clock } from '../contracts/ports';
import type { Result } from '../contracts/types';

export interface QueueTask<T> {
  /** Runs the task. It must settle soon after `signal` aborts; a result after that is ignored. */
  run(signal: AbortSignal, progress: (fraction: number) => void): Promise<Result<T, EngineError>>;
  /** Abort with `timeout` after this long. */
  timeoutMs: number;
}

export interface QueueEvents {
  /** A task started. */
  started?(index: number): void;
  /** A task reported progress (0..1). */
  progress?(index: number, fraction: number): void;
  /** A task finished well; `ms` by the clock; `waiting` = tasks queued behind it. */
  finished?(index: number, ms: number, waiting: number): void;
}

type Outcome<T> = Result<T[], EngineError>;

export class SerialQueue<T> {
  private readonly tasks: QueueTask<T>[] = [];
  private readonly results: T[] = [];
  private running: { controller: AbortController; settle: (r: Result<T, EngineError>) => void } | null = null;
  private failed: EngineError | null = null;
  private closed = false;
  private waiters: ((r: Outcome<T>) => void)[] = [];

  constructor(
    private readonly clock: Clock,
    private readonly noProgressTimeoutMs: number,
    private readonly events: QueueEvents = {},
  ) {}

  /** Tasks added so far. */
  get size(): number {
    return this.tasks.length;
  }

  /** Tasks finished well so far. */
  get done(): number {
    return this.results.length;
  }

  /** The results of the tasks finished well so far, in order (also after an error: §4.1 "Cut short"). */
  get finished(): readonly T[] {
    return [...this.results];
  }

  /** The error that stopped the queue (`cancelled` after abort), or null. */
  get error(): EngineError | null {
    return this.failed;
  }

  /** Queues a task; it starts as soon as every earlier one has finished. Ignored after an error, abort or close. */
  add(task: QueueTask<T>): void {
    if (this.failed !== null || this.closed) return;
    this.tasks.push(task);
    this.pump();
  }

  /** No more tasks will come. Resolves with every result in order, or the first error. */
  close(): Promise<Outcome<T>> {
    this.closed = true;
    return new Promise((resolve) => {
      this.waiters.push(resolve);
      this.settleWaiters();
    });
  }

  /** Cancels the running task and drops the rest. Waiters get `cancelled`. */
  abort(): void {
    this.fail('cancelled');
  }

  private pump(): void {
    if (this.running !== null || this.failed !== null) return;
    const index = this.results.length;
    const task = this.tasks[index];
    if (task === undefined) {
      this.settleWaiters();
      return;
    }
    this.start(index, task);
  }

  private start(index: number, task: QueueTask<T>): void {
    const controller = new AbortController();
    const began = this.clock.now();
    const cleanups: (() => void)[] = [];
    let settled = false;
    const settle = (r: Result<T, EngineError>): void => {
      if (settled) return;
      settled = true;
      for (const stop of cleanups) stop();
      if (this.running?.controller !== controller) return; // aborted: fail() has dealt with it
      this.running = null;
      if (!r.ok) {
        controller.abort();
        this.fail(r.error);
        return;
      }
      this.results.push(r.value);
      this.events.finished?.(index, this.clock.now() - began, this.tasks.length - this.results.length);
      this.pump();
    };
    this.running = { controller, settle };
    cleanups.push(this.clock.setTimeout(() => settle({ ok: false, error: 'timeout' }), task.timeoutMs));
    let stopNoProgress: (() => void) | null = null;
    cleanups.push(() => stopNoProgress?.());
    const progress = (f: number): void => {
      if (settled) return;
      stopNoProgress?.();
      stopNoProgress = this.clock.setTimeout(
        () => settle({ ok: false, error: 'no_progress' }),
        this.noProgressTimeoutMs,
      );
      this.events.progress?.(index, Math.min(1, Math.max(0, f)));
    };
    this.events.started?.(index);
    let pending: Promise<Result<T, EngineError>>;
    try {
      pending = task.run(controller.signal, progress);
    } catch {
      pending = Promise.resolve({ ok: false, error: 'crashed' });
    }
    pending.then(settle, () => settle({ ok: false, error: 'crashed' }));
  }

  private fail(error: EngineError): void {
    if (this.failed !== null) return;
    this.failed = error;
    const r = this.running;
    this.running = null;
    if (r !== null) {
      r.controller.abort();
      r.settle({ ok: false, error });
    }
    this.settleWaiters();
  }

  private settleWaiters(): void {
    let outcome: Outcome<T> | null = null;
    if (this.failed !== null) outcome = { ok: false, error: this.failed };
    else if (this.closed && this.running === null && this.results.length === this.tasks.length)
      outcome = { ok: true, value: [...this.results] };
    if (outcome === null) return;
    const w = this.waiters;
    this.waiters = [];
    for (const resolve of w) resolve(outcome);
  }
}
