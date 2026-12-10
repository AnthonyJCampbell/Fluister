// Preload of the gallery window: exposes one named function and nothing else (SPEC §3.7).
import { contextBridge } from 'electron';

contextBridge.exposeInMainWorld('fluisterGallery', {
  isGallery: (): boolean => true,
});
