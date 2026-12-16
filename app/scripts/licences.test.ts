// S21: the licence data behind About > Licences is current and complete.
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
// @ts-expect-error plain .mjs script without types
import { OUTPUT, buildLicences, render } from './licences.mjs';

type Entry = { id: string; licence: string; text?: string; attribution?: string };

it('build/installer/licences.json matches the pins (run `node scripts/licences.mjs` after a change)', () => {
  expect(readFileSync(OUTPUT as string, 'utf8')).toBe((render as () => string)());
});

it('lists every shipped component, Parakeet with its attribution, Silero resolved to MIT', () => {
  const list = (buildLicences as () => Entry[])();
  const ids = list.map((e) => e.id);
  expect(ids).toEqual(
    expect.arrayContaining(['parakeet', 'whisper-cpp', 'whisper-weights', 'silero-vad', 'sherpa-onnx', 'electron']),
  );
  const parakeet = list.find((e) => e.id === 'parakeet')!;
  expect(parakeet.licence).toBe('CC-BY-4.0');
  expect(parakeet.attribution).toMatch(/NVIDIA/);
  expect(list.find((e) => e.id === 'silero-vad')!.licence).toBe('MIT');
  for (const e of list.filter((x) => x.licence === 'MIT')) expect(e.text, e.id).toMatch(/Permission is hereby granted/);
  expect(JSON.stringify(list)).not.toMatch(/UNVERIFIED/);
});
