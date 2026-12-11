# S1c: GPU builds on the Intel UHD graphics

Run on 2026-12-08 on the demo laptop (i7-10510U, Intel UHD, driver 31.0.101.2140; CPU model and driver version
read from the system, not recorded in the results), while other agents were working on it. **Treat the timings as
indicative. S1a's quiet-machine bench decides.**

## Answer

- **OpenVINO is worth benching in S1a.** For Whisper `base` and `small` with the GPU it was 2.9 to 3.7 times faster than the
  official CPU build on the 5 s and 11 s clips, far more than the noise. Much of that gain also appears (2.1 to 2.5 times) with
  OpenVINO on the CPU, so it is mostly the runtime and only partly the graphics chip.
- **Vulkan helps less:** about 1.2 to 1.6 times faster than the CPU build.
- **DirectML for Parakeet is not worth it:** 1.8 to 3.4 times slower than the same build on the CPU.
- **It probably does not change the default.** The only Whisper candidates under the 1.5 s limit for a 5 s clip
  were `base` with OpenVINO (0.7 s GPU, 0.8 s CPU), and `base` with OpenVINO got 46 to 47 % of the Dutch words
  wrong here. Parakeet on the CPU took 0.7 s and got 7.4 % wrong.
  §4.4.1 also drops candidates over 2.0 s on a 30 s clip, and **every candidate misses that limit** on the
  unsegmented 28 s clip, which stands in for it here. Whisper `base` with OpenVINO is closest (2.8 s GPU, 3.0 s
  CPU); Parakeet on the CPU takes 4.0 to 5.8 s across the three builds. Only S1a can settle the 30 s limit, with
  live segmentation (§4.4.2), so "probably does not change the default" rests on WER, not on the rule.

## Timings and WER

Seconds from sending a warm engine the audio to getting the text (median). "First" is the first request after
loading. WER is in percent. "GPU s" is the GPU time Windows counted for the process during the run: 0 means the
graphics chip was not used. Reproduce the table with `node summarize.mjs`.

The two engines are not timed alike: Whisper times include the HTTP upload to `whisper-server`, Parakeet times
cover only the in-process `decode()` call.

| Candidate | 5 s | 11 s | 28 s | first | load | WER en | WER nl | GPU s | runs |
|---|---|---|---|---|---|---|---|---|---|
| Whisper base q5, CPU (official build) | 2.0 | 2.8 | 7.3 | 1.8 | 0.4 | 14.7 | 41.1 | 0 | 5 |
| Whisper base q5, Vulkan | 1.6 | 2.1 | 5.1 | 13.7 | 1.0 | 14.7 | 41.1 | 59.5 | 5 |
| Whisper base q5, OpenVINO GPU | 0.7 | 0.8 | 2.8 | 0.7 | 6.6 | 14.7 | 46.3 | 10.0 | 5 |
| Whisper base q5, OpenVINO CPU | 0.8 | 1.2 | 3.0 | 0.8 | 1.0 | 14.7 | 47.4 | 0 | 5 |
| Whisper small q5, CPU (official build) | 8.3 | 9.2 | 10.3 | 6.5 | 0.7 | 11.9 | 24.2 | 0 | 3 |
| Whisper small q5, Vulkan | 5.2 | 6.1 | 8.4 | 5.2 | 0.8 | 11.9 | 23.2 | 118.5 | 3 |
| Whisper small q5, OpenVINO GPU | 2.3 | 3.1 | 4.7 | 2.2 | 8.0 | 13.8 | 17.9 | 22.4 | 3 |
| Whisper small q5, OpenVINO CPU | 3.7 | 4.3 | 5.7 | 2.8 | 1.7 | 13.8 | 21.1 | 0 | 3 |
| Parakeet int8, CPU (published `sherpa-onnx-node`) | 0.7 | 1.9 | 4.8 | 0.8 | 3.6 | 10.1 | 7.4 | 0 | 5 |
| Parakeet int8, CPU (DirectML build, ORT 1.14.1) | 1.0 | 2.2 | 5.8 | 0.8 | 4.8 | 10.1 | 7.4 | 0 | 5 |
| Parakeet int8, DirectML (ORT 1.14.1) | 2.1 | 5.6 | 11.7 | 2.8 | 7.3 | 11.0 | 8.4 | 112.9 | 5 |
| Parakeet int8, CPU (DirectML build, ORT 1.24.4) | 0.7 | 1.4 | 4.0 | 0.7 | 3.0 | 10.1 | 7.4 | 0 | 5 |
| Parakeet int8, DirectML (ORT 1.24.4) | 1.2 | 4.7 | 9.8 | 11.4 | 3.6 | 10.1 | 9.5 | used, not timed | 5 |

## How noisy this is

My first OpenVINO runs silently fell back to the CPU (see "Traps"). That left three runs of identical CPU work
on Whisper `base`: 5 s clip 2.0 / 2.2 / 3.0, 11 s 2.8 / 2.4 / 3.0, 28 s 7.3 / 7.1 / 7.6
(`results/whisper-base-cpu.json`, `results/aa-cpu-fallback-*.json`). So differences under about 1.5 times on the
short clips mean little. The Vulkan gain on `base` for the 5 s clip is inside that noise; on the 28 s clip and on
`small` it is outside it.

