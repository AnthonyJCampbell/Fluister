// SPEC §4.4.2: the transcription pipeline, the same for every engine, behind the Transcriber port (§3.3).
// begin → push (VAD, live cuts, in-order engine queue while recording) → finish (VAD flush, pre-checks, the tail,
// long forecast, wait for the queue, auto-language rerun per segment, join, filter, formatter) or abort.
// Audio lives in memory only and is dropped on every outcome (rule §2.3). No transcript text is ever logged (§2.1).
// D34 (S32): memory stays flat however long the dictation: audio before the last cut is released as soon as the cut
// is made (the segment has its own copy), and a segment's copy once its transcript is final. A segment that fails
// after earlier ones finished cuts the dictation short: their text is returned with `cutShort`.
import type { EngineError, Segment, SpeechEngine, Transcript } from '../contracts/engine';
import type { Clock, Logger, Transcriber, Vad, VadStream } from '../contracts/ports';
import type { Language, Result } from '../contracts/types';
import { PIPELINE } from '../settings/defaults';
import { msToSamples, peakDbfs, SampleBuffer, samplesToMs, quietestCut } from './audio';
import { pauseBefore, shortenPauses } from './pauses';
import { SerialQueue, type QueueEvents, type QueueTask } from './queue';
import { Segmenter } from './segmenter';
import { VadGain } from './vad-gain';

export type PipelineParams = { [K in keyof typeof PIPELINE]: number };

/** What the filter (§4.5, S8) gets: the engine's segments in order and how much speech there was. */
export interface FilterInput {
  segments: Segment[];
  /** Speech found by the VAD, or null without VAD. */
  speechMs: number | null;
  /** Length of the recording. */
  audioMs: number;
  /**
   * One per segment (D39): the silence before it (ms) when it starts at one of our cuts, 0 for a cut inside speech and
   * for the first; null when the engine itself split here. Absent: unknown.
   */
  pausesMs?: (number | null)[];
}
export interface FilterOutput {
  /** Joined, trimmed text; empty → `no_speech`. */
  text: string;
  segmentsDropped: number;
}

export interface TranscriberDeps {
  engine: SpeechEngine;
  /** null when silence filtering is off (setting `audio.vad`): only the 28 s rule cuts (D22). */
  vad: Vad | null;
  clock: Clock;
  logger: Logger;
  /** The loaded model and its measured real-time factor (`app/models/measured.json`; null if unknown). */
  model(): { id: string; rtf: number | null };
  /** `speech.autoFallback`. */
  autoFallback(): 'en' | 'nl';
  /** §4.5. Default: join the segment texts with single spaces and trim (S16 wires S8's filter). */
  filter?(input: FilterInput): FilterOutput;
  /** §4.6. Default: unchanged (S16 wires S7's formatter with the text settings). */
  format?(text: string): string;
  /** §4.4.2 step 7: the forecast at release exceeds 5 minutes; S16 shows `long_forecast`. */
  onLongForecast?(minutes: number): void;
  /** Whether the engine can be forced to a language for the auto-language rerun. Default: not for Parakeet. */
  canForceLanguage?: boolean;
  /** Overrides for `PIPELINE` (tests). */
  params?: Partial<PipelineParams>;
}

type BeginOptions = Parameters<Transcriber['begin']>[1];
type FinishResult = Awaited<ReturnType<Transcriber['finish']>>;

/** What the pipeline holds in memory now, in samples (S32's memory test). */
export interface HeldAudio {
  /** The open segment: everything since the last cut. */
  open: number;
  /** Segments cut but not yet transcribed (queued, running, or held back until the pre-checks pass). */
  queued: number;
}

/** The pipeline, with a look at the audio it holds (tests). */
export interface PipelineTranscriber extends Transcriber {
  heldAudio(): HeldAudio;
}

/** §4.1 "Cut short": a segment failing with one of these after earlier segments finished still delivers their text. */
const CUT_SHORT: ReadonlySet<EngineError> = new Set<EngineError>(['timeout', 'no_progress', 'crashed']);

