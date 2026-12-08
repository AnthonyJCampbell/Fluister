// Window registry (SPEC §3.5): every window is created here, so §3.7 applies to all of them, and the security e2e
// suite iterates the registry, so a new window is covered automatically.
// A slice adds a window by calling registerWindowKind() from its own <kind>-window.ts; this file needs no edit.
import path from 'node:path';
import {
  BrowserWindow,
  type BrowserWindowConstructorOptions,
  type WebContents,
  type WebPreferences,
} from 'electron';
import { APP_ORIGIN, hardenWebContents, isAppUrl, secureWebPreferences } from './security';

/** The one window kind that may capture audio (SPEC §3.7). */
export const AUDIO_CAPTURE_KIND = 'recorder';

/** Window options a kind may set; webPreferences are always the secure ones and cannot be overridden. */
export type WindowOptions = Omit<BrowserWindowConstructorOptions, 'webPreferences'>;

export interface WindowKindSpec {
  /** Unique id, also the page folder: the window loads app://fluister/<page>/index.html. */
  kind: string;
  page: string;
  /** Preload name: dist/preload/<name>.cjs (named functions only, SPEC §3.7). */
  preload?: string;
  options?: WindowOptions;
  /** Only the recorder window may capture audio. */
  audioCapture?: boolean;
  /** The recorder window keeps running while hidden (SPEC §3.5). */
  backgroundThrottling?: boolean;
  /** Created only in unpackaged builds (gallery). */
  devOnly?: boolean;
  /** Created only in test mode (the security probe). */
  testOnly?: boolean;
}

export interface WindowContext {
  isPackaged: boolean;
  testMode: boolean;
  /** Folder holding the built preloads (dist/preload). */
  preloadDir: string;
}

const registry = new Map<string, Readonly<WindowKindSpec>>();
const kindByContentsId = new Map<number, string>();
/** The webPreferences each window was created with (Electron cannot report devTools and spellcheck back). */
const prefsByContentsId = new Map<number, Readonly<WebPreferences>>();

export function registerWindowKind(spec: WindowKindSpec): void {
  if (!/^[a-z][a-z0-9-]*$/.test(spec.kind)) throw new Error(`window kind '${spec.kind}' is not a lower-case id`);
  if (!/^[a-z][a-z0-9-]*$/.test(spec.page)) throw new Error(`window page '${spec.page}' is not a lower-case id`);
  if (registry.has(spec.kind)) throw new Error(`window kind '${spec.kind}' is registered twice`);
  if (spec.audioCapture === true && spec.kind !== AUDIO_CAPTURE_KIND) {
    throw new Error(`only the '${AUDIO_CAPTURE_KIND}' window may capture audio`);
  }
  if (spec.options && 'webPreferences' in spec.options) throw new Error('webPreferences are set by the registry');
  registry.set(spec.kind, Object.freeze({ ...spec }));
}

/** Kinds that can be created in this build (dev-only kinds are hidden when packaged, test-only outside test mode). */
export function listWindowKinds(ctx: Pick<WindowContext, 'isPackaged' | 'testMode'>): string[] {
  return [...registry.values()].filter((s) => isAvailable(s, ctx)).map((s) => s.kind);
}

function isAvailable(spec: WindowKindSpec, ctx: Pick<WindowContext, 'isPackaged' | 'testMode'>): boolean {
  if (spec.testOnly === true && !ctx.testMode) return false;
  if (spec.devOnly === true && ctx.isPackaged) return false;
  return true;
}

export function pageUrl(spec: Pick<WindowKindSpec, 'page'>): string {
  return `${APP_ORIGIN}/${spec.page}/index.html`;
}

/** Creates a window of a registered kind with the §3.7 baseline and starts loading its page. */
export function createWindow(kind: string, ctx: WindowContext): BrowserWindow {
  const spec = registry.get(kind);
  if (spec === undefined) throw new Error(`unknown window kind '${kind}'`);
  if (!isAvailable(spec, ctx)) throw new Error(`window kind '${kind}' is not available in this build`);
  const preload = spec.preload === undefined ? undefined : path.join(ctx.preloadDir, `${spec.preload}.cjs`);
  const webPreferences = secureWebPreferences({
    isPackaged: ctx.isPackaged,
    preload,
    backgroundThrottling: spec.backgroundThrottling,
  });
  const win = new BrowserWindow({ show: false, ...spec.options, webPreferences });
  const id = win.webContents.id;
  kindByContentsId.set(id, kind);
  prefsByContentsId.set(id, Object.freeze({ ...webPreferences }));
  win.webContents.once('destroyed', () => {
    kindByContentsId.delete(id);
    prefsByContentsId.delete(id);
  });
  win.removeMenu();
  hardenWebContents(win.webContents);
  void win.loadURL(pageUrl(spec));
  return win;
}

/** The registry kind of a webContents, or null if it is not one of our windows. */
export function windowKindOf(contents: WebContents | null | undefined): string | null {
  if (!contents) return null;
  return kindByContentsId.get(contents.id) ?? null;
}

/** The webPreferences a window of ours was created with, or null. */
export function appliedWebPreferences(contentsId: number): Readonly<WebPreferences> | null {
  return prefsByContentsId.get(contentsId) ?? null;
}

/** Whether a webContents belongs to a window kind allowed to capture audio. */
export function mayCaptureAudio(contents: WebContents | null | undefined): boolean {
  const kind = windowKindOf(contents);
  return kind !== null && registry.get(kind)?.audioCapture === true;
}

/**
 * IPC sender check (SPEC §3.7): the sender must be one of our windows and the sending frame must be on
 * app://fluister/. Pass event.sender and event.senderFrame?.url.
 */
export function isOurSender(sender: WebContents | null | undefined, frameUrl: string | null | undefined): boolean {
  return windowKindOf(sender) !== null && typeof frameUrl === 'string' && isAppUrl(frameUrl);
}

/** For tests in this package only. */
export function resetWindowRegistryForTests(): void {
  registry.clear();
  kindByContentsId.clear();
  prefsByContentsId.clear();
}
