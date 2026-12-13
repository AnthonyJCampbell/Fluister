# S1a: Engine bake-off: report

**Status (2026-12-12, 22:45): bench complete.** Every candidate in SPEC §4.4.1 has a result on every fixture.
**Recommended default: Parakeet TDT 0.6B v3 int8, 4 threads, live segmentation on.** It is the only configuration
that meets both latency limits, and it also has the second-lowest WER of all. **Caveat on the 30 s limit:** it is met
(1.6 s) only because the `nl-30s` recording ends in about 1.3 s of silence; with a prompt release it would be about
2.0–2.4 s (see §0a, open point). Anthony confirms or overrides (D32 proposal). Raw data: `results/results.csv` (one row per run), `results/results-summary.md` (every configuration),
`results/compare.json` (side questions), `results/memory*.json`, `results/memory-per-run.jsonl`, `results/load.jsonl`.

## 0. How the bench ran

- **Machine:** the demo laptop (i7-10510U, 16 GB), plugged in, Best performance; no other agent running; at most
  Firefox and the Claude app open. `results/load.jsonl` holds 7 snapshots (10–30 s each) of background load: two quiet checks before the
  first attempt, the start of the first attempt, and the start and end of the Parakeet command and of the turbo command
  in the second attempt (3–15.5 % CPU, 6.4–7.9 GB free; top processes powershell (the measurement itself), claude,
  explorer). The other commands (base, small, BLAS and CPU runs, `compare.mjs`) have no load snapshot.
- **First attempt (17:51–18:41 UTC):** the whole bench as one command. Claude Code stopped it because the system ran
  critically low on memory, at the start of Parakeet on `en-30s`. Its rows for base, small and whisper-cli are kept;
  its partial Parakeet rows were deleted and Parakeet was run again in full. The cause was not found: Parakeet got
  only pause-cut segments (D22), and its worker later measured 0.83–1.2 GB (it grew over the first clips, see
  §0b, and did not keep growing in the samples taken). Most likely a system-wide peak with other sessions running at the time.
- **Second attempt (18:55–21:24 UTC):** one candidate per command, `results.csv` committed after each. No kills.
- **Windows Defender folder exclusions** for `Documents\Fluister` and `AppData\Local\Fluister-dev` were added by
  Anthony at about 19:25 UTC (20:25 local), during the second attempt. **Before:** all base/small rows, whisper-cli
  base/small, all Parakeet rows, BLAS large-v3-turbo-q5_0. **After:** BLAS turbo-q8_0, CPU turbo-q5_0 and q8_0,
  turbo-q5_0 at 6/8 threads, whisper-cli turbo. Model load times (`loadMs`) are therefore not comparable across that
  line. (AGENTS.md §6 forbids agents from adding such exclusions or asking for them; this was Anthony's own choice,
  recorded here as a fact.)
- **The recordings are shorter than their names:** "5 s" = 6.3–6.6 s, "30 s" = 18.3–18.7 s, "70 s with pauses" =
  46.9 s. The rule was applied to them as recorded.
- **Early drop:** a configuration above twice a limit after 3 runs got 1 run on its remaining clips (WER only). That
  hit every large-v3-turbo configuration and the slow base/small ones (37 drops). Their WER comes from one run.
- **Release → text** = engine time after release. Live off = the pause-cut segments transcribed in order after
  release (D22); live on = the same segments on a virtual clock (each starts at max(previous finish, when its cut is
  decided)). This leaves out the recorder, filter, formatter and paste, and does not model CPU contention while
  recording. With live on, a 5 s clip can reach 0 ms, because the recordings end in silence, so the pause cut is
  decided before release.

## 0a. Comparison table (warm, 4 threads, full window; medians of 10 runs unless dropped early)

"5 s" is the worse of `en-5s` and `nl-5s`; "30 s" the worse of `en-30s` and `nl-30s`. WER in percent; English
averages jfk, en-5s, en-30s and en-70s-pauses, Dutch averages nl-5s and nl-30s, and the total weighs them equally.

