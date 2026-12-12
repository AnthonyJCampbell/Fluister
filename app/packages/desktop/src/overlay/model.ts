// What the status pill shows (SPEC §5.2), as pure logic. Two layers: the base is what the machine is doing
// (recording or writing); a message sits on top of it or, when the dictation is over, stands alone.
import type { Clock } from '@fluister/core/contracts/ports';
import type { OverlayView } from '../shared/ipc/overlay';

type Message = Extract<OverlayView, { kind: 'message' }>;
type Notice = { code: Message['code']; params?: Message['params'] };
type Base =
  | { kind: 'recording'; startedAt: number; language: 'en' | 'nl' | 'auto' }
  | { kind: 'writing'; percent: number | null };

/** Messages that arrive while the dictation goes on (§4.1). Every other message ends what the base showed. */
const NOTICES: ReadonlySet<Message['code']> = new Set([
  'mic_fallback',
  'mic_lost',
  'cap_warning',
  'busy',
  'long_forecast',
]);

/** The IPC schema's limit on a parameter; a device label may be longer (512). */
const PARAM_MAX = 200;

const cut = (params: NonNullable<Message['params']>): NonNullable<Message['params']> =>
  Object.fromEntries(
    Object.entries(params).map(([key, value]) => [
      key,
      typeof value === 'string' && value.length > PARAM_MAX ? `${value.slice(0, PARAM_MAX - 1)}…` : value,
    ]),
  );

/** What may be asked for. A `notice` cannot: the model adds it itself, from a message sent during the dictation. */
export type OverlayRequest = OverlayView extends infer V ? (V extends unknown ? Omit<V, 'notice'> : never) : never;

export interface OverlayModel {
  /** A dictation starts: whatever the last one left on screen goes. */
  begin(): void;
  /** `showMs` applies to messages: null keeps it until the next change. */
  show(view: OverlayRequest, showMs?: number | null): void;
  /** The machine is idle again: forget recording and writing. A message that is up on its own stays. */
  idle(): void;
  current(): OverlayView;
  dispose(): void;
}

export function createOverlayModel(clock: Clock, onChange: (view: OverlayView) => void): OverlayModel {
  let base: Base | null = null;
  let message: Notice | null = null;
  let cancelTimer: (() => void) | null = null;

  function clearMessage(): void {
    cancelTimer?.();
    cancelTimer = null;
    message = null;
  }

  function current(): OverlayView {
    const notice = message === null ? {} : { notice: message };
    if (base?.kind === 'recording') {
      return { kind: 'recording', elapsedMs: clock.now() - base.startedAt, language: base.language, ...notice };
    }
    if (base?.kind === 'writing') return { kind: 'writing', percent: base.percent, ...notice };
    return message === null ? { kind: 'hidden' } : { kind: 'message', ...message };
  }

  const changed = () => onChange(current());

  return {
    begin() {
      clearMessage();
      base = null;
      changed();
    },
    show(view, showMs = null) {
      if (view.kind === 'message') {
        clearMessage();
        if (!NOTICES.has(view.code)) base = null;
        message = view.params === undefined ? { code: view.code } : { code: view.code, params: cut(view.params) };
        if (showMs !== null) {
          cancelTimer = clock.setTimeout(() => {
            clearMessage();
            changed();
          }, showMs);
        }
      } else {
        // A refresh of the same state (progress, elapsed time) leaves a notice up; a new state replaces it.
        // The microphone fallback notice comes before the first audio frame, so before `recording`: it stays.
        const early =
          base === null &&
          view.kind === 'recording' &&
          message !== null &&
          NOTICES.has(message.code) &&
          cancelTimer !== null;
        if (view.kind !== base?.kind && !early) clearMessage();
        if (view.kind === 'recording') {
          base = { kind: 'recording', startedAt: clock.now() - view.elapsedMs, language: view.language };
        } else if (view.kind === 'writing') {
          base = { kind: 'writing', percent: view.percent };
        } else {
          base = null;
        }
      }
      changed();
    },
    idle() {
      if (base === null) return;
      base = null;
      // A notice with no end time (cap_warning) belonged to the recording that is gone.
      if (cancelTimer === null) message = null;
      changed();
    },
    current,
    dispose() {
      cancelTimer?.();
      cancelTimer = null;
    },
  };
}