interface SegmentResult {
  transcript: Transcript;
  audioSamples: number;
  engineMs: number;
}

interface Job {
  index: number;
  /** The segment's length; kept after its audio is released. */
  length: number;
  /** The segment's own copy of its audio; null once released (transcript final, or never to be sent). */
  samples: Int16Array | null;
  /** Silence before the segment (ms). */
  pauseMs: number;
}

const QUIET_STEP_MS = 10;

export function defaultFilter(input: FilterInput): FilterOutput {
  const text = input.segments
    .map((s) => s.text.trim())
    .filter((t) => t !== '')
    .join(' ');
  return { text, segmentsDropped: 0 };
}

export function createTranscriber(deps: TranscriberDeps): PipelineTranscriber {
  return new Pipeline(deps);
}

class Session {
  readonly buffer = new SampleBuffer();
  readonly segmenter: Segmenter;
  readonly queue: SerialQueue<SegmentResult>;
  readonly jobs: Job[] = [];
  /** Live jobs held back until the recording so far passes the pre-checks (step 4). */
  readonly held: QueueTask<SegmentResult>[] = [];
  released = false;
  readonly cancel = new AbortController();
  stream: VadStream | null = null;
  /** Resolves when the VAD stream is ready (or failed, or there is none). */
  vadReady: Promise<void> = Promise.resolve();
  vadFailed = false;
  /** Samples the VAD has seen (before the gain holds back a partial block). */
  vadPos = 0;
  /** The VAD hears a gain-normalised copy (D30); the buffer keeps the original. */
  readonly gain = new VadGain();
  /** Sum of squares of every raw sample, for `rmsDbfs`. */
  sumSquares = 0;
  /** Progress per job (0..1), for finish's onProgress. */
  readonly jobProgress: number[] = [];
  onProgress: ((fraction: number) => void) | null = null;
  /** Last fraction reported; -1 before the first. */
  lastProgress = -1;
  /** Clock time of the last frame heard as speech (§4.1 silence stop); null before any. */
  lastSpeechAt: number | null = null;
  /** The segmenter's last speech end (samples) when `lastSpeechAt` was last set. */
  lastSpeechEnd: number | null = null;

  constructor(
    readonly id: string,
    readonly options: BeginOptions,
    readonly live: boolean,
    params: PipelineParams,
    clock: Clock,
    events: QueueEvents,
  ) {
    const window = msToSamples(params.quietWindowMs);
    const step = msToSamples(QUIET_STEP_MS);
    this.segmenter = new Segmenter(
      params,
      (from, to) => from + quietestCut(this.buffer.view(from, to), 0, to - from, window, step),
    );
    this.queue = new SerialQueue<SegmentResult>(clock, params.noProgressTimeoutMs, events);
  }
}

class Pipeline implements PipelineTranscriber {
  private readonly p: PipelineParams;
  private session: Session | null = null;

  constructor(private readonly deps: TranscriberDeps) {
    this.p = { ...PIPELINE, ...deps.params };
  }

  begin(dictationId: string, options: BeginOptions): void {
    this.abort();
    const live = options.live && this.deps.vad !== null;
    const s: Session = new Session(dictationId, { ...options }, live, this.p, this.deps.clock, {
      progress: (index, f) => this.progress(s, index, f),
      finished: (index, ms, waiting) => {
        s.jobProgress[index] = 1;
        this.deps.logger.event('segment_transcribed', {
          dictationId,
          index,
          audioMs: Math.round(samplesToMs(s.jobs[index]?.length ?? 0)),
          ms,
          queueLength: waiting,
        });
        this.progress(s, index, 1);
      },
    });
    this.session = s;
    this.deps.logger.event('transcription_started', {
      dictationId,
      engine: this.deps.engine.id,
      model: this.deps.model().id,
      language: options.language,
      quality: options.quality,
      liveSegments: live,
    });
    const vad = this.deps.vad;
    if (vad === null) return;
    s.vadReady = vad.createStream().then(
      (stream) => {
        if (this.session !== s) {
          stream.dispose();
          return;
        }
        s.stream = stream;
        this.feedVad(s);
      },
      (err: unknown) => {
        s.vadFailed = true;
        this.deps.logger.error('internal', err);
      },
    );
  }

