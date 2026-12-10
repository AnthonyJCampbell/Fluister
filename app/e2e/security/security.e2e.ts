// Security baseline (SPEC §3.7, §8.4) for every window in the registry: webPreferences, CSP, navigation,
// window.open and the permission handler. New windows are covered automatically: the list comes from the registry.
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { launchApp, type LaunchedApp } from '../../test-support/electron';

/** Written out here on purpose: the test checks the spec's text, not whatever the code exports. */
const SPEC_CSP =
  "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; " +
  "media-src 'self' blob:; connect-src 'none'";
const HOOK = '__fluisterShell';
const AUDIO_CAPTURE_KIND = 'recorder';

interface Opened {
  kind: string;
  id: number;
  url: string;
  page: Page;
}

let launched: LaunchedApp;
let app: ElectronApplication;
let windows: Opened[] = [];

async function openWindow(kind: string): Promise<Opened> {
  const next = app.waitForEvent('window');
  const { id, url } = await app.evaluate(
    (_electron, { hook, kind }) =>
      (globalThis as unknown as Record<string, { openWindow(k: string): Promise<{ id: number; url: string }> }>)[
        hook
      ]!.openWindow(kind),
    { hook: HOOK, kind },
  );
  const page = await next;
  await expect(page).toHaveURL(url);
  return { kind, id, url, page };
}

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  launched = await launchApp();
  app = launched.app;
  const kinds = await app.evaluate(
    (_electron, hook) => (globalThis as unknown as Record<string, { windowKinds(): string[] }>)[hook]!.windowKinds(),
    HOOK,
  );
  windows = [];
  for (const kind of kinds) windows.push(await openWindow(kind));
});

test.afterAll(async () => {
  await launched?.close();
});

test('every registered window kind opens on app://fluister/', () => {
  expect(windows.length).toBeGreaterThan(0);
  expect(windows.map((w) => w.kind)).toContain('probe');
  for (const w of windows) expect(w.url, w.kind).toMatch(/^app:\/\/fluister\/[a-z][a-z0-9-]*\/index\.html$/);
});

test('webPreferences are locked down in every window', async () => {
  const isPackaged = await app.evaluate(({ app: electronApp }) => electronApp.isPackaged);
  const expected = {
    contextIsolation: true,
    sandbox: true,
    nodeIntegration: false,
    nodeIntegrationInWorker: false,
    nodeIntegrationInSubFrames: false,
    webviewTag: false,
    spellcheck: false,
    devTools: !isPackaged,
    webSecurity: true,
  };
  for (const w of windows) {
    // What Electron reports for the live webContents (it does not report devTools and spellcheck) …
    // getLastWebPreferences() exists at run time but is missing from Electron 45's typings.
    const live = await app.evaluate(({ webContents }, id) => {
      type Live = { getLastWebPreferences(): Record<string, unknown> | null };
      const p = (webContents.fromId(id) as unknown as Live | undefined)?.getLastWebPreferences();
      return p
        ? {
            contextIsolation: p.contextIsolation,
            sandbox: p.sandbox,
            nodeIntegration: p.nodeIntegration,
            nodeIntegrationInWorker: p.nodeIntegrationInWorker,
            nodeIntegrationInSubFrames: p.nodeIntegrationInSubFrames,
            webviewTag: p.webviewTag,
            webSecurity: p.webSecurity,
          }
        : null;
    }, w.id);
    const { spellcheck: _s, devTools: _d, ...liveExpected } = expected;
    expect(live, `${w.kind} (live)`).toEqual(liveExpected);
    // … and what the registry created the window with, for every field in SPEC §3.7.
    const applied = await app.evaluate(
      (_e, { hook, id }) =>
        (globalThis as unknown as Record<string, { webPreferences(i: number): Record<string, unknown> | null }>)[
          hook
        ]!.webPreferences(id),
      { hook: HOOK, id: w.id },
    );
    expect(applied, `${w.kind} (applied)`).toMatchObject(expected);
    const globals = await w.page.evaluate(() => [typeof require, typeof process, typeof module, typeof Buffer]);
    expect(globals, w.kind).toEqual(['undefined', 'undefined', 'undefined', 'undefined']);
  }
});

test('the CSP from the spec is enforced on every page', async () => {
  for (const w of windows) {
    const violation = await w.page.evaluate(
      () =>
        new Promise<{ directive: string; policy: string; ran: boolean }>((resolve) => {
          document.addEventListener(
            'securitypolicyviolation',
            (e) =>
              resolve({
                directive: e.effectiveDirective,
                policy: e.originalPolicy,
                ran: (window as unknown as { __inline?: number }).__inline === 1,
              }),
            { once: true },
          );
          const s = document.createElement('script');
          s.textContent = 'window.__inline = 1';
          document.head.append(s);
        }),
    );
    expect(violation, w.kind).toEqual({ directive: 'script-src-elem', policy: SPEC_CSP, ran: false });

    // String evaluation run by the page itself (a direct eval() here would run through DevTools, which may bypass CSP).
    const evalViolation = await w.page.evaluate(
      () =>
        new Promise<{ blocked: string; ran: boolean }>((resolve) => {
          document.addEventListener(
            'securitypolicyviolation',
            (e) => resolve({ blocked: e.blockedURI, ran: (window as unknown as { __timer?: number }).__timer === 1 }),
            { once: true },
          );
          (setTimeout as unknown as (code: string, ms: number) => number)('window.__timer = 1', 0);
        }),
    );
    expect(evalViolation, w.kind).toEqual({ blocked: 'eval', ran: false });
    const fetched = await w.page.evaluate(() =>
      fetch(location.href).then(
        () => 'fetch loaded',
        () => 'fetch blocked',
      ),
    );
    expect(fetched, w.kind).toBe('fetch blocked');
  }
  const probe = windows.find((w) => w.kind === 'probe');
  // The bundled script from 'self' did run.
  expect(await probe?.page.evaluate(() => document.documentElement.dataset['probeReady'])).toBe('1');
});

