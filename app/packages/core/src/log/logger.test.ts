import { describe, expect, it } from 'vitest';
import { createLogger, type LogSink } from './logger';

function setup() {
  const lines: string[] = [];
  const sink: LogSink = { write: (l) => void lines.push(l), flush: async () => undefined };
  const logger = createLogger({ sink, homeDir: 'C:\\Users\\jan', now: () => new Date('2026-12-09T10:00:00.000Z') });
  return { lines, logger, last: () => JSON.parse(lines[lines.length - 1] ?? '{}') as Record<string, unknown> };
}

describe('logger', () => {
  it('writes ts, level, event and the allowed fields as one JSON line', () => {
    const { logger, last, lines } = setup();
    logger.event('recording_stopped', { dictationId: 'd1', durationMs: 1200, reason: 'user', text: 'hello' });
    expect(lines).toHaveLength(1);
    expect(last()).toEqual({
      dictationId: 'd1',
      durationMs: 1200,
      reason: 'user',
      ts: '2026-12-09T10:00:00.000Z',
      level: 'info',
      event: 'recording_stopped',
    });
  });

  it('cannot have ts, level or event overwritten by a field', () => {
    const { logger, last } = setup();
    logger.event('power', { onBattery: true, event: 'x', level: 'evil', ts: 'now' });
    expect(last().level).toBe('info');
    expect(last().event).toBe('power');
    expect(last().ts).toBe('2026-12-09T10:00:00.000Z');
  });

  it('logs errors as code, name and frames; the message never appears', () => {
    const { logger, last, lines } = setup();
    const err = new TypeError('transcript: SECRET words');
    logger.error('internal', err);
    expect(lines.join('')).not.toContain('SECRET');
    const r = last();
    expect(r).toMatchObject({ level: 'error', event: 'error', code: 'internal', name: 'TypeError' });
    expect(String(r.stack)).toContain('at ');
  });

  it('sanitises name and stack when the error event is logged directly', () => {
    const { logger, lines, last } = setup();
    const e = new Error('transcript: SECRET words');
    logger.event('error', { code: 'internal', name: e.message, stack: e.stack ?? '' });
    expect(lines.join('')).not.toContain('SECRET');
    expect(last().name).toBe('Unknown');
    expect(String(last().stack)).toContain('at ');
    expect(last().code).toBe('internal');
  });

  it('survives a throwing sink', () => {
    const logger = createLogger({
      sink: {
        write: () => {
          throw new Error('x');
        },
        flush: async () => undefined,
      },
    });
    expect(() => logger.event('speech_host_restarted')).not.toThrow();
  });
});