  push(samples: Int16Array): void {
    const s = this.session;
    if (s === null || samples.length === 0) return;
    s.buffer.append(samples);
    let peak = 0;
    for (const x of samples) {
      s.sumSquares += x * x;
      const a = x < 0 ? -x : x;
      if (a > peak) peak = a;
    }
    // Without a VAD (silence filtering off, or the VAD failed), speech is a frame peaking at or above −50 dBFS (§4.1).
    if ((this.deps.vad === null || s.vadFailed) && peakDbfs(peak) >= this.p.silencePeakDbfs) {
      s.lastSpeechAt = this.deps.clock.now();
    }
    if (s.stream !== null) this.feedVad(s);
    else if (this.deps.vad === null) this.cutWithoutVad(s);
  }

  lastSpeechAt(): number | null {
    return this.session?.lastSpeechAt ?? null;
  }

  heldAudio(): HeldAudio {
    const s = this.session;
    if (s === null) return { open: 0, queued: 0 };
    let queued = 0;
    for (const job of s.jobs) queued += job.samples?.length ?? 0;
    return { open: s.buffer.held, queued };
  }

  async finish(signal: AbortSignal, onProgress?: (fraction: number) => void): Promise<FinishResult> {
    const s = this.session;
    if (s === null) return { ok: false, error: 'cancelled' };
    const began = this.deps.clock.now();
    const onAbort = () => this.abortSession(s);
    if (signal.aborted) onAbort();
    signal.addEventListener('abort', onAbort, { once: true });
    try {
      return await this.complete(s, began, onProgress);
    } finally {
      signal.removeEventListener('abort', onAbort);
      this.abortSession(s);
    }
  }

  abort(): void {
    if (this.session !== null) this.abortSession(this.session);
  }

  // ---- internals ----

