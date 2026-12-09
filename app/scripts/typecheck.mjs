// npm run typecheck: core sources without Node types, then everything else (tsconfig.core.json, tsconfig.node.json).
import { runBin } from './lib/run.mjs';

for (const project of ['tsconfig.core.json', 'tsconfig.node.json']) {
  console.log(`tsc -p ${project}`);
  const code = runBin('typescript', ['-p', project, '--pretty'], { name: 'tsc' });
  if (code !== 0) process.exit(code);
}
