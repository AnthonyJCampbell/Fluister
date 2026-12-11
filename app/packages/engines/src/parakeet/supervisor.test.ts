// superviseHost: start, ready, restart after an exit, the crash-loop limit, stop.
import { describe, expect, it, vi } from 'vitest';
import type { ToHost } from './protocol';
import { type HostProcess, superviseHost } from './supervisor';

class FakeProcess implements HostProcess {
  sent: ToHost[] = [];
  killed = false;
  private msg: ((d: unknown) => void)[] = [];
  private exit: (() => void)[] = [];
  post(m: ToHost): void {
    if (this.killed) throw new Error('gone');
    this.sent.push(m);
  }
  onMessage(l: (d: unknown) => void): void {
    this.msg.push(l);
  }
  onExit(l: () => void): void {
    this.exit.push(l);
  }
  kill(): void {
    this.killed = true;
  }
  emit(d: unknown): void {
    this.msg.forEach((l) => l(d));
  }
  die(): void {
    this.killed = true;
    this.exit.forEach((l) => l());
  }
}

function setup(opts: { maxExits?: number; now?: () => number } = {}) {
  const procs: FakeProcess[] = [];
  const onRestart = vi.fn();
  const host = superviseHost({
    spawn: () => {
      const p = new FakeProcess();
      procs.push(p);
      return p;
    },
    onRestart,
    ...opts,
  });
  return { host, procs, onRestart };
}

describe('superviseHost', () => {
  it('starts one host on start(), and only once', () => {
    const { host, procs } = setup();
    host.start();
    host.start();
    expect(procs.length).toBe(1);
  });

  it('sends only once the host said ready', async () => {
    const { host, procs } = setup();
    host.start();
    expect(host.send({ type: 'selfTest', id: 1 })).toBe(false);
    const ready = host.whenReady();
    procs[0]!.emit({ type: 'ready' });
    await expect(ready).resolves.toBe(true);
    expect(host.send({ type: 'selfTest', id: 1 })).toBe(true);
    expect(procs[0]!.sent).toEqual([{ type: 'selfTest', id: 1 }]);
  });

  it('passes on valid messages only', () => {
    const { host, procs } = setup();
    const seen: unknown[] = [];
    host.onMessage((m) => seen.push(m));
    host.start();
    procs[0]!.emit({ type: 'loaded', id: 1, ms: 5 });
    procs[0]!.emit({ type: 'loaded', id: 'x' });
    procs[0]!.emit('garbage');
    expect(seen).toEqual([{ type: 'loaded', id: 1, ms: 5 }]);
  });

  it('starts a fresh host when one exits, tells listeners, and calls onRestart', async () => {
    const { host, procs, onRestart } = setup();
    const events: string[] = [];
    host.onExit(() => events.push('exit'));
    host.onReady(() => events.push('ready'));
    host.start();
    procs[0]!.emit({ type: 'ready' });
    procs[0]!.die();
    expect(host.send({ type: 'selfTest', id: 1 })).toBe(false);
    expect(procs.length).toBe(2);
    expect(onRestart).toHaveBeenCalledTimes(1);
    procs[1]!.emit({ type: 'ready' });
    expect(events).toEqual(['ready', 'exit', 'ready']);
    await expect(host.whenReady()).resolves.toBe(true);
  });

  it('ignores messages and exits from a host it has replaced', () => {
    const { host, procs } = setup();
    const seen: unknown[] = [];
    host.onMessage((m) => seen.push(m));
    host.start();
    procs[0]!.die();
    procs[0]!.emit({ type: 'ready' });
    procs[0]!.die();
    expect(seen).toEqual([]);
    expect(procs.length).toBe(2);
  });

  it('restart() kills the running host; its exit starts the next', () => {
    const { host, procs } = setup();
    host.start();
    host.restart();
    expect(procs[0]!.killed).toBe(true);
    procs[0]!.die();
    expect(procs.length).toBe(2);
  });

  it('takes nothing for the dying host after restart(); whenReady waits for the next one', async () => {
    const { host, procs } = setup();
    host.start();
    procs[0]!.emit({ type: 'ready' });
    host.restart();
    expect(host.send({ type: 'selfTest', id: 1 })).toBe(false);
    let resolved = false;
    const ready = host.whenReady().then((r) => {
      resolved = true;
      return r;
    });
    await Promise.resolve();
    expect(resolved).toBe(false);
    procs[0]!.die();
    await Promise.resolve();
    expect(resolved).toBe(false);
    procs[1]!.emit({ type: 'ready' });
    await expect(ready).resolves.toBe(true);
    expect(procs[0]!.sent).toEqual([]);
  });

  it('gives up after too many exits within the window, and whenReady says false', async () => {
    let t = 0;
    const { host, procs } = setup({ maxExits: 3, now: () => t });
    host.start();
    const waiting = host.whenReady();
    procs[0]!.die();
    t += 1000;
    procs[1]!.die();
    t += 1000;
    procs[2]!.die();
    expect(procs.length).toBe(3);
    expect(host.stopped()).toBe(true);
    await expect(waiting).resolves.toBe(false);
    await expect(host.whenReady()).resolves.toBe(false);
  });

  it('keeps restarting when the exits are spread out', () => {
    let t = 0;
    const { host, procs } = setup({ maxExits: 2, now: () => t });
    host.start();
    for (let i = 0; i < 5; i++) {
      t += 61_000;
      procs[i]!.die();
    }
    expect(procs.length).toBe(6);
    expect(host.stopped()).toBe(false);
  });

  it('stop() kills the host for good and tells exit listeners', async () => {
    const { host, procs } = setup();
    const exit = vi.fn();
    host.onExit(exit);
    host.start();
    procs[0]!.emit({ type: 'ready' });
    host.stop();
    expect(procs[0]!.killed).toBe(true);
    expect(exit).toHaveBeenCalledTimes(1);
    procs[0]!.die();
    expect(procs.length).toBe(1);
    await expect(host.whenReady()).resolves.toBe(false);
    host.start();
    expect(procs.length).toBe(1);
  });

  it('gives up when a host cannot be spawned at all', async () => {
    const host = superviseHost({
      spawn: () => {
        throw new Error('no worker');
      },
    });
    host.start();
    await expect(host.whenReady()).resolves.toBe(false);
  });

  it('send() reports false when posting throws', () => {
    const { host, procs } = setup();
    host.start();
    procs[0]!.emit({ type: 'ready' });
    procs[0]!.killed = true;
    expect(host.send({ type: 'selfTest', id: 1 })).toBe(false);
  });

  it('unsubscribes listeners', () => {
    const { host, procs } = setup();
    const l = vi.fn();
    const off = host.onMessage(l);
    off();
    host.start();
    procs[0]!.emit({ type: 'ready' });
    expect(l).not.toHaveBeenCalled();
  });
});
