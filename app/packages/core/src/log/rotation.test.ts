import { describe, expect, it } from 'vitest';
import { MemoryFileStore } from '../contracts/fakes';
import { RotatingLogWriter } from './rotation';

const text = async (fs: MemoryFileStore, p: string) => {
  const d = await fs.read(p);
  return d === null ? null : new TextDecoder().decode(d);
};

describe('rotation', () => {
  it('appends lines to fluister.log', async () => {
    const fs = new MemoryFileStore();
    const w = new RotatingLogWriter(fs, 100);
    w.write('a');
    w.write('b');
    await w.flush();
    expect(await text(fs, 'fluister.log')).toBe('a\nb\n');
  });

  it('rotates when the next line would pass the limit, and keeps three files', async () => {
    const fs = new MemoryFileStore();
    const w = new RotatingLogWriter(fs, 10);
    for (const l of ['aaaa', 'bbbb', 'cccc', 'dddd', 'eeee']) w.write(l); // 5 bytes each, two per file
    await w.flush();
    expect(await text(fs, 'fluister.log')).toBe('eeee\n');
    expect(await text(fs, 'fluister.1.log')).toBe('cccc\ndddd\n');
    expect(await text(fs, 'fluister.2.log')).toBe('aaaa\nbbbb\n');
    w.write('ffff');
    w.write('gggg');
    await w.flush();
    expect(await text(fs, 'fluister.2.log')).toBe('cccc\ndddd\n');
    expect(await fs.read('fluister.3.log')).toBeNull();
  });

  it('continues from the size of an existing file', async () => {
    const fs = new MemoryFileStore();
    await fs.append('fluister.log', new TextEncoder().encode('xxxxxxxx\n'));
    const w = new RotatingLogWriter(fs, 10);
    w.write('yy');
    await w.flush();
    expect(await text(fs, 'fluister.1.log')).toBe('xxxxxxxx\n');
    expect(await text(fs, 'fluister.log')).toBe('yy\n');
  });

  it('never throws when the disk fails, and counts dropped lines', async () => {
    const fs = new MemoryFileStore();
    fs.failWrites = true;
    const w = new RotatingLogWriter(fs, 100);
    w.write('a');
    await expect(w.flush()).resolves.toBeUndefined();
    expect(w.dropped).toBe(1);
  });

  it('a failed rotation destroys nothing and drops no line', async () => {
    const fs = new MemoryFileStore();
    await fs.append('fluister.1.log', new TextEncoder().encode('one\n'));
    await fs.append('fluister.2.log', new TextEncoder().encode('two\n'));
    await fs.append('fluister.log', new TextEncoder().encode('xxxxxxxx\n'));
    const rename = fs.rename.bind(fs);
    let attempts = 0;
    fs.rename = async (from: string, to: string) => {
      if (from === 'fluister.log') {
        attempts += 1;
        throw new Error('locked');
      }
      return rename(from, to);
    };
    const w = new RotatingLogWriter(fs, 10);
    for (const l of ['a', 'b', 'c']) w.write(l);
    await w.flush();
    expect(await text(fs, 'fluister.log')).toBe('xxxxxxxx\na\nb\nc\n');
    expect(await text(fs, 'fluister.1.log')).toBe('one\n');
    expect(await text(fs, 'fluister.2.log')).toBe('two\n');
    expect(attempts).toBe(1);
    expect(w.dropped).toBe(0);
  });
});
