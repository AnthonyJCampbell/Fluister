// IPC handlers for the `app` domain (SPEC §3.3). Stub from S3: S18 supplies the implementation; until then every invoke
// channel answers IpcRefused('not_built') and every send channel is dropped.
import { appChannels } from '../../shared/ipc/app';
import {
  type DomainImpl,
  type IpcMainLike,
  type IpcRefused,
  type Registration,
  registerDomain,
  type SenderCheck,
} from './register';

export type AppIpc = DomainImpl<typeof appChannels>;

export function registerAppIpc(
  ipc: IpcMainLike,
  isOurs: SenderCheck,
  impl: Partial<AppIpc> = {},
  onRefused?: (err: IpcRefused) => void,
): Registration {
  return registerDomain(ipc, isOurs, appChannels, impl, onRefused);
}
