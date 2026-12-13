// History page (SPEC §5.4): search, list, copy, delete one, Clear all (with confirmation). States: empty, no results,
// turned off, unavailable. Search filters in the renderer; main only lists.
import { Button, Input, makeStyles, tokens as fluent } from '@fluentui/react-components';
import { history as t } from '@fluister/core/strings/history';
import { messageText } from '@fluister/core/strings/messages';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ConfirmDialog, PageHeader, StatusBanner } from '../../../ui';
import { radius, spacing } from '../../../ui/tokens';
import { comboKeys } from '../../capture';
import type { PageProps } from '../types';
import { historyBridge, type HistoryList } from './bridge';
import { emptyText, entryMeta, rowActionName, searchEntries } from './model';

const useStyles = makeStyles({
  list: { listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: `${spacing.s}px` },
  row: {
    display: 'flex',
    flexDirection: 'column',
    gap: `${spacing.xs}px`,
    padding: `${spacing.m}px`,
    border: `1px solid ${fluent.colorNeutralStroke2}`,
    borderRadius: `${radius.control}px`,
    '@media (forced-colors: active)': { border: '1px solid CanvasText' },
  },
  text: { margin: 0, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', color: fluent.colorNeutralForeground1 },
  meta: { color: fluent.colorNeutralForeground2 },
  actions: { display: 'flex', gap: `${spacing.s}px` },
});

type Problem = 'copyFailed' | 'notFound' | 'deleteFailed' | 'clearFailed' | null;

export function HistoryPage({ state, headingRef }: PageProps) {
  const s = useStyles();
  const [data, setData] = useState<HistoryList | null>(null);
  const [query, setQuery] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [problem, setProblem] = useState<Problem>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const refresh = useCallback(() => void historyBridge.list().then(setData), []);
  useEffect(() => {
    refresh();
    return historyBridge.onChanged(refresh);
  }, [refresh]);

  const shown = useMemo(() => searchEntries(data?.entries ?? [], query), [data, query]);

  const shortcut = state.settings === null ? '' : comboKeys(state.settings.shortcut.combo).join('+');
  const now = Date.now();
  const total = data?.entries.length ?? 0;

  async function copy(id: string) {
    const r = await historyBridge.copy(id);
    setProblem(r.ok ? null : r.error === 'not_found' ? 'notFound' : 'copyFailed');
    setCopiedId(r.ok ? id : null);
    if (!r.ok) refresh();
  }
  async function remove(id: string) {
    const r = await historyBridge.delete(id);
    setProblem(r.ok ? null : 'deleteFailed');
    setCopiedId(null);
    refresh();
  }
  async function clearAll() {
    setConfirming(false);
    const r = await historyBridge.clear();
    setProblem(r.ok ? null : 'clearFailed');
    setCopiedId(null);
    refresh();
  }

  const usable = data !== null && data.available && data.enabled;
  return (
    <>
      <PageHeader
        title={t.pageTitle}
        description={t.description}
        headingRef={headingRef}
        actions={
          <Button disabled={data === null || !data.enabled || total === 0} onClick={() => setConfirming(true)}>
            {t.clearAll}
          </Button>
        }
      />
      {data === null ? null : (
        <>
          {!data.available ? <StatusBanner intent="warning">{messageText('history_unavailable')}</StatusBanner> : null}
          {data.available && !data.enabled ? <StatusBanner intent="info">{t.off}</StatusBanner> : null}
          {problem !== null ? <StatusBanner intent="error">{t[problem]}</StatusBanner> : null}
          {copiedId !== null ? <StatusBanner intent="success">{t.copied}</StatusBanner> : null}
          {total > 0 ? (
            <Input
              type="search"
              aria-label={t.searchLabel}
              placeholder={t.searchHint}
              value={query}
              onChange={(_e, d) => setQuery(d.value)}
            />
          ) : null}
          {total === 0 && usable ? <StatusBanner intent="info">{emptyText(shortcut)}</StatusBanner> : null}
          {total > 0 && shown.length === 0 ? <StatusBanner intent="info">{t.noResults}</StatusBanner> : null}
          {shown.length > 0 ? (
            <ul className={s.list} aria-label={t.listLabel}>
              {shown.map((e) => (
                <li key={e.id} className={s.row}>
                  <p className={s.text}>{e.text}</p>
                  <span className={s.meta}>{entryMeta(e, now)}</span>
                  <div className={s.actions}>
                    <Button aria-label={rowActionName(t.copy, e.text)} onClick={() => void copy(e.id)}>
                      {t.copy}
                    </Button>
                    <Button aria-label={rowActionName(t.delete, e.text)} onClick={() => void remove(e.id)}>
                      {t.delete}
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          ) : null}
          <ConfirmDialog
            open={confirming}
            title={t.confirmTitle}
            body={t.confirmBody}
            confirmLabel={t.confirmClear}
            cancelLabel={t.cancel}
            onConfirm={() => void clearAll()}
            onCancel={() => setConfirming(false)}
          />
        </>
      )}
    </>
  );
}