  private async complete(s: Session, began: number, onProgress?: (f: number) => void): Promise<FinishResult> {
    const cancelled = untilAborted(s.cancel.signal);
    await Promise.race([s.vadReady, cancelled]);
    if (s.cancel.signal.aborted) return { ok: false, error: 'cancelled' };

    // VAD: everything pushed, then the flush.
    const total = s.buffer.length;
    const useVad = this.deps.vad !== null && !s.vadFailed && s.stream !== null;
    if (useVad) {
      this.feedVad(s);
      // The held partial block, then the flush. The cuts this makes are queued like any other: the segmenter has
      // already moved past them, so dropping them loses the speech before them (#70: no tail segment at stop).
      const stream = s.stream!;
      const before = s.segmenter.lastCut;
      const events = [...stream.push(s.gain.flush()), ...stream.flush()];
      this.enqueueCuts(s, before, s.segmenter.advance(events, total));
    }

    // Pre-checks (step 4).
    const audioMs = samplesToMs(total);
    const speechMs = useVad ? samplesToMs(s.segmenter.speechIn(0, total)) : null;
    const levels = {
      speechMs: speechMs === null ? null : Math.round(speechMs),
      rmsDbfs: rmsDbfs(s.sumSquares, total),
      vadGainDb: useVad ? round1(s.gain.maxGainDb) : null,
    };
    if (peakDbfs(s.buffer.peak) < this.p.silencePeakDbfs || (speechMs ?? audioMs) < this.p.minSpeechMs) {
      // Logged here too: a quiet microphone is exactly the case these fields are for.
      this.deps.logger.event('transcription_finished', {
        dictationId: s.id,
        ms: this.deps.clock.now() - began,
        rtf: null,
        chars: 0,
        segmentsDropped: 0,
        detectedLanguage: null,
        languageProbability: null,
        ...levels,
      });
      return { ok: false, error: 'no_speech' };
    }
    this.release(s);

    // The tail; with live segmentation off, also every segment held back so far (D22).
    if (!useVad) this.cutWithoutVad(s);
    this.enqueue(s, s.segmenter.lastCut, total, useVad, true);
    s.buffer.clear();

    // Forecast (step 7).
    const rtf = this.rtf();
    let remaining = 0;
    for (const job of s.jobs.slice(s.queue.done)) remaining += samplesToMs(job.length);
    const forecastMs = remaining * rtf;
    if (forecastMs > this.p.longForecastMs) this.deps.onLongForecast?.(Math.ceil(forecastMs / 60_000));

    s.onProgress = onProgress ?? null;
    this.progress(s, -1, 0);
    const outcome = await s.queue.close();
    if (s.cancel.signal.aborted) return { ok: false, error: 'cancelled' };
    // §4.1 "Cut short": a later segment failed after earlier ones finished. Their text goes on; the rest is dropped.
    let cutShort: EngineError | null = null;
    let results: SegmentResult[];
    if (outcome.ok) results = outcome.value;
    else if (CUT_SHORT.has(outcome.error) && s.queue.done > 0) {
      results = [...s.queue.finished];
      cutShort = outcome.error;
    } else return outcome;

    // Join, filter, formatter (step 5).
    const segments = results.flatMap((r) => r.transcript.segments);
    const pausesMs = this.pauses(s, results);
    const filtered = (this.deps.filter ?? defaultFilter)({ segments, speechMs, audioMs, pausesMs });
    const text = filtered.text.trim() === '' ? '' : (this.deps.format ?? identity)(filtered.text);
    const detected = this.detected(s.options.language, results);
    const engineMs = results.reduce((n, r) => n + r.engineMs, 0);
    const sentMs = results.reduce((n, r) => n + samplesToMs(r.audioSamples), 0);
    this.deps.logger.event('transcription_finished', {
      dictationId: s.id,
      ms: this.deps.clock.now() - began,
      rtf: sentMs > 0 ? round3(engineMs / sentMs) : null,
      chars: text.length,
      segmentsDropped: filtered.segmentsDropped,
      detectedLanguage: detected.language,
      languageProbability: detected.probability,
      ...levels,
    });
    // Cut short with nothing left after the filter: the failure is what the user needs to hear about.
    if (text.trim() === '') return { ok: false, error: cutShort ?? 'no_speech' };
    return { ok: true, value: { text, language: detected.language, cutShort } };
  }

  /** The silence before each engine segment (see FilterInput). A job without text passes its pause on. */
  private pauses(s: Session, results: readonly SegmentResult[]): (number | null)[] {
    const out: (number | null)[] = [];
    let carried = 0;
    results.forEach((r, i) => {
      carried += s.jobs[i]?.pauseMs ?? 0;
      r.transcript.segments.forEach((_seg, k) => out.push(k === 0 ? Math.round(carried) : null));
      if (r.transcript.segments.length > 0) carried = 0;
    });
    return out;
  }

  /** Runs pushed audio through the VAD and queues any live cuts. */
  private feedVad(s: Session): void {
    if (s.stream === null || s.vadPos >= s.buffer.length) return;
    const total = s.buffer.length;
    const events = s.stream.push(s.gain.push(s.buffer.view(s.vadPos, total)));
    s.vadPos = total;
    const before = s.segmenter.lastCut;
    this.enqueueCuts(s, before, s.segmenter.advance(events, total));
    this.noteSpeech(s, total);
    if (s.live && !s.released && this.passesPreChecks(s)) this.release(s);
  }

