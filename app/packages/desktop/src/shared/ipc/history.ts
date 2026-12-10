// IPC domain `history` (owner S22): the History page (§4.8, §5.4). Search filters the list in the renderer.
import { z } from 'zod';
import { event, id, invoke, none, result } from './channel';

export const historyEntry = z.strictObject({
  id,
  time: z.number(),
  text: z.string(),
  durationMs: z.number().nonnegative(),
  language: z.string().max(16),
  model: z.string().max(128),
  outcome: z.enum(['pasted', 'copied']),
});

export const historyChannels = {
  list: invoke(
    'history:list',
    none,
    z.strictObject({
      /** False: `history_unavailable`. */
      available: z.boolean(),
      /** History limit 0: the page shows "turned off". */
      enabled: z.boolean(),
      entries: z.array(historyEntry),
    }),
  ),
  copy: invoke('history:copy', z.strictObject({ id }), result(none, ['not_found', 'clipboard_busy'])),
  delete: invoke('history:delete', z.strictObject({ id }), result(none, ['disk_full', 'io'])),
  clear: invoke('history:clear', none, result(none, ['disk_full', 'io'])),
  changed: event('history:changed', none),
} as const;
