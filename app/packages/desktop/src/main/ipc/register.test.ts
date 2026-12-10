// SPEC §3.7: every handler checks the sender and validates payloads; stubs answer not_built until their slice lands.
import { defaultSettings } from '@fluister/core/settings/defaults';
import type { IpcMain, WebContents } from 'electron';
import { describe, expect, it, vi } from 'vitest';
import { domains } from '../../shared/ipc/index';
import { registerAppIpc } from './app';
import { registerDictationIpc } from './dictation';
import { registerHistoryIpc } from './history';
import { registerModelsIpc } from './models';
import { registerOverlayIpc } from './overlay';
import { registerRecorderIpc } from './recorder';
import { emit, type IpcEventLike, type IpcMainLike, IpcRefused } from './register';
import { registerSettingsIpc } from './settings';
import { registerShortcutIpc } from './shortcut';

type Listener = (event: IpcEventLike, ...args: unknown[]) => unknown;

class FakeIpcMain implements IpcMainLike {
  readonly handlers = new Map<string, Listener>();
  readonly listeners = new Map<string, Listener[]>();
  handle(channel: string, listener: Listener) {
    if (this.handlers.has(channel)) throw new Error(`second handler for ${channel}`);
    this.handlers.set(channel, listener);
  }
  removeHandler(channel: string) {
    this.handlers.delete(channel);
  }
  on(channel: string, listener: Listener) {
    this.listeners.set(channel, [...(this.listeners.get(channel) ?? []), listener]);
    return this;
  }
  removeAllListeners(channel: string) {
    this.listeners.delete(channel);
    return this;
  }
  invoke(channel: string, event: IpcEventLike, ...args: unknown[]) {
    const h = this.handlers.get(channel);
    if (!h) throw new Error(`no handler for ${channel}`);
    return Promise.resolve(h(event, ...args));
  }
  emitSend(channel: string, event: IpcEventLike, ...args: unknown[]) {
    for (const l of this.listeners.get(channel) ?? []) l(event, ...args);
  }
}

const OURS: IpcEventLike = { sender: 'our-window', senderFrame: { url: 'app://fluister/settings/index.html' } };
const STRANGER: IpcEventLike = { sender: 'other', senderFrame: { url: 'https://evil.example/' } };
const isOurs = (e: IpcEventLike) => e.sender === 'our-window';

