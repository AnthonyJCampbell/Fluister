// IPC handlers for the `shortcut` domain (SPEC §3.3). Stub from S3: S18 supplies the implementation; until then every invoke
// channel answers IpcRefused('not_built') and every send channel is dropped.
import { shortcutChannels } from '../../shared/ipc/shortcut';
import {
  type DomainImpl,
  type IpcMainLike,
  type IpcRefused,
  type Registration,
  registerDomain,
  type SenderCheck,
} from './register';

export type ShortcutIpc = DomainImpl<typeof shortcutChannels>;

export function registerShortcutIpc(
  ipc: IpcMainLike,
  isOurs: SenderCheck,
  impl: Partial<ShortcutIpc> = {},
  onRefused?: (err: IpcRefused) => void,
): Registration {
  return registerDomain(ipc, isOurs, shortcutChannels, impl, onRefused);
}
