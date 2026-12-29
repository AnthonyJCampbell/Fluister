// The real parts behind createApp (SPEC §3.4) for a normal run: the Windows Platform (S12, S13), the recorder window
// (S14), the overlay window (S17), the Parakeet speech host (S24), the VAD in main behind its catalogue check (D29),
// the file stores (S5) and the model store (S9). Main process only; main.ts calls startRealApp after ready.
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import type { InstalledModel } from '@fluister/core/contracts/engine';
import type { MessageCode } from '@fluister/core/contracts/errors';
import type { CatalogEntry } from '@fluister/core/contracts/catalog';
import type { HistoryStore } from '@fluister/core/contracts/stores';
import { FileHistoryStore } from '@fluister/core/history/store';
import type { FlushableLogger } from '@fluister/core/log/index';
import { createModelStore, parseCatalog } from '@fluister/core/models/index';
import { CANCEL_COMBO, defaultSettings } from '@fluister/core/settings/defaults';
import { FileSettingsStore } from '@fluister/core/settings/store';
import { messages } from '@fluister/core/strings/messages';
import { ParakeetEngine } from '@fluister/engines/parakeet/engine';
import type { SherpaVadModule } from '@fluister/engines/vad/index';
import { isPathSupported, packagedEngineDir, WhisperEngine } from '@fluister/engines/whisper/index';
import { createWindowsPlatform } from '@fluister/platform/windows/index';
import { electronClipboard, win32Keys } from '@fluister/platform/windows/paste/system';
import {
  app,
  globalShortcut,
  Notification,
  powerMonitor,
  powerSaveBlocker,
  safeStorage,
  systemPreferences,
} from 'electron';
import measuredJson from '../../../../../models/measured.json';
import catalogJson from '../../../../../models/catalog.json';
import enginePin from '../../../../../engine/binary.json';
import { createAudioFolder } from '../adapters/audio-folder';
import { systemClock } from '../adapters/clock';
import { SafeStorageCrypto } from '../adapters/crypto';
import { createKeepAwake } from '../adapters/keep-awake';
import { NodeFileStore } from '../adapters/fs';
import { NodeHasher } from '../adapters/hasher';
import { createHttp } from '../adapters/http';
import { comboKey, createApp, type AppStatus, type FluisterApp } from '../app';
import { createOverlay } from '../overlay-window';
import { createRecorder } from '../recorder-window';
import { measuredFromJson } from '../ipc/models';
import type { SettingsWindowDeps } from '../settings-window';
import { openExternal } from '../security';
import { createSpeechHost, speechHostWorkerPath } from '../speech-host';
import type { WindowContext } from '../windows';
import { devCacheDir, type FluisterPaths } from './paths';
import { openCheckedVad } from './vad-guard';

/** onnxruntime threads for Parakeet: the physical cores of the demo laptop (S1d; S1a decides, §4.4.4). */
const PARAKEET_THREADS = 4;
const VAD_ID = 'silero-vad';

export interface RunningApp {
  app: FluisterApp;
  installedModels(): Promise<{ id: string; name: string }[]>;
  /** The real parts the Settings window needs (S18); main adds the app info and the log folder. */
  settingsDeps: Omit<SettingsWindowDeps, 'appInfo' | 'openLogFolder'>;
  /** Disposes the recorder window, which closes the microphone. Quit calls it first (rule §2.3). */
  closeMicrophone(): void;
  /** Kills the engine and closes the other windows; after app.quit(). */
  dispose(): Promise<void>;
}

export interface RealAppOptions {
  ctx: WindowContext;
  paths: FluisterPaths;
  logger: FlushableLogger;
  onStatus(status: AppStatus): void;
  openSettings(page: 'models' | 'general'): void;
}

/** The text of a message with its placeholders filled. */
function render(code: MessageCode, params?: Record<string, string>): string {
  return messages[code].replace(/\{(\w+)\}/g, (whole, key: string) => params?.[key] ?? whole);
}

