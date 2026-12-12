# S1a: Engine bake-off: report

**Status (2026-12-08, Tuesday night): prep done, bench not run.** Every non-timing item below is answered from
`results/checks.json`. The timed bench (the comparison table, the rule, the recommended default, `measured.json`,
the TBD(S1a) values) needs the six private fixtures, which are not recorded yet, and a quiet machine on Wednesday
morning (SLICES.md S1a). No number in this report is a timing unless it says so, and the few timings quoted
were taken on a busy machine (other agents running): indicative only.

## 0. Bench run of 2026-12-12 (partial: stopped for low memory)

Started 18:51 local after two quiet checks (`results/load.jsonl`: 15.5 % then 10.5 % CPU, 6.4 GB free; at the
start of the command 5.2 % CPU, 6.4 GB free, top processes powershell, claude, explorer). The first command
(`--only "parakeet|base-q|small-q"`) was **stopped by Claude Code because the system ran critically low on memory**
during Parakeet t4, after its 5 s clips, jfk and silence. Its end-of-run load line and `memory.json` were never
written. It is not restarted here: the harness says not to restart it without being asked. No engine process of the
bench was left running (checked), and 4.0 GB was free afterwards.

Measured (`results/results.csv`, 987 rows, 10 runs per clip unless dropped early): every base and small whisper
configuration (CPU and BLAS, q5 and q8, fast and accurate, `-ac` on the 5 s clips, 6/8 threads), whisper-cli, and
Parakeet t4 on `en-5s`, `nl-5s`, `jfk`, `silence-10s`. **Not measured:** Parakeet on `en-30s`, `nl-30s`,
`en-70s-pauses` and at 6/8 threads; large-v3-turbo; peak memory. So the §4.4.1 rule cannot be applied yet.

The recorded clips are shorter than named: "5 s" = 6.3–6.6 s, "30 s" = 18.3–18.7 s, "70 s with pauses" = 46.9 s.

Indicative from the partial data (not a decision):
- No whisper configuration with the full 30 s window meets the 5 s limit (1.5 s median): base 2.5–4 s, small 7–16 s
  on the 6.5 s clips. With `-ac` sized to the clip, small-q8 BLAS reaches 1.6 s live off and 0.7 s live on.
- BLAS is clearly faster than CPU for small (8.0 vs 10.8–15.8 s, 5 s clips, full window). 6 and 8 threads were
  slower than 4 for small (15.6 / 19.4 s vs 15.8 s at t4 CPU, i.e. no gain) and about the same for base.
- whisper-cli (model load per run) on the 5 s clips: base 2.7–3.1 s, small 9.4–12.8 s.
- Parakeet t4: 5 s clips 0.80–0.95 s median, WER 0 on `en-5s` and 7.7 on `nl-5s`.
- Best whisper WER so far: small-q8 (EN 1.4, NL 9.5 over all clips, accurate).

## 1. Engine (whisper.cpp)

