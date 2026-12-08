// Word error rate: word-level edit distance divided by the number of reference words.
// Case and punctuation are ignored; accents are kept (één is not een).
export const words = (text) => text
  .normalize('NFC')
  .toLowerCase()
  .replace(/[’']/g, '')
  .replace(/[^\p{L}\p{N}]+/gu, ' ')
  .trim()
  .split(' ')
  .filter(Boolean);

export function wordErrors(reference, hypothesis) {
  const ref = words(reference);
  const hyp = words(hypothesis);
  let row = Array.from({ length: hyp.length + 1 }, (_, j) => j);
  for (let i = 1; i <= ref.length; i++) {
    const next = [i];
    for (let j = 1; j <= hyp.length; j++) {
      next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (ref[i - 1] === hyp[j - 1] ? 0 : 1));
    }
    row = next;
  }
  return { errors: row[hyp.length], words: ref.length };
}

export function wer(reference, hypothesis) {
  const { errors, words: n } = wordErrors(reference, hypothesis);
  return n === 0 ? (words(hypothesis).length ? 1 : 0) : Number((errors / n).toFixed(3));
}
