// IPC handlers for the `recorder` domain (SPEC §3.3). The recorder page only sends (frames, levels, answers); main
// drives it with events. The implementation is adapters/recorder.ts, registered on the recorder window's own ipc by
// recorder-window.ts.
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
