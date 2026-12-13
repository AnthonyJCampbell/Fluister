// IPC domain `recorder` (owner S14): main drives the hidden recorder window (§4.3); the window streams PCM frames and
// levels back. Every message carries the dictationId, so late messages of an older dictation are ignored (§4.1).
import { z } from 'zod';
import { dictationId, event, pcmFrame, send } from './channel';

const deviceRef = z.strictObject({ id: z.string().max(512).nullable(), label: z.string().max(512).nullable() });
export const cueName = z.enum(['start', 'stop', 'done', 'error']);

export const recorderChannels = {
  // main → recorder window
  start: event('recorder:start', z.strictObject({ dictationId, device: deviceRef })),
  stop: event('recorder:stop', z.strictObject({ dictationId })),
  cancel: event('recorder:cancel', z.strictObject({ dictationId })),
  listDevices: event('recorder:listDevices', z.strictObject({ requestId: z.number().int().nonnegative() })),
  /** §5.6: S14 provides playCue; S16 decides when. */
  playCue: event('recorder:playCue', z.strictObject({ name: cueName })),

  // recorder window → main
  started: send(
    'recorder:started',
    z.strictObject({
      dictationId,
      result: z.discriminatedUnion('ok', [
        z.strictObject({
          ok: z.literal(true),
          value: z.strictObject({ usedFallback: z.boolean(), fallbackLabel: z.string().max(512).nullable() }),
        }),
        z.strictObject({ ok: z.literal(false), error: z.enum(['mic_denied', 'mic_unavailable']) }),
      ]),
    }),
  ),
  firstFrame: send('recorder:firstFrame', z.strictObject({ dictationId })),
  frames: send('recorder:frames', z.strictObject({ dictationId, samples: pcmFrame })),
  level: send(
    'recorder:level',
    z.strictObject({ dictationId, peakDbfs: z.union([z.number().max(0), z.literal(-Infinity)]) }),
  ),
  lost: send('recorder:lost', z.strictObject({ dictationId })),
  stopped: send(
    'recorder:stopped',
    z.strictObject({
      dictationId,
      result: z.discriminatedUnion('ok', [
        z.strictObject({
          ok: z.literal(true),
          value: z.strictObject({
            durationMs: z.number().nonnegative(),
            peakDbfs: z.union([z.number().max(0), z.literal(-Infinity)]),
          }),
        }),
        z.strictObject({ ok: z.literal(false), error: z.literal('no_audio') }),
      ]),
    }),
  ),
  /** S14: the page has its AudioContext and worklet running (sent once per page load); start waits for it. */
  ready: send('recorder:ready', z.strictObject({ sampleRate: z.number().int().positive(), worklet: z.boolean() })),
  /**
   * S14: the parts of the microphone start, in ms from the start command reaching the page (§4.3: S14 measures them
   * separately). Sent once per dictation, at its first sample.
   */
  timing: send(
    'recorder:timing',
    z.strictObject({
      dictationId,
      devicesMs: z.number().nonnegative(),
      getUserMediaMs: z.number().nonnegative(),
      graphMs: z.number().nonnegative(),
      firstSampleMs: z.number().nonnegative(),
      /** Wall clock (epoch ms) when the start command reached the page: main subtracts its send time for the IPC hop. */
      commandAt: z.number().nonnegative(),
      trackSampleRate: z.number().nonnegative().nullable(),
      trackChannels: z.number().int().nonnegative().nullable(),
    }),
  ),
  /** S14: the microphone tracks of a dictation were stopped (stop, cancel or lost; rule §2.3), `ms` after the command. */
  micClosed: send(
    'recorder:micClosed',
    z.strictObject({ dictationId, tracksEnded: z.boolean(), ms: z.number().nonnegative() }),
  ),
  /** S14b: the AudioContext's state, at ready and on every change (§4.3: it stays `running` between dictations). */
  audioState: send('recorder:audioState', z.strictObject({ state: z.enum(['running', 'suspended', 'closed']) })),
  /** S14: a cue started playing (or could not: `played` false). */
  cuePlayed: send('recorder:cuePlayed', z.strictObject({ name: cueName, played: z.boolean() })),
  devices: send(
    'recorder:devices',
    z.strictObject({
      requestId: z.number().int().nonnegative(),
      devices: z.array(z.strictObject({ id: z.string().max(512), label: z.string().max(512) })).max(64),
    }),
  ),
} as const;
