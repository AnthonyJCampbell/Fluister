import { describe, expect, it } from 'vitest';
import { enabledPages, pages } from './registry';
import { settingsPage } from '../../shared/ipc/settings';

describe('page registry (SPEC §5.4)', () => {
  it('lists every page of the IPC enum once, in the order of the spec', () => {
    expect(pages.map((p) => p.id)).toEqual(['general', 'speech', 'microphone', 'text', 'models', 'history', 'about']);
    expect([...pages.map((p) => p.id)].sort()).toEqual([...settingsPage.options].sort());
  });

  it('Models and History are disabled stubs until S20 and S22', () => {
    expect(pages.filter((p) => !p.enabled).map((p) => p.id)).toEqual(['models', 'history']);
    expect(enabledPages().map((p) => p.id)).toEqual(['general', 'speech', 'microphone', 'text', 'about']);
  });
});
