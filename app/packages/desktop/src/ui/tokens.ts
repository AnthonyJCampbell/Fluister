// Design tokens (SPEC §5.1). The only file in packages/ that may contain hex colours (lint rule fluister/no-hex-colours).
// Everything else reads colours through Fluent's theme variables, which are built from the ramp below.
import type { BrandVariants } from '@fluentui/react-components';

/** The one accent colour. scripts/lib/icons.mjs draws the app icon with the same value (a unit test checks it). */
export const tokens = {
  accent: '#0f6cbd',
} as const;

/** Sixteen shades of the accent, darkest (10) to lightest (160). Text on the accent is white (contrast 5.9:1). */
export const brandRamp: BrandVariants = {
  10: '#061724',
  20: '#082338',
  30: '#0a2e4a',
  40: '#0c3b5e',
  50: '#0e4775',
  60: '#0f548c',
  70: '#115ea3',
  80: tokens.accent,
  90: '#2886de',
  100: '#479ef5',
  110: '#62abf5',
  120: '#77b7f7',
  130: '#96c6fa',
  140: '#b4d6fa',
  150: '#cfe4fa',
  160: '#ebf3fc',
};

export const fontFamily = '"Segoe UI Variable", "Segoe UI", system-ui, sans-serif';
/** Font sizes in px: caption, body, heading, title. */
export const fontSize = { caption: 12, body: 14, heading: 20, title: 28 } as const;
/** Spacing scale in px. */
export const spacing = { xs: 4, s: 8, m: 12, l: 16, xl: 24, xxl: 32 } as const;
/** Corner radius in px: controls, and cards or the overlay. */
export const radius = { control: 4, card: 8 } as const;
/** Focus ring width in px (SPEC §5.8). */
export const focusRingWidth = 2;
/** Minimum target size in px (WCAG 2.2 AA, SPEC §5.8). */
export const minTarget = 24;
