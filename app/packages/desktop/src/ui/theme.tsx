// Theme provider (SPEC §5.1): follows the system (light, dark, forced colours / high contrast). No Mica or acrylic.
// FluentProvider is not used: it writes its theme variables into a <style> element, which our CSP blocks (SPEC §3.7).
// This provider sets the same CSS variables on <html> through CSSOM instead, so portals (dialogs) inherit them too,
// and gives Griffel a renderer that adopts constructable stylesheets (renderer.ts).
import {
  createDarkTheme,
  createLightTheme,
  makeStyles,
  RendererProvider,
  teamsHighContrastTheme,
  tokens as fluent,
  useFocusVisible,
  type Theme,
} from '@fluentui/react-components';
import { useEffect, useLayoutEffect, useMemo, useState, type ReactNode } from 'react';
import { createAdoptedStyleRenderer } from './renderer';
import { brandRamp, fontFamily, fontSize, radius } from './tokens';

export type ThemeMode = 'light' | 'dark' | 'contrast';

function withShape(theme: Theme): Theme {
  return {
    ...theme,
    fontFamilyBase: fontFamily,
    fontSizeBase200: `${fontSize.caption}px`,
    fontSizeBase300: `${fontSize.body}px`,
    fontSizeBase500: `${fontSize.heading}px`,
    fontSizeHero700: `${fontSize.title}px`,
    borderRadiusMedium: `${radius.control}px`,
    borderRadiusLarge: `${radius.card}px`,
  };
}

export const themes: Readonly<Record<ThemeMode, Theme>> = {
  light: withShape(createLightTheme(brandRamp)),
  dark: withShape(createDarkTheme(brandRamp)),
  contrast: withShape(teamsHighContrastTheme),
};

/** The mode for a pair of media-query results. Forced colours win over the colour scheme. */
export function modeFor(forcedColors: boolean, prefersDark: boolean): ThemeMode {
  if (forcedColors) return 'contrast';
  return prefersDark ? 'dark' : 'light';
}

function query(q: string): MediaQueryList | null {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia(q) : null;
}

/** The system's current theme mode; updates when Windows switches. */
export function useSystemThemeMode(): ThemeMode {
  const [mode, setMode] = useState<ThemeMode>(() =>
    modeFor(
      query('(forced-colors: active)')?.matches ?? false,
      query('(prefers-color-scheme: dark)')?.matches ?? false,
    ),
  );
  useEffect(() => {
    const forced = query('(forced-colors: active)');
    const dark = query('(prefers-color-scheme: dark)');
    const update = () => setMode(modeFor(forced?.matches ?? false, dark?.matches ?? false));
    forced?.addEventListener('change', update);
    dark?.addEventListener('change', update);
    update();
    return () => {
      forced?.removeEventListener('change', update);
      dark?.removeEventListener('change', update);
    };
  }, []);
  return mode;
}

/** Writes every theme token as a `--<name>` custom property on <html> (what Fluent's `tokens.*` read). */
export function applyTheme(root: HTMLElement, theme: Theme, mode: ThemeMode): void {
  for (const [name, value] of Object.entries(theme)) root.style.setProperty(`--${name}`, String(value));
  root.style.colorScheme = mode === 'dark' ? 'dark' : 'light';
  root.dataset['theme'] = mode;
}

const useStyles = makeStyles({
  root: {
    minHeight: '100vh',
    boxSizing: 'border-box',
    fontFamily: fluent.fontFamilyBase,
    fontSize: fluent.fontSizeBase300,
    color: fluent.colorNeutralForeground1,
    backgroundColor: fluent.colorNeutralBackground2,
  },
});

export interface ThemeProviderProps {
  /** Overrides the system theme (the gallery uses this). */
  mode?: ThemeMode;
  children: ReactNode;
}

function Root({ children }: { children: ReactNode }) {
  const s = useStyles();
  return <div className={s.root}>{children}</div>;
}

/**
 * Fluent draws its focus ring only on elements carrying `data-fui-focus-visible`, which a FluentProvider's keyboard
 * detection (Keyborg) sets. We do not use FluentProvider (see above), so nothing set it and the rings never showed.
 * The scope is <body>, not our root <div>: dialogs render in a portal outside the root.
 */
function useKeyboardFocusRings(): void {
  const scope = useFocusVisible({ targetDocument: document });
  useLayoutEffect(() => {
    (scope as { current: HTMLElement | null }).current = document.body;
  }, [scope]);
}

export function ThemeProvider({ mode, children }: ThemeProviderProps) {
  useKeyboardFocusRings();
  const system = useSystemThemeMode();
  const active = mode ?? system;
  const renderer = useMemo(() => createAdoptedStyleRenderer(document), []);
  useLayoutEffect(() => applyTheme(document.documentElement, themes[active], active), [active]);
  return (
    <RendererProvider renderer={renderer} targetDocument={document}>
      <Root>{children}</Root>
    </RendererProvider>
  );
}
