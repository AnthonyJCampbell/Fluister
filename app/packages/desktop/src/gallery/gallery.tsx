// Dev-only gallery (SPEC §5.1): every shared component and state, in light, dark and forced colours.
import { Button, makeStyles, Switch, tokens as fluent } from '@fluentui/react-components';
import { createRoot } from 'react-dom/client';
import { useState } from 'react';
import {
  BrandMark,
  ConfirmDialog,
  Keycaps,
  PageHeader,
  SettingRow,
  spacing,
  StatusBanner,
  ThemeProvider,
  type ThemeMode,
} from '../ui';
import { galleryText as t } from './strings';

const useStyles = makeStyles({
  page: {
    display: 'flex',
    flexDirection: 'column',
    gap: `${spacing.xl}px`,
    padding: `${spacing.xl}px`,
    maxWidth: '860px',
    marginInline: 'auto',
    backgroundColor: fluent.colorNeutralBackground2,
    color: fluent.colorNeutralForeground1,
  },
  section: { display: 'flex', flexDirection: 'column', gap: `${spacing.m}px` },
  h2: { margin: 0, fontSize: '20px', fontWeight: fluent.fontWeightSemibold },
  inline: { display: 'flex', alignItems: 'center', gap: `${spacing.m}px`, flexWrap: 'wrap' },
});

type Choice = 'system' | ThemeMode;
const CHOICES: readonly Choice[] = ['system', 'light', 'dark', 'contrast'];

function Gallery({ onMode, mode }: { mode: Choice; onMode: (m: Choice) => void }) {
  const s = useStyles();
  const [sounds, setSounds] = useState(true);
  const [open, setOpen] = useState(false);
  const [answer, setAnswer] = useState<keyof typeof t.answers>('none');
  return (
    <main className={s.page}>
      <PageHeader title={t.pageTitle} description={t.pageDescription} />
      <section className={s.section} aria-label={t.themeLabel}>
        <div className={s.inline}>
          {CHOICES.map((c) => (
            <Button
              key={c}
              appearance={mode === c ? 'primary' : 'secondary'}
              aria-pressed={mode === c}
              onClick={() => onMode(c)}
            >
              {t.themes[c]}
            </Button>
          ))}
        </div>
      </section>
      <section className={s.section} aria-labelledby="g-brand">
        <h2 id="g-brand" className={s.h2}>
          {t.sections.brand}
        </h2>
        <div className={s.inline}>
          <BrandMark size={16} label={t.brandLabel} />
          <BrandMark size={32} label={t.brandLabel} />
          <BrandMark size={64} label={t.brandLabel} />
        </div>
      </section>
      <section className={s.section} aria-labelledby="g-keycaps">
        <h2 id="g-keycaps" className={s.h2}>
          {t.sections.keycaps}
        </h2>
        <div className={s.inline}>
          <Keycaps keys={['Ctrl', 'Shift', 'Space']} />
          <Keycaps keys={['F13']} />
          <Keycaps keys={['Pause']} />
        </div>
      </section>
      <section className={s.section} aria-labelledby="g-rows">
        <h2 id="g-rows" className={s.h2}>
          {t.sections.rows}
        </h2>
        <SettingRow label={t.shortcutLabel} description={t.shortcutHelp}>
          {() => (
            <>
              <Keycaps keys={['Ctrl', 'Shift', 'Space']} />
              <Button>{t.change}</Button>
            </>
          )}
        </SettingRow>
        <SettingRow label={t.soundsLabel} description={t.soundsHelp}>
          {({ labelId }) => (
            <Switch aria-labelledby={labelId} checked={sounds} onChange={(_e, d) => setSounds(d.checked)} />
          )}
        </SettingRow>
        <SettingRow label={t.plainRowLabel}>
          {({ labelId }) => <Switch aria-labelledby={labelId} defaultChecked />}
        </SettingRow>
      </section>
      <section className={s.section} aria-labelledby="g-header">
        <h2 id="g-header" className={s.h2}>
          {t.sections.header}
        </h2>
        <PageHeader
          title={t.headerTitle}
          description={t.headerDescription}
          actions={<Button>{t.headerAction}</Button>}
        />
      </section>
      <section className={s.section} aria-labelledby="g-banners">
        <h2 id="g-banners" className={s.h2}>
          {t.sections.banners}
        </h2>
        <StatusBanner intent="info" title={t.bannerTitle}>
          {t.info}
        </StatusBanner>
        <StatusBanner intent="success">{t.success}</StatusBanner>
        <StatusBanner intent="warning">{t.warning}</StatusBanner>
        <StatusBanner intent="error">{t.error}</StatusBanner>
      </section>
      <section className={s.section} aria-labelledby="g-dialog">
        <h2 id="g-dialog" className={s.h2}>
          {t.sections.dialog}
        </h2>
        <div className={s.inline}>
          <Button onClick={() => setOpen(true)}>{t.openDialog}</Button>
          <span role="status" data-testid="dialog-answer">
            {t.dialogState} {t.answers[answer]}
          </span>
        </div>
        <ConfirmDialog
          open={open}
          title={t.dialogTitle}
          body={t.dialogBody}
          confirmLabel={t.dialogConfirm}
          cancelLabel={t.dialogCancel}
          onConfirm={() => {
            setAnswer('confirmed');
            setOpen(false);
          }}
          onCancel={() => {
            setAnswer('cancelled');
            setOpen(false);
          }}
        />
      </section>
    </main>
  );
}

function App() {
  const [mode, setMode] = useState<Choice>('system');
  return (
    <ThemeProvider mode={mode === 'system' ? undefined : mode}>
      <Gallery mode={mode} onMode={setMode} />
    </ThemeProvider>
  );
}

const root = document.getElementById('root');
if (root) createRoot(root).render(<App />);
