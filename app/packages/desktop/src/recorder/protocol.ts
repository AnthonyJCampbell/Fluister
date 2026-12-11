// Messages between the recorder page and its worklet (worklet.ts). Kept apart from the worklet, so the page can import
// them without running the worklet's registerProcessor().
//   page → worklet: begin a dictation's generation; end it, sending the partial frame (stop, lost) or not (cancel)
//   worklet → page: first sample, 100 ms frames, levels, and 'ended' once the generation is over

export const PROCESSOR_NAME = 'fluister-pcm16';

export type ToWorklet = { type: 'begin'; gen: number } | { type: 'end'; gen: number; flush: boolean };
export type FromWorklet =
  | { type: 'first'; gen: number }
  | { type: 'frame'; gen: number; pcm: Int16Array }
  | { type: 'level'; gen: number; db: number }
  | { type: 'ended'; gen: number };
