import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseParakeetCli } from '../lib/parakeet-cli.mjs';

const timings = (encode, decode) =>
  [
    'parakeet_print_timings:     load time =  2000.40 ms',
    'parakeet_print_timings:      mel time =    10.00 ms',
    'parakeet_print_timings:   sample time =     1.00 ms /    38 runs (     0.01 ms per run)',
    `parakeet_print_timings:   encode time =  ${encode}.00 ms /     1 runs (  4000.00 ms per run)`,
    `parakeet_print_timings:   decode time =    ${decode}.00 ms /    46 runs (     1.29 ms per run)`,
    'parakeet_print_timings:  predict time =   100.00 ms /    39 runs (     4.74 ms per run)',
    'parakeet_print_timings:    - compute   =    99.00 ms /    39 runs (     4.62 ms per run)',
    'parakeet_print_timings:    total time =  9999.00 ms',
  ].join('\r\n');

test('timings are cumulative, so each file gets the difference', () => {
  const stderr = [timings(4000, 50), timings(7000, 80)].join('\r\n');
  const { loadMs, files } = parseParakeetCli('first text.\r\nsecond text.\r\n', stderr);
  assert.equal(loadMs, 2000);
  assert.deepEqual(files, [
    { ms: 4161, text: 'first text.' },
    { ms: 3030, text: 'second text.' },
  ]);
});

test('no timings means no files', () => {
  assert.deepEqual(parseParakeetCli('', 'error: failed').files, []);
});
