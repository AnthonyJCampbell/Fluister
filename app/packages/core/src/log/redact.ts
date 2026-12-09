// SPEC §2.1 / §6: what may reach the log. Pure functions, no Node imports.
import { LOG_EVENT_FIELDS, type LogEvent } from '../contracts/log-events';
import type { LogValue } from '../contracts/ports';

const MAX_STRING = 200;
const MAX_FRAMES = 20;

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Replaces the home folder (either slash style, any case) with `~`. */
export function makeHomeScrubber(homeDir: string | undefined): (text: string) => string {
  const home = (homeDir ?? '').replace(/[\\/]+$/, '');
  if (home === '') return (t) => t;
  const parts = home.split(/[\\/]+/).filter((p) => p !== '');
  const body = parts.map(escapeRegExp).join('[\\\\/]+');
  const lead = /^[\\/]/.test(home) ? '[\\\\/]+' : '';
  const re = new RegExp(`${lead}${body}(?=[\\\\/]|$|[^\\w.-])`, 'gi');
  return (t) => t.replace(re, '~');
}

export function scrubValue(v: unknown, scrub: (t: string) => string): LogValue | undefined {
  if (v === null || typeof v === 'boolean') return v;
  if (typeof v === 'number') return Number.isFinite(v) ? v : undefined;
  if (typeof v === 'string') {
    const s = scrub(v);
    return s.length > MAX_STRING ? `${s.slice(0, MAX_STRING)}â€¦` : s;
  }
  return undefined;
}

/** Keeps only the fields the event allows, with scrubbed values. Everything else is dropped. */
export function allowlistFields(
  event: LogEvent,
  fields: Record<string, unknown> | undefined,
  scrub: (t: string) => string,
): Record<string, LogValue> {
  const allowed: readonly string[] = LOG_EVENT_FIELDS[event];
  const out: Record<string, LogValue> = {};
  if (!fields) return out;
  for (const key of allowed) {
    if (!Object.hasOwn(fields, key)) continue;
    const v = scrubValue(fields[key], scrub);
    if (v !== undefined) out[key] = v;
  }
  return out;
}

/**
 * Stack frames only. The header ("Name: message", one line per line of the message) is skipped by line count
 * first, so a message line that looks like a frame ("    at SECRET") cannot get through; then only lines that
 * start with "at " are kept (rule §2.1).
 */
export function stackFrames(err: unknown, scrub: (t: string) => string): string {
  if (!(err instanceof Error) || typeof err.stack !== 'string') return '';
  const headerLines = String(err.message).split('\n').length;
  return framesOf(err.stack.split('\n').slice(headerLines), scrub);
}

function framesOf(lines: string[], scrub: (t: string) => string): string {
  return lines
    .map((l) => l.trim())
    .filter((l) => l.startsWith('at '))
    .slice(0, MAX_FRAMES)
    .map((l) => scrub(l))
    .join('\n');
}

/**
 * For a stack that arrives as a bare string (no message to measure the header by): everything before the first
 * "at " line is header and is dropped, then only "at " lines are kept.
 */
export function stackFramesFromString(stack: string, scrub: (t: string) => string): string {
  const lines = stack.split('\n');
  const first = lines.findIndex((l) => l.trim().startsWith('at '));
  return first < 0 ? '' : framesOf(lines.slice(first), scrub);
}

const NAME_RE = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;

export function safeName(name: unknown): string {
  return typeof name === 'string' && NAME_RE.test(name) ? name : 'Unknown';
}

export function errorName(err: unknown): string {
  return err instanceof Error ? safeName(err.name) : 'Unknown';
}