  /**
   * §4.1 silence stop: the Clock time of the last speech the VAD heard, from how far behind the newest frame it ends.
   * While speech is open it runs with the newest frame; once the VAD ends it, it moves back to where speech ended.
   */
  private noteSpeech(s: Session, total: number): void {
    const end = s.segmenter.lastSpeechEnd();
    if (end === null || end === s.lastSpeechEnd) return;
    s.lastSpeechEnd = end;
    s.lastSpeechAt = this.deps.clock.now() - samplesToMs(Math.max(0, total - end));
  }

  /** No VAD: nothing but the 28 s rule cuts (at the quietest 100 ms of raw level); every segment holds audio. */
  private cutWithoutVad(s: Session): void {
    const before = s.segmenter.lastCut;
    this.enqueueCuts(s, before, s.segmenter.advance([], s.buffer.length), false);
  }

  /** Queues the segments between `before` (the last cut until now) and each new cut. */
  private enqueueCuts(s: Session, before: number, cuts: readonly number[], useVad = true): void {
    let from = before;
    for (const cut of cuts) {
      this.enqueue(s, from, cut, useVad);
      from = cut;
    }
    // Every segment before the last cut has its own copy (or held no speech): the buffer lets that audio go (D34).
    s.buffer.dropBefore(s.segmenter.lastCut);
  }

  /**
   * Both values only grow while recording, so once true this stays true. Only speech the VAD has ended counts: an
   * open region runs to the current position and may still shrink to its real end.
   */
  private passesPreChecks(s: Session): boolean {
    return (
      peakDbfs(s.buffer.peak) >= this.p.silencePeakDbfs &&
      samplesToMs(s.segmenter.closedSpeechIn(0, s.buffer.length)) >= this.p.minSpeechMs
    );
  }

  /** The recording passed the pre-checks: start the held live jobs, in order. */
  private release(s: Session): void {
    s.released = true;
    for (const task of s.held.splice(0)) s.queue.add(task);
  }

  /** Queues `[from, to)` as a segment unless it holds no speech (silence makes engines invent text). */
  private enqueue(s: Session, from: number, to: number, useVad = true, tail = false): void {
    if (to <= from || (useVad && s.segmenter.speechIn(from, to) === 0)) return;
    if (!useVad) {
      this.addJob(s, s.buffer.slice(from, to), 0);
      return;
    }
    const all = s.segmenter.regions();
    const pauseMs = samplesToMs(pauseBefore(from, to, all));
    if (tail) {
      // The recording's last segment: a pause that runs on until release does not ride along (#113). Only its end
      // moves, to 500 ms after the last speech; where any segment starts is never changed.
      const regions = all.filter((r) => r.end > from && r.start < to);
      to = Math.min(to, regions[regions.length - 1]!.end + msToSamples(this.p.livePauseMs));
    }
    // D39: long silences inside the segment are shortened; every sample of speech goes to the engine unchanged.
    this.addJob(s, shortenPauses(s.buffer.view(from, to), from, to, all, msToSamples(this.p.maxSilenceMs)), pauseMs);
  }

  private addJob(s: Session, samples: Int16Array, pauseMs: number): void {
    const index = s.jobs.length;
    const job: Job = { index, length: samples.length, samples, pauseMs };
    s.jobs.push(job);
    s.jobProgress[index] = 0;
    if (s.queue.error !== null) {
      // A segment failed while recording (cut short): nothing after it is sent, so its audio goes at once.
      release(job);
      return;
    }
    const timeoutMs = this.timeoutFor(job.length);
    const task: QueueTask<SegmentResult> = {
      timeoutMs,
      run: async (signal, progress) => {
        const t0 = this.deps.clock.now();
        const audio = job.samples;
        if (audio === null) return { ok: false, error: 'cancelled' };
        const r = await this.transcribeSegment(s, audio, timeoutMs, signal, progress);
        // The transcript is final (any language re-run is done): the segment's audio goes (D34).
        release(job);
        if (!r.ok) return r;
        return {
          ok: true,
          value: { transcript: r.value, audioSamples: job.length, engineMs: this.deps.clock.now() - t0 },
        };
      },
    };
    if (s.released) s.queue.add(task);
    else s.held.push(task);
  }

