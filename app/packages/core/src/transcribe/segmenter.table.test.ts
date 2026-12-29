// S30: every cut rule of SPEC §4.4.2 step 3, with synthetic VAD events.
import { describe, expect, it } from 'vitest';
import type { VadEvent } from '../contracts/ports';
import { PIPELINE } from '../settings/defaults';
import { msToSamples, quietestCut } from './audio';
import { Segmenter } from './segmenter';

/** The rows below are written for a 3 s minimum; the default is 6 s since D39 (its own test is at the end). */
const PARAMS = { ...PIPELINE, liveMinSpeechMs: 3000 };

const S = (ms: number) => msToSamples(ms);
const start = (atMs: number): VadEvent => ({ kind: 'speechStart', atMs });
const end = (atMs: number): VadEvent => ({ kind: 'speechEnd', atMs });

/** A quietest-cut callback that records its calls and answers a fixed point (or the window's end). */
function quiet(answer?: (from: number, to: number) => number) {
  const calls: [number, number][] = [];
  const fn = (from: number, to: number) => {
    calls.push([from, to]);
    return answer ? answer(from, to) : to;
  };
  return { fn, calls };
}

/** Feeds the events with the position after each one, then the final position; returns the cuts in ms. */
function run(events: VadEvent[], totalMs: number, q = quiet()): number[] {
  const seg = new Segmenter(PARAMS, q.fn);
  for (const ev of events) seg.advance([ev], S(ev.atMs));
  seg.advance([], S(totalMs));
  return seg.cuts.map((c) => c / 16);
}

interface Row {
  name: string;
  events: VadEvent[];
  totalMs: number;
  cutsMs: number[];
}

const rows: Row[] = [
  {
    name: 'no speech: only the cap cuts (the silent segment is never sent)',
    events: [],
    totalMs: 40_000,
    cutsMs: [28_000],
  },
  { name: 'no speech, under 28 s: no cut', events: [], totalMs: 27_000, cutsMs: [] },
  {
    name: 'pause of 500 ms after 3 s of speech: cut 200 ms after the speech end',
    events: [start(0), end(3000), start(3500), end(5000)],
    totalMs: 6000,
    cutsMs: [3200],
  },
  {
    name: 'pause of 499 ms after 3 s of speech: no cut',
    events: [start(0), end(3000), start(3499), end(5000)],
    totalMs: 5300,
    cutsMs: [],
  },
  {
    name: 'pause of 500 ms after 2.99 s of speech: no cut',
    events: [start(0), end(2990), start(3490), end(4000)],
    totalMs: 4300,
    cutsMs: [],
  },
  {
    name: 'speech is summed across short pauses since the last cut',
    events: [start(0), end(1500), start(1900), end(3400), start(4000), end(5000)],
    totalMs: 5200,
    cutsMs: [3600],
  },
  {
    name: 'a pause at the end of the recording cuts once the VAD has seen 500 ms of it',
    events: [start(1000), end(4500)],
    totalMs: 5000,
    cutsMs: [4700],
  },
  {
    name: 'the same pause seen for only 400 ms: no cut yet',
    events: [start(1000), end(4500)],
    totalMs: 4900,
    cutsMs: [],
  },
  {
    name: 'speech before the last cut does not count towards the next one',
    events: [start(0), end(3000), start(4000), end(5000), start(5600), end(6000)],
    totalMs: 7000,
    cutsMs: [3200],
  },
  {
    name: 'several pause cuts in a row',
    events: [start(0), end(3000), start(4000), end(7500), start(8200), end(11_400)],
    totalMs: 12_000,
    cutsMs: [3200, 7700, 11_600],
  },
  {
    name: 'no pause for 28 s: cut at the quietest stretch of the last 3 s',
    events: [start(0)],
    totalMs: 30_000,
    cutsMs: [28_000],
  },
  {
    name: 'the cap repeats for very long speech without pauses',
    events: [start(0)],
    totalMs: 60_000,
    cutsMs: [28_000, 56_000],
  },
  {
    name: 'pauses shorter than 500 ms never cut; the cap does',
    events: [start(0), end(10_000), start(10_400), end(20_000), start(20_400)],
    totalMs: 28_500,
    cutsMs: [28_000],
  },
  {
    name: 'the cap counts from the last cut, not from the start',
    events: [start(0), end(3000), start(3600)],
    totalMs: 32_000,
    cutsMs: [3200, 31_200],
  },
  {
    name: 'a long silence with little speech: only the cap cuts',
    events: [start(0), end(1000)],
    totalMs: 29_000,
    cutsMs: [28_000],
  },
  {
    name: 'no VAD events at all: only the cap cuts, at the quietest stretch',
    events: [],
    totalMs: 70_000,
    cutsMs: [28_000, 56_000],
  },
];