export async function startRealApp(opts: RealAppOptions): Promise<RunningApp> {
  const { ctx, paths, logger } = opts;
  const catalog: CatalogEntry[] = parseCatalog(catalogJson);
  const measuredRtf = measuredFromJson(measuredJson);
  const hasher = new NodeHasher();
  const roots = [paths.builtInModelsDir, paths.modelsDir].filter((r): r is string => r !== null);

  const settings = new FileSettingsStore(new NodeFileStore(paths.userDataV2), systemClock);
  const models = createModelStore({
    catalog,
    files: new NodeFileStore(paths.modelsDir),
    ...(paths.builtInModelsDir === null ? {} : { builtIn: new NodeFileStore(paths.builtInModelsDir) }),
    http: createHttp(),
    hasher,
    clock: systemClock,
    logger,
  });

  // The recorder window doubles as the window RegisterHotKey posts to (keys Electron cannot name, e.g. Pause).
  const recorderWindow = createRecorder(ctx);
  const platform = createWindowsPlatform({
    hotkeys: { globalShortcut, window: recorderWindow.window },
    lockEvents: powerMonitor,
    mediaAccess: systemPreferences,
    openExternal: (url) => void openExternal(url),
    loginItems: app,
    clipboard: electronClipboard,
    keys: win32Keys,
    logger,
  });

  // VAD (§4.4.4, D29): checked against the catalogue before sherpa sees the file.
  const vadEntry = catalog.find((e) => e.id === VAD_ID);
  const vadFile = vadEntry?.files[0];
  const vadPath =
    vadFile === undefined
      ? null
      : (roots.map((r) => path.join(r, VAD_ID, vadFile.name)).find((p) => existsSync(p)) ??
        path.join(paths.modelsDir, VAD_ID, vadFile.name));
  const vad =
    vadFile === undefined || vadPath === null
      ? ({ ok: false, error: 'model_invalid' } as const)
      : await openCheckedVad({
          modelPath: vadPath,
          expected: { sha256: vadFile.sha256, size: vadFile.size },
          hasher,
          // eslint-disable-next-line @typescript-eslint/no-require-imports -- native module, loaded only after the check
          sherpa: () => require('sherpa-onnx-node') as SherpaVadModule,
        });

  // Parakeet in the speech host (§4.4.4).
  const host = createSpeechHost({ workerPath: speechHostWorkerPath(app.getAppPath()), logger });
  host.start();
  const rootOf = (m: InstalledModel): string | null => (m.builtIn ? paths.builtInModelsDir : paths.modelsDir);
  const resolveFile = (model: InstalledModel, file: string): string | null => {
    const root = rootOf(model);
    if (root === null) return null;
    const abs = path.join(root, file);
    return existsSync(abs) ? abs : null;
  };
  const engine = new ParakeetEngine(host, {
    resolveFile,
    // The self-test runs Parakeet alone: the VAD has its own check above and runs in main.
    vadModel: null,
    threads: PARAKEET_THREADS,
  });

  // whisper.cpp next to Parakeet (S11, #85): a warm whisper-server from the pinned release (§4.4.3, rule §2.6).
  const whisper = new WhisperEngine({
    mode: 'server',
    engineDir: app.isPackaged
      ? packagedEngineDir(process.resourcesPath)
      : path.join(devCacheDir(process.env, homedir()), 'engine', enginePin.tag, enginePin.variant, enginePin.folder),
    resolveFile,
    audioFiles: createAudioFolder({ audioDir: paths.audioDir, newId: () => crypto.randomUUID() }),
  });

  // The History page (S22) lists the same store the dictation machine writes to, and hears about every change.
  const historyListeners = new Set<() => void>();
  let historyStore: HistoryStore | null = null;
  const idleListeners = new Set<(idle: boolean) => void>();
  let overlay: ReturnType<typeof createOverlay> | null = null;
  let stopMeter = (): void => undefined;
  const fluister = await createApp({
    platform,
    engine,
    engines: { whisper },
    vad: vad.ok ? vad.value : null,
    vadProblem: vad.ok ? null : vad.error,
    recorder: recorderWindow.recorder,
    clock: systemClock,
    logger,
    settings,
    history: (limit) => {
      historyStore = notifying(
        new FileHistoryStore(new NodeFileStore(paths.userDataV2), new SafeStorageCrypto(safeStorage), limit),
        () => historyListeners.forEach((cb) => cb()),
      );
      return historyStore;
    },
    overlay: (overlay = createOverlay(ctx, { position: () => settings.get().overlay.position })),
    findModel: async (id) => {
      const entry = catalog.find((e) => e.id === id);
      if (entry === undefined) return null;
      return (await models.installed()).find((m) => m.id === id) ?? null;
    },
    measuredRtf: (id) => measuredRtf[id]?.rtf ?? null,
    newId: () => crypto.randomUUID(),
    playCue: (cue) => recorderWindow.recorder.playCue(cue),
    accessibility: () => app.isAccessibilitySupportEnabled(),
    onBattery: () => powerMonitor.isOnBatteryPower(),
    notify(code, params) {
      if (!Notification.isSupported()) return;
      // Focus never moves (§5.6): a notification is shown, nothing is activated.
      new Notification({ title: 'Fluister', body: render(code, params), silent: true }).show();
    },
    onStatus: (status) => {
      // The microphone belongs to the dictation: the Settings level meter gives it up (S18).
      if (status !== 'idle') stopMeter();
      for (const l of idleListeners) l(status === 'idle');
      opts.onStatus(status);
    },
    openSettings: opts.openSettings,
    keepAwake: createKeepAwake(powerSaveBlocker, logger),
  });

  // Settings window parts (S18). The dictate shortcut keeps S16's handlers; Settings only moves it to another combo.
  const dictateHandlers = { down: () => fluister.machine.dictateDown(), up: () => fluister.machine.dictateUp() };
  const meterListeners = new Set<(db: number) => void>();
  const stopLevels = recorderWindow.recorder.onLevel((db) => {
    for (const l of meterListeners) l(db);
  });
  let meterOn = false;
  stopMeter = () => {
    if (!meterOn) return;
    meterOn = false;
    void recorderWindow.recorder.cancel();
  };
  const settingsDeps: RunningApp['settingsDeps'] = {
    settings,
    platform,
    listDevices: () => recorderWindow.recorder.listDevices(),
    meter: {
      start() {
        // Never while a dictation is under way: the recorder serves one session at a time.
        if (meterOn || fluister.machine.state() !== 'idle') return;
        const { deviceId, deviceLabel } = settings.get().audio;
        meterOn = true;
        void recorderWindow.recorder.start('settings-meter', { id: deviceId, label: deviceLabel }).then((r) => {
          if (!r.ok) meterOn = false;
        });
      },
      stop: () => stopMeter(),
      onLevel(cb) {
        meterListeners.add(cb);
        return () => meterListeners.delete(cb);
      },
      onIdle(cb) {
        idleListeners.add(cb);
        return () => idleListeners.delete(cb);
      },
    },
    applyShortcut(id, combo) {
      if (id !== 'dictate') return fluister.applyOptionalShortcut(id, combo);
      if (combo === null) return { ok: false, error: 'invalid' };
      const { pasteLast, cycleLanguage } = settings.get().shortcut;
      const key = comboKey(combo);
      if ([pasteLast, cycleLanguage].some((c) => c !== null && comboKey(c) === key))
        return { ok: false, error: 'in_use' };
      platform.hotkeys.unregister('dictate');
      const r = platform.hotkeys.register('dictate', combo, dictateHandlers);
      if (!r.ok) platform.hotkeys.register('dictate', settings.get().shortcut.combo, dictateHandlers);
      return r;
    },
    // SPEC §3.3: while capturing, every shortcut is off; afterwards dictate (and Esc, if a dictation is running) return.
    suspendShortcuts: () => platform.hotkeys.unregisterAll(),
    resumeShortcuts() {
      platform.hotkeys.unregisterAll();
      const r = platform.hotkeys.register('dictate', settings.get().shortcut.combo, dictateHandlers);
      if (!r.ok) logger.event('hotkey_failed', { id: 'dictate', combo: 'settings', error: r.error });
      fluister.registerOptionalShortcuts();
      const state = fluister.machine.state();
      if (state === 'recording' || state === 'transcribing') {
        const esc = platform.hotkeys.register('cancel', CANCEL_COMBO, {
          down: () => fluister.machine.escape(),
          up: () => undefined,
        });
        if (!esc.ok) logger.event('hotkey_failed', { id: 'cancel', combo: 'Escape', error: esc.error });
      }
    },
    capabilities: () => platform.hotkeys.capabilities(),
    history: {
      store: historyStore!,
      limit: () => settings.get().history.limit,
      copyText: (text) => platform.paste.copy(text, { clipboardHistory: settings.get().paste.clipboardHistory }),
      onChanged: (cb) => {
        historyListeners.add(cb);
        return () => void historyListeners.delete(cb);
      },
    },
    models: {
      store: models,
      activeId: () => settings.get().speech.model,
      defaultId: defaultSettings.speech.model,
      whisperSupported: isPathSupported(paths.modelsDir),
      measured: () => measuredRtf,
      // The engine reloads when `speech.model` changes (app.ts); a model that fails to start shows engine_failed there.
      activate: async (id) =>
        (await settings.update({ speech: { model: id } })).ok ? { ok: true } : { ok: false, error: 'engine_failed' },
    },
  };

  return {
    app: fluister,
    settingsDeps,
    async installedModels() {
      const installed = await models.installed();
      return installed.map((m) => ({ id: m.id, name: catalog.find((e) => e.id === m.id)?.name ?? m.id }));
    },
    closeMicrophone: () => recorderWindow.dispose(),
    async dispose() {
      stopLevels();
      host.stop();
      await platform.paste.idle();
      overlay?.dispose();
    },
  };
}

/** A store that calls `changed` after every successful change, so open pages refresh. */
function notifying(inner: HistoryStore, changed: () => void): HistoryStore {
  const after = async <T extends { ok: boolean }>(run: Promise<T>): Promise<T> => {
    const result = await run;
    if (result.ok) changed();
    return result;
  };
  return {
    load: () => inner.load(),
    available: () => inner.available(),
    list: () => inner.list(),
    add: (entry) => after(inner.add(entry)),
    remove: (id) => after(inner.remove(id)),
    clear: () => after(inner.clear()),
    setLimit: (limit) => after(inner.setLimit(limit)),
  };
}
