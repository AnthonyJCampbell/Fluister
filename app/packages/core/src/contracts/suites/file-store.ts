// Contract suite: FileStore (SPEC §3.3). `create` returns an empty store over a fresh root.
import type { FileStore } from '../ports';
import { bytes, check, checkEqual, type SuiteApi, text } from './harness';

export function fileStoreSuite(t: SuiteApi, create: () => Promise<FileStore> | FileStore): void {
  t.describe('FileStore contract', () => {
    t.it('reads null and size null for a missing file', async () => {
      const fs = await create();
      checkEqual(await fs.read('missing.json'), null, 'read(missing)');
      checkEqual(await fs.size('missing.json'), null, 'size(missing)');
    });

    t.it('writeAtomic then read returns the same bytes, also in sub-folders', async () => {
      const fs = await create();
      await fs.writeAtomic('a.json', bytes('{"a":1}'));
      await fs.writeAtomic('dir/sub/b.bin', new Uint8Array([0, 1, 2, 255]));
      checkEqual(text(await fs.read('a.json')), '{"a":1}', 'read(a.json)');
      checkEqual(await fs.read('dir/sub/b.bin'), new Uint8Array([0, 1, 2, 255]), 'read(dir/sub/b.bin)');
      checkEqual(await fs.size('dir/sub/b.bin'), 4, 'size(dir/sub/b.bin)');
    });

    t.it('writeAtomic replaces the whole file', async () => {
      const fs = await create();
      await fs.writeAtomic('a.txt', bytes('long content'));
      await fs.writeAtomic('a.txt', bytes('short'));
      checkEqual(text(await fs.read('a.txt')), 'short', 'read after second write');
    });

    t.it('append creates the file and then adds to its end', async () => {
      const fs = await create();
      await fs.append('log/x.log', bytes('one\n'));
      await fs.append('log/x.log', bytes('two\n'));
      checkEqual(text(await fs.read('log/x.log')), 'one\ntwo\n', 'appended content');
      checkEqual(await fs.size('log/x.log'), 8, 'size after appends');
    });

    t.it('list gives the direct children of a folder, and [] for a missing one', async () => {
      const fs = await create();
      await fs.writeAtomic('d/one.txt', bytes('1'));
      await fs.writeAtomic('d/two.txt', bytes('2'));
      await fs.writeAtomic('d/inner/three.txt', bytes('3'));
      checkEqual((await fs.list('d')).sort(), ['inner', 'one.txt', 'two.txt'], 'list(d)');
      checkEqual(await fs.list('nothing-here'), [], 'list(missing)');
    });

    t.it('rename moves a file and replaces the target', async () => {
      const fs = await create();
      await fs.writeAtomic('m.part', bytes('new'));
      await fs.writeAtomic('m.bin', bytes('old'));
      await fs.rename('m.part', 'm.bin');
      checkEqual(await fs.read('m.part'), null, 'source gone');
      checkEqual(text(await fs.read('m.bin')), 'new', 'target replaced');
    });

    t.it('remove deletes a file; removing a missing file is fine', async () => {
      const fs = await create();
      await fs.writeAtomic('r.txt', bytes('x'));
      await fs.remove('r.txt');
      await fs.remove('r.txt');
      checkEqual(await fs.read('r.txt'), null, 'read after remove');
    });

    t.it('removeDir deletes a folder with everything in it; a missing folder is fine', async () => {
      const fs = await create();
      await fs.writeAtomic('audio/d1/a.wav', bytes('x'));
      await fs.writeAtomic('audio/d1/sub/b.wav', bytes('y'));
      await fs.writeAtomic('keep.txt', bytes('k'));
      await fs.removeDir('audio/d1');
      await fs.removeDir('audio/never');
      checkEqual(await fs.read('audio/d1/a.wav'), null, 'file in removed folder');
      checkEqual(await fs.list('audio/d1'), [], 'list(removed folder)');
      checkEqual(text(await fs.read('keep.txt')), 'k', 'other files kept');
    });

    t.it('freeSpace is a non-negative number or null', async () => {
      const fs = await create();
      const free = await fs.freeSpace();
      check(free === null || (Number.isFinite(free) && free >= 0), `freeSpace() returned ${String(free)}`);
    });

    t.it('keeps non-ASCII file names', async () => {
      const fs = await create();
      await fs.writeAtomic('Zoë ünï/naïve.txt', bytes('é'));
      checkEqual(text(await fs.read('Zoë ünï/naïve.txt')), 'é', 'non-ASCII path');
      checkEqual(await fs.list('Zoë ünï'), ['naïve.txt'], 'list(non-ASCII folder)');
    });
  });
}