  /** One segment, with the auto-language rerun (step 6). */
  private async transcribeSegment(
    s: Session,
    samples: Int16Array,
    timeoutMs: number,
    signal: AbortSignal,
    progress: (f: number) => void,
  ): Promise<Result<Transcript, EngineError>> {
    const run = (language: Language) =>
      this.deps.engine.transcribe(
        { samples, sampleRate: 16000 },
        {
          language,
          quality: s.options.quality,
          timeoutMs,
          noProgressTimeoutMs: this.p.noProgressTimeoutMs,
          onProgress: progress,
        },
        signal,
      );
    const first = await run(s.options.language);
    if (!first.ok || s.options.language !== 'auto' || !this.canForce() || isEnNl(first.value.language)) return first;
    // The Transcript reports one language and its probability, never per-language scores, so the rerun always
    // uses `speech.autoFallback` (PR spec question).
    return run(this.deps.autoFallback());
  }

  private canForce(): boolean {
    return this.deps.canForceLanguage ?? this.deps.engine.id !== 'parakeet';
  }

  private timeoutFor(samples: number): number {
    return Math.round(this.p.segmentTimeoutBaseMs + this.p.segmentTimeoutRtfFactor * this.rtf() * samplesToMs(samples));
  }

  private rtf(): number {
    const r = this.deps.model().rtf;
    return r !== null && Number.isFinite(r) && r > 0 ? r : this.p.unknownRtf;
  }

  /** Language to report: the requested one, or (auto) the one detected for the most audio. */
  private detected(requested: Language, results: SegmentResult[]): { language: string; probability: number | null } {
    let best: SegmentResult | null = null;
    for (const r of results) if (best === null || r.audioSamples > best.audioSamples) best = r;
    const probability = best?.transcript.languageProbability ?? null;
    if (requested !== 'auto') return { language: requested, probability };
    return { language: best?.transcript.language ?? this.deps.autoFallback(), probability };
  }

  /** Overall progress once finish has started: done audio plus the running job's share, never backwards. */
  private progress(s: Session, index: number, fraction: number): void {
    if (index >= 0) s.jobProgress[index] = Math.max(s.jobProgress[index] ?? 0, fraction);
    if (s.onProgress === null) return;
    let total = 0;
    let done = 0;
    s.jobs.forEach((job, i) => {
      total += job.length;
      done += (s.jobProgress[i] ?? 0) * job.length;
    });
    const f = total === 0 ? 0 : done / total;
    if (s.lastProgress < 0 || f > s.lastProgress) {
      s.lastProgress = f;
      s.onProgress(f);
    }
  }

  /** Stops the queue and the running segment, closes the VAD stream and drops the audio. */
  private abortSession(s: Session): void {
    s.cancel.abort();
    s.queue.abort();
    s.stream?.dispose();
    s.stream = null;
    s.buffer.clear();
    for (const job of s.jobs) release(job);
    s.held.length = 0;
    if (this.session === s) this.session = null;
  }
}

/** Zeroes and lets go of a segment's audio. */
function release(job: Job): void {
  job.samples?.fill(0);
  job.samples = null;
}

function isEnNl(language: string): boolean {
  return language === 'en' || language === 'nl';
}

function identity(text: string): string {
  return text;
}

function round1(x: number): number {
  return Math.round(x * 10) / 10;
}

/** RMS level of the whole raw recording (dBFS, one decimal); null when it is empty or digital silence. */
function rmsDbfs(sumSquares: number, samples: number): number | null {
  if (samples === 0 || sumSquares === 0) return null;
  return round1(20 * Math.log10(Math.sqrt(sumSquares / samples) / 32768));
}

function round3(x: number): number {
  return Math.round(x * 1000) / 1000;
}

function untilAborted(signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) resolve();
    else signal.addEventListener('abort', () => resolve(), { once: true });
  });
}
