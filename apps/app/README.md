# walkie: app

The Even G2 app (Vite + TypeScript, Solid 2 for the phone screen, SDK 0.0.16, bun). Running the whole repo, the relay included, and releasing: see [CONTRIBUTING.md](../../CONTRIBUTING.md).

```sh
bun install
bun run dev      # Vite on :5173; /relay is proxied to a local relay on :8766 (server-node)
bun run build    # tsc --noEmit + vite build into dist/
bun run check    # tsc only; the repo root `bun run check` covers everything
```

The wasm files (`src/platform/sherpa/asr.js|wasm`, not in git) are built as described in [tools/wasm/README.md](../../tools/wasm/README.md). Tests are vitest, run from the repo root: `bunx vitest run apps/app`; the phone screen alone, in happy-dom: `bunx vitest run --project ui`. Tests sit next to the code (`x.ts` + `x.test.ts`); a test across several files of a module is in that module's `test/` folder, one across modules in `src/app/test/`.

The `network` permission in `app.json` lists the relay and Hugging Face. The whitelist does not block a user's own relay on an installed build: a `wss://` relay entered in the app works too. Store icon, listing texts and screenshots are in `assets/`.

## `src/`

Dependencies point one way: `main` -> `app` -> `features` -> {`platform`, `shared`}. Features do not know the app layer and hardly know each other; `app/` connects them. All the app knows lives in one store (`features/status`): controllers write it, the phone screen and the glasses display follow it.

| Folder | What |
|---|---|
| `app/` | Composition: `bootstrap.ts` builds the parts in order, `redraw.ts` draws the glasses from the store, `glassesInput.ts` handles taps and the menu, `ui/` is the root of the phone screen |
| `features/room/` | The room and the network: relay socket, reconnects, encryption (`model/crypto.ts`), join form, QR |
| `features/speech/` | Push-to-talk and the on-device recognizer, model download and choice |
| `features/glasses/` | The glasses display: pages, rows, the writer |
| `features/messages/` | The feed of the last 100 messages |
| `features/status/` | The app store and the texts derived from it |
| `platform/` | `bridge.ts` (the Even bridge calls that must not overlap), `sherpa/` (generated wasm) |
| `shared/` | `i18n`, `log`, `utils`, `ui-kit` (small Solid components) |

Rules, checked by `src/architecture.test.ts`:

- Imports go one way: `app` -> `features` -> `platform`, `shared`. `platform` imports only `platform` and `shared`, `shared` only `shared`. No cycles.
- Another module is imported only through its `index.ts` with the alias `@/` (`@/features/room`, `@/features/room/ui`, `@/shared/i18n`); `@/platform/bridge` is a plain file. The alias is set in `tsconfig.json`, `vite.config.ts` and the root `vitest.config.mts`. Inside a module imports are relative and point at files.
- A feature has `index.ts` and only `api/ model/ lib/ ui/` (and `test/`). `api/` talks to the outside, `model/` is plain code, `lib/` holds controllers and factories, `ui/` is the feature's part of the phone screen.
- No UI in non-UI code: `api/ model/ lib/` never import `ui/`; `@/features/x/ui` is imported only by `app/` or another feature's `ui/`.
- `shared/` is made of modules (a folder with `index.ts`).

The phone screen is Solid 2 on plain CSS with the Even Hub tokens; the theme follows the phone and Settings can force one.

## Code style

oxlint (`.oxlintrc.json` in the repo root) enforces structure, not only correctness: braces on every `if`, padding lines, short functions and files, no nested ternaries. These are errors: split the code instead of disabling a rule. The few exceptions (the state machines `createPtt` and `createLink`) carry `// oxlint-disable-next-line <rule> -- <reason>`; any new one needs the same.

```sh
bunx oxlint --fix   # from the repo root: braces, blank lines, prefer-const ...
bunx oxfmt          # then the formatting
```
