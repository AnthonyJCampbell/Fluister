// About page (SPEC §5.4): version and commit, licences, open log folder.
import { Button } from '@fluentui/react-components';
import { settings as t } from '@fluister/core/strings/settings';
import { useEffect, useState } from 'react';
import { PageHeader, SettingRow } from '../../ui';
import { bridge } from '../bridge';
import type { PageProps } from './types';

export function AboutPage({ headingRef }: PageProps) {
  const [info, setInfo] = useState<{ version: string; commit: string } | null>(null);
  useEffect(() => {
    void bridge.appInfo().then(setInfo);
  }, []);
  return (
    <>
      <PageHeader title={t.pages.about} description={t.about.description} headingRef={headingRef} />
      <SettingRow label={t.about.version}>{() => <span data-testid="version">{info?.version ?? ''}</span>}</SettingRow>
      <SettingRow label={t.about.commit}>{() => <span data-testid="commit">{info?.commit ?? ''}</span>}</SettingRow>
      <SettingRow label={t.about.licences} description={t.about.licencesHelp}>
        {() => null}
      </SettingRow>
      <SettingRow label={t.about.logFolder} description={t.about.logFolderHelp}>
        {() => <Button onClick={() => void bridge.openLogFolder()}>{t.about.openLogFolder}</Button>}
      </SettingRow>
    </>
  );
}
