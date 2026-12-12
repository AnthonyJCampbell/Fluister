// A main process for the welcome e2e tests: the real window, IPC and security, with an in-memory settings store and
// fake shortcut and sign-in parts. main.ts is S16's; the harness stands in for its wiring. Built by build-harness.mjs.
// A "dictation" is a fake: text inserted into the focused field, never a real keystroke or microphone.
import path from 'node:path';
import { app, session } from 'electron';
import type { Settings } from '../../packages/core/src/contracts/settings';
import type { KeyCombo } from '../../packages/core/src/contracts/types';
import { defaultSettings } from '../../packages/core/src/settings/defaults';
import { applySettingsPatch } from '../../packages/core/src/settings/schema';
import { installAppProtocol, registerAppScheme } from '../../packages/desktop/src/main/protocol';
import { hardenWebContents, installSessionSecurity } from '../../packages/desktop/src/main/security';
import {
  registerWelcomeWindow,
  showWelcomeIfFirstRun,
  type WelcomeWindow,
} from '../../packages/desktop/src/main/welcome-window';
import { mayCaptureAudio } from '../../packages/desktop/src/main/windows';

const root = process.env['FLUISTER_WELCOME_ROOT']!;
const dist = process.env['FLUISTER_WELCOME_DIST']!;
app.setPath('userData', path.join(root, 'userData'));
app.setPath('sessionData', path.join(root, 'sessionData'));

registerAppScheme();
app.enableSandbox();
app.on('web-contents-created', (_event, contents) => hardenWebContents(contents));
registerWelcomeWindow();
app.on('window-all-closed', () => undefined);

let settings: Settings = structuredClone({
  ...defaultSettings,
  firstRunDone: process.env['FLUISTER_WELCOME_FIRST_RUN'] === '0',
});
const listeners = new Set<(s: Settings) => void>();
let startupEnabled = false;
let applyResult: 'ok' | 'in_use' | 'invalid' = 'ok';
const events: string[] = [];
let welcome: WelcomeWindow | null = null;

void app.whenReady().then(() => {
  installAppProtocol(session.defaultSession, path.join(dist, 'renderer'));
  installSessionSecurity(session.defaultSession, { isPackaged: false, mayCaptureAudio });
  const ctx = { isPackaged: false, testMode: true, preloadDir: path.join(dist, 'preload') };
  welcome = showWelcomeIfFirstRun(ctx, {
    settings: {
      load: () => Promise.reject(new Error('not used')),
      get: () => settings,
      update: (patch) => {
        const next = applySettingsPatch(settings, patch);
        if (next === null) return Promise.resolve({ ok: false as const, error: 'invalid' as const });
        settings = next;
        for (const l of [...listeners]) l(settings);
        return Promise.resolve({ ok: true as const, value: settings });
      },
      onChange: (cb) => {
        listeners.add(cb);
        return () => listeners.delete(cb);
      },
    },
    platform: {
      startup: {
        get: () => Promise.resolve(startupEnabled),
        set: (enabled) => {
          startupEnabled = enabled;
          events.push(`startup:${enabled}`);
          return Promise.resolve({ ok: true as const, value: undefined });
        },
      },
    },
    applyShortcut: (_id, combo: KeyCombo) => {
      events.push(`apply:${[...combo.mods, combo.key].join('+')}`);
      return applyResult === 'ok'
        ? { ok: true as const, value: undefined }
        : { ok: false as const, error: applyResult };
    },
    suspendShortcuts: () => events.push('suspend'),
    resumeShortcuts: () => events.push('resume'),
    capabilities: () => ({ keyUp: true, detectsConflicts: true }),
  });

  const harness = {
    settings: () => settings,
    events: () => events,
    windowCount: () => (welcome === null || welcome.window.isDestroyed() ? 0 : 1),
    setApplyResult: (r: 'ok' | 'in_use' | 'invalid') => {
      applyResult = r;
    },
    /** What the normal pipeline does at the end of a dictation: text is pasted into the focused field. */
    fakeDictation: (text: string) => welcome?.window.webContents.insertText(text),
  };
  Object.defineProperty(globalThis, '__welcomeHarness', { value: harness, enumerable: false });
});