describe('Segmenter cut rules (§4.4.2)', () => {
  for (const row of rows) {
    it(row.name, () => {
      expect(run(row.events, row.totalMs)).toEqual(row.cutsMs);
    });
  }

  it('asks for the quietest stretch inside the last 3 s before the cap and cuts there', () => {
    const q = quiet(() => S(26_500));
    expect(run([start(0)], 29_000, q)).toEqual([26_500]);
    expect(q.calls[0]).toEqual([S(25_000), S(28_000)]);
  });

  it('keeps a quietest answer outside the segment inside it', () => {
    expect(
      run(
        [start(0)],
        29_000,
        quiet(() => S(40_000)),
      ),
    ).toEqual([28_000]);
    expect(
      run(
        [start(0)],
        29_000,
        quiet(() => -5),
      )[0],
    ).toBe(1 / 16);
  });

  it('a pause that starts before the cap but would end after it: the cap wins', () => {
    // 27.8 s of speech, then silence: the pause would complete at 28.3 s, after the cap at 28 s.
    expect(
      run(
        [start(0), end(27_800)],
        29_000,
        quiet(() => S(27_900)),
      ),
    ).toEqual([27_900]);
  });

  it('a speech start exactly 500 ms after the end still counts as a pause', () => {
    expect(run([start(0), end(3000), start(3500)], 3500)).toEqual([3200]);
  });

  it('events arriving in one batch give the same cuts as one at a time', () => {
    const events = [start(0), end(3000), start(4000), end(7500), start(8200), end(11_400)];
    const seg = new Segmenter(PARAMS, quiet().fn);
    seg.advance(events, S(12_000));
    expect(seg.cuts.map((c) => c / 16)).toEqual([3200, 7700, 11_600]);
  });

  it('tolerates a stray end, a repeated start and events behind the position', () => {
    const seg = new Segmenter(PARAMS, quiet().fn);
    seg.advance([end(100), start(0), start(500)], S(1000)); // start(0) lies behind the stray end: taken as 100 ms
    expect(seg.regions()).toEqual([{ start: S(100), end: S(1000) }]);
    seg.advance([end(800)], S(1200)); // behind the position (VAD latency): taken at its own time
    expect(seg.regions()).toEqual([{ start: S(100), end: S(800) }]);
    seg.advance([start(900), end(300)], S(1300)); // an end before the previous event: taken at that event
    expect(seg.regions()).toEqual([{ start: S(100), end: S(800) }]); // the empty region is not kept
    expect(seg.cuts).toEqual([]);
  });

  it('reports speech regions, including an open one up to the current position', () => {
    const seg = new Segmenter(PARAMS, quiet().fn);
    seg.advance([start(100), end(600), start(1000)], S(1500));
    expect(seg.regions()).toEqual([
      { start: S(100), end: S(600) },
      { start: S(1000), end: S(1500) },
    ]);
    expect(seg.speechIn(0, S(1500))).toBe(S(1000));
    expect(seg.lastCut).toBe(0);
  });

  it('cuts at the quietest 100 ms of real audio', () => {
    const audio = new Int16Array(S(30_000)).fill(8000);
    audio.fill(10, S(26_000), S(26_100)); // the quiet spot
    const seg = new Segmenter(PARAMS, (from, to) => quietestCut(audio, from, to, S(PIPELINE.quietWindowMs), S(10)));
    seg.advance([start(0)], S(30_000));
    expect(seg.cuts[0]).toBe(S(26_050));
  });
});

describe('the default minimum (D39)', () => {
  it('no cut at a pause after 5.99 s of speech, a cut after 6 s', () => {
    for (const [speechMs, cuts] of [
      [5990, []],
      [6000, [6200]],
    ] as const) {
      const seg = new Segmenter(PIPELINE, (_from, to) => to);
      seg.advance([start(0), end(speechMs)], S(speechMs + 1000));
      expect(seg.cuts.map((c) => c / 16)).toEqual(cuts);
    }
  });
});
