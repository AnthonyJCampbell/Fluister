// The personal word list on the Text page (SPEC §4.6b, §5.4, D39): one box to add a word. Only a word that comes out as
// a different word needs more, and that is asked per word.
import { Button, Field, Input, makeStyles, tokens as fluent } from '@fluentui/react-components';
import type { WordEntry } from '@fluister/core/contracts/settings';
import { settings as strings } from '@fluister/core/strings/settings';
import { fixesItself } from '@fluister/core/text/words/index';
import { type FormEvent, useId, useRef, useState } from 'react';
import { fontSize, radius, spacing } from '../../../ui';
import { addHeard, addWord, removeWord, rows, WORD_MAX } from './word-entries';

const t = strings.text.words;
const fill = (text: string, write: string): string => text.replace('{write}', () => write);

const useStyles = makeStyles({
  card: {
    display: 'flex',
    flexDirection: 'column',
    gap: `${spacing.m}px`,
    paddingBlock: `${spacing.m}px`,
    paddingInline: `${spacing.l}px`,
    backgroundColor: fluent.colorNeutralBackground1,
    border: `1px solid ${fluent.colorNeutralStroke2}`,
    borderRadius: `${radius.card}px`,
  },
  title: { margin: 0, fontSize: `${fontSize.body}px`, fontWeight: fluent.fontWeightSemibold },
  small: { margin: 0, fontSize: `${fontSize.caption}px`, color: fluent.colorNeutralForeground2 },
  form: { display: 'flex', flexWrap: 'wrap', alignItems: 'end', gap: `${spacing.s}px` },
  field: { flex: '1 1 200px' },
  list: { margin: 0, padding: 0, listStyleType: 'none' },
  item: { borderTop: `1px solid ${fluent.colorNeutralStroke2}`, paddingBlock: `${spacing.s}px` },
  line: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: `${spacing.s}px` },
  word: { flex: '1 1 160px', minWidth: 0, overflowWrap: 'anywhere' },
});

interface OneBoxProps {
  label: string;
  button: string;
  /** The new list for this text, or null when there is nothing to save. */
  next(text: string): WordEntry[] | null;
  save(words: WordEntry[]): void;
  autoFocus?: boolean;
  inputRef?: React.Ref<HTMLInputElement>;
}

function OneBox({ label, button, next, save, autoFocus = false, inputRef }: OneBoxProps) {
  const s = useStyles();
  const [text, setText] = useState('');
  const words = next(text);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (words === null) return;
    setText('');
    save(words);
  };
  return (
    <form className={s.form} onSubmit={submit}>
      <Field label={label} className={s.field}>
        <Input
          ref={inputRef}
          autoFocus={autoFocus}
          value={text}
          maxLength={WORD_MAX}
          onChange={(_e, d) => setText(d.value)}
        />
      </Field>
      <Button type="submit" disabledFocusable={words === null}>
        {button}
      </Button>
    </form>
  );
}

export function WordList({ words, save }: { words: readonly WordEntry[]; save(words: WordEntry[]): void }) {
  const s = useStyles();
  const titleId = useId();
  /** The word whose wrong spelling is being asked for. */
  const [open, setOpen] = useState<string | null>(null);
  const first = useRef<HTMLInputElement>(null);
  const back = () => {
    setOpen(null);
    first.current?.focus();
  };
  return (
    <section aria-labelledby={titleId} className={s.card}>
      <div>
        <h2 id={titleId} className={s.title}>
          {t.title}
        </h2>
        <p className={s.small}>{t.help}</p>
      </div>
      <OneBox inputRef={first} label={t.word} button={t.add} next={(text) => addWord(words, text)} save={save} />
      {words.length === 0 ? null : (
        <ul className={s.list} aria-labelledby={titleId}>
          {rows(words).map((row) => (
            <li key={row.write} className={s.item}>
              <div className={s.line}>
                <div className={s.word}>
                  <div>{row.write}</div>
                  {row.heard.length > 0 ? (
                    <p className={s.small}>{t.alsoFixes.replace('{heard}', () => row.heard.join(', '))}</p>
                  ) : fixesItself(row.write) ? null : (
                    <p className={s.small}>{t.needsHeard}</p>
                  )}
                </div>
                <Button
                  appearance="subtle"
                  aria-expanded={open === row.write}
                  aria-label={fill(t.wrongLabel, row.write)}
                  onClick={() => setOpen(open === row.write ? null : row.write)}
                >
                  {t.wrong}
                </Button>
                <Button
                  appearance="subtle"
                  aria-label={fill(t.removeLabel, row.write)}
                  onClick={() => {
                    save(removeWord(words, row.write));
                    back();
                  }}
                >
                  {t.remove}
                </Button>
              </div>
              {open === row.write ? (
                <OneBox
                  autoFocus
                  label={fill(t.heard, row.write)}
                  button={t.save}
                  next={(text) => addHeard(words, row.write, text)}
                  save={(next) => {
                    save(next);
                    back();
                  }}
                />
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
