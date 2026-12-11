// IPC handlers for the `recorder` domain (SPEC §3.3). Stub from S3: S14 supplies the implementation; until then every invoke
// channel answers IpcRefused('not_built') and every send channel is dropped.
import { recorderChannels } from '../../shared/ipc/recorder';
import {
  type DomainImpl,
  type IpcMainLike,
  type IpcRefused,
  type Registration,
  registerDomain,
  type SenderCheck,
} from './register';

export type RecorderIpc = DomainImpl<typeof recorderChannels>;

export function registerRecorderIpc(
  ipc: IpcMainLike,
  isOurs: SenderCheck,
  impl: Partial<RecorderIpc> = {},
  onRefused?: (err: IpcRefused) => void,
): Registration {
  return registerDomain(ipc, isOurs, recorderChannels, impl, onRefused);
}
