// IPC domain `models` (owner S20): the Models page (§4.9, §5.4).
import { z } from 'zod';
import { event, id, invoke, none, result } from './channel';

export const modelView = z.strictObject({
  id,
  name: z.string(),
  engine: z.enum(['whisper', 'parakeet', 'vad']),
  sizeBytes: z.number().nonnegative(),
  builtIn: z.boolean(),
  installed: z.boolean(),
  active: z.boolean(),
  /** "Recommended" label: the default model. */
  recommended: z.boolean(),
  /** "Slow on most laptops": measured RTF above 0.5. */
  slow: z.boolean(),
  /** D33: the models folder path is not plain ASCII, so this Whisper model cannot run here. */
  unavailable: z.boolean(),
  /** Measured real-time factor (app/models/measured.json), when there is one. */
  rtf: z.number().nonnegative().optional(),
  /** Hidden behind "Show all models". */
  large: z.boolean(),
});
export type ModelView = z.infer<typeof modelView>;

export const modelsChannels = {
  list: invoke('models:list', none, z.array(modelView)),
  download: invoke(
    'models:download',
    z.strictObject({ id }),
    result(none, ['unknown_model', 'download_failed', 'hash_mismatch', 'disk_full', 'cancelled']),
  ),
  cancel: invoke('models:cancel', z.strictObject({ id }), none),
  delete: invoke('models:delete', z.strictObject({ id }), result(none, ['built_in', 'not_installed', 'io'])),
  use: invoke('models:use', z.strictObject({ id }), result(none, ['not_installed', 'engine_failed'])),
  progress: event(
    'models:progress',
    z.strictObject({ id, phase: z.enum(['downloading', 'verifying']), fraction: z.number().min(0).max(1) }),
  ),
  /** The list changed (download finished, model deleted, active model changed). */
  changed: event('models:changed', none),
} as const;
