// lint-as: packages/core/src/dictation/fixture.ts
// expect: fluister/import-boundaries=9
import fs from 'node:fs';
import path from 'path';
import { app } from 'electron';
import { something } from '@fluister/platform';
import { main } from '../../../desktop/src/main/main';
import koffi from 'koffi';
export { other } from '../../../engines/src/index';
const os = await import('node:os');
const cp = require('child_process');

export const used = [fs, path, app, something, main, koffi, os, cp];
