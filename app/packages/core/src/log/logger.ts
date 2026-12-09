// SPEC §6: JSON lines with ts, level, event; fields allowlisted per event; rule §2.1 for errors.
import type { ErrorCode } from '../contracts/errors';
import type { LogEvent } from '../contracts/log-events';
import type { Logger, LogValue } from '../contracts/ports';
import { allowlistFields, errorName, makeHomeScrubber, safeName, stackFrames, stackFramesFromString } from './redact';

export interface LogSink {
  write(line: string): void;
  flush(): Promise<void>;
}

export interface CreateLoggerOptions {
  sink: LogSink;
  /** The user's home folder; replaced by `~` everywhere. */
  homeDir?: string;
  now?: () => Date;
}

export type FlushableLogger = Logger & { flush(): Promise<void> };

const WARN_EVENTS: ReadonlySet<LogEvent> = new Set(['hotkey_failed', 'speech_host_restarted']);

export function createLogger(options: CreateLoggerOptions): FlushableLogger {
  const { sink } = options;
  const now = options.now ?? (() => new Date());
  const scrub = makeHomeScrubber(options.homeDir);

  function emit(level: string, event: string, fields: Record<string, LogValue>): void {
    // ts, level and event come last so no field can overwrite them.
    const record = { ...fields, ts: now().toISOString(), level, event };
    try {
      sink.write(JSON.stringify(record));
    } catch {
      // Logging never throws into the app.
    }
  }

  return {
    event(name, fields) {
      const out = allowlistFields(name, fields, scrub);
      if (name === 'error') {
        // Same rules as error(): an identifier for the name, frames only for the stack.
        out.name = safeName(fields?.name);
        const stack = typeof fields?.stack === 'string' ? stackFramesFromString(fields.stack, scrub) : '';
        if (stack === '') delete out.stack;
        else out.stack = stack;
      }
      emit(WARN_EVENTS.has(name) ? 'warn' : 'info', name, out);
    },
    error(code: ErrorCode, err?: unknown) {
      const out: Record<string, LogValue> = { code: scrub(String(code)), name: errorName(err) };
      const stack = stackFrames(err, scrub);
      if (stack !== '') out.stack = stack;
      emit('error', 'error', out);
    },
    flush: () => sink.flush(),
  };
}
