// IPC handlers for the `dictation` domain (SPEC §3.3). Stub from S3: S16 supplies the implementation; until then every invoke
// channel answers IpcRefused('not_built') and every send channel is dropped.
import { dictationChannels } from '../../shared/ipc/dictation';
import {
  type DomainImpl,
  type IpcMainLike,
  type IpcRefused,
  type Registration,
  registerDomain,
  type SenderCheck,
} from './register';

export type DictationIpc = DomainImpl<typeof dictationChannels>;

export function registerDictationIpc(
  ipc: IpcMainLike,
  isOurs: SenderCheck,
  impl: Partial<DictationIpc> = {},
  onRefused?: (err: IpcRefused) => void,
): Registration {
  return registerDomain(ipc, isOurs, dictationChannels, impl, onRefused);
}
