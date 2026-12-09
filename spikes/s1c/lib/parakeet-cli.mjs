// parakeet-cli writes one text line per file to stdout and, after each file, timings summed over all files
// so far to stderr. One file's time is the difference with the previous block.

const PARTS = ['mel', 'sample', 'encode', 'decode', 'predict'];

export function parseParakeetCli(stdout, stderr) {
  const totals = [];
  let loadMs = null;
  let current = {};
  for (const line of stderr.split(/\r?\n/)) {
    const load = line.match(/print_timings:\s+load time =\s+([\d.]+) ms/);
    if (load) loadMs = Math.round(Number(load[1]));
    const part = line.match(/print_timings:\s+(\w+) time =\s+([\d.]+) ms/);
    if (!part) continue;
    if (PARTS.includes(part[1])) current[part[1]] = Number(part[2]);
    if (part[1] === 'total') {
      totals.push(PARTS.reduce((sum, p) => sum + (current[p] ?? 0), 0));
      current = {};
    }
  }
  const texts = stdout.split(/\r?\n/);
  const files = totals.map((total, i) => ({ ms: Math.round(total - (totals[i - 1] ?? 0)), text: (texts[i] ?? '').trim() }));
  return { loadMs, files };
}
