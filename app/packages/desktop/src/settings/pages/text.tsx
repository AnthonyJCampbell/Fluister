// Text page (SPEC §5.4): formatting, spoken commands, spoken punctuation, trailing space, clipboard history.
// Paste method and delay arrive with S23.
import { Switch } from '@fluentui/react-components';
import { settings as t } from '@fluister/core/strings/settings';
import { PageHeader, SettingRow, StatusBanner } from '../../ui';
import type { PageProps } from './types';

export function TextPage({ state, headingRef }: PageProps) {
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
    </>
  );
}
