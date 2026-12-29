// The personal word list on the Text page (SPEC §4.6b, §5.4, D39).
import { Button, Field, Input, makeStyles, tokens } from '@fluentui/react-components';
import type { WordEntry } from '@fluister/core/contracts/settings';
import { settings as strings } from '@fluister/core/strings/settings';
import { useId, useRef, useState } from 'react';
import { addWord, WORD_MAX } from './word-entries';

const t = strings.text.words;

const useStyles = makeStyles({
  section: {
    display: 'flex',
    flexDirection: 'column',
    gap: tokens.spacingVerticalM,
    paddingBlock: tokens.spacingVerticalM,
  },
  title: { margin: 0, fontSize: tokens.fontSizeBase300, fontWeight: tokens.fontWeightSemibold },
  help: { margin: 0, color: tokens.colorNeutralForeground2 },
  form: { display: 'flex', flexWrap: 'wrap', alignItems: 'end', gap: tokens.spacingHorizontalM },
  list: { margin: 0, padding: 0, listStyleType: 'none' },
  item: { display: 'flex', alignItems: 'center', gap: tokens.spacingHorizontalM },
  words: { flexGrow: 1, overflowWrap: 'anywhere' },
});

export function WordList({ words, save }: { words: readonly WordEntry[]; save(words: WordEntry[]): void }) {
  const s = useStyles();
  const titleId = useId();
  const [heard, setHeard] = useState('');
  const [write, setWrite] = useState('');
  const first = useRef<HTMLInputElement>(null);
  const next = addWord(words, heard, write);
  return (
    <section aria-labelledby={titleId} className={s.section}>
      <h2 id={titleId} className={s.title}>
        {t.title}
      </h2>
      <p className={s.help}>{t.help}</p>
      <form
        className={s.form}
        onSubmit={(e) => {
          e.preventDefault();
          if (next === null) return;
          save(next);
          setHeard('');
          setWrite('');
          first.current?.focus();
        }}
      >
        <Field label={t.heard}>
          <Input ref={first} value={heard} maxLength={WORD_MAX} onChange={(_e, d) => setHeard(d.value)} />
        </Field>
        <Field label={t.write}>
          <Input value={write} maxLength={WORD_MAX} onChange={(_e, d) => setWrite(d.value)} />
        </Field>
        <Button type="submit" disabledFocusable={next === null}>
          {t.add}
        </Button>
      </form>
      {words.length === 0 ? null : (
        <ul className={s.list} aria-labelledby={titleId}>
          {words.map((w, i) => (
            <li key={`${w.heard}=${w.write}`} className={s.item}>
              <span className={s.words}>
                {w.heard === '' ? w.write : t.entry.replace('{heard}', () => w.heard).replace('{write}', () => w.write)}
              </span>
              <Button
                appearance="subtle"
                aria-label={t.removeLabel.replace('{write}', () => w.write)}
                onClick={() => {
                  save(words.filter((_w, k) => k !== i));
                  first.current?.focus();
                }}
              >
                {t.remove}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
