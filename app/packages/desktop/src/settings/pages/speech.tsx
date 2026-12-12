// Speech page (SPEC §5.4): language, auto fallback, quality, live segments, current model with a link to Models.
import { Button, Select, Switch } from '@fluentui/react-components';
import { settings as t } from '@fluister/core/strings/settings';
import { PageHeader, SettingRow, StatusBanner } from '../../ui';
import catalogJson from '../../../../../models/catalog.json';
import { enabledPages } from './registry';
import type { PageProps } from './types';

/** Quality (SPEC §5.4) means something only for a Whisper model: Parakeet has one setting. */
const WHISPER_IDS = new Set(catalogJson.filter((e) => e.engine === 'whisper').map((e) => e.id));

export function SpeechPage({ state, headingRef, goTo }: PageProps) {
  const { settings, update, saveFailed } = state;
  if (settings === null) return null;
  return (
    <>
      <PageHeader title={t.pages.speech} description={t.speech.description} headingRef={headingRef} />
      {saveFailed ? <StatusBanner intent="error">{t.saveFailed}</StatusBanner> : null}
      <SettingRow label={t.speech.language} description={t.speech.languageHelp}>
        {({ labelId }) => (
          <Select
            aria-labelledby={labelId}
            value={settings.speech.language}
            onChange={(_e, d) => void update({ speech: { language: d.value as 'en' | 'nl' | 'auto' } })}
          >
            <option value="en">{t.speech.languageEn}</option>
            <option value="nl">{t.speech.languageNl}</option>
            <option value="auto">{t.speech.languageAuto}</option>
          </Select>
        )}
      </SettingRow>
      <SettingRow label={t.speech.autoFallback} description={t.speech.autoFallbackHelp}>
        {({ labelId }) => (
          <Select
            aria-labelledby={labelId}
            value={settings.speech.autoFallback}
            onChange={(_e, d) => void update({ speech: { autoFallback: d.value as 'en' | 'nl' } })}
          >
            <option value="en">{t.speech.languageEn}</option>
            <option value="nl">{t.speech.languageNl}</option>
          </Select>
        )}
      </SettingRow>
      {WHISPER_IDS.has(settings.speech.model) ? (
        <SettingRow label={t.speech.quality} description={t.speech.qualityHelp}>
          {({ labelId }) => (
            <Select
              aria-labelledby={labelId}
              value={settings.speech.quality}
              onChange={(_e, d) => void update({ speech: { quality: d.value as 'fast' | 'accurate' } })}
            >
              <option value="fast">{t.speech.qualityFast}</option>
              <option value="accurate">{t.speech.qualityAccurate}</option>
            </Select>
          )}
        </SettingRow>
      ) : null}
      <SettingRow label={t.speech.liveSegments} description={t.speech.liveSegmentsHelp}>
        {({ labelId }) => (
          <Switch
            aria-labelledby={labelId}
            checked={settings.speech.liveSegments}
            onChange={(_e, d) => void update({ speech: { liveSegments: d.checked } })}
          />
        )}
      </SettingRow>
      <SettingRow label={t.speech.model} description={settings.speech.model}>
        {() =>
          enabledPages().some((p) => p.id === 'models') ? (
            <Button appearance="transparent" onClick={() => goTo('models')}>
              {t.speech.models}
            </Button>
          ) : null
        }
      </SettingRow>
    </>
  );
}
