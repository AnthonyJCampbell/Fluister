// IPC domain `app` (owner S18): About page, log folder, external links. Renderers name a link by id; main maps it
// to the allowlisted URL (§3.7).
import { z } from 'zod';
import { invoke, none } from './channel';

/** Link ids main knows; S18/S21 add licence links here together with their entry in security.ts. */
export const externalLink = z.enum(['privacyMicrophone']);

export const appChannels = {
  info: invoke(
    'app:info',
    none,
    z.strictObject({ version: z.string(), commit: z.string(), os: z.enum(['windows', 'mac']) }),
  ),
  openLogFolder: invoke('app:openLogFolder', none, none),
  /** Resolves to whether the link was opened. */
  openExternal: invoke('app:openExternal', z.strictObject({ link: externalLink }), z.boolean()),
} as const;
