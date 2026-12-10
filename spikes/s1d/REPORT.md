# S1d report: Parakeet and VAD through sherpa-onnx-node

2026-12-08, private fixtures 2026-12-10. Demo laptop (i7-10510U, 8 logical cores), Node 26.14.0,
sherpa-onnx-node 2.0.3 (onnxruntime 1.28.2), Electron 45.6.1.

## Verdict

Parakeet TDT 0.6B v3 int8 and Silero VAD both run on this laptop through sherpa-onnx-node, in Node and in an
Electron `utilityProcess`. Both scripts run on `jfk.wav` and the private fixtures. **Parakeet cannot be forced
to a language**, and **decoding a long raw recording in one piece can silently drop a sentence.**

## Private fixtures (`results/fixtures.json`)

Real recordings of the §8.3a scripts. "Whole" is one decode of the file (`run.mjs`); "per segment" decodes the
segments `vad.mjs` reports, as live segmentation would. 4 threads. Their transcripts are not stored.

| Clip | Length | Peak dBFS | Segments | WER whole | WER per segment | Decode ms: whole / last segment |
|---|---|---|---|---|---|---|
| `en-5s` | 6.6 s | -4.1 | 1 | 0 | 0 | 1333 / 806 |
| `nl-5s` | 6.3 s | -2.4 | 1 | 0.077 | 0 | 1591 / 991 |
| `en-30s` | 18.3 s | -0.8 | 2 | 0.058 | 0.058 | 5696 / 1948 |
| `nl-30s` | 18.7 s | -1.4 | 2 | 0.036 | 0.018 | 4719 / 1495 |
| `en-70s-pauses` | 46.9 s | -1.0 | 5 | **0.196** | **0.01** | 12899 / 800 |
| `silence-10s` | 11.8 s | -29.8 | 0 | 0 | 0 | 2538 / not sent |

- **A whole sentence went missing.** Decoding the raw 47 s file `en-70s-pauses` in one piece left out "In the
  afternoon I wrote the summary … at two", in both runs made. The rest read normally, so nothing shows that text
  is missing. The same audio decoded per segment contains the sentence.
- This is not the input of §4.4.2 with live segmentation off: that shortens silences longer than 1 s to 1 s
  first (an estimated 36 s for this clip, from the VAD regions). That input was not decoded, so it is not known
  whether the live-off path loses the sentence.
- The clips were read faster than their names say (18 s for "30 s", 47 s for "70 s").
- The last-segment column is roughly what is left to do at key release with live segmentation. It leaves out
  waiting for earlier segments, and the machine was not idle: S1a decides the timings.
- The recordings are loud (peaks -0.8 to -4.1 dBFS), so they do not exercise the quiet-speech problem below.
- The room noise in `silence-10s` (-29.8 dBFS peak) gave no VAD speech and empty text.

## Use it

```
cd spikes/s1d
npm ci
npm run fetch                    # about 670 MB into the dev cache, SHA-256 checked
node run.mjs <wav> --threads 4 --json
node vad.mjs <wav> --min-pause 500 --min-speech 3000 --json
node fixtures.mjs                # jfk.wav + the private fixtures, whole and per segment; WER, times, cut points
npm test
```

For S1a's bench: import `createParakeet({ threads })` from `lib/parakeet.mjs` (load once, then
`transcribe(samples)`), `detectSpeech(samples)` from `lib/vad.mjs`, `planSegments(regions, samples)` from
`lib/cuts.mjs`, `readWav16k(path)` from `lib/wav.mjs`. The WAV reader takes any rate and channel count, not m4a.

## Sources (pinned in `models.json`, written by `pin.mjs`)

| Model | Hugging Face repository @ commit | Files | Licence |
|---|---|---|---|
| Parakeet TDT 0.6B v3 int8 | `csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8` @ `ed5d745623472f97cfc2e6c2916ee248798fc5a8` | `encoder.int8.onnx` (652 MB), `decoder.int8.onnx` (12 MB), `joiner.int8.onnx` (6 MB), `tokens.txt` | CC-BY-4.0 (model card) |
| Silero VAD | `csukuangfj/vad` @ `fba88cd2e921609e7675c3aaf51e0b9b295da4bc` | `silero_vad.onnx` (1.8 MB) | MIT: still UNVERIFIED (S21) |

- Both repositories belong to the sherpa-onnx maintainer. The Parakeet card names the sherpa-onnx project as
  exporter and NVIDIA as the author of the weights.
- The sherpa-onnx `asr-models` GitHub release also has a `silero_vad.onnx` (0.6 MB, other bytes). It found the
  same speech as the pinned file in every case tried (`results/quiet-vad.json`: 5 clips × 5 levels × 2
  thresholds). The pinned one was chosen because a commit can be pinned; a release asset can be replaced.
- `tokens.txt` is not an LFS file, so it has no `lfs.oid`. **S9's `pin:models` must download and hash it.**

## Forcing a language: not possible

- `OfflineTransducerModelConfig` has no language field, and the NeMo transducer recogniser in sherpa-onnx
  v2.0.3 reads only the stream option `remove_cjk_space`.
- Tried anyway: stream option `language` = `en`, `nl`, `fr` on English, Dutch and German audio gave the same
  text each time (`measure.json` → `forceLanguage`).
- No detected language is reported either (`result.lang` is empty). The model card says the same.
- So for Parakeet, §4.4.2 step 6 (rerun in en or nl) cannot happen, and there is nothing to log as
  `detectedLanguage`.
