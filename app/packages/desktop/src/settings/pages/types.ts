import type { ComponentType, Ref } from 'react';
import type { SettingsState } from '../bridge';
import type { SettingsPage } from '../../shared/ipc/settings';

export interface PageProps {
  state: SettingsState;
  /** The page's h1 takes this ref; the router focuses it on navigation (SPEC §5.4). */
  headingRef: Ref<HTMLHeadingElement>;
  goTo(page: SettingsPage): void;
}

export interface PageEntry {
  id: SettingsPage;
  title: string;
  Component: ComponentType<PageProps>;
  /** Models and History are stubs until S20 and S22 enable them. */
  enabled: boolean;
}
