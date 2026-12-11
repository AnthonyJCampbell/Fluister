// IPC handlers for the `settings` domain (SPEC §3.3). Stub from S3: S18 supplies the implementation; until then every invoke
// channel answers IpcRefused('not_built') and every send channel is dropped.
import { settingsChannels } from '../../shared/ipc/settings';
import {
  type DomainImpl,
  type IpcMainLike,
  type IpcRefused,
  type Registration,
  registerDomain,
  type SenderCheck,
} from './register';

export type SettingsIpc = DomainImpl<typeof settingsChannels>;

export function registerSettingsIpc(
  ipc: IpcMainLike,
  isOurs: SenderCheck,
  impl: Partial<SettingsIpc> = {},
  onRefused?: (err: IpcRefused) => void,
): Registration {
  return registerDomain(ipc, isOurs, settingsChannels, impl, onRefused);
}
