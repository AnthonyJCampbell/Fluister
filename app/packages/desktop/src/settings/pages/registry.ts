// The pages of the Settings window, in navigation order (SPEC §5.4). S20 and S22 replace the stubs and set
// `enabled: true`; a page with `enabled: false` is not shown in the navigation and cannot be opened.
import { settings as t } from '@fluister/core/strings/settings';
import { AboutPage } from './about';
import { GeneralPage } from './general';
import { MicrophonePage } from './microphone';
import { SpeechPage } from './speech';
import { ModelsPage } from './models/models-page';
import { HistoryPage } from './history/history-page';
import { TextPage } from './text';
import type { PageEntry } from './types';

export const pages: readonly PageEntry[] = [
  { id: 'general', title: t.pages.general, Component: GeneralPage, enabled: true },
  { id: 'speech', title: t.pages.speech, Component: SpeechPage, enabled: true },
  { id: 'microphone', title: t.pages.microphone, Component: MicrophonePage, enabled: true },
  { id: 'text', title: t.pages.text, Component: TextPage, enabled: true },
  { id: 'models', title: t.pages.models, Component: ModelsPage, enabled: true },
  { id: 'history', title: t.pages.history, Component: HistoryPage, enabled: true },
  { id: 'about', title: t.pages.about, Component: AboutPage, enabled: true },
];

export const enabledPages = (): PageEntry[] => pages.filter((p) => p.enabled);