| Configuration | quality | live | 5 s median | 5 s p95 | 30 s median | 70 s after release | WER EN | WER NL | WER | Peak MB |
|---|---|---|---|---|---|---|---|---|---|---|
| **Parakeet int8** | – | **on** | **0** | **289** | **1609** | **531** | 1.4 | 4.8 | **3.1** | 1205 |
| Parakeet int8 | – | off | 822 | 1273 | 2416 | 5571 | 1.4 | 4.8 | 3.1 | 1205 |
| whisper turbo-q5 BLAS | fast | on | 40919 | 41206 | 116581 | 179214 | 1.2 | 1.8 | 1.5 | 843 |
| whisper turbo-q8 BLAS | fast | on | 40281 | 43543 | 114732 | 170131 | 1.2 | 1.8 | 1.5 | 1130 |
| whisper turbo-q8 CPU | accurate | on | 53313 | 53313 | 155988 | 250153 | 1.2 | 1.8 | 1.5 | 1096 |
| whisper turbo-q5 CPU | fast | on | 77736 | 79111 | 210270 | 328886 | 1.2 | 1.8 | 1.5 | 811 |
| whisper small-q8 BLAS | accurate | on | 7416 | 7462 | 25700 | 17274 | 1.4 | 9.5 | 5.5 | 513 |
| whisper small-q5 BLAS | accurate | on | 7678 | 7829 | 17729 | 9723 | 1.9 | 9.5 | 5.7 | 443 |
| whisper small-q5 BLAS | fast | on | 7179 | 7472 | 15012 | 8442 | 1.2 | 10.4 | 5.8 | 443 |
| whisper small-q8 BLAS | fast | on | 7097 | 7097 | 14977 | 8220 | 1.2 | 11.3 | 6.3 | 513 |
| whisper base-q8 CPU | accurate | on | 2343 | 2388 | 4062 | 2890 | 2.1 | 10.2 | 6.1 | 215 |
| whisper base-q5 BLAS | accurate | on | 1689 | 1967 | 3763 | 2354 | 1.2 | 12.1 | 6.6 | 205 |
| whisper base-q8 BLAS | accurate | on | 1575 | 1847 | 3485 | 2600 | 2.3 | 11.1 | 6.7 | 226 |
| whisper base-q5 BLAS | fast | on | 1384 | – | 2538 | 2241 | 1.2 | 22.7 | 11.9 | 205 |
| whisper base-q8 BLAS | fast | on | 1353 | – | 2440 | 2271 | 2.2 | 26.3 | 14.2 | 226 |

**Why Parakeet's 30 s figure (1.6 s) depends on the recording (open point).** `nl-30s` (18.3-18.7 s long) is a
single segment: the pause cut that ends it is decided 500 ms after the last word, and the recording holds about
1.3 s of silence after the last word. So the engine starts on the segment 0.5 s after the last word, ahead of
the release, and only about 1.6 s of its roughly 2.4 s are left at release. Evidence: live off minus live on is
782 ms on all 10 runs (live off 2247-2605 ms, live on 1465-1823 ms; `results.csv`), and the engine time for the
segment is the live-off figure. A user who releases within about 0.9 s of the last word gets 2.0 s (the limit) at
0.9 s and up to about 2.4 s when released right away (release at t after the last word: 2.9 s minus t). So the
30 s limit is not met for a prompt release; the pick still stands on every other measure, but the 2.0 s limit
is exceeded in the likely case. The bench does not vary the release time (the recordings are what Anthony
recorded), so this is arithmetic on the measured numbers, not a measurement. Spec question for Anthony: keep the
2.0 s limit and live segmentation on, accept about 2.4 s for a single long segment, or re-record with a prompt
release? (Also raised as an open point on D32.)

Every configuration, CPU and BLAS, fast and accurate, live on and off: `results/results-summary.md`. Peak memory:
the engine process (whisper-server working set, Parakeet worker max RSS); base/small from a short memory-only
pass (`results/mem-basesmall*`; its timings are not used).

**The rule (SPEC §4.4.1), applied by `summarize.mjs`:**
1. Latency limits (5 s median ≤ 1.5 s, 30 s median ≤ 2.0 s): **only Parakeet with live segmentation on passes**
   (on the recordings as made; with a prompt release the 30 s median would be about 2.0-2.4 s, see above).
   Parakeet with live off misses the 30 s limit (2.4 s). **No whisper configuration meets both limits.** Two pass
   the 5 s limit, both base on BLAS, quality fast, live on (the last two rows of the table, which is cut after the
   WER-sorted rows above): base-q8 1.35 s and base-q5 1.38 s. Both fail the 30 s limit (2.44 s and 2.54 s), and their
   WER is 14.2 and 11.9. The fastest accurate configuration is base-q8 BLAS at 1.6 s (5 s) and 3.5 s (30 s).
