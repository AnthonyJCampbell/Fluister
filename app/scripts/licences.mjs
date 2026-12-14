// npm run licences [-- --check]: writes build/installer/licences.json, the data behind About > Licences (SPEC §5.4, §9).
// It lists what ships in the app: the speech engines, the models, the runtime libraries and Electron. The list is
// fixed here on purpose (no network, same output every run); the versions come from the pins in the repository, so a
// pin change without a regenerated file fails `--check` (the unit test runs it). electron-builder copies the file to
// <resources>/licences.json (electron-builder.yml `extraResources`). Chromium's own notices ship with Electron as
// LICENSES.chromium.html next to the exe.
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { APP_DIR } from './lib/run.mjs';

export const OUTPUT = path.join(APP_DIR, 'build', 'installer', 'licences.json');

function mitText(copyright) {
  return `MIT License

Copyright (c) ${copyright}

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.`;
}

function readJson(...parts) {
  return JSON.parse(readFileSync(path.join(APP_DIR, ...parts), 'utf8'));
}

/** The licence list, in the order About shows it. */
export function buildLicences() {
  const engine = readJson('engine', 'binary.json');
  const catalog = readJson('models', 'catalog.json');
  const vad = catalog.find((e) => e.engine === 'vad');
  const parakeet = catalog.find((e) => e.engine === 'parakeet');
  const whisperModels = catalog.filter((e) => e.engine === 'whisper');
  const sherpa = readJson('packages', 'desktop', 'package.json').dependencies['sherpa-onnx-node'];
  const electron = readJson('package.json').devDependencies.electron;
  return [
    {
      id: 'parakeet',
      name: 'NVIDIA Parakeet TDT 0.6B v3',
      version: parakeet.id,
      licence: 'CC-BY-4.0',
      url: 'https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3',
      attribution:
        'Speech model "parakeet-tdt-0.6b-v3" by NVIDIA, licensed under CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/). Converted to ONNX (int8) by the sherpa-onnx project; the files are otherwise unmodified.',
    },
    {
      id: 'whisper-cpp',
      name: 'whisper.cpp',
      version: engine.tag,
      licence: 'MIT',
      url: 'https://github.com/ggml-org/whisper.cpp',
      text: mitText('2023-2026 The ggml authors'),
    },
    {
      id: 'whisper-weights',
      name: 'OpenAI Whisper model weights (ggml, downloaded on request)',
      version: whisperModels.map((m) => m.id).join(', '),
      licence: 'MIT',
      url: 'https://github.com/openai/whisper',
      text: mitText('2022 OpenAI'),
    },
    {
      id: 'silero-vad',
      name: 'Silero VAD',
      version: vad.id,
      // Verified 2026-12-13 (D36): the upstream repository's LICENSE file is the MIT licence; the Hugging Face mirror the
      // file is pinned from declares none.
      licence: 'MIT',
      url: 'https://github.com/snakers4/silero-vad',
      text: mitText('2020-present Silero Team'),
    },
    {
      id: 'sherpa-onnx',
      name: 'sherpa-onnx',
      version: sherpa,
      licence: 'Apache-2.0',
      url: 'https://github.com/k2-fsa/sherpa-onnx',
    },
    {
      id: 'onnxruntime',
      name: 'ONNX Runtime (inside sherpa-onnx)',
      version: '',
      licence: 'MIT',
      url: 'https://github.com/microsoft/onnxruntime',
      text: mitText('Microsoft Corporation'),
    },
    {
      id: 'electron',
      name: 'Electron and Chromium',
      version: electron,
      licence: 'MIT',
      url: 'https://www.electronjs.org/',
      text: mitText('Electron contributors; Copyright (c) 2013-2020 GitHub Inc.'),
      note: 'Chromium and its dependencies carry their own licences: see LICENSES.chromium.html next to Fluister.exe.',
    },
  ];
}

export function render() {
  return `${JSON.stringify(buildLicences(), null, 2)}\n`;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const out = render();
  if (process.argv.includes('--check')) {
    let current = '';
    try {
      current = readFileSync(OUTPUT, 'utf8');
    } catch {
      /* missing counts as stale */
    }
    if (current !== out) {
      console.error('build/installer/licences.json is out of date: run npm run licences');
      process.exit(1);
    }
    console.log('licences.json is up to date');
  } else {
    writeFileSync(OUTPUT, out);
    console.log(`wrote ${path.relative(APP_DIR, OUTPUT)}`);
  }
}
