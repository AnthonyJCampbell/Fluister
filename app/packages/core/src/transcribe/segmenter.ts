// SPEC §4.4.2 step 3 (D22): where to cut the recording, always; the pipeline decides when the segments go to the engine.
// Pure logic: it sees VAD events and how far the VAD has got, and asks a callback for the quietest stretch when it
// must cut without a pause. Cuts tile the recording: segment i is `[cut(i-1), cut(i))`, the tail `[last cut, end)`.
import type { VadEvent } from '../contracts/ports';
import { msToSamples, overlap, type Range } from './audio';

export interface SegmenterParams {
  /** Cut when a pause of at least this long… */
  livePauseMs: number;
  /** …follows at least this much speech since the last cut. */
  liveMinSpeechMs: number;
  /** A segment never exceeds this. */
  maxSegmentMs: number;
  /** Speech regions are padded by this; a pause cut sits this far after the speech end. */
  vadPaddingMs: number;
  /** Without a pause by the cap, cut at the quietest stretch of the last this-many ms. */
  quietSearchMs: number;
}

/** Returns the cut position (in samples) for the quietest stretch inside `[from, to)`. */
export type QuietestCut = (from: number, to: number) => number;

export class Segmenter {
  private readonly pause: number;
  private readonly minSpeech: number;
  private readonly max: number;
  private readonly pad: number;
  private readonly search: number;

  private readonly cutList: number[] = [];
  private readonly closed: Range[] = [];
  private openStart: number | null = null;
  private lastEnd: number | null = null;
  private position = 0;
  /** Time of the last event: events never go back before it. */
  private lastEventAt = 0;

  constructor(
    params: SegmenterParams,
    private readonly quietest: QuietestCut,
  ) {
    this.pause = msToSamples(params.livePauseMs);
    this.minSpeech = msToSamples(params.liveMinSpeechMs);
    this.max = msToSamples(params.maxSegmentMs);
    this.pad = msToSamples(params.vadPaddingMs);
    this.search = msToSamples(params.quietSearchMs);
  }

  /** Every cut so far, ascending. */
  get cuts(): readonly number[] {
    return this.cutList;
  }

  /** Where the current (unfinished) segment starts. */
  get lastCut(): number {
    return this.cutList[this.cutList.length - 1] ?? 0;
  }

  /**
   * Feeds the events of one VAD push and the position (in samples) the VAD has processed up to.
   * Returns the cuts this made, ascending. A VAD reports a speech end only after its own minimum silence, so events
   * may lie behind the position already seen; they are taken at their own time (never before the previous event).
   * Events out of order, or a start while speaking, are tolerated.
   */
  advance(events: readonly VadEvent[], position: number): number[] {
    const made: number[] = [];
    const horizon = Math.max(position, this.position);
    for (const ev of events) {
      const at = Math.min(Math.max(msToSamples(ev.atMs), this.lastEventAt), horizon);
      this.checkUntil(at, made);
      this.lastEventAt = at;
      this.position = Math.max(this.position, at);
      if (ev.kind === 'speechStart') {
        if (this.openStart === null) this.openStart = at;
      } else if (this.openStart !== null) {
        if (at > this.openStart) this.closed.push({ start: this.openStart, end: at });
        this.openStart = null;
        this.lastEnd = at;
      }
    }
    this.position = Math.max(this.position, position);
    this.checkUntil(this.position, made);
    return made;
  }

  /** Unpadded speech regions so far; an open region runs to the current position. */
  regions(): Range[] {
    const out = this.closed.map((r) => ({ ...r }));
    if (this.openStart !== null && this.position > this.openStart)
      out.push({ start: this.openStart, end: this.position });
    return out;
  }

  /** Where the last speech heard ends (an open region: the current position); null before any speech. */
  lastSpeechEnd(): number | null {
    if (this.openStart !== null) return this.position;
    const last = this.closed[this.closed.length - 1];
    return last === undefined ? null : last.end;
  }

  /** Samples of (unpadded) speech inside `[from, to)`. */
  speechIn(from: number, to: number): number {
    return overlap(this.regions(), from, to);
  }

  /** Like `speechIn`, but only regions the VAD has ended (an open region may still end earlier than the position). */
  closedSpeechIn(from: number, to: number): number {
    return overlap(this.closed, from, to);
  }

  private checkUntil(t: number, made: number[]): void {
    for (;;) {
      const cut = this.lastCut;
      const capAt = cut + this.max;
      let pauseAt = Infinity;
      if (
        this.openStart === null &&
        this.lastEnd !== null &&
        this.lastEnd > cut &&
        overlap(this.closed, cut, this.lastEnd) >= this.minSpeech
      ) {
        pauseAt = this.lastEnd + this.pause;
      }
      if (Math.min(capAt, pauseAt) > t) return;
      const at =
        pauseAt <= capAt
          ? Math.min(this.lastEnd! + this.pad, capAt)
          : clampCut(this.quietest(Math.max(cut, capAt - this.search), capAt), cut, capAt);
      this.cutList.push(at);
      made.push(at);
    }
  }
}

/** A cut strictly inside the segment, so every segment is non-empty and never over the cap. */
function clampCut(at: number, cut: number, capAt: number): number {
  return Math.min(Math.max(Math.round(at), cut + 1), capAt);
}
