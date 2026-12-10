// Size and place of the status pill (SPEC §5.2), in DIP. Pure, so every corner case is a unit test.
import type { Settings } from '@fluister/core/contracts/settings';
import { messageKinds } from '@fluister/core/strings/messages';
import type { OverlayView } from '../shared/ipc/overlay';

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}
export type Size = Pick<Rect, 'width' | 'height'>;
export type Position = Exclude<Settings['overlay']['position'], 'off'>;

const STATUS: Size = { width: 260, height: 52 };
/** Errors: 360 wide, room for 3 lines. */
const ERROR: Size = { width: 360, height: 80 };
/** Recording or writing with a notice of up to 3 lines under it. */
const WITH_NOTICE: Size = { width: 360, height: 112 };
const BOTTOM_GAP = 16;
const POINTER_GAP = 20;

export function sizeFor(view: OverlayView): Size {
  if (view.kind === 'message') return messageKinds[view.code] === 'error' ? ERROR : STATUS;
  if (view.kind !== 'hidden' && view.notice !== undefined) return WITH_NOTICE;
  return STATUS;
}

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max));

export function placeOverlay(position: Position, pointer: { x: number; y: number }, workArea: Rect, size: Size): Rect {
  const near = position === 'nearPointer';
  const x = near ? pointer.x - size.width / 2 : workArea.x + (workArea.width - size.width) / 2;
  const y = near ? pointer.y + POINTER_GAP : workArea.y + workArea.height - size.height - BOTTOM_GAP;
  return {
    x: Math.round(clamp(x, workArea.x, workArea.x + workArea.width - size.width)),
    y: Math.round(clamp(y, workArea.y, workArea.y + workArea.height - size.height)),
    width: size.width,
    height: size.height,
  };
}
