import { describe, expect, it } from 'vitest';
import { chooseDevice, isDeviceGone, listInputs, openChosen, openErrorOf } from './device-choice';

const USB = { id: 'usb-id', label: 'USB Microphone (Blue Yeti)' };
const BUILTIN = { id: 'builtin-id', label: 'Microphone Array (Realtek)' };
const LIST = [BUILTIN, USB];

const domError = (name: string) => Object.assign(new Error('x'), { name });

describe('listInputs', () => {
  it('keeps real audio inputs only: no outputs, no video, no virtual default/communications, no duplicates', () => {
    const raw = [
      { kind: 'audioinput', deviceId: 'default', label: 'Default - Microphone Array (Realtek)' },
      { kind: 'audioinput', deviceId: 'communications', label: 'Communications - Microphone Array (Realtek)' },
      { kind: 'audioinput', deviceId: 'builtin-id', label: 'Microphone Array (Realtek)' },
      { kind: 'audiooutput', deviceId: 'spk', label: 'Speakers' },
      { kind: 'videoinput', deviceId: 'cam', label: 'Camera' },
      { kind: 'audioinput', deviceId: 'usb-id', label: 'USB Microphone (Blue Yeti)' },
      { kind: 'audioinput', deviceId: 'usb-id', label: 'USB Microphone (Blue Yeti)' },
      { kind: 'audioinput', deviceId: '', label: '' },
    ];
    expect(listInputs(raw)).toEqual([BUILTIN, USB]);
  });
});

describe('chooseDevice (§4.3: id, then label, then system default with mic_fallback)', () => {
  it('nothing stored: the system default, no notice', () => {
    expect(chooseDevice(LIST, { id: null, label: null })).toEqual({ kind: 'default', fallback: false });
    expect(chooseDevice([], { id: null, label: null })).toEqual({ kind: 'default', fallback: false });
  });

  it('by stored id first, even when another device has the stored label', () => {
    expect(chooseDevice(LIST, { id: 'usb-id', label: BUILTIN.label })).toEqual({
      kind: 'device',
      id: 'usb-id',
      by: 'id',
    });
  });

  it('by label when the id changed (Chromium ids change, e.g. after the device moves port)', () => {
    expect(chooseDevice(LIST, { id: 'old-id', label: USB.label })).toEqual({
      kind: 'device',
      id: 'usb-id',
      by: 'label',
    });
    expect(chooseDevice(LIST, { id: null, label: USB.label })).toEqual({ kind: 'device', id: 'usb-id', by: 'label' });
  });

  it('neither found: the system default with the fallback notice', () => {
    expect(chooseDevice(LIST, { id: 'gone', label: 'Headset (gone)' })).toEqual({ kind: 'default', fallback: true });
    expect(chooseDevice([], { id: 'usb-id', label: USB.label })).toEqual({ kind: 'default', fallback: true });
  });

  it('a virtual id is never matched as a device', () => {
    expect(chooseDevice([{ id: 'default', label: 'x' }], { id: 'default', label: null })).toEqual({
      kind: 'default',
      fallback: true,
    });
  });

  it('an empty stored label does not match an unlabeled device', () => {
    expect(chooseDevice([{ id: 'a', label: '' }], { id: 'zzz', label: '' })).toEqual({
      kind: 'default',
      fallback: true,
    });
  });
});

describe('getUserMedia errors', () => {
  it('maps NotAllowedError and SecurityError to mic_denied, the rest to mic_unavailable', () => {
    expect(openErrorOf(domError('NotAllowedError'))).toBe('mic_denied');
    expect(openErrorOf(domError('SecurityError'))).toBe('mic_denied');
    expect(openErrorOf(domError('NotReadableError'))).toBe('mic_unavailable');
    expect(openErrorOf(domError('NotFoundError'))).toBe('mic_unavailable');
    expect(openErrorOf(domError('AbortError'))).toBe('mic_unavailable');
    expect(openErrorOf('weird')).toBe('mic_unavailable');
    expect(openErrorOf(null)).toBe('mic_unavailable');
  });

  it('a device is gone on NotFoundError and OverconstrainedError only', () => {
    expect(isDeviceGone(domError('NotFoundError'))).toBe(true);
    expect(isDeviceGone(domError('OverconstrainedError'))).toBe(true);
    expect(isDeviceGone(domError('NotAllowedError'))).toBe(false);
    expect(isDeviceGone(undefined)).toBe(false);
  });
});

describe('openChosen', () => {
  it('opens the chosen device without a fallback', async () => {
    const opened: (string | null)[] = [];
    const r = await openChosen({ kind: 'device', id: 'usb-id', by: 'id' }, async (id) => {
      opened.push(id);
      return 's';
    });
    expect(r).toEqual({ ok: true, stream: 's', fallback: false });
    expect(opened).toEqual(['usb-id']);
  });

  it('the device vanished after listing: opens the default and reports the fallback', async () => {
    const opened: (string | null)[] = [];
    const r = await openChosen({ kind: 'device', id: 'usb-id', by: 'label' }, async (id) => {
      opened.push(id);
      if (id !== null) throw domError('OverconstrainedError');
      return 's';
    });
    expect(r).toEqual({ ok: true, stream: 's', fallback: true });
    expect(opened).toEqual(['usb-id', null]);
  });

  it('a denied device is not retried on the default', async () => {
    const opened: (string | null)[] = [];
    const r = await openChosen({ kind: 'device', id: 'usb-id', by: 'id' }, async (id) => {
      opened.push(id);
      throw domError('NotAllowedError');
    });
    expect(r).toEqual({ ok: false, error: 'mic_denied' });
    expect(opened).toEqual(['usb-id']);
  });

  it('default choice keeps its own fallback flag; failures map to the port errors', async () => {
    expect(await openChosen({ kind: 'default', fallback: true }, async () => 's')).toEqual({
      ok: true,
      stream: 's',
      fallback: true,
    });
    expect(await openChosen({ kind: 'default', fallback: false }, async () => 's')).toEqual({
      ok: true,
      stream: 's',
      fallback: false,
    });
    expect(
      await openChosen({ kind: 'default', fallback: false }, async () => {
        throw domError('NotReadableError');
      }),
    ).toEqual({ ok: false, error: 'mic_unavailable' });
  });
});
