// General page (SPEC §5.4): shortcut with capture, mode, tap threshold, launch at sign-in, sounds, overlay position.
import { Button, Select, Switch, SpinButton } from '@fluentui/react-components';
import { messageText } from '@fluister/core/strings/messages';
import { settings as t } from '@fluister/core/strings/settings';
import { Fragment, useEffect, useRef, useState } from 'react';
import { Keycaps, PageHeader, SettingRow, StatusBanner } from '../../ui';
import { bridge, type Hotkey } from '../bridge';
import { captureStep, comboKeys, modifierNames, modsOf } from '../capture';
import type { KeyCombo } from '@fluister/core/contracts/types';
import type { PageProps } from './types';

type Problem = 'in_use' | 'invalid' | null;

export function GeneralPage({ state, headingRef }: PageProps) {
  const { settings, update, saveFailed } = state;
  const [capturingId, setCapturingId] = useState<Hotkey | null>(null);
  const capturing = capturingId !== null;
  const dictating = capturingId === 'dictate';
  const [held, setHeld] = useState<string[]>([]);
  const [problem, setProblem] = useState<Problem>(null);
  // The row the problem belongs to: its banner shows under that row.
  const [problemId, setProblemId] = useState<Hotkey | null>(null);
  const [lastTried, setLastTried] = useState<KeyCombo | null>(null);
  const buttonRefs = useRef<Partial<Record<Hotkey, HTMLButtonElement | null>>>({});
  const clearProblem = (): void => {
    setProblem(null);
    setProblemId(null);
  };
  const [keyUp, setKeyUp] = useState(true);

  useEffect(() => {
    void bridge.shortcutCapabilities().then((c) => setKeyUp(c.keyUp));
  }, []);

  // While capturing, main has unregistered every shortcut; always give them back (also if the page goes away).
  useEffect(() => {
    if (capturingId === null) return;
    const id = capturingId;
    void bridge.beginCapture();
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.repeat) return;
      const step = captureStep(e);
      if (step.kind === 'pending') return setHeld(modifierNames(step.mods));
      if (step.kind === 'cancel') return setCapturingId(null);
      if (step.kind === 'invalid') {
        setLastTried(step.combo);
        setProblem('invalid');
        setProblemId(id);
        return setCapturingId(null);
      }
      setLastTried(step.combo);
      if (applying) return;
      applying = true;
      // Shortcuts stay off until the new one is applied and saved; ending the capture then puts them all back.
      void bridge
        .setShortcut(id, step.combo)
        .then((r) => {
          setProblem(r.ok ? null : r.error === 'in_use' ? 'in_use' : 'invalid');
          setProblemId(r.ok ? null : id);
        })
        .finally(() => setCapturingId(null));
    };
    let applying = false;
    // Released modifiers leave the keycaps again.
    const onKeyUp = (e: KeyboardEvent) => setHeld(modifierNames(modsOf(e)));
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('keyup', onKeyUp, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('keyup', onKeyUp, true);
      setHeld([]);
      void bridge.endCapture();
      buttonRefs.current[id]?.focus();
    };
  }, [capturingId]);

  if (settings === null) return null;
  const shown = dictating ? held : comboKeys(settings.shortcut.combo);
  const problemText =
    problem === 'invalid'
      ? messageText('hotkey_invalid')
      : problem === 'in_use' && lastTried !== null
        ? messageText('hotkey_in_use', { shortcut: comboKeys(lastTried).join('+') })
        : null;

  return (
    <>
      <PageHeader title={t.pages.general} description={t.general.description} headingRef={headingRef} />
      {saveFailed ? <StatusBanner intent="error">{t.saveFailed}</StatusBanner> : null}
      <SettingRow label={t.general.shortcut} description={dictating ? t.general.capturingHelp : t.general.shortcutHelp}>
        {() => (
          <>
            {dictating && held.length === 0 ? (
              <span role="status">{t.general.capturing}</span>
            ) : (
              <Keycaps keys={shown} />
            )}
            {dictating ? (
              <Button onClick={() => setCapturingId(null)}>{t.general.cancelCapture}</Button>
            ) : (
              <Button
                ref={(el) => {
                  buttonRefs.current.dictate = el;
                }}
                disabled={capturing}
                onClick={() => {
                  clearProblem();
                  setCapturingId('dictate');
                }}
              >
                {t.general.change}
              </Button>
            )}
          </>
        )}
      </SettingRow>
      {problemText !== null && problemId === 'dictate' ? (
        <StatusBanner intent="error">{problemText}</StatusBanner>
      ) : null}
      {(
        [
          ['pasteLast', t.general.pasteLast, t.general.pasteLastHelp],
          ['cycleLanguage', t.general.cycleLanguage, t.general.cycleLanguageHelp],
        ] as const
      ).map(([id, label, help]) => {
        const combo = settings.shortcut[id];
        return (
          <Fragment key={id}>
            <SettingRow label={label} description={capturingId === id ? t.general.capturingHelp : help}>
              {() => (
                <>
                  {capturingId === id ? (
                    held.length === 0 ? (
                      <span role="status">{t.general.capturing}</span>
                    ) : (
                      <Keycaps keys={held} />
                    )
                  ) : combo === null ? (
                    <span>{t.general.notSet}</span>
                  ) : (
                    <Keycaps keys={comboKeys(combo)} />
                  )}
                  {capturingId === id ? (
                    <Button onClick={() => setCapturingId(null)}>{t.general.cancelCapture}</Button>
                  ) : (
                    <>
                      <Button
                        ref={(el) => {
                          buttonRefs.current[id] = el;
                        }}
                        aria-label={`${label}: ${combo === null ? t.general.set : t.general.change}`}
                        disabled={capturing}
                        onClick={() => {
                          clearProblem();
                          setCapturingId(id);
                        }}
                      >
                        {combo === null ? t.general.set : t.general.change}
                      </Button>
                      {combo === null ? null : (
                        <Button
                          aria-label={`${label}: ${t.general.clear}`}
                          disabled={capturing}
                          onClick={() => {
                            clearProblem();
                            void bridge.setShortcut(id, null);
                          }}
                        >
                          {t.general.clear}
                        </Button>
                      )}
                    </>
                  )}
                </>
              )}
            </SettingRow>
            {problemText !== null && problemId === id ? (
              <StatusBanner intent="error">{problemText}</StatusBanner>
            ) : null}
          </Fragment>
        );
      })}
      <SettingRow label={t.general.mode}>
        {({ labelId }) => (
          <Select
            aria-labelledby={labelId}
            value={settings.shortcut.mode}
            onChange={(_e, d) => void update({ shortcut: { mode: d.value as 'toggle' | 'hold' } })}
          >
            <option value="toggle">{t.general.modeToggle}</option>
            {keyUp ? <option value="hold">{t.general.modeHold}</option> : null}
          </Select>
        )}
      </SettingRow>
      {settings.shortcut.mode === 'hold' ? (
        <SettingRow label={t.general.tapThreshold} description={t.general.tapThresholdHelp}>
          {({ labelId }) => (
            <SpinButton
              aria-labelledby={labelId}
              min={150}
              max={1000}
              step={50}
              value={settings.shortcut.tapThresholdMs}
              onChange={(_e, d) => {
                const v = d.value ?? Number(d.displayValue);
                if (Number.isFinite(v) && v >= 150 && v <= 1000)
                  void update({ shortcut: { tapThresholdMs: Math.round(v) } });
              }}
            />
          )}
        </SettingRow>
      ) : null}
      <SettingRow label={t.general.launchAtLogin}>
        {({ labelId }) => (
          <Switch
            aria-labelledby={labelId}
            checked={settings.launchAtLogin}
            onChange={(_e, d) => void update({ launchAtLogin: d.checked })}
          />
        )}
      </SettingRow>
      <SettingRow label={t.general.sounds}>
        {({ labelId }) => (
          <Switch
            aria-labelledby={labelId}
            checked={settings.sounds}
            onChange={(_e, d) => void update({ sounds: d.checked })}
          />
        )}
      </SettingRow>
      <SettingRow label={t.general.overlay} description={t.general.overlayHelp}>
        {({ labelId }) => (
          <Select
            aria-labelledby={labelId}
            value={settings.overlay.position}
            onChange={(_e, d) =>
              void update({ overlay: { position: d.value as 'bottomCenter' | 'nearPointer' | 'off' } })
            }
          >
            <option value="bottomCenter">{t.general.overlayBottomCenter}</option>
            <option value="nearPointer">{t.general.overlayNearPointer}</option>
            <option value="off">{t.general.overlayOff}</option>
          </Select>
        )}
      </SettingRow>
    </>
  );
}
