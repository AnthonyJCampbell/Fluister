// IPC domain `overlay` (owner S17): what the status pill shows (§5.2). Messages travel as codes; the overlay renders
// the text from core/src/strings.
import { messages } from '@fluister/core/strings/messages';
import { z } from 'zod';
import { event, none, send } from './channel';

export const messageCode = z.enum(Object.keys(messages) as [keyof typeof messages, ...(keyof typeof messages)[]]);
const params = z.record(z.string().max(32), z.union([z.string().max(200), z.number()]));

/** A message shown under recording or writing while the dictation goes on (mic_fallback, silence_stop, busy …). */
const notice = z.strictObject({ code: messageCode, params: params.optional() });

export const overlayView = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('hidden') }),
  z.strictObject({
    kind: z.literal('recording'),
    elapsedMs: z.number().nonnegative(),
    language: z.enum(['en', 'nl', 'auto']),
    notice: notice.optional(),
  }),
  z.strictObject({
    kind: z.literal('writing'),
    percent: z.number().min(0).max(100).nullable(),
    notice: notice.optional(),
  }),
  z.strictObject({ kind: z.literal('message'), code: messageCode, params: params.optional() }),
]);
export type OverlayView = z.infer<typeof overlayView>;

export const overlayChannels = {
  view: event('overlay:view', overlayView),
  /** Waveform input while recording, at most 30 per second. */
  level: event('overlay:level', z.strictObject({ peakDbfs: z.union([z.number().max(0), z.literal(-Infinity)]) })),
  /** The overlay page has loaded and listens. */
  ready: send('overlay:ready', none),
} as const;
