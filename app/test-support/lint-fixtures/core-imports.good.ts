// lint-as: packages/core/src/dictation/fixture.ts
// expect: none
import { z } from 'zod';
import { helper } from './helper';
import { types } from '../contracts/types';
export { more } from '../settings/defaults';

export const used = [z, helper, types];