describe('registerDomain', () => {
  it('calls the implementation with the parsed request and returns the validated answer', async () => {
    const ipc = new FakeIpcMain();
    const update = vi.fn(async () => ({ ok: true as const, value: defaultSettings }));
    registerSettingsIpc(ipc, isOurs, { get: () => defaultSettings, update });
    await expect(ipc.invoke('settings:get', OURS)).resolves.toEqual(defaultSettings);
    await expect(ipc.invoke('settings:update', OURS, { sounds: false })).resolves.toEqual({
      ok: true,
      value: defaultSettings,
    });
    expect(update).toHaveBeenCalledWith({ sounds: false }, OURS);
  });

  it('refuses a sender that is not one of our windows, before looking at the payload', async () => {
    const ipc = new FakeIpcMain();
    const refused: IpcRefused[] = [];
    const get = vi.fn(() => defaultSettings);
    registerSettingsIpc(ipc, isOurs, { get }, (e) => refused.push(e));
    await expect(ipc.invoke('settings:get', STRANGER)).rejects.toThrow('ipc sender: settings:get');
    expect(get).not.toHaveBeenCalled();
    expect(refused.map((e) => e.reason)).toEqual(['sender']);
  });

  it('refuses invalid or extra arguments with fixed text that never contains the payload', async () => {
    const ipc = new FakeIpcMain();
    const update = vi.fn();
    registerSettingsIpc(ipc, isOurs, { update });
    const secret = 'SECRET-MARKER-123';
    const err = (await ipc
      .invoke('settings:update', OURS, { speech: { model: secret, language: 'xx' } })
      .catch((e: unknown) => e)) as Error;
    expect(err).toBeInstanceOf(IpcRefused);
    expect(String(err.message)).toBe('ipc request: settings:update');
    expect(String(err.stack)).not.toContain(secret);
    await expect(ipc.invoke('settings:update', OURS, {}, 'extra')).rejects.toThrow('ipc request');
    expect(update).not.toHaveBeenCalled();
  });

  it('refuses an answer that does not match the schema', async () => {
    const ipc = new FakeIpcMain();
    registerSettingsIpc(ipc, isOurs, { get: () => ({ ...defaultSettings, sounds: 'loud' }) as never });
    await expect(ipc.invoke('settings:get', OURS)).rejects.toThrow('ipc response: settings:get');
  });

  it('stubs answer not_built for every invoke channel of every domain', async () => {
    const ipc = new FakeIpcMain();
    for (const register of [
      registerAppIpc,
      registerDictationIpc,
      registerHistoryIpc,
      registerModelsIpc,
      registerOverlayIpc,
      registerRecorderIpc,
      registerSettingsIpc,
      registerShortcutIpc,
    ]) {
      register(ipc, isOurs);
    }
    const invokes = Object.values(domains).flatMap((d) => Object.values(d).filter((c) => c.kind === 'invoke'));
    expect([...ipc.handlers.keys()].sort()).toEqual(invokes.map((c) => c.name).sort());
    await expect(ipc.invoke('history:clear', OURS)).rejects.toThrow('ipc not_built: history:clear');
    await expect(ipc.invoke('models:list', OURS)).rejects.toThrow('ipc not_built');
  });

  it('send channels: checks sender and payload, then calls the implementation', () => {
    const ipc = new FakeIpcMain();
    const frames = vi.fn();
    const refused: string[] = [];
    registerRecorderIpc(ipc, isOurs, { frames }, (e) => refused.push(`${e.reason} ${e.message}`));
    const samples = new Int16Array([1, 2, 3]);
    ipc.emitSend('recorder:frames', OURS, { dictationId: 'd1', samples });
    ipc.emitSend('recorder:frames', STRANGER, { dictationId: 'd1', samples });
    ipc.emitSend('recorder:frames', OURS, { dictationId: 'd1', samples: 'not audio' });
    ipc.emitSend('recorder:level', OURS, { dictationId: 'd1', peakDbfs: -12 });
    expect(frames).toHaveBeenCalledTimes(1);
    expect(frames.mock.calls[0]![0]).toEqual({ dictationId: 'd1', samples });
    expect(refused).toEqual([
      'sender ipc sender: recorder:frames',
      'request ipc request: recorder:frames',
      'not_built ipc not_built: recorder:level',
    ]);
  });

  it('a throwing invoke handler is refused with fixed text, never its own message', async () => {
    const ipc = new FakeIpcMain();
    const refused: IpcRefused[] = [];
    registerSettingsIpc(
      ipc,
      isOurs,
      {
        get: () => {
          throw new Error('SECRET C://Users/someone/file');
        },
      },
      (e) => refused.push(e),
    );
    const err = (await ipc.invoke('settings:get', OURS).catch((e: unknown) => e)) as Error;
    expect(err).toBeInstanceOf(IpcRefused);
    expect(err.message).toBe('ipc handler: settings:get');
    expect(err.message).not.toContain('SECRET');
    expect(String(err.stack)).not.toContain('SECRET');
    expect(refused.map((e) => e.reason)).toEqual(['handler']);
    expect(refused[0]!.message).not.toContain('SECRET');
  });

  it('a throwing send handler does not propagate', () => {
    const ipc = new FakeIpcMain();
    const refused: IpcRefused[] = [];
    registerRecorderIpc(
      ipc,
      isOurs,
      {
        frames: () => {
          throw new Error('SECRET');
        },
      },
      (e) => refused.push(e),
    );
    const samples = new Int16Array([1]);
    expect(() => ipc.emitSend('recorder:frames', OURS, { dictationId: 'd1', samples })).not.toThrow();
    expect(refused.map((e) => e.message)).toEqual(['ipc handler: recorder:frames']);
  });

  it('dispose removes every handler and listener it added', () => {
    const ipc = new FakeIpcMain();
    const reg = registerRecorderIpc(ipc, isOurs);
    expect(reg.channels).toContain('recorder:frames');
    expect(reg.channels).not.toContain('recorder:start'); // events are sent by main, not handled
    const models = registerModelsIpc(ipc, isOurs);
    reg.dispose();
    models.dispose();
    expect(ipc.listeners.size).toBe(0);
    expect(ipc.handlers.size).toBe(0);
  });
});

describe('types', () => {
  it("Electron's ipcMain and webContents fit the injected interfaces", () => {
    // Compile-time checks (tsc runs over test files): S16 passes the real objects.
    const asIpc = (x: IpcMain): IpcMainLike => x;
    const asTarget = (x: WebContents): Parameters<typeof emit>[0] => x;
    expect(typeof asIpc).toBe('function');
    expect(typeof asTarget).toBe('function');
  });
});

describe('emit', () => {
  it('sends a valid payload and refuses an invalid one', () => {
    const sent: unknown[][] = [];
    const target = { send: (...args: unknown[]) => sent.push(args) };
    expect(emit(target, domains.dictation.state, { state: 'recording' })).toBe(true);
    expect(emit(target, domains.dictation.state, { state: 'dancing' } as never)).toBe(false);
    expect(sent).toEqual([['dictation:state', { state: 'recording' }]]);
  });
});
