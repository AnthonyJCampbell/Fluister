// Logger fake: records what it was given, so tests can check events and that no content reached the log.
import type { ErrorCode } from '../errors';
import type { LogEvent } from '../log-events';
import type { Logger, LogValue } from '../ports';

export type LoggedRecord =
  | { kind: 'event'; name: LogEvent; fields: Record<string, LogValue> }
  | { kind: 'error'; code: ErrorCode; err: unknown };

export class FakeLogger implements Logger {
  readonly records: LoggedRecord[] = [];

  event(name: LogEvent, fields: Record<string, LogValue> = {}): void {
    this.records.push({ kind: 'event', name, fields: { ...fields } });
  }

  error(code: ErrorCode, err?: unknown): void {
    this.records.push({ kind: 'error', code, err });
  }

  events(name?: LogEvent): { name: LogEvent; fields: Record<string, LogValue> }[] {
    return this.records.flatMap((r) => (r.kind === 'event' && (name === undefined || r.name === name) ? [r] : []));
  }

  errors(): ErrorCode[] {
    return this.records.flatMap((r) => (r.kind === 'error' ? [r.code] : []));
  }

  /** Everything recorded, as text, for "this marker never reached the log" checks (rule §2.1). */
  text(): string {
    return this.records
      .map((r) => {
        if (r.kind === 'event') return JSON.stringify(r);
        const e = r.err;
        const detail = e instanceof Error ? `${e.name} ${e.message} ${e.stack ?? ''}` : String(e);
        return `${r.code} ${detail}`;
      })
      .join('\n');
  }
}
