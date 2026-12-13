import { describe, expect, it } from 'vitest';
import { enabledPages, pages } from './registry';
import { settingsPage } from '../../shared/ipc/settings';

describe('page registry (SPEC §5.4)', () => {
  it('lists every page of the IPC enum once, in the order of the spec', () => {
    expect(pages.map((p) => p.id)).toEqual(['general', 'speech', 'microphone', 'text', 'models', 'history', 'about']);
    expect([...pages.map((p) => p.id)].sort()).toEqual([...settingsPage.options].sort());
  });

  it('every page is enabled once Models (S20) and History (S22) are connected', () => {
    expect(pages.filter((p) => !p.enabled)).toEqual([]);
    expect(enabledPages().map((p) => p.id)).toEqual([
      'general',
      'speech',
      'microphone',
      'text',
      'models',
      'history',
      'about',
    ]);
  });
});
