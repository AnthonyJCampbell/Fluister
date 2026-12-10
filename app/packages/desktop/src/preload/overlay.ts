// Preload of the overlay window: named functions only (SPEC §3.7). Main validates every payload before it sends.
import { contextBridge, ipcRenderer } from 'electron';
import type { OverlayView } from '../shared/ipc/overlay';

contextBridge.exposeInMainWorld('fluisterOverlay', {
  onView(listener: (view: OverlayView) => void): void {
    ipcRenderer.on('overlay:view', (_event, view: OverlayView) => listener(view));
  },
  onLevel(listener: (peakDbfs: number) => void): void {
    ipcRenderer.on('overlay:level', (_event, level: { peakDbfs: number }) => listener(level.peakDbfs));
  },
  ready(): void {
    ipcRenderer.send('overlay:ready');
  },
});
