// Models (S20) and History (S22) pages: stubs until those slices replace them and set `enabled: true`.
import { settings as t } from '@fluister/core/strings/settings';
import { PageHeader, StatusBanner } from '../../ui';
import type { PageProps } from './types';

export function ModelsStub({ headingRef }: PageProps) {
  return (
    <>
      <PageHeader title={t.pages.models} headingRef={headingRef} />
      <StatusBanner intent="info">{t.stub.models}</StatusBanner>
    </>
  );
}

export function HistoryStub({ headingRef }: PageProps) {
  return (
    <>
      <PageHeader title={t.pages.history} headingRef={headingRef} />
      <StatusBanner intent="info">{t.stub.history}</StatusBanner>
    </>
  );
}
