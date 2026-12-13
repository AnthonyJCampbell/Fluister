import { describe, expect, it } from 'vitest';
import { defaultSettings } from '@fluister/core/settings/defaults';
import { DELAY_MAX, DELAY_MIN, DELAY_STEP, PASTE_METHODS, showsDelay } from './paste-options';
import { settings } from '@fluister/core/strings/settings';

describe('paste options', () => {
  it('has a label for every method, and the default method is offered', () => {
    for (const m of PASTE_METHODS) expect(settings.text.paste.methods[m]).toBeTruthy();
    expect(PASTE_METHODS).toContain(defaultSettings.paste.method);
  });
  it('slider covers the schema range and the default lands on a step', () => {
    expect([DELAY_MIN, DELAY_MAX]).toEqual([100, 2000]);
    expect(defaultSettings.paste.restoreDelayMs % DELAY_STEP).toBe(0);
  });
  it('shows the delay only for clipboard methods', () => {
    expect(PASTE_METHODS.filter(showsDelay)).toEqual(['clipboard', 'shiftInsert']);
  });
  it('warns that a line break is Enter', () => {
    expect(settings.text.paste.typeWarning).toContain('Enter');
  });
});
