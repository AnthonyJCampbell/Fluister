import { describe, expect, it } from 'vitest';
import { typeEvents } from './type-text';

describe('typeEvents', () => {
  it('sends each UTF-16 unit as unicode down+up, surrogate pairs as two units', () => {
    const ev = typeEvents('a😀');
    expect(ev).toHaveLength(6);
    expect(ev[0]).toEqual({ vk: 0, scan: 0x61, unicode: true, up: false });
    expect(ev[1]).toMatchObject({ scan: 0x61, up: true });
    expect(ev[2]?.scan).toBe(0xd83d);
    expect(ev[4]?.scan).toBe(0xde00);
  });
  it('sends every kind of line break as one Enter', () => {
    for (const nl of ['\n', '\r', '\r\n']) {
      const ev = typeEvents(`a${nl}b`);
      expect(ev).toHaveLength(6);
      expect(ev[2]).toEqual({ vk: 0x0d, scan: 0, unicode: false, up: false });
      expect(ev[3]).toMatchObject({ vk: 0x0d, up: true });
    }
  });
});
