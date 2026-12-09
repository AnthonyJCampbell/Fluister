// IPC handlers for the `overlay` domain (SPEC §3.3). Stub from S3: S17 supplies the implementation; until then every invoke
// channel answers IpcRefused('not_built') and every send channel is dropped.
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
