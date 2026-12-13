// Word error rate: (substitutions + deletions + insertions) / reference words, after normalising both texts
// the same way: lower case, digits and letters kept (diacritics too), everything else a word break.
// Numbers are not spelled out, so "two" vs "2" counts as an error; the fixture texts avoid digits.

export function words(text) {
  return text.normalize('NFC').toLowerCase()
    .replace(/(\p{L})['’](\p{L})/gu, '$1$2') // didn't -> didnt, so apostrophe styles do not matter
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

export function editDistance(a, b) {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i += 1) {
    const cur = [i];
    for (let j = 1; j <= b.length; j += 1) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length];
}

/** WER in percent (0 to 100+). An empty reference gives 0 for an empty hypothesis and 100 otherwise. */
export function wer(reference, hypothesis) {
  const ref = words(reference);
  const hyp = words(hypothesis);
  if (ref.length === 0) return hyp.length === 0 ? 0 : 100;
  return (100 * editDistance(ref, hyp)) / ref.length;
}