test('navigation away from the page is prevented in every window', async () => {
  type NavEntry = { event: string; url: string; prevented: boolean | null };
  const readLog = () =>
    app.evaluate(() => (globalThis as unknown as Record<string, NavEntry[] | undefined>)['__navLog'] ?? []);
  for (const w of windows) {
    await app.evaluate(({ webContents }, id) => {
      const log: { event: string; url: string; prevented: boolean | null }[] = [];
      (globalThis as unknown as Record<string, unknown>)['__navLog'] = log;
      const wc = webContents.fromId(id)!;
      for (const name of ['will-navigate', 'will-frame-navigate', 'did-start-navigation', 'did-navigate'] as const) {
        wc.on(name as 'will-navigate', (event: { defaultPrevented?: boolean; url?: string }, url?: string) =>
          log.push({ event: name, url: String(url ?? event.url), prevented: event.defaultPrevented ?? null }),
        );
      }
    }, w.id);
    const targets = ['https://example.invalid/', 'app://fluister/elsewhere/index.html', 'file:///C:/Windows/win.ini'];
    for (const target of targets) {
      // As page content would do it: a link click, then a location change.
      await w.page.evaluate((url) => {
        const a = document.createElement('a');
        a.href = url;
        document.body.append(a);
        a.click();
        a.remove();
      }, target);
      await w.page.evaluate((url) => {
        location.href = url;
      }, target);
    }
    // Electron emits will-frame-navigate first; once that is cancelled, will-navigate does not follow.
    // file:// is refused by Chromium itself before any event, so it only has to leave the page where it is.
    for (const target of targets.slice(0, 2)) {
      await expect
        .poll(async () => (await readLog()).filter((e) => e.event === 'will-frame-navigate' && e.url === target).length)
        .toBe(2);
    }
    const log = await readLog();
    const attempts = log.filter((e) => e.event === 'will-frame-navigate' || e.event === 'will-navigate');
    expect(
      attempts.every((e) => e.prevented === true),
      `${w.kind}: ${JSON.stringify(log)}`,
    ).toBe(true);
    expect(
      log.filter((e) => e.event === 'did-navigate'),
      w.kind,
    ).toEqual([]);
    expect(w.page.url(), w.kind).toBe(w.url);
  }
});

test('window.open is denied in every window', async () => {
  const countWindows = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length);
  const before = await countWindows();
  for (const w of windows) {
    const results = await w.page.evaluate(() =>
      ['https://example.invalid/', 'app://fluister/probe/index.html', 'about:blank'].map(
        (u) => window.open(u) === null,
      ),
    );
    expect(results, w.kind).toEqual([true, true, true]);
  }
  expect(await countWindows()).toBe(before);
});

test('permissions are denied, except audio capture in the recorder window', async () => {
  for (const w of windows) {
    const result = await w.page.evaluate(async () => {
      let media: string;
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        stream.getTracks().forEach((t) => t.stop());
        media = 'granted';
      } catch (e) {
        media = (e as DOMException).name;
      }
      let video: string;
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ video: true });
        stream.getTracks().forEach((t) => t.stop());
        video = 'granted';
      } catch (e) {
        video = (e as DOMException).name;
      }
      const notifications = await Notification.requestPermission();
      const geolocation = (await navigator.permissions.query({ name: 'geolocation' })).state;
      return { media, video, notifications, geolocation };
    });
    expect(result, w.kind).toEqual({
      media: w.kind === AUDIO_CAPTURE_KIND ? 'granted' : 'NotAllowedError',
      video: 'NotAllowedError',
      notifications: 'denied',
      geolocation: 'denied',
    });
  }
});

test('renderer requests to anything but app:// are cancelled', async () => {
  // Main-initiated loads skip will-navigate, so this proves the session's request filter on its own (CSP aside).
  const w = await openWindow(windows[0]!.kind);
  const failure = await app.evaluate(
    ({ webContents }, id) =>
      new Promise<number>((resolve) => {
        const wc = webContents.fromId(id)!;
        wc.once('did-fail-load', (_e, code) => resolve(code));
        wc.loadURL('http://127.0.0.1:9/').catch(() => undefined);
      }),
    w.id,
  );
  expect(failure).toBe(-20); // net::ERR_BLOCKED_BY_CLIENT
});
