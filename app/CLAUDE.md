# Fluister v2 (`app/`)

Agents: read [docs/v2/AGENTS.md](../docs/v2/AGENTS.md) first and follow it. The spec is
[docs/v2/SPEC.md](../docs/v2/SPEC.md); your slice is in [docs/v2/SLICES.md](../docs/v2/SLICES.md).
If this file and those documents disagree, the documents win.

## Commands (run in `app/`)

| Command                                                                                             | What                                                                                   |
| --------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| `npm ci`                                                                                            | install from the lockfile (install scripts only for packages in `allowScripts`)        |
| `npm run verify`                                                                                    | definition of done: typecheck, lint, unit, contract, e2e, build:dir, packaged          |
| `npm run verify:core`                                                                               | cloud sessions: typecheck, lint, unit, contract                                        |
| `npm run test:unit` / `test:contract` / `test:e2e` / `test:packaged` / `test:engine` / `test:local` | one test tier (SPEC §8.2)                                                              |
| `npm run build`                                                                                     | Vite build of main, preloads, workers and renderer pages into `packages/desktop/dist/` |
| `npm run build:dir`                                                                                 | `build`, then `electron-builder --dir` into `packages/desktop/release/win-unpacked/`   |

## Where things go

- Test file names pick the tier: `*.test.ts(x)` unit, `*.contract.test.ts`, `*.engine.test.ts`,
  `*.local.test.ts`, `*.packaged.test.ts`, `*.e2e.ts` (Playwright).
- A renderer page is `packages/desktop/src/<page>/index.html`; the build finds it on its own.
  A preload is `packages/desktop/src/preload/<name>.ts` → `dist/preload/<name>.cjs`.
  A utility-process entry is `packages/desktop/src/workers/<name>.ts` → `dist/workers/<name>.cjs`.
- A new window registers itself with `registerWindowKind()` from `src/main/windows.ts`; the security
  e2e suite iterates the registry, so it is covered automatically.
- Shared test helpers: `app/test-support/` (local HTTP server, fixture loader, network block).
