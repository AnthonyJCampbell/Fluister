// Child process that keeps Parakeet warm (S1d's runner), so its memory is measured apart from the bench and
// a native crash cannot take the bench down. Messages: { id, samples: Int16Array } -> { id, text, ms } | { id, error }.
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const s1d = process.env.S1D_DIR;
const threads = Number(process.env.PARAKEET_THREADS || 4);
const { createParakeet } = await import(pathToFileURL(join(s1d, 'lib', 'parakeet.mjs')).href);
const parakeet = createParakeet({ threads });
process.send({ ready: true, loadMs: parakeet.loadMs });

process.on('message', ({ id, samples }) => {
  try {
    const float = Float32Array.from(samples, (s) => s / 32768);
    const r = parakeet.transcribe(float);
    process.send({ id, text: r.text, language: r.language, ms: r.ms,
      peakMb: Math.round(process.resourceUsage().maxRSS / 1024), rssMb: Math.round(process.memoryUsage().rss / 1048576) });
  } catch (err) {
    process.send({ id, error: String(err?.message ?? err) });
  }
});
