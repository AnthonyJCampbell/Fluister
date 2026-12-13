// Small pure helpers of the Models page.
import { messages } from '@fluister/core/strings/messages';
import { models as t } from '@fluister/core/strings/models';
import type { DownloadError } from './bridge';

/** Fills `{name}` style placeholders. */
export function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (whole, key: string) => (key in values ? String(values[key]) : whole));
}

/** 190085487 → "181 MB"; one decimal under 10 (1.6 GB). Binary units, as Windows shows them. */
export function formatBytes(bytes: number): string {
  const MB = 1024 * 1024;
  const GB = 1024 * MB;
  if (bytes >= GB) {
    const v = bytes / GB;
    return `${v < 10 ? v.toFixed(1) : Math.round(v)} GB`;
  }
  return `${Math.max(1, Math.round(bytes / MB))} MB`;
}

export function downloadErrorText(error: DownloadError): string {
  switch (error) {
    case 'download_failed':
    case 'hash_mismatch':
    case 'disk_full':
      return messages[error];
    case 'cancelled':
      return t.failed.cancelled;
    case 'unknown_model':
      return t.failed.unknown_model;
  }
}

/** The measured speed line: RTF as "0.40 ×" real time, or "not measured yet". */
export function speedText(rtf: number | undefined): string {
  return rtf === undefined ? t.speedUnknown : fill(t.speed, { speed: rtf.toFixed(2) });
}