2. Lowest WER among the rest: Parakeet, 3.1. (large-v3-turbo has a lower WER, 1.5, but takes 40–80 s on a 5 s
   clip and is dropped at step 1.)
3. Nothing else within 2 WER points passes step 1. **Pick: Parakeet, live segmentation on.**

§7 targets the bench covers, for the pick: 5 s median 0.82 s with live off and 0 s with live on (goal 1.0 s,
limit 1.5 s); 5 s p95 1.27 s live off (limit 2.0 s); 30 s 1.6 s (limit 2.0 s); 70 s with pauses 0.5 s after release
(limit 2.0 s). All met, so §7 is unchanged. The 10-minute, idle and first-dictation targets are not S1a's to
measure.

## 0b. Side findings

- **`-ac` (audio context sized to the clip, 5 s clips only):** base's WER rose by 3.8 to 54 points (BLAS base-q5
  went to 69 %: hallucinated text); turbo with `-ac` took 7.4-11.5 s and its WER rose from 0 to 16.6. SPEC asks for
  WER within 1 point, so `-ac` stays off for base and turbo. **Small is different:** its WER did not rise (11.6 ->
  7.7, one word) and it got 5-6x faster; with live segmentation on it meets the 5 s limit (0.70-1.70 s over the
  four small configurations; live off 1.6-2.6 s). So the "WER within 1 point" reason does not hold for small.
  What holds: `-ac` was only measured on the 5 s clips (2 clips, so one word is 3.9 points), and small without it
  fails the 30 s limit (15-35 s), which `-ac` does not address. Whether small with `-ac` is worth it as a
  whisper option is left open for S11; it does not change the pick.
- **Threads** (5 s clips, live off, CPU build): whisper base t4/t6/t8 = 3.4/4.2/3.9 s, small 15.7/15.3/18.0 s:
  no gain beyond 4; turbo-q5 77.6/70.1/67.5 s: 10–13 % faster with more threads, irrelevant at those times.
  Parakeet t4/t6/t8 = 0.73/0.63/0.89 s: t6 about 0.1 s faster, t8 slower. Recommended 4 for both (the physical
  cores; leaves room for the app while recording).
- **BLAS vs CPU:** BLAS is 1.3–2× faster for small and turbo. For base it is 1.3–1.4× faster on the 5 s clips
  (q5 2.3 vs 3.4 s, q8 2.3 vs 2.9 s; `results/compare.json`), but its WER on those clips was worse than CPU
  (base-q5 15.4 vs 11.6, base-q8 15.4 vs 7.7 on `nl-5s` and `en-5s`; 2 clips, so noisy).
- **whisper-server vs whisper-cli (important for S11):** whisper-cli, which loads the model on every run, was
  *faster* than the warm server on the 5 s clips: base 2.75 vs 3.36 s, small 9.4 vs 15.7 s, turbo-q5 38.9 vs 77.6 s.
  The server does something costly per request that the cli does not. Suspects: `verbose_json` turning on token
  and word timestamps, or different default decoding settings. S11 should find it before relying on the server;
  the server timings in the table are probably pessimistic for whisper, though not by enough to change the pick.
- **Parakeet memory:** the warm worker's memory grew from 827 MB (first run, `nl-5s`) to 1003 MB on `en-30s`,
  1179 MB on `nl-30s` and 1205 MB on `en-70s-pauses` (the longest), where it stayed (1192–1205 MB over the 10 runs);
  `results/memory-per-run.jsonl` has 209 samples. It did not keep growing in those samples, but a long session was
  not tested. A warm speech host should budget about 1.2 GB.
