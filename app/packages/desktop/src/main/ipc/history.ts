// IPC handlers for the `history` domain (SPEC §3.3). Stub from S3: S22 supplies the implementation; until then every invoke
// channel answers IpcRefused('not_built') and every send channel is dropped.
import { historyChannels } from '../../shared/ipc/history';
import {
  type DomainImpl,
  type IpcMainLike,
  type IpcRefused,
  type Registration,
  registerDomain,
  type SenderCheck,
} from './register';

export type HistoryIpc = DomainImpl<typeof historyChannels>;

export function registerHistoryIpc(
  ipc: IpcMainLike,
  isOurs: SenderCheck,
  impl: Partial<HistoryIpc> = {},
  onRefused?: (err: IpcRefused) => void,
): Registration {
  return registerDomain(ipc, isOurs, historyChannels, impl, onRefused);
}