- **It matters for Dutch.** Of the first 1.5 s of speech of 10 Dutch clips, 2 came out as English ("For us Angel
  twenty six.", "There's the miner stress.") and 1 came out empty. This is a stress test (cut mid-sentence), but
  short Dutch utterances belong in S1a's judgement.

## Speed and memory (indicative only)

Other agents were working on the machine (77 % CPU load when sampled), so **S1a's bench decides**, not these.

`jfk.wav` (11 s), three fresh processes per row:

| Threads | Decode ms (median, range) | Peak working set |
|---|---|---|
| 1 | 7212 (6632–7507) | 864 MB |
| 2 | 4645 (4499–4718) | 865 MB |
| 4 | 3628 (3366–4099) | 865 MB |
| 6 | 4677 (3339–7549) | 866 MB |
| 8 | 5247 (3710–6769) | 868 MB |

Model load: 8.1–12.2 s in these runs (6.1 s in one earlier, quieter run). One earlier 4-thread decode took
2614 ms.

By audio length (4 threads, `jfk.wav` repeated, one run each):

| Audio | 1 s | 5 s | 11 s | 28 s | 60 s | 180 s |
|---|---|---|---|---|---|---|
| Decode ms | 551 | 1301 | 4050 | 10597 | 17992 | 120078 |
| Peak MB | 764 | 800 | 865 | 1041 | 1430 | 3468 |

Memory grows with the length of one decode, so the 28 s segment cap matters for Parakeet. With live
segmentation off, a long recording would still reach the engine in one piece (silences shortened); the sentence
lost from the raw file above does not show whether that input loses text too (see Spec questions in the pull
request).
The WER values for 60 s and 180 s in `measure.json` count a trailing partial repeat as errors; ignore them.

The VAD took about 1.5 s for 60–70 s of audio on one thread (about 2 % of real time).

## Accuracy sanity check (not the bake-off)

- `jfk.wav`: every word right.
- 10 Dutch test clips of google/fleurs (CC-BY-4.0): **WER 14.4 %** (30 errors in 209 words), punctuation and
  capitals present. Part of that is writing style (`10` for `tien`); names and compounds cause most of the rest.

## VAD and cut points

Settings (`lib/vad.mjs`): threshold 0.5, minimum silence 200 ms, minimum speech 250 ms, window 512.

On `jfk.wav` with the defaults (500 ms pause, 3000 ms speech): speech regions 294–2264, 3270–4440, 5382–7672,
8166–10520 ms; segments 94–4640 (pause) and 5182–10720 (end).

How the rules of §4.4.2 are read (`lib/cuts.mjs`, tested in `test/cuts.test.mjs`):
- "at least 3 s of speech" = VAD speech summed since the last cut; pauses do not count.
- The 500 ms pause is measured between unpadded VAD regions; the 200 ms padding only widens the audio sent.
- The 28 s cap applies to the padded segment; the cut is the middle of the quietest 100 ms in 25–28 s.
- Silence between two segments is not sent to the engine.

## Findings S24 and S30 need

1. **Feed the VAD exactly 512 samples per call.** sherpa combines the speech decision over everything passed in
   one call, so the recorder's 100 ms frames must be re-chunked.
2. **Set `maxSpeechDuration` high.** The default (20 s) makes sherpa raise its threshold to 0.9 and split by
   itself, which would pre-empt the 28 s rule.
3. **Pass `false` for external buffers** (`front`, `resample`, `readWave`). Plain Node accepts the default;
   Electron throws `External buffers are not allowed` (`results/electron.json`).
4. **Quiet speech can vanish at the VAD.** `jfk.wav` scaled to a given peak: speech found 7784 ms at -3 dBFS,
   7752 at -10, 6792 at -20, **1458 at -30, 0 at -40** (`quiet-vad.json`: pinned file, threshold 0.5).
   Parakeet still transcribed the clip correctly when it was turned down by up to 50 dB (`measure.json` →
   `quiet`, which gives gains, not peaks). The -50 dBFS pre-check would not catch this; the 250 ms speech
   pre-check would answer `no_speech`. Four Dutch clips barely changed at the same peak levels. Normalising the
   gain before the VAD restored all of it; threshold 0.2 or `silero_vad_v5.onnx` lost less (`quiet-vad.json`).
   Not decided here: it needs real microphone recordings.
5. **Parakeet can invent text from near-silence:** noise at -60 dBFS gave "Más perguntas." The VAD found no
   speech in it, so the pre-check covers that case. Digital silence and louder noise gave empty text.
6. A model folder named `Zoë ünï` loads fine, for both Parakeet and the VAD. No short-path trick needed.
7. In the `utilityProcess`: load 8.7 s, decode 4.2 s, peak 882 MB. The 300 MB idle memory target of §7
   excludes the engine; with Parakeet the speech host alone holds about 0.8 GB.

## Not verified

- Quiet speech from a real microphone: the private recordings are all loud.
- Dutch rests on two private recordings and the FLEURS clips below; one voice.
- A second `measure.mjs` run on 2026-12-08 was stopped because the system ran critically low on memory; it was
  not restarted.
- `results/measure.json` comes from the first complete run, which used the release copy of the VAD file (its
  keys `vadFiles[].chosen` = release, `huggingface` = the file now pinned). The current script swaps those labels
  to `pinned` / `release`.
- The `utilityProcess` probe was unpackaged. Loading from `app.asar.unpacked` is S15's.

## Raw data

`results/fixtures.json`, `results/measure.json`, `results/quiet-vad.json`, `results/electron.json`.
