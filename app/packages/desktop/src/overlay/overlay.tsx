// The status pill (SPEC §5.2). It only renders what main sends; it takes no input (the window is click-through).
// ThemeProvider is not used here: it paints a page background, and this window is transparent.
import { makeStyles, mergeClasses, RendererProvider, tokens as fluent } from '@fluentui/react-components';
import { overlay as strings } from '@fluister/core/strings/overlay';
import { messageText, type MessageCodeKey } from '@fluister/core/strings/messages';
import { useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { OverlayView } from '../shared/ipc/overlay';
import { createAdoptedStyleRenderer } from '../ui/renderer';
import { applyTheme, themes, useSystemThemeMode } from '../ui/theme';
import { fontSize, radius, spacing } from '../ui/tokens';

interface Bridge {
  onView(listener: (view: OverlayView) => void): void;
  onLevel(listener: (peakDbfs: number) => void): void;
  ready(): void;
}
const bridge = (window as unknown as { fluisterOverlay: Bridge }).fluisterOverlay;

const BARS = 16;
const BAR_HEIGHT = 20;
const SILENT: readonly number[] = Array<number>(BARS).fill(-Infinity);

const useStyles = makeStyles({
  root: { height: '100%' },
  pill: {
    height: '100%',
    boxSizing: 'border-box',
    display: 'flex',
    flexDirection: 'column',
    justifyContent: 'center',
    alignItems: 'center',
    gap: `${spacing.xs}px`,
    paddingInline: `${spacing.l}px`,
    borderRadius: `${radius.card}px`,
    border: `1px solid ${fluent.colorNeutralStrokeAccessible}`,
    backgroundColor: fluent.colorNeutralBackground1,
    color: fluent.colorNeutralForeground1,
    fontFamily: fluent.fontFamilyBase,
    fontSize: `${fontSize.body}px`,
    lineHeight: '20px',
    textAlign: 'center',
    '@media (forced-colors: active)': { border: '1px solid CanvasText' },
  },
  row: { display: 'flex', alignItems: 'center', gap: `${spacing.m}px`, whiteSpace: 'nowrap' },
  time: { fontVariantNumeric: 'tabular-nums' },
  wave: { fill: fluent.colorBrandForeground1, '@media (forced-colors: active)': { fill: 'Highlight' } },
  badge: {
    fontSize: `${fontSize.caption}px`,
    fontWeight: fluent.fontWeightSemibold,
    paddingInline: `${spacing.xs}px`,
    borderRadius: `${radius.control}px`,
    border: `1px solid ${fluent.colorNeutralStrokeAccessible}`,
    '@media (forced-colors: active)': { border: '1px solid CanvasText' },
  },
  text: {
    display: '-webkit-box',
    WebkitBoxOrient: 'vertical',
    WebkitLineClamp: 3,
    overflow: 'hidden',
  },
});

const text = (m: { code: MessageCodeKey; params?: Record<string, string | number> | undefined }): string =>
  // The IPC schema carries params as a plain record; messageText fills the placeholders it knows.
  (messageText as (code: MessageCodeKey, params?: object) => string)(m.code, m.params);

const clock = (ms: number): string => {
  const seconds = Math.floor(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
};

/** Counts on from the elapsed time main sent. */
function useElapsed(view: OverlayView): number {
  const [elapsed, setElapsed] = useState(0);
  useLayoutEffect(() => {
    if (view.kind !== 'recording') return;
    const startedAt = performance.now() - view.elapsedMs;
    const tick = () => setElapsed(performance.now() - startedAt);
    tick();
    const timer = setInterval(tick, 250);
    return () => clearInterval(timer);
  }, [view]);
  return elapsed;
}

/** Peaks of the last frames, -60 dBFS and below is a flat line. */
function Waveform({ levels }: { levels: readonly number[] }) {
  const s = useStyles();
  return (
    <svg width={BARS * 5} height={BAR_HEIGHT} aria-hidden="true" focusable="false" data-testid="waveform">
      {levels.map((db, i) => {
        const height = Math.max(2, Math.min(1, Math.max(0, (db + 60) / 60)) * BAR_HEIGHT);
        return (
          <rect key={i} className={s.wave} x={i * 5} y={(BAR_HEIGHT - height) / 2} width={3} height={height} rx={1} />
        );
      })}
    </svg>
  );
}

function Content({ view, levels }: { view: Exclude<OverlayView, { kind: 'hidden' }>; levels: readonly number[] }) {
  const s = useStyles();
  const elapsed = useElapsed(view);
  if (view.kind === 'message') return <span className={s.text}>{text(view)}</span>;
  return (
    <>
      {view.kind === 'recording' ? (
        <div className={s.row}>
          <span>
            {strings.recording} <span className={s.time}>{clock(elapsed)}</span>
          </span>
          <Waveform levels={levels} />
          <span className={s.badge}>{strings.language[view.language]}</span>
        </div>
      ) : (
        <span>
          {view.percent === null
            ? strings.writing
            : strings.writingPercent.replace('{percent}', String(Math.round(view.percent)))}
        </span>
      )}
      {view.notice === undefined ? null : <span className={s.text}>{text(view.notice)}</span>}
    </>
  );
}

function Overlay() {
  const s = useStyles();
  const [view, setView] = useState<OverlayView>({ kind: 'hidden' });
  const [levels, setLevels] = useState(SILENT);
  useEffect(() => {
    bridge.onView((next) => {
      if (next.kind !== 'recording') setLevels(SILENT);
      setView(next);
    });
    bridge.onLevel((db) => setLevels((old) => [...old.slice(1), db]));
    bridge.ready();
  }, []);
  // The live region stays in the page so that changes inside it are announced.
  return (
    <div role="status" className={s.root}>
      {view.kind === 'hidden' ? null : (
        <div className={mergeClasses(s.pill)} data-kind={view.kind}>
          <Content view={view} levels={levels} />
        </div>
      )}
    </div>
  );
}

function App() {
  const mode = useSystemThemeMode();
  const renderer = useMemo(() => createAdoptedStyleRenderer(document), []);
  useLayoutEffect(() => applyTheme(document.documentElement, themes[mode], mode), [mode]);
  return (
    <RendererProvider renderer={renderer} targetDocument={document}>
      <Overlay />
    </RendererProvider>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
