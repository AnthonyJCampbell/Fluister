// Behaviour of the in-memory fakes beyond the contract suites: the controls later slices rely on.
import { describe, expect, it } from 'vitest';
import { FileError } from '../ports';
import {
  FakeClock,
  FakeCrypto,
  FakeHistoryStore,
  FakeHttp,
  FakeLogger,
  FakeModelStore,
  FakeRecorder,
  FakeSettingsStore,
  FakeTranscriber,
  fakeCatalog,
  fakeModelBytes,
  MemoryFileStore,
  newHistoryDisk,
  newSettingsDisk,
  sha256Hex,
  toneFrame,
} from './index';

const signal = () => new AbortController().signal;

describe('FakeClock', () => {
  it('fires timers in time order, ties in creation order, including timers set by timers', () => {
    const clock = new FakeClock(1000);
    const fired: string[] = [];
    clock.setTimeout(() => fired.push('b@200'), 200);
    clock.setTimeout(() => fired.push('a@100'), 100);
    clock.setTimeout(() => {
      fired.push('c@200');
      clock.setTimeout(() => fired.push('d@250'), 50);
    }, 200);
    const cancel = clock.setTimeout(() => fired.push('never'), 150);
    cancel();
    clock.advance(199);
    expect(fired).toEqual(['a@100']);
    expect(clock.now()).toBe(1199);
    clock.advance(100);
    expect(fired).toEqual(['a@100', 'b@200', 'c@200', 'd@250']);
    expect(clock.now()).toBe(1299);
    expect(clock.pending()).toBe(0);
  });

  it('runAll moves time to each timer', () => {
    const clock = new FakeClock();
    let at = -1;
    clock.setTimeout(() => (at = clock.now()), 5000);
    clock.runAll();
    expect(at).toBe(5000);
  });
});

describe('MemoryFileStore', () => {
  it('rejects writes past its capacity with disk_full, and every write with io when failing', async () => {
    const fs = new MemoryFileStore({ capacity: 10 });
    await fs.writeAtomic('a', new Uint8Array(8));
    await expect(fs.append('a', new Uint8Array(3))).rejects.toEqual(new FileError('disk_full'));
    await fs.writeAtomic('a', new Uint8Array(10)); // replacing counts the old size back
    expect(await fs.freeSpace()).toBe(0);
    fs.failWrites = true;
    await expect(fs.writeAtomic('b', new Uint8Array(1))).rejects.toMatchObject({ code: 'io' });
    await expect(fs.rename('a', 'c')).rejects.toMatchObject({ code: 'io' });
  });

  it('refuses paths that leave its root', async () => {
    const fs = new MemoryFileStore();
    await expect(fs.writeAtomic('../x', new Uint8Array(1))).rejects.toBeInstanceOf(FileError);
    await expect(fs.writeAtomic('C:/x', new Uint8Array(1))).rejects.toBeInstanceOf(FileError);
    await expect(fs.writeAtomic('/x', new Uint8Array(1))).rejects.toBeInstanceOf(FileError);
    await expect(fs.read('a/../../x')).rejects.toBeInstanceOf(FileError);
  });

  it('renames folders and fails on a missing source', async () => {
    const fs = new MemoryFileStore();
    await fs.writeAtomic('d/a.txt', new Uint8Array([1]));
    await fs.rename('d', 'e');
    expect(fs.paths()).toEqual(['e/a.txt']);
    await expect(fs.rename('missing', 'x')).rejects.toMatchObject({ code: 'io' });
    expect(fs.writes).toEqual(['d/a.txt']);
  });
});

describe('FakeCrypto', () => {
  it('round-trips text and never stores it in plain bytes', async () => {
    const c = new FakeCrypto();
    const marker = 'MARKER-ünï-42';
    const enc = await c.encrypt(marker);
    expect(new TextDecoder().decode(enc)).not.toContain('MARKER');
    expect(await c.decrypt(enc)).toBe(marker);
    await expect(c.decrypt(new Uint8Array([1, 2, 3, 4, 5]))).rejects.toThrow();
  });

  it('can be unavailable', async () => {
    const c = new FakeCrypto(false);
    expect(await c.available()).toBe(false);
    await expect(c.encrypt('x')).rejects.toThrow();
    await expect(c.decrypt(new Uint8Array())).rejects.toThrow();
  });
});

