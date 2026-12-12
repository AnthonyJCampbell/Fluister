// Microphone page (SPEC §5.4): device list, live level meter, silence filtering; states no microphone and permission
// denied (with a button to the Windows privacy settings). The meter runs in main while this page is open.
import { Button, makeStyles, Select, Switch, tokens as fluent } from '@fluentui/react-components';
import { messageText } from '@fluister/core/strings/messages';
import { settings as t } from '@fluister/core/strings/settings';
import { useCallback, useEffect, useState } from 'react';
import { PageHeader, SettingRow, StatusBanner } from '../../ui';
import { radius, spacing } from '../../ui/tokens';
import { bridge } from '../bridge';
import type { PageProps } from './types';

const FLOOR_DB = -60;

const useStyles = makeStyles({
  track: {
    width: '240px',
    height: `${spacing.m}px`,
    borderRadius: `${radius.control}px`,
    border: `1px solid ${fluent.colorNeutralStrokeAccessible}`,
    overflow: 'hidden',
    '@media (forced-colors: active)': { border: '1px solid CanvasText' },
  },
  fill: {
    height: '100%',
    backgroundColor: fluent.colorBrandBackground,
    '@media (forced-colors: active)': { backgroundColor: 'Highlight' },
  },
});

/** 0..1 from a peak in dBFS; -60 dBFS and below is empty. */
export function levelFraction(db: number): number {
  return Math.min(1, Math.max(0, (db - FLOOR_DB) / -FLOOR_DB));
}

export function MicrophonePage({ state, headingRef }: PageProps) {
  const s = useStyles();
  const { settings, update, saveFailed } = state;
  const [devices, setDevices] = useState<{ id: string; label: string }[] | null>(null);
  const [permission, setPermission] = useState<'granted' | 'denied' | 'unknown' | 'not_needed'>('unknown');
  const [db, setDb] = useState(-Infinity);

  const refresh = useCallback(() => {
    void bridge.devices().then(setDevices);
    void bridge.micPermission().then(setPermission);
  }, []);

  useEffect(() => {
    refresh();
    const off = bridge.onLevel(setDb);
    bridge.meterStart();
    return () => {
      off();
      bridge.meterStop();
      setDb(-Infinity);
    };
  }, [refresh]);

  if (settings === null) return null;
  const selected = settings.audio.deviceId ?? '';
  const known = devices?.some((d) => d.id === selected) ?? true;
  const value = Number.isFinite(db) ? Math.max(FLOOR_DB, Math.round(db)) : FLOOR_DB;

  return (
    <>
      <PageHeader
        title={t.pages.microphone}
        description={t.microphone.description}
        headingRef={headingRef}
        actions={<Button onClick={refresh}>{t.microphone.refresh}</Button>}
      />
      {saveFailed ? <StatusBanner intent="error">{t.saveFailed}</StatusBanner> : null}
      {permission === 'denied' ? (
        <StatusBanner intent="error">
          {t.microphone.denied}{' '}
          <Button appearance="transparent" onClick={() => void bridge.openExternal('privacyMicrophone')}>
            {t.microphone.openPrivacy}
          </Button>
        </StatusBanner>
      ) : null}
      {devices !== null && devices.length === 0 ? (
        <StatusBanner intent="warning">{messageText('mic_unavailable')}</StatusBanner>
      ) : null}
      <SettingRow label={t.microphone.device} description={t.microphone.deviceHelp}>
        {({ labelId }) => (
          <Select
            aria-labelledby={labelId}
            value={selected}
            onChange={(_e, d) => {
              const device = devices?.find((x) => x.id === d.value);
              void update({ audio: { deviceId: device?.id ?? null, deviceLabel: device?.label ?? null } });
            }}
          >
            <option value="">{t.microphone.deviceDefault}</option>
            {known ? null : <option value={selected}>{settings.audio.deviceLabel ?? selected}</option>}
            {(devices ?? []).map((d) => (
              <option key={d.id} value={d.id}>
                {d.label}
              </option>
            ))}
          </Select>
        )}
      </SettingRow>
      <SettingRow label={t.microphone.level} description={t.microphone.levelHelp}>
        {({ labelId }) => (
          <div
            className={s.track}
            role="meter"
            aria-labelledby={labelId}
            aria-valuemin={FLOOR_DB}
            aria-valuemax={0}
            aria-valuenow={value}
            aria-valuetext={t.microphone.levelValue.replace('{db}', String(value))}
          >
            <div className={s.fill} style={{ width: `${Math.round(levelFraction(db) * 100)}%` }} />
          </div>
        )}
      </SettingRow>
      <SettingRow label={t.microphone.vad} description={t.microphone.vadHelp}>
        {({ labelId }) => (
          <Switch
            aria-labelledby={labelId}
            checked={settings.audio.vad}
            onChange={(_e, d) => void update({ audio: { vad: d.checked } })}
          />
        )}
      </SettingRow>
    </>
  );
}
