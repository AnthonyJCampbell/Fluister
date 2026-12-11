// Keeps one speech host running (SPEC §3.5, §4.4.4): starts it, passes messages, and starts a fresh one when it exits
// without being asked to. How a host is started is injected: desktop/src/main/speech-host.ts forks an Electron
// utilityProcess; tests run the host loop in-process. A crash loop (too many exits in a short time) stops the restarts,
// so a model that crashes on load does not spin the CPU forever; requests then fail with `crashed`.
import type { SpeechHostLink } from './engine';
import { type FromHost, parseFromHost, type ToHost } from './protocol';

/** One running host process, as the supervisor sees it. */
export interface HostProcess {
  /** The OS process id, when there is a process. */
  readonly pid?: number | undefined;
  post(message: ToHost): void;
  onMessage(listener: (data: unknown) => void): void;
  /** Called once when the process is gone, for whatever reason. */
  onExit(listener: () => void): void;
  kill(): void;
}

export interface SupervisorOptions {
  spawn(): HostProcess;
  /** Called each time a host is started again after an exit (log `speech_host_restarted`). */
  onRestart?(): void;
  /** Called once when the supervisor gives up (crash loop, or the host cannot be started). */
  onGiveUp?(): void;
  /** The supervisor gives up after this many exits within `windowMs` (default 5 in 60 s). */
  maxExits?: number;
  windowMs?: number;
  now?(): number;
}

export interface SupervisedHost extends SpeechHostLink {
  start(): void;
  /** Stops the host for good (app quit). */
  stop(): void;
  /** Whether the supervisor gave up or was stopped. */
  stopped(): boolean;
}

export function superviseHost(options: SupervisorOptions): SupervisedHost {
  const maxExits = options.maxExits ?? 5;
  const windowMs = options.windowMs ?? 60_000;
  const now = options.now ?? Date.now;
  const messageListeners = new Set<(m: FromHost) => void>();
  const exitListeners = new Set<() => void>();
  const readyListeners = new Set<() => void>();
  let waiters: ((ready: boolean) => void)[] = [];
  let current: HostProcess | null = null;
  let ready = false;
  let halted = false;
  let started = false;
  const exits: number[] = [];

  const settleWaiters = (value: boolean) => {
    const w = waiters;
    waiters = [];
    for (const resolve of w) resolve(value);
  };

  function launch(): void {
    let proc: HostProcess;
    try {
      proc = options.spawn();
    } catch {
      halt();
      options.onGiveUp?.();
      return;
    }
    current = proc;
    ready = false;
    proc.onMessage((data) => {
      if (current !== proc) return;
      const m = parseFromHost(data);
      if (m === null) return;
      if (m.type === 'ready') {
        ready = true;
        // Listeners first: the engine's reload must reach the host before requests that were waiting.
        for (const l of [...readyListeners]) l();
        settleWaiters(true);
      }
      for (const l of [...messageListeners]) l(m);
    });
    let gone = false;
    proc.onExit(() => {
      if (gone || current !== proc) return;
      gone = true;
      current = null;
      ready = false;
      for (const l of [...exitListeners]) l();
      if (halted) return;
      const t = now();
      exits.push(t);
      while (exits.length > 0 && exits[0]! <= t - windowMs) exits.shift();
      if (exits.length >= maxExits) {
        halt();
        options.onGiveUp?.();
        return;
      }
      options.onRestart?.();
      launch();
    });
  }

  function halt(): void {
    halted = true;
    ready = false;
    settleWaiters(false);
  }

  const on = <T>(set: Set<T>, l: T) => {
    set.add(l);
    return () => void set.delete(l);
  };

  return {
    start() {
      if (started || halted) return;
      started = true;
      launch();
    },
    stop() {
      halt();
      const proc = current;
      current = null;
      proc?.kill();
      if (proc !== null) for (const l of [...exitListeners]) l();
    },
    stopped: () => halted,
    send(message) {
      if (current === null || !ready) return false;
      try {
        current.post(message);
        return true;
      } catch {
        return false;
      }
    },
    onMessage: (l) => on(messageListeners, l),
    onExit: (l) => on(exitListeners, l),
    onReady: (l) => on(readyListeners, l),
    whenReady() {
      if (halted) return Promise.resolve(false);
      if (ready) return Promise.resolve(true);
      return new Promise((resolve) => waiters.push(resolve));
    },
    restart() {
      // The exit handler starts the next one. Until that one is ready, nothing is sent to the dying host.
      ready = false;
      current?.kill();
    },
  };
}