| | CPU | BLAS |
|---|---|---|
| Release | `b5907` (prerelease, 2026-11-20) | same |
| Asset | `whisper-bin-x64.zip` | `whisper-blas-bin-x64.zip` |
| SHA-256 (computed; equals GitHub's published digest) | `ecca07b2…db582b` | `98a4691e…11f11` |
| Size | 9.2 MB | 22.0 MB |
| `whisper-server.exe` included | **yes** | **yes** |
| CPU variants | `ggml-cpu-{x64,sse42,sandybridge,haswell,skylakex,cannonlake,cascadelake,icelake,alderlake}.dll`, picked at run time | same, plus `ggml-blas.dll`, `libopenblas.dll` |

Full hashes, URLs and file lists: `results/engine.json`. Everything sits in `Release/` inside the zip.
The release also ships `parakeet-cli.exe` and `parakeet.dll`: whisper.cpp now has its own Parakeet runtime.
Not a candidate in §4.4.1, so not benched; noted as a possible later option (one engine binary for both model
families, no sherpa-onnx).

## 2. Models

Six multilingual models from `ggerganov/whisper.cpp` at commit `5359861c739e955e79d9a303bcbc70fb988958b1`, each
downloaded and checked against the `lfs.oid` that the Hugging Face API reports for that commit (all six match):
`base-q5_1` (60 MB), `base-q8_0` (82 MB), `small-q5_1` (190 MB), `small-q8_0` (264 MB), `large-v3-turbo-q5_0` (574 MB),
`large-v3-turbo-q8_0` (874 MB). The `.en` models are left out: they cannot write Dutch. Details: `results/models.json`.
Parakeet TDT 0.6B v3 int8 and Silero VAD: S1d's pinned copies in the dev cache (PR #39).

## 3. Non-timing checks (`node checks.mjs`, model `base-q5_1`, CPU build)

| Check | Result |
|---|---|
| `-pp` progress format | whisper-cli writes to **stderr**: `whisper_print_progress_callback: progress =  36%` (regex `progress\s*=\s*(\d+)%`), in coarse steps (3 lines for 60 s of audio). whisper-server prints the same lines **to its own log only**; the HTTP client gets one JSON body at the end, no progress. |
| Output with `noSpeechProb` / `avgLogprob` | Only **whisper-server `response_format=verbose_json`**: per segment `avg_logprob`, `no_speech_prob`, `temperature`, `tokens`, `words`. whisper-cli `-oj`/`-ojf` has neither (only per-token `p`). |
| Language probability | verbose_json has `language_probabilities` (all languages; on by default, `-nlp` turns it off). **Pitfall:** `language` is a full name (`"english"`) while the probabilities are keyed by code (`"en"`); take the code with the highest probability. Forcing a language still returns the field. cli JSON: `result.language` as a code, no probability. |
| Output encoding | UTF-8 intact in server JSON and cli JSON: `officiële`, `één` came through, no mojibake. (The private `nl-5s` clip with één / ideeën / café is not recorded yet; the check runs automatically when it is.) |
| whisper-server cancels on disconnect | **Partly.** Aborting a 180 s request after 1 s: the server logs the abort, but a short request sent right after waited ~6 s longer than normal (baseline 3.6 s, after abort 9.6 s; the full 180 s run takes 45 s). It appears to stop at the next 30 s window, not at once. Busy machine; to be re-timed on Wednesday. |
| Temporary files | None: no new files in the engine folder, none in `%TEMP%` matching whisper/wav/ggml (server without `--convert`). |
| Non-ASCII folder `Zoë ünï` | **Model path with non-ASCII characters: whisper-cli and whisper-server both crash** (exit `0xC0000409`, nothing logged). **8.3 short names do not exist on this volume** (short-name creation is off), so the expected method fails. **Working method:** start the engine with `cwd` = the model's folder and pass the model as a relative, ASCII file name (`-m ggml-base-q5_1.bin`); cli and server both work. Windows still loads the backend DLLs from the exe's own folder. A non-ASCII *audio* path works in whisper-cli as is. |
| Auto-detect, Dutch | 10/10 FLEURS Dutch clips detected `nl` (probability 0.51–0.99; one clip only 0.51). Private NL clips: pending recording. |
| Auto-detect, mixed | jfk (EN, 11 s) + a Dutch sentence (6.5 s), in either order: both detected `nl` (0.89 / 0.86). Whisper picks one language per 30 s window; mixed speech is not handled. |
| Silence | 10 s of digital silence: forced `en` gives **"you"** with `no_speech_prob` 0.00 (filter rule 1 would not catch it; the −50 dBFS pre-check and filter rule 4 do); `nl` and `auto` give nothing. Quiet noise at −50 dBFS: nothing in all three. Parakeet: nothing for both. Private room silence: pending. |

Other observations:
- whisper-cli's JSON echoes the model path (`params.model`), which holds the user name: S11 must never log it.
- Server and cli gave slightly different text on one of three Dutch clips with the same settings. The bench measures
  WER for both modes, so this shows up in the table if it matters.
- Parakeet with live segmentation on (one VAD segment, ±200 ms padding) had roughly twice the WER on two short
  Dutch clips (6.7 → 13.3, 7.1 → 14.3) compared with the whole clip. Possibly the padding clips word edges; the
  bench measures live on/off on every fixture.

## 4. The bench (`bench.mjs`): what Wednesday runs

All candidates behind one interface (`lib/engines.mjs`): whisper-server (warm), whisper-cli (per run, load
included), Parakeet through S1d's runner in a child process (warm). Engine warm, one discarded warm-up run.

| Dimension | Values |
|---|---|
| Whisper models | base, small, large-v3-turbo × q5 / q8 |
| Builds | CPU, BLAS |
| Quality | fast (`-bs 2 -bo 2`), accurate (`-bs 5 -bo 5`) |
| `-ac` | off, and sized to the clip (`(seconds + 1) × 50`, max 1500) on the 5 s clips |
| Threads | 4 for everything; 6 and 8 for base-q5_1, small-q5_1, turbo-q5_0 and Parakeet on the 5 s clips |
| Live segmentation | off (whole clip, silences > 1 s shortened to 1 s) and on (S1d's VAD + cut plan, virtual clock) |
| whisper-cli | base-q5_1, small-q5_1, turbo-q5_0 on the 5 s clips, 3 runs: model-load cost (D5) |
| Runs | 10 per clip; early drop to 1 run once a configuration is above twice a limit after 3 runs |

Per run, `results/results.csv` gets: configuration, clip, release → text ms, RTF, WER, detected language, load ms.
Transcripts of private clips are never written. Peak memory per candidate: `results/memory.json`.
`node summarize.mjs` applies the §4.4.1 rule and writes the table; `--write-measured` writes `app/models/measured.json`.

**Release → text time** = the engine work left after the user stops: live off = one engine call on the whole
recording; live on = the tail after the virtual queue (each segment starts at max(previous finish, the moment
its cut is decided)). It leaves out the recorder, filter, formatter and paste (milliseconds) and does not model
CPU contention while recording.

### Wednesday runbook (plugged in, Best performance, every other local agent paused)

```
cd spikes/s1a
set S1D_DIR=<path to spikes/s1d with npm ci done>   # not needed once S1d is merged next to this folder
node bench.mjs --dry-run                             # lists candidates; ENVIRONMENT-SKIPPED for missing fixtures
node bench.mjs --only "parakeet|base-q|small-q"      # the likely winners first
node bench.mjs --only "turbo"                        # the slow ones last; appends to the same results.csv
node summarize.mjs --write-measured
```

## 5. TBD(S1a) answers

| TBD | Answer |
|---|---|
| Output format | whisper-server `verbose_json` (only output with `noSpeechProb`/`avgLogprob` and language probabilities; UTF-8 safe) |
| Language probabilities | yes, whisper-server; keyed by code |
| Non-ASCII paths | relative model name with `cwd` = model folder (8.3 names unavailable here); see Spec question 1 |
| whisper-server vs whisper-cli | pending bench (server usable: no temp files, same fields; cancel stops at a window boundary) |
| Default engine and model, asset, threads, `-ac`, live segmentation defaults, timings, §7 numbers | pending bench |
