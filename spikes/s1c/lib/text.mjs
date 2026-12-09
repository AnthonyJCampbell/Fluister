// Word error rate and the small statistics the bench needs.

export function words(text) {
  return text
    .normalize('NFC')
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/[^\p{L}\p{N}']+/gu, ' ')
    .split(' ')
    .filter(Boolean);
}

/** Word edits (substitute, insert, delete) needed to turn the reference into the hypothesis. */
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

/** Pooled WER in percent over several clips: total errors over total reference words. */
export function pooledWer(results) {
  const errors = results.reduce((n, r) => n + r.errors, 0);
  const total = results.reduce((n, r) => n + r.words, 0);
  return total === 0 ? null : Math.round((errors / total) * 1000) / 10;
}

export function median(values) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}
