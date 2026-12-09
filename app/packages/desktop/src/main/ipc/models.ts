// IPC handlers for the `models` domain (SPEC §3.3). Stub from S3: S20 supplies the implementation; until then every invoke
// channel answers IpcRefused('not_built') and every send channel is dropped.
import { modelsChannels } from '../../shared/ipc/models';
import {
  type DomainImpl,
  type IpcMainLike,
  type IpcRefused,
  type Registration,
  registerDomain,
  type SenderCheck,
} from './register';

export type ModelsIpc = DomainImpl<typeof modelsChannels>;

export function registerModelsIpc(
  ipc: IpcMainLike,
  isOurs: SenderCheck,
  impl: Partial<ModelsIpc> = {},
  onRefused?: (err: IpcRefused) => void,
): Registration {
  return registerDomain(ipc, isOurs, modelsChannels, impl, onRefused);
}