describe('FakeHttp', () => {
  const collect = async (it: AsyncIterable<Uint8Array>) => {
    const parts: number[] = [];
    for await (const c of it) parts.push(...c);
    return parts;
  };

  it('streams a body in chunks and reports bytes so far with the total', async () => {
    const http = new FakeHttp().route('https://x/ok', { body: new Uint8Array([1, 2, 3, 4, 5]), chunkSize: 2 });
    const seen: [number, number | null][] = [];
    const r = await http.get('https://x/ok', { signal: signal(), onBytes: (n, t) => seen.push([n, t]) });
    expect(r.ok && (await collect(r.value))).toEqual([1, 2, 3, 4, 5]);
    expect(seen).toEqual([
      [2, 5],
      [4, 5],
      [5, 5],
    ]);
    expect(http.requests).toEqual(['https://x/ok']);
  });

  it('returns route errors, http_status for unknown URLs, and can hide the length or drop', async () => {
    const http = new FakeHttp()
      .route('https://x/err', { error: 'redirect_not_https' })
      .route('https://x/nolen', { body: new Uint8Array(3), hideLength: true })
      .route('https://x/drop', { body: new Uint8Array(10), chunkSize: 4, dropAfter: 4 });
    const noop = { signal: signal(), onBytes: () => undefined };
    expect(await http.get('https://x/err', noop)).toEqual({ ok: false, error: 'redirect_not_https' });
    expect(await http.get('https://x/none', noop)).toEqual({ ok: false, error: 'http_status' });
    const totals: (number | null)[] = [];
    const r = await http.get('https://x/nolen', { signal: signal(), onBytes: (_n, t) => totals.push(t) });
    if (r.ok) await collect(r.value);
    expect(totals).toEqual([null]);
    const d = await http.get('https://x/drop', noop);
    await expect(d.ok && collect(d.value)).rejects.toThrow('dropped');
  });

  it('from: serves the rest with status 206 and counts only this response; ignoreRange sends it all with 200', async () => {
    const body = new Uint8Array([1, 2, 3, 4, 5, 6]);
    const http = new FakeHttp()
      .route('https://x/r', { body, chunkSize: 2 })
      .route('https://x/i', { body, chunkSize: 2, ignoreRange: true });
    const seen: [number, number | null][] = [];
    const r = await http.get('https://x/r', { signal: signal(), from: 4, onBytes: (n, t) => seen.push([n, t]) });
    expect(r.ok && r.value.status).toBe(206);
    expect(r.ok && (await collect(r.value))).toEqual([5, 6]);
    expect(seen).toEqual([[2, 2]]);
    const full = await http.get('https://x/i', { signal: signal(), from: 4, onBytes: () => undefined });
    expect(full.ok && full.value.status).toBe(200);
    expect(full.ok && (await collect(full.value))).toEqual([1, 2, 3, 4, 5, 6]);
    const none = await http.get('https://x/r', { signal: signal(), onBytes: () => undefined });
    expect(none.ok && none.value.status).toBe(200);
    expect(http.froms).toEqual([4, 4, undefined]);
  });

  it('from at or past the end is http_status (like a 416)', async () => {
    const http = new FakeHttp().route('https://x/r', { body: new Uint8Array(6) });
    expect(await http.get('https://x/r', { signal: signal(), from: 6, onBytes: () => undefined })).toEqual({
      ok: false,
      error: 'http_status',
    });
  });

  it('stops with an AbortError when aborted', async () => {
    const http = new FakeHttp().route('https://x/ok', { body: new Uint8Array(100), chunkSize: 10 });
    const ac = new AbortController();
    const r = await http.get('https://x/ok', { signal: ac.signal, onBytes: (n) => n >= 20 && ac.abort() });
    await expect(r.ok && collect(r.value)).rejects.toMatchObject({ name: 'AbortError' });
    await expect(http.get('https://x/ok', { signal: ac.signal, onBytes: () => undefined })).rejects.toMatchObject({
      name: 'AbortError',
    });
  });
});

describe('FakeLogger', () => {
  it('records events and errors and renders them as text', () => {
    const log = new FakeLogger();
    log.event('recording_started', { dictationId: 'd1', fallback: false });
    log.event('power', { onBattery: true, event: 'suspend' });
    log.error('engine_failed', new Error('boom'));
    log.error('internal', 'plain');
    expect(log.events('power')).toEqual([
      { kind: 'event', name: 'power', fields: { onBattery: true, event: 'suspend' } },
    ]);
    expect(log.events()).toHaveLength(2);
    expect(log.errors()).toEqual(['engine_failed', 'internal']);
    expect(log.text()).toContain('boom');
    expect(log.text()).toContain('plain');
  });
});

