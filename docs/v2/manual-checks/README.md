# Manual checks

One file per slice that touches hardware or visuals: `SNN.md`. At most 8 steps and 10 minutes.
Run from the pull request's `win-unpacked.zip` artifact. Post the result as a comment on the pull request.

Template:

```markdown
# SNN: <slice title>, manual check

Build: <PR number and artifact> · Time needed: <minutes>

| # | Step | Expected | Log evidence (event in fluister.log) |
|---|---|---|---|
| 1 | … | … | … |

Result: pass / fail (step numbers + what happened)
```

Use the fixed phrases from SPEC §8.3a when a step involves speaking.
