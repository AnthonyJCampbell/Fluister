// SPEC §3.3: one file per IPC domain, channels named <domain>:<name>, payloads validated with zod.
import { defaultSettings } from '@fluister/core/settings/defaults';
import { describe, expect, it } from 'vitest';
import { domainOwners, domains } from './index';

const all = Object.entries(domains).flatMap(([domain, channels]) =>
  Object.entries(channels).map(([key, channel]) => ({ domain, key, channel })),
);

describe('IPC channels', () => {
  it('cover every domain in §3.3, each with an owner', () => {
    expect(Object.keys(domains).sort()).toEqual(
      ['app', 'dictation', 'history', 'models', 'overlay', 'recorder', 'settings', 'shortcut'].sort(),
    );
    expect(Object.keys(domainOwners).sort()).toEqual(Object.keys(domains).sort());
  });

  it('have unique names of the form <domain>:<key>', () => {
    const names = all.map((c) => c.channel.name);
    expect(new Set(names).size).toBe(names.length);
    for (const { domain, key, channel } of all) expect(channel.name).toBe(`${domain}:${key}`);
  });

  it('settings: get answers Settings; update takes a patch and rejects unknown keys', () => {
    const s = domains.settings;
    expect(s.get.request.safeParse(undefined).success).toBe(true);
    expect(s.get.response.safeParse(defaultSettings).success).toBe(true);
    expect(s.update.request.safeParse({ speech: { language: 'nl' } }).success).toBe(true);
    expect(s.update.request.safeParse({ speech: { language: 'nl' }, path: 'C:/x' }).success).toBe(false);
    expect(s.update.response.safeParse({ ok: false, error: 'invalid' }).success).toBe(true);
    expect(s.update.response.safeParse({ ok: false, error: 'boom' }).success).toBe(false);
  });

  it('shortcut: set takes an id and a combo shape, never cancel', () => {
    const set = domains.shortcut.set;
    expect(set.request.safeParse({ id: 'dictate', combo: { mods: ['ctrl'], key: 'KeyD' } }).success).toBe(true);
    expect(set.request.safeParse({ id: 'pasteLast', combo: null }).success).toBe(true);
    expect(set.request.safeParse({ id: 'cancel', combo: { mods: [], key: 'Escape' } }).success).toBe(false);
  });

  it('app: external links are ids, never URLs', () => {
    const open = domains.app.openExternal;
    expect(open.request.safeParse({ link: 'privacyMicrophone' }).success).toBe(true);
    expect(open.request.safeParse({ link: 'https://example.com' }).success).toBe(false);
  });

  it('recorder: frames are Int16Array of at most one second', () => {
    const frames = domains.recorder.frames;
    expect(frames.payload.safeParse({ dictationId: 'd1', samples: new Int16Array(1600) }).success).toBe(true);
    expect(frames.payload.safeParse({ dictationId: 'd1', samples: new Int16Array(16_001) }).success).toBe(false);
    expect(frames.payload.safeParse({ dictationId: 'd1', samples: [1, 2, 3] }).success).toBe(false);
    expect(frames.payload.safeParse({ dictationId: '', samples: new Int16Array(1) }).success).toBe(false);
  });

  it('recorder: start/stop results mirror the Recorder port', () => {
    const { started, stopped } = domains.recorder;
    expect(started.payload.safeParse({ dictationId: 'd', result: { ok: false, error: 'mic_denied' } }).success).toBe(
      true,
    );
    expect(
      started.payload.safeParse({
        dictationId: 'd',
        result: { ok: true, value: { usedFallback: true, fallbackLabel: 'USB mic' } },
      }).success,
    ).toBe(true);
    expect(stopped.payload.safeParse({ dictationId: 'd', result: { ok: false, error: 'no_audio' } }).success).toBe(
      true,
    );
    expect(
      stopped.payload.safeParse({ dictationId: 'd', result: { ok: true, value: { durationMs: 10, peakDbfs: 3 } } })
        .success,
    ).toBe(false);
  });

  it('silence is -Infinity dBFS: recorder:stopped, recorder:level and overlay:level accept it', () => {
    const { stopped, level } = domains.recorder;
    expect(
      stopped.payload.safeParse({
        dictationId: 'd',
        result: { ok: true, value: { durationMs: 10, peakDbfs: -Infinity } },
      }).success,
    ).toBe(true);
    expect(level.payload.safeParse({ dictationId: 'd', peakDbfs: -Infinity }).success).toBe(true);
    expect(domains.overlay.level.payload.safeParse({ peakDbfs: -Infinity }).success).toBe(true);
    expect(level.payload.safeParse({ dictationId: 'd', peakDbfs: Infinity }).success).toBe(false);
    expect(level.payload.safeParse({ dictationId: 'd', peakDbfs: Number.NaN }).success).toBe(false);
  });

  it('overlay: messages are codes from §5.7', () => {
    const view = domains.overlay.view;
    expect(view.payload.safeParse({ kind: 'message', code: 'no_speech' }).success).toBe(true);
    expect(view.payload.safeParse({ kind: 'message', code: 'long_forecast', params: { minutes: 6 } }).success).toBe(
      true,
    );
    expect(view.payload.safeParse({ kind: 'message', code: 'made_up' }).success).toBe(false);
    expect(view.payload.safeParse({ kind: 'recording', elapsedMs: 1200, language: 'nl' }).success).toBe(true);
    expect(view.payload.safeParse({ kind: 'writing', percent: null }).success).toBe(true);
    expect(view.payload.safeParse({ kind: 'writing', percent: 140 }).success).toBe(false);
  });

  it('models and history take ids, not paths, within bounds', () => {
    expect(domains.models.delete.request.safeParse({ id: 'base-q5_1' }).success).toBe(true);
    expect(domains.models.delete.request.safeParse({ id: '' }).success).toBe(false);
    expect(domains.history.copy.request.safeParse({ id: 'x'.repeat(129) }).success).toBe(false);
  });
});