describe('FakeRecorder', () => {
  it('produces 100 ms frames on its clock while recording, and none after stop', async () => {
    const clock = new FakeClock();
    const rec = new FakeRecorder(clock);
    let samples = 0;
    let first = 0;
    rec.onFrames((f) => (samples += f.length));
    rec.on('firstFrame', () => first++);
    await rec.start('d1', { id: null, label: null });
    clock.advance(1000);
    expect(samples).toBe(16_000);
    expect(first).toBe(1);
    const stopped = await rec.stop();
    expect(stopped.ok && stopped.value.durationMs).toBe(1000);
    clock.advance(1000);
    expect(samples).toBe(16_000);
    expect(clock.pending()).toBe(0);
  });

  it('micFrames off: no frames (the mic_not_responding case)', async () => {
    const clock = new FakeClock();
    const rec = new FakeRecorder(clock);
    rec.micFrames = false;
    let frames = 0;
    rec.onFrames(() => frames++);
    await rec.start('d1', { id: null, label: null });
    clock.advance(3000);
    expect(frames).toBe(0);
    expect(await rec.stop()).toEqual({ ok: false, error: 'no_audio' });
  });

  it('scripted start errors and fallback, a second start, and a lost microphone', async () => {
    const rec = new FakeRecorder();
    rec.startResult = { ok: false, error: 'mic_denied' };
    expect(await rec.start('d1', { id: 'x', label: 'Mic' })).toEqual({ ok: false, error: 'mic_denied' });
    rec.startResult = { ok: true, value: { usedFallback: true, fallbackLabel: 'Default' } };
    expect(await rec.start('d2', { id: 'x', label: 'Mic' })).toEqual({
      ok: true,
      value: { usedFallback: true, fallbackLabel: 'Default' },
    });
    expect(await rec.start('d3', { id: null, label: null })).toEqual({ ok: false, error: 'mic_unavailable' });
    let lost = 0;
    rec.on('lost', () => lost++);
    rec.loseMic();
    rec.loseMic();
    expect(lost).toBe(1);
    expect(rec.isRecording).toBe(false);
    expect(await rec.listDevices()).toEqual([{ id: 'default', label: 'Fake microphone' }]);
  });

  it('stop after loseMic returns the audio so far; without frames it is no_audio', async () => {
    const rec = new FakeRecorder();
    await rec.start('d1', { id: null, label: null });
    for (let i = 0; i < 10; i++) rec.feed(toneFrame(100, 8000));
    rec.loseMic();
    const stopped = await rec.stop();
    expect(stopped.ok).toBe(true);
    if (stopped.ok) {
      expect(stopped.value.durationMs).toBeCloseTo(1000, 0);
      expect(stopped.value.peakDbfs).toBeCloseTo(-12.25, 1);
    }
    expect(await rec.stop()).toEqual({ ok: false, error: 'no_audio' });
    await rec.start('d2', { id: null, label: null });
    rec.loseMic();
    expect(await rec.stop()).toEqual({ ok: false, error: 'no_audio' });
  });

  it('levels are peak dBFS', async () => {
    const rec = new FakeRecorder();
    const levels: number[] = [];
    rec.onLevel((l) => levels.push(l));
    await rec.start('d', { id: null, label: null });
    rec.feed(toneFrame(100, 16384));
    rec.feed(new Int16Array(1600));
    expect(levels[0]).toBeCloseTo(-6.02, 1);
    expect(levels[1]).toBe(-Infinity);
  });
});

describe('FakeTranscriber', () => {
  const opts = { language: 'nl' as const, quality: 'fast' as const, live: true };

  it('returns the scripted text in the requested language and counts pushed samples', async () => {
    const t = new FakeTranscriber();
    t.begin('d1', opts);
    t.push(new Int16Array(100));
    expect(t.pushedSamples).toBe(100);
    t.setResult('Hallo daar');
    const progress: number[] = [];
    expect(await t.finish(signal(), (f) => progress.push(f))).toEqual({
      ok: true,
      value: { text: 'Hallo daar', language: 'nl', cutShort: null },
    });
    expect(progress).toEqual([1]);
    expect(t.dictationId).toBeNull();
  });

  it('scripts a cut-short result and lastSpeechAt; begin forgets the speech time', async () => {
    const t = new FakeTranscriber();
    t.begin('d1', opts);
    expect(t.lastSpeechAt()).toBeNull();
    t.speechAt = 1234;
    expect(t.lastSpeechAt()).toBe(1234);
    t.setResult('First part', 'timeout');
    expect(await t.finish(signal())).toEqual({
      ok: true,
      value: { text: 'First part', language: 'nl', cutShort: 'timeout' },
    });
    t.begin('d2', opts);
    expect(t.lastSpeechAt()).toBeNull();
  });

  it('returns scripted errors', async () => {
    const t = new FakeTranscriber();
    for (const e of ['no_speech', 'timeout', 'crashed'] as const) {
      t.begin('d', opts);
      t.setResult(e);
      expect(await t.finish(signal())).toEqual({ ok: false, error: e });
    }
  });

  it('hold keeps finish pending; abort or the signal ends it with cancelled', async () => {
    const t = new FakeTranscriber();
    t.begin('d', opts);
    t.hold();
    const pending = t.finish(signal());
    t.abort();
    expect(await pending).toEqual({ ok: false, error: 'cancelled' });

    t.begin('d2', opts);
    t.hold();
    const ac = new AbortController();
    const p2 = t.finish(ac.signal);
    ac.abort();
    expect(await p2).toEqual({ ok: false, error: 'cancelled' });

    t.begin('d3', opts);
    t.hold();
    const p3 = t.finish(signal());
    t.release();
    expect((await p3).ok).toBe(true);
    expect(t.calls).toContain('abort');
  });
});

