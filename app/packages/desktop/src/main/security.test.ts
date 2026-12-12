import { describe, expect, it, vi } from 'vitest';
import {
  CSP,
  isAllowedExternalUrl,
  isAllowedRendererRequest,
  isAppUrl,
  openExternal,
  permissionDecision,
  secureWebPreferences,
} from './security';

const openExternalMock = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock('electron', () => ({ shell: { openExternal: openExternalMock } }));

describe('CSP (SPEC §3.7)', () => {
  it('is exactly the policy in the spec', () => {
    expect(CSP).toBe(
      "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; " +
        "media-src 'self' blob:; connect-src 'none'",
    );
  });
});

describe('secureWebPreferences', () => {
  it.each([false, true])('locks the renderer down (isPackaged=%s)', (isPackaged) => {
    const p = secureWebPreferences({ isPackaged });
    expect(p).toMatchObject({
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      nodeIntegrationInWorker: false,
      nodeIntegrationInSubFrames: false,
      webviewTag: false,
      spellcheck: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
      devTools: !isPackaged,
    });
    expect(p.preload).toBeUndefined();
  });

  it('adds only a preload and background throttling when asked', () => {
    const p = secureWebPreferences({
      isPackaged: true,
      preload: 'C:/app/dist/preload/x.cjs',
      backgroundThrottling: false,
    });
    expect(p.preload).toBe('C:/app/dist/preload/x.cjs');
    expect(p.backgroundThrottling).toBe(false);
    expect(p.sandbox).toBe(true);
  });
});

describe('isAppUrl', () => {
  it.each([
    ['app://fluister/settings/index.html', true],
    ['app://fluister/', true],
    ['app://other/x', false],
    ['file:///C:/x.html', false],
    ['https://fluister/x', false],
    ['about:blank', false],
    ['garbage', false],
  ])('%s → %s', (url, expected) => expect(isAppUrl(url)).toBe(expected));
});

describe('permissionDecision: deny everything except audio capture from the recorder window', () => {
  const recorder = { requestingUrl: 'app://fluister/recorder/index.html', mayCaptureAudio: true };
  const other = { requestingUrl: 'app://fluister/settings/index.html', mayCaptureAudio: false };

  it('allows audio-only media for the recorder window on app://', () => {
    expect(permissionDecision({ ...recorder, permission: 'media', mediaTypes: ['audio'] })).toBe(true);
    expect(permissionDecision({ ...recorder, permission: 'media' })).toBe(true); // check handler: no types
  });

  it.each([
    [{ ...recorder, permission: 'media', mediaTypes: ['video'] }],
    [{ ...recorder, permission: 'media', mediaTypes: ['audio', 'video'] }],
    [{ ...recorder, permission: 'media', mediaTypes: [] }],
    [{ ...recorder, permission: 'notifications' }],
    [{ ...recorder, permission: 'clipboard-read' }],
    [{ ...recorder, permission: 'geolocation' }],
    [{ ...recorder, permission: 'display-capture' }],
    [{ ...recorder, permission: 'media', mediaTypes: ['audio'], requestingUrl: 'https://evil.example/' }],
    [{ ...recorder, permission: 'media', mediaTypes: ['audio'], requestingUrl: 'file:///C:/x.html' }],
    [{ ...other, permission: 'media', mediaTypes: ['audio'] }],
    [{ ...other, permission: 'notifications' }],
    [{ ...other, permission: 'openExternal' }],
  ])('denies %j', (req) => {
    expect(permissionDecision(req)).toBe(false);
  });
});

describe('external links', () => {
  it('allows the microphone privacy page and nothing else by default', async () => {
    expect(isAllowedExternalUrl('ms-settings:privacy-microphone')).toBe(true);
    for (const url of [
      'ms-settings:privacy-webcam',
      'http://example.com/',
      'https://example.com/',
      'file:///C:/Windows/System32/calc.exe',
      'javascript:alert(1)',
      'app://fluister/settings/index.html',
      '',
    ]) {
      expect(isAllowedExternalUrl(url)).toBe(false);
    }
    expect(await openExternal('https://example.com/')).toBe(false);
    expect(openExternalMock).not.toHaveBeenCalled();
    expect(await openExternal('ms-settings:privacy-microphone')).toBe(true);
    expect(openExternalMock).toHaveBeenCalledWith('ms-settings:privacy-microphone');
  });
});

describe('isAllowedRendererRequest', () => {
  it.each([
    ['app://fluister/assets/x.js', true, true],
    ['data:image/png;base64,AAAA', true, true],
    ['blob:app://fluister/1234', true, true],
    ['app://other/x.js', true, false],
    ['https://example.com/', true, false],
    ['http://127.0.0.1:1234/', true, false],
    ['file:///C:/x', true, false],
    ['ws://127.0.0.1/', true, false],
    ['devtools://devtools/bundled/x.html', true, false],
    ['devtools://devtools/bundled/x.html', false, true],
  ])('%s (packaged=%s) → %s', (url, packaged, expected) => {
    expect(isAllowedRendererRequest(url, packaged)).toBe(expected);
  });
});