## Setup

| | |
|---|---|
| CI run | [48122312854](https://github.com/AnthonyJCampbell/Fluister/actions/runs/48122312854), all 7 jobs green; artifacts expire after 7 days |
| whisper.cpp | commit `5eaee0c` (release `b5907`) for all builds; CPU baseline is that release's `whisper-bin-x64.zip` |
| Vulkan | LunarG SDK 1.4.363.1; upstream's release flags plus `GGML_VULKAN` |
| OpenVINO | Intel's 2026.3.0 archive; upstream's release flags plus `WHISPER_OPENVINO`; encoders converted in CI with upstream's script |
| Parakeet | sherpa-onnx v2.0.3 built with DirectML; its DLLs laid over a copy of `sherpa-onnx-node` 2.0.3 |
| Newer runtime | Microsoft's NuGet `onnxruntime.directml` 1.24.4 and `ai.directml` 1.15.4 |
| Whisper settings | `whisper-server` on 127.0.0.1, 4 threads, `-bs 2 -bo 2 -sns`, language given |
| Audio | `jfk.wav` cut or repeated to 5 / 11 / 28 s for timing; WER on `jfk.wav`, 5 English and 5 Dutch FLEURS clips (CC-BY-4.0) |

No third-party binaries were used. Models were checked against Hugging Face `lfs.oid`, the CPU build against the
release's asset digest, the SDK and OpenVINO downloads against their vendors' published checksums.

## Traps S1a and S11 should know

1. **OpenVINO fails quietly.** If the encoder cannot be loaded, whisper logs `failed to init OpenVINO encoder`
   and encodes on the CPU. Check that line.
2. **Encoder file name:** the server looks for `<model file without .bin>-encoder-openvino.xml`, quantisation
   suffix included (`ggml-base-q5_1-encoder-openvino.xml`).
3. **OpenVINO writes a cache folder next to the model** (`…-encoder-openvino-cache`). Built-in models live in the
   install folder, which the app should not write to. The folder is larger than the encoder it caches: 127 MB for
   `base`, 534 MB for `small` in the dev cache.
4. **Extra size:** each Whisper model needs a second encoder file (base 82 MB, small 353 MB, large-v3-turbo
   2.5 GB). The OpenVINO build folder is 221 MB as uploaded (not pruned); the Vulkan one 57 MB.
5. **OpenVINO changes the text a little.** Its encoder is not quantised, and WER differs from the CPU build
   (Dutch `base` worse, Dutch `small` better). With about 100 words per language this cannot be called either way.
6. **GPU first use is slow:** Vulkan's first request on `base` took 13.7 s, DirectML's up to 11.4 s (shader
   compilation). The app would need a warm-up request at start. OpenVINO GPU pays it at load instead (6.6 to 8.0 s).
7. **The OpenVINO encoder is exported for the full 30 s window**, so I do not expect it to combine with the `-ac`
   short-audio shortcut that S1a tests on the CPU. Not tried. `-ac` could close much of the gap.

## Handing the builds to S1a

Everything is in the dev cache, `%LOCALAPPDATA%\Fluister-dev\cache\s1c\`:
`ci\whisper-vulkan\`, `ci\whisper-openvino\` (add `-oved GPU` or `-oved CPU`), models and renamed encoders in
`ggml\`. To fetch it again while the artifacts exist: `npm ci && node fetch.mjs 48122312854`. That downloads
about 3 GB whatever `--models` you give the benchmarks: `fetch.mjs` has no such option and always takes every
model and encoder, `large-v3-turbo` included.

Suggested extra candidates: Whisper `base` and `small` with OpenVINO, GPU and CPU. Leave DirectML out.

## Not done

- **`large-v3-turbo`:** not run. `small` already misses the 5 s limit in every variant, so the larger model
  cannot pass §4.4.1, and its 2.5 GB OpenVINO encoder was a risk on a laptop that had just run out of memory.
- **whisper.cpp's own Parakeet runner** (CPU and Vulkan; an extra I added, not part of the slice): not measured.
  The benchmark was stopped by the system for low memory before reaching it, and I did not start it again.
  `node bench-parakeet.mjs --candidates ggml-cpu,ggml-vulkan` would run it; that path is untested end to end.
- **Parakeet DirectML with ORT 1.24.4** comes from an earlier run than the other sherpa rows, made before I fixed
  the GPU counter (it shows use, not time).
- **Private fixtures** are not recorded yet, so nothing here is about your voice or the §8.3a sentences.
- **Live segmentation** was not simulated.
- **A quiet-machine run.** "Other CPU" at the start of each run was 11 to 32 % (in each JSON file).
- **`fetch.mjs`'s artifact step** was not run again after the encoder-name fix; I renamed the downloaded files by
  the same rule.
