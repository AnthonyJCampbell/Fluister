// S16: the tray menu of SPEC §5.3 (without History, which S22 adds) and the icon/tooltip per state (§5.1).
import { describe, expect, it, vi } from 'vitest';
import { trayIconName, trayMenu, trayTooltip, type TrayActions, type TrayModel } from './menu';

const actions = (): TrayActions => ({
  openSettings: vi.fn(),
  copyLast: vi.fn(),
  setLanguage: vi.fn(),
  setModel: vi.fn(),
  openLogFolder: vi.fn(),
  quit: vi.fn(),
});

const base: TrayModel = {
  status: 'idle',
  hasLastDictation: false,
  language: 'en',
  models: [{ id: 'parakeet-tdt-0.6b-v3-int8', name: 'Parakeet' }],
  modelId: 'parakeet-tdt-0.6b-v3-int8',
};

describe('tray menu (§5.3)', () => {
  it('has the items in the spec order', () => {
    const labels = trayMenu(base, actions()).flatMap((i) => (i.type === 'separator' ? [] : [i.label]));
    expect(labels).toEqual([
      'Ready',
      'Copy last dictation',
      'Language',
      'Model',
      'Settings…',
      'Open log folder',
      'Quit Fluister',
    ]);
  });

  it('shows History… between Model and Settings… once openHistory is given, and it opens History', () => {
    const a = { ...actions(), openHistory: vi.fn() };
    const items = trayMenu(base, a);
    const labels = items.flatMap((i) => (i.type === 'separator' ? [] : [i.label]));
    expect(labels).toEqual([
      'Ready',
      'Copy last dictation',
      'Language',
      'Model',
      'History…',
      'Settings…',
      'Open log folder',
      'Quit Fluister',
    ]);
    items.find((i) => i.id === 'history')!.click!();
    expect(a.openHistory).toHaveBeenCalledOnce();
  });

  it('the status line is disabled and follows the state', () => {
    const status = trayMenu({ ...base, status: 'recording' }, actions())[0]!;
    expect(status).toMatchObject({ label: 'Recording…', enabled: false });
  });

  it('Copy last dictation is disabled until there is one', () => {
    const find = (m: TrayModel) => trayMenu(m, actions()).find((i) => i.id === 'copyLast')!;
    expect(find(base).enabled).toBe(false);
    expect(find({ ...base, hasLastDictation: true }).enabled).toBe(true);
  });

  it('Language offers English / Nederlands / Auto with the current one checked, and sets it', () => {
    const a = actions();
    const lang = trayMenu({ ...base, language: 'nl' }, a).find((i) => i.id === 'language')!;
    expect(lang.submenu!.map((i) => [i.label, i.checked])).toEqual([
      ['English', false],
      ['Nederlands', true],
      ['Auto', false],
    ]);
    lang.submenu![2]!.click!();
    expect(a.setLanguage).toHaveBeenCalledWith('auto');
  });

  it('Model lists the installed models and switches; none installed shows a disabled line', () => {
    const a = actions();
    const models = [...base.models, { id: 'base-q5_1', name: 'Whisper base' }];
    const model = trayMenu({ ...base, models }, a).find((i) => i.id === 'model')!;
    expect(model.submenu!.map((i) => [i.label, i.checked])).toEqual([
      ['Parakeet', true],
      ['Whisper base', false],
    ]);
    model.submenu![1]!.click!();
    expect(a.setModel).toHaveBeenCalledWith('base-q5_1');
    const none = trayMenu({ ...base, models: [] }, a).find((i) => i.id === 'model')!;
    expect(none.submenu).toEqual([{ id: 'model-none', label: 'No models installed', enabled: false }]);
  });

  it('Quit, Settings and Open log folder call their actions', () => {
    const a = actions();
    const items = trayMenu(base, a);
    items.find((i) => i.id === 'quit')!.click!();
    items.find((i) => i.id === 'settings')!.click!();
    items.find((i) => i.id === 'openLogFolder')!.click!();
    expect(a.quit).toHaveBeenCalledOnce();
    expect(a.openSettings).toHaveBeenCalledOnce();
    expect(a.openLogFolder).toHaveBeenCalledOnce();
  });
});

describe('tray icon and tooltip (§5.1)', () => {
  it('tooltips name the state', () => {
    expect(trayTooltip('idle')).toBe('Fluister – ready');
    expect(trayTooltip('recording')).toBe('Fluister – recording');
    expect(trayTooltip('writing')).toBe('Fluister – writing');
  });

  it('picks the icon by state and theme, high contrast first', () => {
    expect(trayIconName('recording', { highContrast: false, dark: false })).toBe('recording-light.png');
    expect(trayIconName('writing', { highContrast: false, dark: true })).toBe('writing-dark.png');
    expect(trayIconName('error', { highContrast: true, dark: true })).toBe('error-hc.png');
  });
});
