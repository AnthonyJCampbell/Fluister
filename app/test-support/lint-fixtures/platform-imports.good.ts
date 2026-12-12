// lint-as: packages/platform/src/windows/fixture.ts
// expect: none
import path from 'node:path';
import { globalShortcut } from 'electron';
import koffi from 'koffi';
import { contracts } from '@fluister/core';
import { local } from './local';

export const used = [path, globalShortcut, koffi, contracts, local];
