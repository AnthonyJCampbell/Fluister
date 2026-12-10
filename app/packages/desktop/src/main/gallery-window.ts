// The UI gallery window (SPEC §3.5): dev builds only. The registry hides it when the app is packaged.
import { registerWindowKind } from './windows';

export const GALLERY_KIND = 'gallery';

export function registerGalleryWindow(): void {
  registerWindowKind({
    kind: GALLERY_KIND,
    page: 'gallery',
    preload: 'gallery',
    devOnly: true,
    options: {
      width: 960,
      height: 760,
      minWidth: 640,
      minHeight: 480,
      title: 'Fluister UI gallery',
      autoHideMenuBar: true,
    },
  });
}
