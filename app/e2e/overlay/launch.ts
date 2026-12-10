// Launches the overlay harness (harness-main.ts) against the built renderer and preload.
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron, expect, type ElectronApplication, type Page } from '@playwright/test';
import type { Settings } from '../../packages/core/src/contracts/settings';
import type { OverlayRequest } from '../../packages/desktop/src/overlay/model';
import { DESKTOP_DIR } from '../../test-support/paths';

export interface OverlayState {
  visible: boolean;
  focused: boolean;
  focusable: boolean;
  alwaysOnTop: boolean;
  bounds: { x: number; y: number; width: number; height: number };
  workArea: { x: number; y: number; width: number; height: number };
  targetFocused: boolean;
}

interface Harness {
  begin(): void;
  show(view: OverlayRequest, showMs?: number | null): void;
  idle(): void;
  level(db: number): void;
  setPosition(position: Settings['overlay']['position']): void;
  openTarget(): Promise<void>;
  state(): OverlayState;
}

export interface LaunchedOverlay {
  app: ElectronApplication;
  page: Page;
  call<K extends keyof Harness>(name: K, ...args: Parameters<Harness[K]>): Promise<Awaited<ReturnType<Harness[K]>>>;
  close(): Promise<void>;
}

export async function launchOverlay(): Promise<LaunchedOverlay> {
  const root = await mkdtemp(path.join(tmpdir(), 'fluister-overlay-'));
  const script = path.join(path.dirname(fileURLToPath(import.meta.url)), 'build-harness.mjs');
  execFileSync(process.execPath, [script, root]);
  const app = await electron.launch({
    args: [path.join(root, 'main.cjs')],
    env: {
      ...process.env,
      FLUISTER_OVERLAY_ROOT: root,
      FLUISTER_OVERLAY_DIST: path.join(DESKTOP_DIR, 'dist'),
    } as Record<string, string>,
  });
  const page = await app.firstWindow();
  await expect(page.getByRole('status')).toBeAttached();
  const call: LaunchedOverlay['call'] = (name, ...args) =>
    app.evaluate(
      (_electron, { name, args }) => {
        const harness = (globalThis as unknown as Record<string, Record<string, (...a: unknown[]) => unknown>>)[
          '__overlayHarness'
        ]!;
        return harness[name]!(...args) as never;
      },
      { name, args: args as unknown[] },
    );
  return {
    app,
    page,
    call,
    async close() {
      await app.close().catch(() => undefined);
      await rm(root, { recursive: true, force: true, maxRetries: 5 }).catch(() => undefined);
    },
  };
}
