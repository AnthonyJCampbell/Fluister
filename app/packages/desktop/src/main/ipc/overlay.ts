// IPC handlers for the `overlay` domain (SPEC §3.3). The pill sends one message ("I am listening"); the view and the
// level are events that main sends with emit().
import { overlayChannels } from '../../shared/ipc/overlay';
import {
  type DomainImpl,
  type IpcMainLike,
  type IpcRefused,
  type Registration,
  registerDomain,
  type SenderCheck,
} from './register';

export type OverlayIpc = DomainImpl<typeof overlayChannels>;

export function registerOverlayIpc(
  ipc: IpcMainLike,
  isOurs: SenderCheck,
  impl: Partial<OverlayIpc> = {},
  onRefused?: (err: IpcRefused) => void,
): Registration {
  return registerDomain(ipc, isOurs, overlayChannels, impl, onRefused);
}
