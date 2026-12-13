// S22 Done when: list, copy, delete one and clear all work through the IPC handlers.
import type { HistoryEntry } from '@fluister/core/contracts/history';
import type { HistoryStore } from '@fluister/core/contracts/stores';
import { describe, expect, it, vi } from 'vitest';
import { createHistoryImpl } from './history';

const entry = (n: number): HistoryEntry => ({
  id: `id-${n}`,
  time: n,
  text: `text ${n}`,
  durationMs: 1000,
  language: 'en',
  model: 'm',
  outcome: 'pasted',
});

function setup(opts: { available?: boolean; limit?: number; copy?: 'ok' | 'busy'; fail?: 'io' } = {}) {
  let entries = [entry(2), entry(1)];
  const store: HistoryStore = {
    load: () => Promise.resolve(),
    available: () => opts.available ?? true,
    list: () => entries,
    add: () => Promise.resolve({ ok: true, value: undefined }),
    remove(id) {
      if (opts.fail) return Promise.resolve({ ok: false, error: opts.fail });
      entries = entries.filter((e) => e.id !== id);
      return Promise.resolve({ ok: true, value: undefined });
    },
    clear() {
      if (opts.fail) return Promise.resolve({ ok: false, error: opts.fail });
      entries = [];
      return Promise.resolve({ ok: true, value: undefined });
    },
    setLimit: () => Promise.resolve({ ok: true, value: undefined }),
  };
  const copyText = vi.fn((_text: string) =>
    Promise.resolve(
      opts.copy === 'busy'
        ? { ok: false as const, error: 'clipboard_busy' as const }
        : { ok: true as const, value: undefined },
    ),
  );
  const notifyChanged = vi.fn();
  const impl = createHistoryImpl({ store, limit: () => opts.limit ?? 100, copyText, notifyChanged });
  const ev = { sender: null };
  return { impl, copyText, notifyChanged, ev };
}

describe('history IPC handlers', () => {
  it('lists the entries with the availability and whether history is on', async () => {
    const { impl, ev } = setup();
    expect(await impl.list(undefined, ev)).toEqual({
      available: true,
      enabled: true,
      entries: [entry(2), entry(1)],
    });
    expect((await setup({ limit: 0 }).impl.list(undefined, ev)) as { enabled: boolean }).toMatchObject({
      enabled: false,
    });
    expect(await setup({ available: false }).impl.list(undefined, ev)).toMatchObject({ available: false });
  });

  it('copies the text of one entry, and says so when it is gone or the clipboard is busy', async () => {
    const a = setup();
    expect(await a.impl.copy({ id: 'id-1' }, a.ev)).toEqual({ ok: true, value: undefined });
    expect(a.copyText).toHaveBeenCalledWith('text 1');
    expect(await a.impl.copy({ id: 'nope' }, a.ev)).toEqual({ ok: false, error: 'not_found' });
    expect(a.copyText).toHaveBeenCalledTimes(1);
    const b = setup({ copy: 'busy' });
    expect(await b.impl.copy({ id: 'id-1' }, b.ev)).toEqual({ ok: false, error: 'clipboard_busy' });
  });

  it('deletes one entry and clears all, telling the pages each time', async () => {
    const a = setup();
    expect(await a.impl.delete({ id: 'id-2' }, a.ev)).toEqual({ ok: true, value: undefined });
    expect(((await a.impl.list(undefined, a.ev)) as { entries: unknown[] }).entries).toEqual([entry(1)]);
    expect(await a.impl.clear(undefined, a.ev)).toEqual({ ok: true, value: undefined });
    expect(((await a.impl.list(undefined, a.ev)) as { entries: unknown[] }).entries).toEqual([]);
    expect(a.notifyChanged).toHaveBeenCalledTimes(2);
  });

  it('passes a store failure on as an error', async () => {
    const a = setup({ fail: 'io' });
    expect(await a.impl.delete({ id: 'id-1' }, a.ev)).toEqual({ ok: false, error: 'io' });
    expect(await a.impl.clear(undefined, a.ev)).toEqual({ ok: false, error: 'io' });
  });
});
