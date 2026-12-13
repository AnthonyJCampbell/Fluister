// The Welcome window (SPEC §5.5): language, shortcut, a practice box, "start when I sign in", Done.
// Language is saved as soon as it changes (so the practice dictation uses it); the sign-in choice and
// `firstRunDone` are saved together by Done.
import { Button, Select, Switch, Textarea, makeStyles, tokens as fluent, useId } from '@fluentui/react-components';
import type { KeyCombo } from '@fluister/core/contracts/types';
import { messageText } from '@fluister/core/strings/messages';
import { welcome as t } from '@fluister/core/strings/welcome';
import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { captureStep, comboKeys, modifierNames, modsOf } from '../settings/capture';
import { Keycaps, PageHeader, SettingRow, StatusBanner, ThemeProvider, spacing } from '../ui';
import { bridge, useSettings } from './bridge';

const useStyles = makeStyles({
  main: {
    boxSizing: 'border-box',
    minHeight: '100vh',
    padding: `${spacing.xl}px`,
    display: 'flex',
    flexDirection: 'column',
    gap: `${spacing.m}px`,
  },
  practice: { display: 'flex', flexDirection: 'column', gap: `${spacing.s}px` },
  label: { fontWeight: fluent.fontWeightSemibold, color: fluent.colorNeutralForeground1 },
  help: { color: fluent.colorNeutralForeground2 },
  actions: { display: 'flex', justifyContent: 'flex-end' },
});

type Problem = 'in_use' | 'invalid' | null;

function Welcome() {
  const s = useStyles();
  const settings = useSettings();
  const heading = useRef<HTMLHeadingElement>(null);
  const changeRef = useRef<HTMLButtonElement>(null);
  const practiceId = useId('practice');
  const practiceHelpId = useId('practice-help');
  const [capturing, setCapturing] = useState(false);
  const [held, setHeld] = useState<string[]>([]);
  const [problem, setProblem] = useState<Problem>(null);
  const [lastTried, setLastTried] = useState<KeyCombo | null>(null);
  const [launch, setLaunch] = useState(true);
  const [saveFailed, setSaveFailed] = useState(false);
  const [practice, setPractice] = useState('');

  const ready = settings !== null;
  // The heading exists only once settings have loaded; the window opens with focus on it.
  useEffect(() => {
    if (ready) heading.current?.focus();
  }, [ready]);

  // While capturing, main has unregistered every shortcut; always give them back.
  useEffect(() => {
    if (!capturing) return;
    void bridge.beginCapture();
    let applying = false;
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.repeat) return;
      const step = captureStep(e);
      if (step.kind === 'pending') return setHeld(modifierNames(step.mods));
      if (step.kind === 'cancel') return setCapturing(false);
      if (step.kind === 'invalid') {
        setLastTried(step.combo);
        setProblem('invalid');
        return setCapturing(false);
      }
      setLastTried(step.combo);
      if (applying) return;
      applying = true;
      void bridge
        .setShortcut(step.combo)
        .then((r) => setProblem(r.ok ? null : r.error === 'in_use' ? 'in_use' : 'invalid'))
        .finally(() => setCapturing(false));
    };
    const onKeyUp = (e: KeyboardEvent) => setHeld(modifierNames(modsOf(e)));
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('keyup', onKeyUp, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('keyup', onKeyUp, true);
      setHeld([]);
      void bridge.endCapture();
      changeRef.current?.focus();
    };
  }, [capturing]);

  if (settings === null) return null;
  const shown = capturing ? held : comboKeys(settings.shortcut.combo);
  const problemText =
    problem === 'invalid'
      ? messageText('hotkey_invalid')
      : problem === 'in_use' && lastTried !== null
        ? messageText('hotkey_in_use', { shortcut: comboKeys(lastTried).join('+') })
        : null;

  return (
    <main className={s.main}>
      <PageHeader title={t.title} description={t.description} headingRef={heading} />
      {saveFailed ? <StatusBanner intent="error">{t.saveFailed}</StatusBanner> : null}
      <SettingRow label={t.language} description={t.languageHelp}>
        {({ labelId }) => (
          <Select
            aria-labelledby={labelId}
            value={settings.speech.language}
            onChange={(_e, d) =>
              void bridge
                .update({ speech: { language: d.value as 'en' | 'nl' | 'auto' } })
                .then((r) => setSaveFailed(!r.ok))
            }
          >
            <option value="en">{t.languageEn}</option>
            <option value="nl">{t.languageNl}</option>
            <option value="auto">{t.languageAuto}</option>
          </Select>
        )}
      </SettingRow>
      <SettingRow label={t.shortcut} description={capturing ? t.capturingHelp : t.shortcutHelp}>
        {() => (
          <>
            {capturing && held.length === 0 ? <span role="status">{t.capturing}</span> : <Keycaps keys={shown} />}
            {capturing ? (
              <Button onClick={() => setCapturing(false)}>{t.cancelCapture}</Button>
            ) : (
              <Button
                ref={changeRef}
                onClick={() => {
                  setProblem(null);
                  setCapturing(true);
                }}
              >
                {t.change}
              </Button>
            )}
          </>
        )}
      </SettingRow>
      {problemText === null ? null : <StatusBanner intent="error">{problemText}</StatusBanner>}
      <div className={s.practice}>
        <label htmlFor={practiceId} className={s.label}>
          {t.practice}
        </label>
        <span id={practiceHelpId} className={s.help}>
          {t.practiceHelp}
        </span>
        <Textarea
          id={practiceId}
          aria-describedby={practiceHelpId}
          placeholder={t.practicePlaceholder}
          value={practice}
          onChange={(_e, d) => setPractice(d.value)}
          rows={4}
          resize="vertical"
        />
      </div>
      <SettingRow label={t.launchAtLogin}>
        {({ labelId }) => (
          <Switch aria-labelledby={labelId} checked={launch} onChange={(_e, d) => setLaunch(d.checked)} />
        )}
      </SettingRow>
      <div className={s.actions}>
        <Button
          appearance="primary"
          onClick={() =>
            void bridge.update({ launchAtLogin: launch, firstRunDone: true }).then((r) => setSaveFailed(!r.ok))
          }
        >
          {t.done}
        </Button>
      </div>
    </main>
  );
}

createRoot(document.getElementById('root')!).render(
  <ThemeProvider>
    <Welcome />
  </ThemeProvider>,
);
