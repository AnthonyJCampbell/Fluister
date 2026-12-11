// SLICES S24 (test:engine): the real Parakeet TDT 0.6B v3 int8 through the host loop and protocol, on fixtures.
// jfk.wav within the manifest's WER; the private recordings too when they are on this machine (§8.3).
import path from 'node:path';
import type { InstalledModel } from '@fluister/core/contracts/engine';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ENVIRONMENT_SKIPPED, getClip, requireClip } from '../../../../test-support/fixtures';
import {
  cachedSpeechModels,
  loadSherpa,
  PARAKEET_FILES,
  PARAKEET_ID,
  readWav16k,
  wordErrorRate,
} from '../vad/engine-files.test-util';
import { ParakeetEngine } from './engine';
import type { SherpaHostModule } from './host';
import { inProcessHost } from './in-process-host.test-util';
import { superviseHost, type SupervisedHost } from './supervisor';

const cached = cachedSpeechModels();
const model: InstalledModel = {
  id: PARAKEET_ID,
  engine: 'parakeet',
  files: PARAKEET_FILES.map((f) => `${PARAKEET_ID}/${f}`),
  builtIn: false,
};

let host: SupervisedHost | null = null;
let engine: ParakeetEngine | null = null;

function requireEngine(ctx: { skip(note?: string): void }): ParakeetEngine {
  if (engine === null) {
    const note = `${ENVIRONMENT_SKIPPED}: Parakeet or the VAD not in the dev cache (npm run fetch:models)`;
    console.warn(note);
    ctx.skip(note);
    throw new Error(note);
  }
  return engine;
}

beforeAll(async () => {
  if (cached === null) return;
  host = superviseHost({ spawn: () => inProcessHost(() => loadSherpa<SherpaHostModule>()) });
  host.start();
  engine = new ParakeetEngine(host, {
    resolveFile: (_m, f) => path.join(cached.root, f),
    vadModel: cached.vad,
    threads: 4,
  });
  const loaded = await engine.load(model);
  if (!loaded.ok) throw new Error(`Parakeet did not load: ${loaded.error}`);
}, 120_000);

afterAll(async () => {
  await engine?.dispose();
  host?.stop();
});

async function transcribe(e: ParakeetEngine, file: string, language: 'en' | 'nl' | 'auto' = 'auto') {
  const r = await e.transcribe(
    { samples: readWav16k(file), sampleRate: 16000 },
    { language, quality: 'fast', timeoutMs: 120_000, noProgressTimeoutMs: 60_000 },
    new AbortController().signal,
  );
  if (!r.ok) throw new Error(`transcribe failed: ${r.error}`);
  return r.value;
}

describe('Parakeet engine (real model)', () => {
  it('passes its self-test: 1 s of silence through the VAD and Parakeet', async (ctx) => {
    const st = await requireEngine(ctx).selfTest();
    expect(st.ok).toBe(true);
  });

  it('transcribes jfk.wav within the manifest WER, with punctuation and capitals', async (ctx) => {
    const e = requireEngine(ctx);
    const clip = getClip('jfk');
    const tr = await transcribe(e, requireClip(ctx, 'jfk'), 'en');
    const text = tr.segments.map((s) => s.text).join(' ');
    expect(wordErrorRate(clip.expectedText, text)).toBeLessThanOrEqual(clip.maxWer);
    expect(text).toMatch(/^[A-Z]/);
    expect(tr.language).toBe('en');
    expect(tr.speechMs).toBeNull();
  });

  it('reports no language for auto (Parakeet cannot detect one, D21)', async (ctx) => {
    const tr = await transcribe(requireEngine(ctx), requireClip(ctx, 'jfk'), 'auto');
    expect(tr.language).toBe('');
  });

  for (const id of ['en-5s', 'nl-5s', 'en-30s', 'nl-30s']) {
    it(`transcribes the private clip ${id} within the manifest WER`, async (ctx) => {
      const e = requireEngine(ctx);
      const clip = getClip(id);
      const tr = await transcribe(e, requireClip(ctx, id));
      // Only the score is reported, never the text (the recordings are private).
      const wer = wordErrorRate(clip.expectedText, tr.segments.map((s) => s.text).join(' '));
      expect(wer, `WER of ${id}`).toBeLessThanOrEqual(clip.maxWer);
    });
  }

  it('gives no text for digital silence', async (ctx) => {
    const r = await requireEngine(ctx).transcribe(
      { samples: new Int16Array(16000 * 2), sampleRate: 16000 },
      { language: 'en', quality: 'fast', timeoutMs: 60_000, noProgressTimeoutMs: 60_000 },
      new AbortController().signal,
    );
    expect(r.ok && r.value.segments).toEqual([]);
  });
});
