// Electron security baseline (SPEC §3.7, hard rule §2.5). Every window and every webContents goes through here.
// The decisions are pure functions so they can be unit-tested without Electron; the install* functions only wire them.
import { shell, type Session, type WebContents, type WebPreferences } from 'electron';

/** The scheme and host every renderer page is served from (SPEC §3.5). */
export const APP_SCHEME = 'app';
export const APP_HOST = 'fluister';
export const APP_ORIGIN = `${APP_SCHEME}://${APP_HOST}`;

/** Content Security Policy for every page, sent as a header on every app:// response (SPEC §3.7). */
export const CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "media-src 'self' blob:",
  "connect-src 'none'",
].join('; ');

/** webPreferences for every window. Callers may add a preload and background throttling, nothing else. */
export function secureWebPreferences(opts: {
  isPackaged: boolean;
  preload?: string | undefined;
  backgroundThrottling?: boolean | undefined;
}): WebPreferences {
  const prefs: WebPreferences = {
    contextIsolation: true,
    sandbox: true,
    nodeIntegration: false,
    nodeIntegrationInWorker: false,
    nodeIntegrationInSubFrames: false,
    webviewTag: false,
    spellcheck: false,
    devTools: !opts.isPackaged,
    webSecurity: true,
    allowRunningInsecureContent: false,
    experimentalFeatures: false,
    navigateOnDragDrop: false,
    safeDialogs: true,
  };
  if (opts.preload !== undefined) prefs.preload = opts.preload;
  if (opts.backgroundThrottling !== undefined) prefs.backgroundThrottling = opts.backgroundThrottling;
  return prefs;
}

/** True when `url` is a page of ours: app://fluister/… (never file://, never another host). */
export function isAppUrl(url: string): boolean {
  try {
    const u = new URL(url);
    // Chromium lower-cases the host of a standard scheme; Node's URL does not for non-special schemes.
    return u.protocol === `${APP_SCHEME}:` && u.host.toLowerCase() === APP_HOST;
  } catch {
    return false;
  }
}

/**
 * Permission decision (setPermissionRequestHandler and setPermissionCheckHandler): deny everything except audio
 * capture requested by a page of ours in a window whose kind may capture audio (only the recorder, SPEC §3.7).
 */
export function permissionDecision(req: {
  permission: string;
  mediaTypes?: readonly string[] | undefined;
  requestingUrl: string;
  mayCaptureAudio: boolean;
}): boolean {
  if (!req.mayCaptureAudio || !isAppUrl(req.requestingUrl)) return false;
  if (req.permission !== 'media') return false;
  // Check handler calls carry no media types; request handler calls list them. Video is never allowed.
  const types = req.mediaTypes ?? ['audio'];
  return types.length > 0 && types.every((t) => t === 'audio');
}

/**
 * External links (licences, privacy settings) go through one helper (SPEC §3.7): only https: URLs on this fixed list,
 * matched exactly, and the Windows microphone privacy page. Slices that need a link add it here in their PR.
 */
export const EXTERNAL_HTTPS_ALLOWLIST: readonly string[] = [];
export const EXTERNAL_SETTINGS_ALLOWLIST: readonly string[] = ['ms-settings:privacy-microphone'];

export function isAllowedExternalUrl(url: string): boolean {
  if (EXTERNAL_SETTINGS_ALLOWLIST.includes(url)) return true;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  return parsed.protocol === 'https:' && EXTERNAL_HTTPS_ALLOWLIST.includes(url);
}

/** Opens an allowed external URL in the system handler; anything else is refused. Returns whether it opened. */
export async function openExternal(url: string): Promise<boolean> {
  if (!isAllowedExternalUrl(url)) return false;
  await shell.openExternal(url);
  return true;
}

/** Schemes a renderer may request at all: our pages, inline images, recorded-audio blobs, and dev tools in dev. */
export function isAllowedRendererRequest(url: string, isPackaged: boolean): boolean {
  let scheme: string;
  try {
    scheme = new URL(url).protocol;
  } catch {
    return false;
  }
  if (scheme === `${APP_SCHEME}:`) return isAppUrl(url);
  if (scheme === 'data:' || scheme === 'blob:') return true;
  return !isPackaged && (scheme === 'devtools:' || scheme === 'chrome-extension:');
}

/**
 * Navigation, new windows and webviews are blocked on every webContents (hooked through app 'web-contents-created',
 * so it also covers contents not created by the registry).
 */
export function hardenWebContents(contents: WebContents): void {
  contents.on('will-navigate', (event) => event.preventDefault());
  contents.on('will-frame-navigate', (event) => {
    // The initial load goes through loadURL, which does not emit this; anything later is a navigation.
    event.preventDefault();
  });
  contents.on('will-redirect', (event) => event.preventDefault());
  contents.on('will-attach-webview', (event) => event.preventDefault());
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
}

/**
 * Session-wide rules: permission handlers and the request filter. `mayCaptureAudio` tells whether a webContents
 * belongs to a window kind that may capture audio (the window registry decides).
 */
export function installSessionSecurity(
  session: Session,
  opts: { isPackaged: boolean; mayCaptureAudio: (contents: WebContents | null) => boolean },
): void {
  session.setPermissionRequestHandler((contents, permission, callback, details) => {
    const mediaTypes = 'mediaTypes' in details ? details.mediaTypes : undefined;
    callback(
      permissionDecision({
        permission,
        mediaTypes,
        requestingUrl: details.requestingUrl,
        mayCaptureAudio: opts.mayCaptureAudio(contents),
      }),
    );
  });
  session.setPermissionCheckHandler((contents, permission, requestingOrigin, details) => {
    const mediaType = 'mediaType' in details ? details.mediaType : undefined;
    return permissionDecision({
      permission,
      mediaTypes: mediaType === undefined || mediaType === 'unknown' ? undefined : [mediaType],
      requestingUrl: details.requestingUrl ?? requestingOrigin,
      mayCaptureAudio: opts.mayCaptureAudio(contents),
    });
  });
  session.setDevicePermissionHandler(() => false);
  session.setDisplayMediaRequestHandler((_request, callback) => callback({}));
  session.setSpellCheckerEnabled(false); // no dictionary downloads (SPEC §2.4)
  // Renderer requests: our scheme only. Requests from main (no webContents) are not filtered here; the model
  // downloader (S9) is the only main-process network user and is fenced by lint (SPEC §2.4).
  session.webRequest.onBeforeRequest((details, callback) => {
    const fromRenderer = details.webContentsId !== undefined;
    callback({ cancel: fromRenderer && !isAllowedRendererRequest(details.url, opts.isPackaged) });
  });
}
