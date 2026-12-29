# D39: how speech is cut, and what it does to the text

Runs the app's own pipeline (VAD, cuts, Parakeet, filter, tidy join, formatter) on hesitant speech and counts what goes
wrong. Results and the choice are in `docs/v2/DECISIONS.md` (D39).

```powershell
node spikes/d39/measure.mjs syn 3000
```

- First argument: `syn` (three synthetic English clips, made on first use), `en` or `nl` (the private read-aloud fixtures and
  FLEURS, with pauses of 1.5–4 s inserted at quiet spots), or `think` (`think-en.wav` and `think-nl.wav` in the private
  fixtures folder, real thinking aloud: no expected text, so it prints the text to read instead of counting).
- Then the least speech before a cut (ms); the app uses 3000. Shortening the silences inside a segment was measured too and
  taken out again: see D39 for the numbers and the commit.
- Needs `npm ci` in `app/` and the installed app's models (or `FLUISTER_MODELS`). One run takes about a minute.
- "wait" is estimated from 0.125 × audio length + 30 ms per segment, measured on the demo laptop.