describe('store fakes', () => {
  it('settings: corrupt file gives defaults once; newer version is never written', async () => {
    const disk = { ...newSettingsDisk(), corrupt: true };
    const s = new FakeSettingsStore(disk);
    expect((await s.load()).corrupt).toBe(true);
    expect((await new FakeSettingsStore(disk).load()).corrupt).toBe(false);

    const newer = { ...newSettingsDisk(), newerVersion: true };
    const n = new FakeSettingsStore(newer);
    expect((await n.load()).newerVersion).toBe(true);
    expect((await n.update({ sounds: false })).ok).toBe(true);
    expect(n.get().sounds).toBe(false);
    expect(newer.writes).toBe(0);
  });

  it('settings: write failures are reported and change nothing', async () => {
    const disk = { ...newSettingsDisk(), failWrites: 'disk_full' as const };
    const s = new FakeSettingsStore(disk);
    await s.load();
    expect(await s.update({ sounds: false })).toEqual({ ok: false, error: 'disk_full' });
    expect(s.get().sounds).toBe(true);
  });

  it('history: unavailable keeps entries in memory only; limit 0 removes the file', async () => {
    const off = newHistoryDisk(false);
    const h = new FakeHistoryStore(off);
    await h.load();
    await h.add({ id: '1', time: 1, text: 't', durationMs: 1, language: 'en', model: 'm', outcome: 'pasted' });
    expect(h.list()).toHaveLength(1);
    expect(off.saved).toBeNull();

    const on = newHistoryDisk(true);
    const h2 = new FakeHistoryStore(on);
    await h2.load();
    await h2.add({ id: '1', time: 1, text: 't', durationMs: 1, language: 'en', model: 'm', outcome: 'pasted' });
    expect(on.saved).toHaveLength(1);
    await h2.setLimit(0);
    expect(on.saved).toBeNull();
  });

  it('history: write failures are reported', async () => {
    const disk = { ...newHistoryDisk(true), failWrites: 'io' as const };
    const h = new FakeHistoryStore(disk);
    await h.load();
    const r = await h.add({
      id: '1',
      time: 1,
      text: 't',
      durationMs: 1,
      language: 'en',
      model: 'm',
      outcome: 'copied',
    });
    expect(r).toEqual({ ok: false, error: 'io' });
    expect(h.list()).toEqual([]);
  });

  it('models: the fake catalogue hashes are the real SHA-256 of the fake bytes', () => {
    for (const e of fakeCatalog()) {
      for (const f of e.files) {
        expect(f.sha256).toBe(sha256Hex(fakeModelBytes(e.id, f.name)));
        expect(f.size).toBe(fakeModelBytes(e.id, f.name).length);
      }
    }
  });

  it('models: scripted failures, VAD has no InstalledModel, already installed is ok', async () => {
    const m = new FakeModelStore();
    m.disk.outcome.set('small-q5_1', 'hash_mismatch');
    const noop = { signal: signal(), onProgress: () => undefined };
    expect(await m.download('small-q5_1', noop)).toEqual({ ok: false, error: 'hash_mismatch' });
    expect(await m.isInstalled('small-q5_1')).toBe(false);
    expect(await m.download('silero-vad', noop)).toEqual({ ok: true, value: null });
    expect((await m.installed()).map((x) => x.id)).toEqual(['base-q5_1']);
    const parakeet = await m.download('parakeet-tdt-0.6b-v3-int8', noop);
    expect(parakeet.ok && parakeet.value?.files).toHaveLength(4);
  });
});
