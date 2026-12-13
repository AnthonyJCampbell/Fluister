// The Settings window (SPEC §5.4): left navigation, one page at a time, focus moves to the page's h1 on navigation.
import { makeStyles, mergeClasses, tokens as fluent } from '@fluentui/react-components';
import { settings as t } from '@fluister/core/strings/settings';
import { useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { SettingsPage } from '../shared/ipc/settings';
import { fontSize, minTarget, radius, spacing, ThemeProvider } from '../ui';
import { bridge, useSettings } from './bridge';
import { enabledPages } from './pages/registry';

const useStyles = makeStyles({
  shell: { display: 'flex', minHeight: '100vh' },
  nav: {
    flex: '0 0 200px',
    boxSizing: 'border-box',
    padding: `${spacing.l}px ${spacing.m}px`,
    borderRight: `1px solid ${fluent.colorNeutralStroke2}`,
    backgroundColor: fluent.colorNeutralBackground3,
  },
  list: { listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: `${spacing.xs}px` },
  item: {
    display: 'flex',
    alignItems: 'center',
    width: '100%',
    minHeight: `${minTarget + spacing.s}px`,
    boxSizing: 'border-box',
    paddingInline: `${spacing.m}px`,
    border: 'none',
    borderRadius: `${radius.control}px`,
    backgroundColor: 'transparent',
    color: fluent.colorNeutralForeground1,
    fontFamily: 'inherit',
    fontSize: `${fontSize.body}px`,
    textAlign: 'left',
    cursor: 'pointer',
    ':hover': { backgroundColor: fluent.colorSubtleBackgroundHover },
    ':focus-visible': { outline: `2px solid ${fluent.colorStrokeFocus2}`, outlineOffset: '1px' },
  },
  current: {
    backgroundColor: fluent.colorSubtleBackgroundSelected,
    fontWeight: fluent.fontWeightSemibold,
    '@media (forced-colors: active)': { backgroundColor: 'Highlight', color: 'HighlightText' },
  },
  main: {
    flex: '1 1 auto',
    minWidth: 0,
    padding: `${spacing.xl}px`,
    display: 'flex',
    flexDirection: 'column',
    gap: `${spacing.m}px`,
    alignSelf: 'flex-start',
  },
});

function Settings() {
  const s = useStyles();
  const state = useSettings();
  const [page, setPage] = useState<SettingsPage>('general');
  const heading = useRef<HTMLHeadingElement>(null);
  const navigated = useRef(false);

  const open = useCallback((next: SettingsPage) => {
    if (!enabledPages().some((p) => p.id === next)) return;
    navigated.current = true;
    setPage(next);
  }, []);

  useEffect(() => {
    const off = bridge.onNavigate(open);
    void bridge.pendingPage().then((p) => p !== null && open(p));
    return off;
  }, [open]);

  // After the new page has rendered; not on the first load, where the window itself takes focus.
  useEffect(() => {
    if (navigated.current) heading.current?.focus();
  }, [page]);

  const entries = enabledPages();
  const current = entries.find((p) => p.id === page) ?? entries[0]!;
  const Page = current.Component;
  return (
    <div className={s.shell}>
      <nav className={s.nav} aria-label={t.navLabel}>
        <ul className={s.list}>
          {entries.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                className={mergeClasses(s.item, p.id === current.id && s.current)}
                aria-current={p.id === current.id ? 'page' : undefined}
                onClick={() => open(p.id)}
              >
                {p.title}
              </button>
            </li>
          ))}
        </ul>
      </nav>
      <main className={s.main}>
        <Page state={state} headingRef={heading} goTo={open} />
      </main>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <ThemeProvider>
    <Settings />
  </ThemeProvider>,
);
