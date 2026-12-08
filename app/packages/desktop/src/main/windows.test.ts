import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createWindow,
  isOurSender,
  listWindowKinds,
  mayCaptureAudio,
  pageUrl,
  registerWindowKind,
  resetWindowRegistryForTests,
  windowKindOf,
} from './windows';

const created = vi.hoisted(() => [] as { options: Record<string, unknown>; url?: string; contents: FakeContents }[]);
type FakeContents = { id: number; on: () => void; once: () => void; setWindowOpenHandler: () => void };

vi.mock('electron', () => {
  let nextId = 1;
  class BrowserWindow {
    webContents: FakeContents;
    constructor(options: Record<string, unknown>) {
      this.webContents = {
        id: nextId++,
        on: () => undefined,
        once: () => undefined,
        setWindowOpenHandler: () => undefined,
      };
      created.push({ options, contents: this.webContents });
    }
    removeMenu() {}
    loadURL(url: string) {
      created[created.length - 1]!.url = url;
      return Promise.resolve();
    }
  }
  return { BrowserWindow, shell: {} };
});

const ctx = { isPackaged: false, testMode: false, preloadDir: 'C:/app/dist/preload' };

describe('window registry', () => {
  beforeEach(() => {
    resetWindowRegistryForTests();
    created.length = 0;
  });

  it('creates every window with the secure webPreferences and its app:// page', () => {
    registerWindowKind({
      kind: 'settings',
      page: 'settings',
      preload: 'settings',
      options: { width: 860, height: 600 },
    });
    createWindow('settings', ctx);
    const [w] = created;
    expect(w?.url).toBe('app://fluister/settings/index.html');
    expect(w?.options).toMatchObject({ show: false, width: 860, height: 600 });
    expect(w?.options['webPreferences']).toMatchObject({
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webviewTag: false,
      spellcheck: false,
      devTools: true,
    });
    expect((w?.options['webPreferences'] as { preload: string }).preload.replace(/\\/g, '/')).toBe(
      'C:/app/dist/preload/settings.cjs',
    );
    expect(windowKindOf(w?.contents as never)).toBe('settings');
  });

  it('refuses webPreferences from a kind, audio capture outside the recorder, bad ids and duplicates', () => {
    expect(() =>
      registerWindowKind({ kind: 'x', page: 'x', options: { webPreferences: { sandbox: false } } as never }),
    ).toThrow('webPreferences are set by the registry');
    expect(() => registerWindowKind({ kind: 'overlay', page: 'overlay', audioCapture: true })).toThrow(
      "only the 'recorder' window may capture audio",
    );
    expect(() => registerWindowKind({ kind: 'Bad Kind', page: 'x' })).toThrow();
    expect(() => registerWindowKind({ kind: 'ok', page: '../x' })).toThrow();
    registerWindowKind({ kind: 'recorder', page: 'recorder', audioCapture: true });
    expect(() => registerWindowKind({ kind: 'recorder', page: 'recorder' })).toThrow('registered twice');
  });

  it('only the recorder window may capture audio', () => {
    registerWindowKind({ kind: 'recorder', page: 'recorder', audioCapture: true, backgroundThrottling: false });
    registerWindowKind({ kind: 'overlay', page: 'overlay' });
    createWindow('recorder', ctx);
    createWindow('overlay', ctx);
    expect(mayCaptureAudio(created[0]?.contents as never)).toBe(true);
    expect(mayCaptureAudio(created[1]?.contents as never)).toBe(false);
    expect(mayCaptureAudio(null)).toBe(false);
    expect(created[0]?.options['webPreferences']).toMatchObject({ backgroundThrottling: false });
  });

  it('hides dev-only kinds when packaged and test-only kinds outside test mode', () => {
    registerWindowKind({ kind: 'settings', page: 'settings' });
    registerWindowKind({ kind: 'gallery', page: 'gallery', devOnly: true });
    registerWindowKind({ kind: 'probe', page: 'probe', testOnly: true });
    expect(listWindowKinds({ isPackaged: false, testMode: true })).toEqual(['settings', 'gallery', 'probe']);
    expect(listWindowKinds({ isPackaged: false, testMode: false })).toEqual(['settings', 'gallery']);
    expect(listWindowKinds({ isPackaged: true, testMode: false })).toEqual(['settings']);
    expect(() => createWindow('probe', ctx)).toThrow('not available');
    expect(() => createWindow('gallery', { ...ctx, isPackaged: true })).toThrow('not available');
    expect(() => createWindow('nope', ctx)).toThrow('unknown window kind');
  });

  it('accepts IPC only from our windows on app://fluister/', () => {
    registerWindowKind({ kind: 'settings', page: 'settings' });
    createWindow('settings', ctx);
    const ours = created[0]?.contents as never;
    const stranger = { id: 999 } as never;
    expect(isOurSender(ours, 'app://fluister/settings/index.html')).toBe(true);
    expect(isOurSender(ours, 'https://evil.example/')).toBe(false);
    expect(isOurSender(ours, null)).toBe(false);
    expect(isOurSender(stranger, 'app://fluister/settings/index.html')).toBe(false);
    expect(pageUrl({ page: 'overlay' })).toBe('app://fluister/overlay/index.html');
  });
});
