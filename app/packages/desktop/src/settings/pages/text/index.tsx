// Text page (SPEC §5.4): formatting, spoken commands, spoken punctuation, tidying, paragraphs, numbers (D39), trailing
// space, clipboard history, the word list.
// Paste method and delay (S23) are below the switches.
import { Select, Slider, Switch } from '@fluentui/react-components';
import { settings as t } from '@fluister/core/strings/settings';
import { PageHeader, SettingRow, StatusBanner } from '../../../ui';
import { DELAY_MAX, DELAY_MIN, DELAY_STEP, PASTE_METHODS, showsDelay, type SettableMethod } from './paste-options';
import type { PageProps } from '../types';
import { WordList } from './word-list';

export function TextPage({ state, headingRef }: PageProps) {
  const p = t.text.paste;
  const { settings, update, saveFailed } = state;
  if (settings === null) return null;
  const rows = [
    {
      label: t.text.format,
      help: t.text.formatHelp,
      on: settings.text.format,
      patch: (v: boolean) => ({ text: { format: v } }),
    },
    {
      label: t.text.spokenCommands,
      help: t.text.spokenCommandsHelp,
      on: settings.text.spokenCommands,
      patch: (v: boolean) => ({ text: { spokenCommands: v } }),
    },
    {
      label: t.text.spokenPunctuation,
      help: t.text.spokenPunctuationHelp,
      on: settings.text.spokenPunctuation,
      patch: (v: boolean) => ({ text: { spokenPunctuation: v } }),
    },
    {
      label: t.text.tidy,
      help: t.text.tidyHelp,
      on: settings.text.tidy,
      patch: (v: boolean) => ({ text: { tidy: v } }),
    },
    {
      label: t.text.paragraphs,
      help: t.text.paragraphsHelp,
      on: settings.text.paragraphs,
      patch: (v: boolean) => ({ text: { paragraphs: v } }),
    },
    {
      label: t.text.numbers,
      help: t.text.numbersHelp,
      on: settings.text.numbers,
      patch: (v: boolean) => ({ text: { numbers: v } }),
    },
    {
      label: t.text.trailingSpace,
      help: undefined,
      on: settings.text.trailingSpace,
      patch: (v: boolean) => ({ text: { trailingSpace: v } }),
    },
    {
      label: t.text.clipboardHistory,
      help: t.text.clipboardHistoryHelp,
      on: settings.paste.clipboardHistory,
      patch: (v: boolean) => ({ paste: { clipboardHistory: v } }),
    },
  ];
  return (
    <>
      <PageHeader title={t.pages.text} description={t.text.description} headingRef={headingRef} />
      {saveFailed ? <StatusBanner intent="error">{t.saveFailed}</StatusBanner> : null}
      {rows.map((r) => (
        <SettingRow key={r.label} label={r.label} {...(r.help === undefined ? {} : { description: r.help })}>
          {({ labelId }) => (
            <Switch aria-labelledby={labelId} checked={r.on} onChange={(_e, d) => void update(r.patch(d.checked))} />
          )}
        </SettingRow>
      ))}
      <WordList words={settings.text.words} save={(words) => void update({ text: { words } })} />
      <SettingRow label={p.method} description={p.methodHelp}>
        {({ labelId }) => (
          <Select
            aria-labelledby={labelId}
            value={settings.paste.method}
            onChange={(_e, d) => void update({ paste: { method: d.value as SettableMethod } })}
          >
            {PASTE_METHODS.map((m) => (
              <option key={m} value={m}>
                {p.methods[m]}
              </option>
            ))}
          </Select>
        )}
      </SettingRow>
      {settings.paste.method === 'type' ? <StatusBanner intent="warning">{p.typeWarning}</StatusBanner> : null}
      {showsDelay(settings.paste.method) ? (
        <SettingRow label={p.delay} description={p.delayHelp}>
          {({ labelId }) => (
            <>
              <Slider
                aria-labelledby={labelId}
                min={DELAY_MIN}
                max={DELAY_MAX}
                step={DELAY_STEP}
                value={settings.paste.restoreDelayMs}
                onChange={(_e, d) => void update({ paste: { restoreDelayMs: d.value } })}
              />
              <span>{p.delayValue.replace('{ms}', String(settings.paste.restoreDelayMs))}</span>
            </>
          )}
        </SettingRow>
      ) : null}
    </>
  );
}
