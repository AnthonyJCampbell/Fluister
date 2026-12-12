import { describe, expect, it } from 'vitest';
import { placeOverlay, sizeFor } from './layout';

const area = { x: -1280, y: 40, width: 1280, height: 680 };
const size = { width: 260, height: 52 };

describe('overlay layout (SPEC §5.2)', () => {
  it('sizes: status 260×52, errors 360 wide, taller with a notice', () => {
    expect(sizeFor({ kind: 'recording', elapsedMs: 0, language: 'en' })).toEqual(size);
    expect(sizeFor({ kind: 'writing', percent: 10 })).toEqual(size);
    expect(sizeFor({ kind: 'message', code: 'done' })).toEqual(size);
    expect(sizeFor({ kind: 'message', code: 'no_speech' }).width).toBe(360);
    expect(sizeFor({ kind: 'recording', elapsedMs: 0, language: 'en', notice: { code: 'cap_warning' } }).width).toBe(
      360,
    );
  });

  it('bottom centre: 16 DIP above the bottom of the work area, whatever the pointer does', () => {
    expect(placeOverlay('bottomCenter', { x: -5, y: 50 }, area, size)).toEqual({ x: -770, y: 652, ...size });
  });

  it('near pointer: 20 DIP below it', () => {
    expect(placeOverlay('nearPointer', { x: -600, y: 300 }, area, size)).toEqual({ x: -730, y: 320, ...size });
  });

  it('near pointer: kept inside the work area at the edges', () => {
    expect(placeOverlay('nearPointer', { x: -1, y: 719 }, area, size)).toEqual({ x: -260, y: 668, ...size });
    expect(placeOverlay('nearPointer', { x: -1280, y: 0 }, area, size)).toEqual({ x: -1280, y: 40, ...size });
  });
});
