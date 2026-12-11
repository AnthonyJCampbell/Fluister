// The tray icon (SPEC §5.1, §5.3): left click opens Settings; the menu from menu.ts; the icon and tooltip follow the
// app status and the system theme. Main process only.
import path from 'node:path';
import { Menu, nativeImage, nativeTheme, Tray, type MenuItemConstructorOptions, type NativeImage } from 'electron';
import type { AppStatus } from '../app';
import { trayIconName, trayMenu, trayTooltip, type TrayActions, type TrayItem, type TrayModel } from './menu';

export interface AppTray {
  /** Rebuilds icon, tooltip and menu from the current model. */
  refresh(): void;
  /** The current menu as data (for the test hook). */
  items(): TrayItem[];
  image(): NativeImage;
  alive(): boolean;
  destroy(): void;
}

export function createTray(opts: { assetsDir: string; model: () => TrayModel; actions: TrayActions }): AppTray {
  const iconFor = (status: AppStatus): NativeImage =>
    nativeImage.createFromPath(
      path.join(
        opts.assetsDir,
        'tray',
        trayIconName(status, {
          highContrast: nativeTheme.shouldUseHighContrastColors,
          dark: nativeTheme.shouldUseDarkColors,
        }),
      ),
    );

  let current = opts.model();
  let image = iconFor(current.status);
  const tray = new Tray(image);
  let items: TrayItem[] = [];

  function refresh(): void {
    if (tray.isDestroyed()) return;
    const next = opts.model();
    if (next.status !== current.status || image.isEmpty()) {
      image = iconFor(next.status);
      tray.setImage(image);
    }
    current = next;
    tray.setToolTip(trayTooltip(next.status));
    items = trayMenu(next, opts.actions);
    tray.setContextMenu(Menu.buildFromTemplate(items as MenuItemConstructorOptions[]));
  }

  tray.on('click', () => opts.actions.openSettings());
  // Opening the menu shows the latest state (e.g. Copy last dictation enabled after a dictation).
  tray.on('right-click', () => refresh());
  const onTheme = () => {
    image = iconFor(current.status);
    if (!tray.isDestroyed()) tray.setImage(image);
  };
  nativeTheme.on('updated', onTheme);
  refresh();

  return {
    refresh,
    items: () => items,
    image: () => image,
    alive: () => !tray.isDestroyed(),
    destroy() {
      nativeTheme.off('updated', onTheme);
      if (!tray.isDestroyed()) tray.destroy();
    },
  };
}
