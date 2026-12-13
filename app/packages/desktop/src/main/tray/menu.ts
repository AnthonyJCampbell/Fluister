// The tray menu (SPEC §5.3) as pure data, so its order and states are unit-tested without Electron. History… comes
// with S22. tray.ts turns this into an Electron Menu.
import type { Language } from '@fluister/core/contracts/types';
import { tray as text } from '@fluister/core/strings/tray';
import type { AppStatus } from '../app';

export interface TrayModel {
  status: AppStatus;
  hasLastDictation: boolean;
  language: Language;
  /** Installed speech models, in catalogue order. */
  models: { id: string; name: string }[];
  modelId: string;
}

export interface TrayActions {
  openSettings(): void;
  /** Opens Settings on the History page (S22). Optional until the page is connected. */
  openHistory?(): void;
  copyLast(): void;
  setLanguage(language: Language): void;
  setModel(id: string): void;
  openLogFolder(): void;
  quit(): void;
}

/** The subset of Electron's MenuItemConstructorOptions used here. */
export interface TrayItem {
  id: string;
  label?: string;
  type?: 'normal' | 'separator' | 'submenu' | 'radio';
  enabled?: boolean;
  checked?: boolean;
  click?: () => void;
  submenu?: TrayItem[];
}

const LANGUAGES: readonly Language[] = ['en', 'nl', 'auto'];

export function trayTooltip(status: AppStatus): string {
  return text.tooltip[status];
}

export function trayMenu(model: TrayModel, actions: TrayActions): TrayItem[] {
  return [
    { id: 'status', label: text.status[model.status], enabled: false },
    { id: 'sep-1', type: 'separator' },
    { id: 'copyLast', label: text.copyLast, enabled: model.hasLastDictation, click: actions.copyLast },
    {
      id: 'language',
      label: text.language,
      type: 'submenu',
      submenu: LANGUAGES.map((l) => ({
        id: `language-${l}`,
        label: text.languages[l],
        type: 'radio' as const,
        checked: model.language === l,
        click: () => actions.setLanguage(l),
      })),
    },
    {
      id: 'model',
      label: text.model,
      type: 'submenu',
      submenu:
        model.models.length === 0
          ? [{ id: 'model-none', label: text.noModels, enabled: false }]
          : model.models.map((m) => ({
              id: `model-${m.id}`,
              label: m.name,
              type: 'radio' as const,
              checked: model.modelId === m.id,
              click: () => actions.setModel(m.id),
            })),
    },
    { id: 'sep-2', type: 'separator' },
    // Until the History page is wired (S22's last step) the action is absent and so is the item.
    ...(actions.openHistory === undefined
      ? []
      : [{ id: 'history', label: text.history, click: actions.openHistory } satisfies TrayItem]),
    { id: 'settings', label: text.settings, click: actions.openSettings },
    { id: 'openLogFolder', label: text.openLogFolder, click: actions.openLogFolder },
    { id: 'quit', label: text.quit, click: actions.quit },
  ];
}

/** Which icon file to use (assets/tray/<state>-<theme>.png; Electron picks the @1.5x / @2x files itself). */
export function trayIconName(status: AppStatus, theme: { highContrast: boolean; dark: boolean }): string {
  const variant = theme.highContrast ? 'hc' : theme.dark ? 'dark' : 'light';
  return `${status}-${variant}.png`;
}