- **Model load (warm start, not in release → text):** Parakeet 2.5–4.6 s; whisper-server 0.3–3.3 s depending on
  model and on whether the file was cached or scanned.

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
| Output encoding | UTF-8 intact in server JSON and cli JSON: `officiële`, `één` came through, no mojibake. On Anthony's `nl-5s`, base-q5_1 wrote none of één / ideeën / café (WER 54): a model-quality problem, not encoding. Transcripts of private clips are not stored, so the other engines' spelling of these words was not checked by eye; their WER on `nl-5s` is in `results.csv` (Parakeet 7.7). |
| whisper-server cancels on disconnect | **Partly.** Aborting a 180 s request after 1 s: the server logs the abort, but a short request sent right after waited ~6 s longer than normal (baseline 3.6 s, after abort 9.6 s; the full 180 s run takes 45 s). It appears to stop at the next 30 s window, not at once. Measured on a busy machine; not re-timed (the bench does not cover cancel), so S11 checks it on its own. |
| Temporary files | None: no new files in the engine folder, none in `%TEMP%` matching whisper/wav/ggml (server without `--convert`). |
| Non-ASCII folder `Zoë ünï` | **Model path with non-ASCII characters: whisper-cli and whisper-server both crash** (exit `0xC0000409`, nothing logged). **8.3 short names do not exist on this volume** (short-name creation is off), so the expected method fails. **Workaround found here, not used:** starting the engine with `cwd` = the model's folder and a relative `-m` (`-m ggml-base-q5_1.bin`) avoids the crash, but #84's review showed that ggml then loads `ggml-cpu-*.dll` from the model's folder, which is user data (breaks SPEC rule 6). **Decision (D33, Anthony 2026-12-13, option 1):** `cwd` stays the engine folder, and Whisper refuses a non-ASCII model path with a clear message; improvement story #91. A non-ASCII *audio* path works in whisper-cli as is. |
| Auto-detect, Dutch | 10/10 FLEURS Dutch clips detected `nl` (probability 0.51–0.99; one clip only 0.51). Anthony's recordings: `nl-5s` → `nl` (0.83), `nl-30s` → `nl` (0.96), `en-5s` → `en` (0.95). |
| Auto-detect, mixed | jfk (EN, 11 s) + a Dutch sentence (6.5 s), in either order: both detected `nl` (0.89 / 0.86). Whisper picks one language per 30 s window; mixed speech is not handled. |
| Silence | 10 s of digital silence: forced `en` gives **"you"** with `no_speech_prob` 0.00 (filter rule 1 would not catch it; the −50 dBFS pre-check and filter rule 4 do); `nl` and `auto` give nothing. Quiet noise at −50 dBFS: nothing in all three. Parakeet: nothing for both. Anthony's 10 s room recording (`silence-10s`): empty text from whisper (en, nl, auto) and from Parakeet; the VAD found no speech in it. |

Other observations:
- whisper-cli's JSON echoes the model path (`params.model`), which holds the user name: S11 must never log it.
- Server and cli gave slightly different text on one of three Dutch clips with the same settings. The bench measures
  WER for both modes, so this shows up in the table if it matters.
- Tuesday's prep run showed Parakeet doubling its WER on two short FLEURS Dutch clips when given the VAD segment
  (±200 ms padding) instead of the whole clip (6.7 → 13.3, 7.1 → 14.3): possibly the padding clips word edges.
  Under D22 every recording is segmented, so the bench cannot compare against whole clips; on Anthony's clips
  Parakeet's segmented WER was 0 (`en-5s`) and 7.7 (`nl-5s`). Worth a look in S30 if short Dutch dictations lose
  first or last words.

## 4. The bench (`bench.mjs`)

All candidates behind one interface (`lib/engines.mjs`): whisper-server (warm), whisper-cli (per run, load
included), Parakeet through S1d's runner in a child process (warm). Engine warm, one discarded warm-up run.

