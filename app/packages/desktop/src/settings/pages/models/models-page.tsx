// Models page (SPEC §4.9, §5.4): the catalogue with size and labels, and Download / Cancel / Delete / Use. States:
// not downloaded, downloading (% + MB + Cancel), verifying, ready, active, failed + Retry, disk full.
import { Badge, Button, makeStyles, ProgressBar, Switch } from '@fluentui/react-components';
import { messages } from '@fluister/core/strings/messages';
import { models as t } from '@fluister/core/strings/models';
import { settings as st } from '@fluister/core/strings/settings';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ModelView } from '../../../shared/ipc/models';
import { ConfirmDialog, PageHeader, SettingRow, StatusBanner } from '../../../ui';
import { spacing } from '../../../ui/tokens';
import type { PageProps } from '../types';
import { modelsBridge as bridge, type DownloadError, type Progress } from './bridge';
import { downloadErrorText, fill, formatBytes, speedText } from './format';

const useStyles = makeStyles({
  list: {
    display: 'flex',
    flexDirection: 'column',
    gap: `${spacing.s}px`,
    listStyleType: 'none',
    margin: 0,
    padding: 0,
  },
  progress: { display: 'flex', flexDirection: 'column', gap: `${spacing.xs}px`, minWidth: '200px' },
  controls: { display: 'flex', gap: `${spacing.s}px`, alignItems: 'center', flexWrap: 'wrap' },
  badges: { display: 'flex', gap: `${spacing.xs}px`, flexWrap: 'wrap' },
  banners: { display: 'flex', flexDirection: 'column', gap: `${spacing.s}px`, marginBottom: `${spacing.m}px` },
});

type Failure = { kind: 'download'; error: DownloadError } | { kind: 'use' } | { kind: 'delete' };

