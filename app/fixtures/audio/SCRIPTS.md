# Fixture recording scripts

The texts to read for the private test recordings (SPEC §8.3, §8.3a). The recordings stay **outside the repository**
(it is public): save them in `%USERPROFILE%\Documents\fluister-fixtures\` (or the folder in
`FLUISTER_PRIVATE_FIXTURES`) under the file names below. `manifest.json` lists them with `private: true`; tests that
need them report `ENVIRONMENT-SKIPPED` when they are absent.

**How to record:** any quiet room, normal voice, normal distance from the laptop microphone. WAV if Sound Recorder
offers it. Leave about half a second of quiet before and after speaking.

| File | Language | What to say |
|---|---|---|
| `en-5s.wav` | English | Please send the quarterly report to Maria before Friday, thanks. |
| `nl-5s.wav` | Dutch | Ik heb één idee voor het café, en twee ideeën voor de demo. |
| `en-30s.wav` | English | the **en-30s** text below |
| `nl-30s.wav` | Dutch | the **nl-30s** text below |
| `en-70s-pauses.wav` | English | the **en-70s-pauses** text below, with three pauses of about 3 seconds |
| `silence-10s.wav` | – | 10 seconds of the quiet room; say nothing |

**en-30s**

> This morning I took the half past eight train. It was delayed, so I had a coffee on the platform and read my
> email. After that I walked to the office. It was raining a little, but that didn't matter. At ten I had a meeting
> about the planning for next week.

**nl-30s**

> Vanochtend heb ik de trein van half negen genomen. Hij was vertraagd, dus ik heb op het perron een kop koffie
> gedronken en mijn e-mail gelezen. Daarna ben ik naar kantoor gelopen. Het regende een beetje, maar dat maakte niet
> uit. Om tien uur had ik een overleg over de planning voor volgende week.

**en-70s-pauses**

> This morning I took the half past eight train. It was delayed, so I had a coffee on the platform and read my
> email. After that I walked to the office. It was raining a little, but that didn't matter. At ten I had a meeting
> about the planning for next week.
>
> *(pause about 3 seconds)*
>
> The meeting ran long. We agreed to move the launch by one week and to test the new version with five customers
> first.
>
> *(pause about 3 seconds)*
>
> In the afternoon I wrote the summary, sent it to the team, and booked a room for Thursday at two.
>
> *(pause about 3 seconds)*
>
> Send me a message if anything changes.

The public clip `jfk.wav` (English, public domain) is in this folder; it is copied from the whisper.cpp submodule
(`vendor/whisper.cpp/samples/`) because worktrees do not check out submodules.