| Dimension | Values |
|---|---|
| Whisper models | base, small, large-v3-turbo × q5 / q8 |
| Builds | CPU, BLAS |
| Quality | fast (`-bs 2 -bo 2`), accurate (`-bs 5 -bo 5`) |
| `-ac` | off, and sized to the clip (`(seconds + 1) × 50`, max 1500) on the 5 s clips |
| Threads | 4 for everything; 6 and 8 for base-q5_1, small-q5_1, turbo-q5_0 and Parakeet on the 5 s clips |
| Live segmentation | the same pause-cut segments either way (D22; S1d's VAD + cut plan): off = in order after release, on = virtual clock |
| whisper-cli | base-q5_1, small-q5_1, turbo-q5_0 on the 5 s clips, 3 runs: model-load cost (D5) |
| Runs | 10 per clip; early drop to 1 run once a configuration is above twice a limit after 3 runs |

Per run, `results/results.csv` gets: configuration, clip, release → text ms, RTF, WER, detected language, load ms.
Transcripts of private clips are never written. Peak memory per candidate: `results/memory.json`.
`node summarize.mjs` applies the §4.4.1 rule and writes the table; `--write-measured` writes `app/models/measured.json`.

**Release → text time** = the engine work left after the user stops: live off = all segments in order after
release; live on = the tail after the virtual queue (each segment starts at max(previous finish, the moment
its cut is decided)). It leaves out the recorder, filter, formatter and paste (milliseconds) and does not model
CPU contention while recording.

### How it was run (2026-12-12)

```
cd spikes/s1a                                    # S1d merged next to it, `npm ci` done in spikes/s1d
node load.mjs "start: …"                         # background load, before and after each command
node bench.mjs --only "^parakeet/int8/t4$"       # one candidate per command; --config N for one configuration
node bench.mjs --only "^whisper-server/blas/large-v3-turbo-q5_0/t4$" --config 0
…                                                # results.csv committed after each candidate
node summarize.mjs --write-measured              # the rule, results-summary.md, app/models/measured.json
node compare.mjs                                 # -ac, threads, cli vs server
```

## 5. TBD(S1a) answers

| TBD (SPEC) | Answer | Evidence |
|---|---|---|
| Default engine and model (§4.4.1) | Parakeet TDT 0.6B v3 int8 (agrees with D27) | §0a |
| `speech.liveSegments` (§4.4.2, §4.10) | `true`; with it off, Parakeet misses the 30 s limit (2.4 s). With it on it meets it (1.6 s) only thanks to about 1.3 s of trailing silence in `nl-30s`; with a prompt release (under about 0.9 s) it takes about 2.0-2.4 s: open point (Spec question for Anthony) | §0a |
| Pause 500 ms after 3 s of speech (§4.4.2) | kept; other values were not measured | – |
| Language probabilities (§4.4.2 step 6) | whisper-server `verbose_json` has them, keyed by code; Parakeet reports none (D21) | §3 |
| whisper asset (§4.4.3) | BLAS (`whisper-blas-bin-x64.zip`), b5907 | §0b |
| whisper-server vs cli (§4.4.3) | server is usable (no temp files, all fields, cancel at the next window), so it stays; but cli measured faster, and S11 must find the server's extra cost per request | §3, §0b |
| whisper threads (§4.4.3) | 4 | §0b |
| `-ac` (§4.4.3) | off for base and turbo (WER rises); small with `-ac` did not raise WER and meets the 5 s limit with live on, but was only measured on 5 s clips: left open for S11 | §0b |
| Output format (§4.4.3) | whisper-server `verbose_json` | §3 |
| Non-ASCII paths (§4.4.3) | decided (D33): `cwd` stays the engine folder; Whisper refuses a non-ASCII model path (`path_unsupported`). The model-folder `cwd` loads DLLs from user data (#84), so it is not used; 8.3 names are off here. Improvement: #91 | §3; #42 Spec question 1 |
| Parakeet threads (§4.4.4) | 4 | §0b |
| §7 numbers | unchanged: the pick meets every target the bench covers | §0a |
| `app/models/measured.json` | RTF per model (Parakeet 0.13; base 0.27–0.39; small 0.50–0.56; turbo 2.3) | `summarize.mjs` |

The RTF in `measured.json` is the **lower median** (middle run; the lower of two when the count is even) of engine
time / audio time, pooled over the runs on `en-30s` and `nl-30s`. The run counts are unequal because of the early
drop (§0): for `base-q5_1` and `small-q8_0` there is one run per clip, so the value is the lower of the two, which is
the `nl-30s` run (0.269 and 0.501; `en-30s` gave 0.677 and 1.329 for the same configurations). Treat those two
values as one-run figures; `summarize.mjs` also keeps the build (CPU or BLAS) with the lower value.