export function ModelsPage({ headingRef }: PageProps) {
  const s = useStyles();
  const [list, setList] = useState<ModelView[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [progress, setProgress] = useState<Record<string, Progress>>({});
  const [failures, setFailures] = useState<Record<string, Failure>>({});
  const [showAll, setShowAll] = useState(false);
  const [confirming, setConfirming] = useState<ModelView | null>(null);
  const [status, setStatus] = useState<{ text: string; intent: 'success' | 'info' } | null>(null);
  const live = useRef(true);

  const refresh = useCallback(async () => {
    try {
      const next = await bridge.list();
      if (live.current) {
        setList(next);
        setLoadFailed(false);
      }
    } catch {
      if (live.current) setLoadFailed(true);
    }
  }, []);

  useEffect(() => {
    live.current = true;
    void refresh();
    const offProgress = bridge.onProgress((p) => setProgress((prev) => ({ ...prev, [p.id]: p })));
    const offChanged = bridge.onChanged(() => void refresh());
    return () => {
      live.current = false;
      offProgress();
      offChanged();
    };
  }, [refresh]);

  const fail = (id: string, f: Failure) => setFailures((prev) => ({ ...prev, [id]: f }));
  const clear = (id: string) =>
    setFailures((prev) => {
      const { [id]: _gone, ...rest } = prev;
      return rest;
    });

  const download = async (m: ModelView) => {
    clear(m.id);
    setProgress((prev) => ({ ...prev, [m.id]: { id: m.id, phase: 'downloading', fraction: 0 } }));
    const res = await bridge.download(m.id);
    // Refresh first, so the row never shows "Download" between the end of the progress and the new list.
    if (res.ok) await refresh();
    setProgress((prev) => {
      const { [m.id]: _done, ...rest } = prev;
      return rest;
    });
    if (res.ok) setStatus({ text: fill(t.status.downloaded, { name: m.name }), intent: 'success' });
    else if (res.error !== 'cancelled') fail(m.id, { kind: 'download', error: res.error });
    else setStatus({ text: t.failed.cancelled, intent: 'info' });
  };

  const use = async (m: ModelView) => {
    clear(m.id);
    const res = await bridge.use(m.id);
    if (res.ok) setStatus({ text: fill(t.status.nowUsing, { name: m.name }), intent: 'success' });
    else fail(m.id, { kind: 'use' });
  };

  const remove = async (m: ModelView) => {
    setConfirming(null);
    clear(m.id);
    const res = await bridge.remove(m.id);
    if (res.ok) setStatus({ text: fill(t.status.deleted, { name: m.name }), intent: 'success' });
    else fail(m.id, { kind: 'delete' });
  };

  const hasLarge = list?.some((m) => m.large) ?? false;
  const shown = (list ?? []).filter((m) => showAll || !m.large || m.installed || m.id in progress);

  return (
    <>
      <PageHeader title={st.pages.models} description={t.description} headingRef={headingRef} />
      <div className={s.banners}>
        {loadFailed ? <StatusBanner intent="error">{t.loadFailed}</StatusBanner> : null}
        {status !== null ? <StatusBanner intent={status.intent}>{status.text}</StatusBanner> : null}
      </div>
      <ul className={s.list} aria-label={t.listLabel}>
        {shown.map((m) => {
          const p = progress[m.id];
          const failure = failures[m.id];
          const state = m.active ? t.labels.active : m.installed ? t.labels.ready : t.labels.notDownloaded;
          const detail = [
            t.engines[m.engine === 'whisper' ? 'whisper' : 'parakeet'],
            formatBytes(m.sizeBytes),
            state,
            speedText(m.rtf),
          ].join(' · ');
          return (
            <li key={m.id}>
              <SettingRow label={m.name} description={detail}>
                {() => (
                  <div className={s.controls}>
                    <span className={s.badges}>
                      {m.recommended ? <Badge appearance="filled">{t.labels.recommended}</Badge> : null}
                      {m.slow ? (
                        <Badge appearance="outline" color="warning">
                          {t.labels.slow}
                        </Badge>
                      ) : null}
                      {m.builtIn ? <Badge appearance="outline">{t.labels.builtIn}</Badge> : null}
                    </span>
                    {m.unavailable ? null : p !== undefined ? (
                      <>
                        <div className={s.progress} role="status">
                          {p.phase === 'verifying' ? (
                            <span>{t.verifying}</span>
                          ) : (
                            <span>
                              {fill(t.downloading, {
                                percent: Math.round(p.fraction * 100),
                                done: formatBytes(p.fraction * m.sizeBytes),
                                total: formatBytes(m.sizeBytes),
                              })}
                            </span>
                          )}
                          <ProgressBar value={p.fraction} aria-label={m.name} />
                        </div>
                        {p.phase === 'downloading' ? (
                          <Button onClick={() => void bridge.cancel(m.id)} aria-label={`${t.actions.cancel} ${m.name}`}>
                            {t.actions.cancel}
                          </Button>
                        ) : null}
                      </>
                    ) : !m.installed ? (
                      <Button
                        appearance="primary"
                        onClick={() => void download(m)}
                        aria-label={`${failure?.kind === 'download' ? t.actions.retry : t.actions.download} ${m.name}`}
                      >
                        {failure?.kind === 'download' ? t.actions.retry : t.actions.download}
                      </Button>
                    ) : (
                      <>
                        {!m.active ? (
                          <Button
                            appearance="primary"
                            onClick={() => void use(m)}
                            aria-label={`${t.actions.use} ${m.name}`}
                          >
                            {t.actions.use}
                          </Button>
                        ) : null}
                        {!m.builtIn && !m.active ? (
                          <Button onClick={() => setConfirming(m)} aria-label={`${t.actions.delete} ${m.name}`}>
                            {t.actions.delete}
                          </Button>
                        ) : null}
                      </>
                    )}
                  </div>
                )}
              </SettingRow>
              {m.unavailable ? <StatusBanner intent="warning">{messages.whisper_path_unsupported}</StatusBanner> : null}
              {failure !== undefined ? (
                <StatusBanner intent="error">
                  {failure.kind === 'download'
                    ? downloadErrorText(failure.error)
                    : failure.kind === 'use'
                      ? t.failed.use
                      : t.failed.delete}
                </StatusBanner>
              ) : null}
            </li>
          );
        })}
      </ul>
      {hasLarge ? <Switch checked={showAll} onChange={(_e, d) => setShowAll(d.checked)} label={t.showAll} /> : null}
      <ConfirmDialog
        open={confirming !== null}
        title={t.confirmDelete.title}
        body={fill(t.confirmDelete.body, { name: confirming?.name ?? '' })}
        confirmLabel={t.confirmDelete.confirm}
        cancelLabel={t.confirmDelete.cancel}
        onConfirm={() => confirming !== null && void remove(confirming)}
        onCancel={() => setConfirming(null)}
      />
    </>
  );
}
