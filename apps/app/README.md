# walkie: app

The Even G2 app (Vite + TypeScript, SDK 0.0.16, bun). Setting up and running the whole repo, the relay included: see [CONTRIBUTING.md](../../CONTRIBUTING.md).

```sh
bun install
bun run dev      # Vite on :5173; /relay is proxied to a local relay on :8766 (server-node)
bun run build    # tsc --noEmit + vite build into dist/
bun run check    # tsc (tests, oxlint and oxfmt run from the repo root: bun run check there covers everything)
```

The wasm files (`src/platform/sherpa/asr.js|wasm`, not in git) are built as described in [tools/wasm/README.md](../../tools/wasm/README.md). Tests (vitest) run from the repo root: `bunx vitest run apps/app` (`features/room/test/relay-server.test.ts` starts server-node itself; `src/architecture.test.ts` enforces the import rules of `src/` below); the phone screen alone, in happy-dom: `bunx vitest run --project ui` (`src/app/ui/test/*.test.ts`, helpers in `src/app/ui/test/dom.ts`). Tests sit next to the code (`x.ts` + `x.test.ts`; two for one file get a suffix: `localStt.pcm.test.ts`); a test across several files of a module is in that module's `test/` folder, one across modules is in `src/app/test/`.

## Release

```sh
bun run build                       # the default relay is VITE_RELAY_URL from .env.production (a build without it joins the WebView host, not the relay)
bunx evenhub pack app.json dist -o walkie.ehpk --sdk-ver 0.0.16
bunx evenhub upload walkie.ehpk -m "what changed"   # bump the version in app.json first
```

A build stays private until testers are added (`evenhub testers add`, `evenhub promote <version> --to beta`). A public release goes through review in the Even Hub portal. Nothing is uploaded or promoted without the owner's go-ahead.

The `network` permission in `app.json` lists the relay and Hugging Face. Developer mode reaches other hosts too. On an installed beta build a plain `ws://` address on the LAN works, and so does a user-entered `wss://` relay on a host that is not in the whitelist, so the whitelist does not block a user's own relay.

Checked 2026-12-10: beta 0.1.0 installed from Even Hub (no dev server running), Server = a Node relay behind a Cloudflare quick tunnel (`wss://<random>.trycloudflare.com`, not in `app.json`) with an access key. The app joined a room and sent a message, and the relay counted it (the phone showed the daily message counter go down); without the key the relay refused (access denied). Not checked: delivery to a second client (the room had one member).

## `src/`

Dependencies point one way: `main` -> `app` -> `features` -> {`platform`, `shared`}. Features do not know the app layer, and hardly know each other; `app/` connects them. `platform/` imports only `shared/`. The phone screen is spread over the features: each feature draws its own part in `features/<name>/ui/`, and `app/ui` (Solid) assembles them.

What the app knows lives in one store (`features/status`). The controllers in `app/` write it with `store.set({...})`; nothing calls a redraw: the phone screen follows the store by itself, and `app/redraw.ts` follows the store (and language changes) and asks the glasses display for a redraw. The texts both show are pure functions of the state (`features/status/model/status.ts`).

| Folder / file | What |
|---|---|
| `main.ts` | Entry point: the log, then `bootstrap(root)`. |
| `app/` | The composition layer, the only place that knows several features: `bootstrap.ts` (`bootstrap()` = named steps, each created after the parts it needs: `createCore` the store, the phone screen (`mountUi`) and the recognizer (the speech model loads while the bridge connects), `connectDevice` the bridge and the glasses page, `createFeatures` the feed, display, push-to-talk, room and speech settings (the one link back, transcripts to the room, is `talk.sendTo(room)`), `follow` what follows the store, the language, the battery and the glasses' input, `start` the phone's buttons and the saved room; no logic), `redraw.ts` (the one redraw of the glasses: store -> glasses; also `followLanguage`, the glasses menu on a language change), `glassesInput.ts` (tap, menu, foreground/background), and `ui/`, the root of the phone screen: `App.tsx` (`mountUi`), `Bar.tsx`, `Settings.tsx`, `index.ts`, `styles.css` (see below). |
| `features/<name>/` | One feature, with two entry points: `index.ts` (`@/features/x`: `api/ model/ lib/`, no UI framework, loaded by the node tests) and `ui/index.ts` (`@/features/x/ui`: Solid components and signals). See the rules below. |
| `features/room/` | The room and the network. `api/`: `relay.ts` (exports `startRelay(opts)` -> `RelayClient` `{ say, wake, close }`, which puts the parts below together and is silent after `close()`; `RelayOpts` = where and who (`url`, `keys`, `key`, `uid`, `name`) plus the callbacks `RelayEvents`: `onMsg`, `onReset`, `onMembers`, `onNotice`, `onLimit`, `onRefused` (a refused say: its text, so the typed message goes back into the field), `onQuota`, `onUndelivered`, `onState`; and the server address: `checkRelayUrl`, `relayUrl`), `roomStorage.ts` (server, key and room in the bridge storage), `scan.ts` (the room secret from a QR photo). `model/`: `link.ts` (the socket: a state machine `connecting/joining/joined/backoff/failed/closed`, reconnects with backoff, "online" and the app visible again), `ping.ts` (a half-open socket: a ping every 10 s, given up after 15 s unanswered), `frames.ts` (the join frame out, the relay's frames in: joined, msg, limit, error; a refusal retried or fatal), `outbox.ts` (what goes out: long text cut to fit the wire, says not yet echoed, resent after a reconnect), `inbox.ts` (what came in: the position in the room's history, replays dropped), `crypto.ts` (secret -> room id and keys, AES-GCM; a fixed versioned salt, why it is enough and what it leaves to weak typed phrases in its header, pinned by known answers in the test), `roomForm.ts` (`JoinForm`, checking the join form, the room secret scanned from a photo). `lib/`: `room.ts` (the room's life: join, leave, switch, rejoin at startup), `roomLink.ts` (the room's link: a join waits for the keys and the user info, then starts the relay; a join still waiting is aborted by the next one, the relay is closed by it), `roomEvents.ts` (what the relay reports -> store and feed; a refused typed message goes back into the field). `ui/`: `Join.tsx` (the join screen) with `joinForm.ts` (the fields), `QrSheet.tsx` (the room QR code), `Say.tsx` (the message field and its draft). |
| `features/speech/` | Walkie-talkie and recognition. `api/`: `modelStore.ts` (catalog, Hugging Face, IndexedDB), `modelFiles.ts` (the models on the phone: download with progress and cancel, delete), `speechChoice.ts` (`loadSpeechChoice()`: the chosen model and Whisper language, saved on the phone; which change restarts the recognizer; the 0.0.1 upgrade). `model/`: `stt.ts` (recognizer interface), `transcript.ts` (which answer belongs to which chunk, cancelled ones dropped, the text joined once whole), `energy.ts`, `label.ts` (model language label), `speechView.ts` (the types the model sheet and the app share: `SpeechView`, `SpeechActions`). `lib/`: `ptt.ts` (record on tap, 2 minute limit), `recognizer.ts` (the speech model: phases `unchosen/loading/ready/missing/failed`, a replaced model's late loading is ignored, errors straight into the store), `talk.ts` (the push-to-talk bound to the recognizer in one place: text and failures one way, begin/end/cancel the other; a new recording clears the errors, a model change cancels the recording), `speechSettings.ts` (`createSpeechSettings`: the model sheet; it tells the sheet through `ui.speech` and returns the sheet's actions, connected as `intents.speech`), `localStt.ts` (the recognizer on the phone: the recording cut into chunks at pauses, the worker), `worker.ts` (sherpa-onnx in a Web Worker). `ui/`: `Models.tsx` (the model sheet and the speech chip), `ModelRow.tsx`, `FindModels.tsx`, `speechModels.ts` (`createSpeechModels`: the signals of `SpeechView` and the sheet's `SpeechActions`). |
| `features/glasses/` | The glasses display. `api/`: `glassesDevice.ts` (the glasses page, the battery), `alertPref.ts` (the alert preference), `writer.ts` (writes into the containers: skips an unchanged text, a failed write is drawn again with a growing delay, a refused body halves the byte budget). `model/`: `page.ts` (two containers and the menu), `feedView.ts` (pure: the rows, history pages, the count of hidden messages and its mark, the header line for a view), `rows.ts` (pixel-width wrapping and the right end of the header, cleaning untrusted text, UTF-8 bytes), `events.ts` (glasses event routing). `lib/`: `display.ts` (`createDisplay`: what the reader does: flipping at the edges (false swipes after a write and bounces ignored), back to the live page, hiding the text, a new menu), `painter.ts` (the one view `live/history/hidden` and its one debounced redraw: the sooner one wins, the feed counted as seen, a failed write drawn again). The feed comes from `features/messages` with its `generation` (bumped when the feed is cleared: another room, a server reset) and the count of messages `added`: a replaced feed is not new to the hidden-text count. |
| `features/messages/` | `model/message.ts` (`RelayMsg`), `lib/messages.ts` (the feed of the last 100 messages, drawn on the phone through `ui.showFeed`), `ui/Feed.tsx` (the feed on the phone). |
| `features/status/` | `ui/useStore.ts` (the app store as a signal, `select()` for one part of it). `model/`: `store.ts` (`createStore`: get, set by patch, subscribe), `model.ts` (the `State` type, its first value, derived values: the error shown, the note, the daily limit), `status.ts` (pure: `glassesHeader(state, now, view)` and `phoneStatus(state, now)` as data). |
| `platform/` | `bridge.ts`: one queue for the bridge calls that must not overlap (page rebuilds and text updates, bridge storage, user info). The mic (`audioControl`), the battery (`getDeviceInfo`), the camera and the album call the bridge directly: the mic must not wait up to 8 s behind a hung render. `sherpa/`: the generated `asr.js` / `asr.wasm` (git-ignored) and their types. |
| `shared/` | Modules, each a folder with `index.ts`, imported as `@/shared/<name>`. `i18n` (`i18n.ts`: language and clock preferences, `t`; `en.ts`, `ru.ts`: the interface texts), `log`, `utils` (`util.ts`: `utcDay`, `abortable`, `fallbackUid`; `timers.ts`: timers cancelled together, `createSoonest`: one run waiting, the sooner one wins; `teardown.ts`: what stops when the page goes away), `ui-kit` (the small Solid components and DOM helpers: `Button`, `Sheet`, `Seg`, `Progress`, `Check`, `icons`, `copied`, `dom`, `text`). |

Rules (checked by `architecture.test.ts`):

- Imports go one way: `app` -> `features` -> `platform`, `shared`. `platform` imports only `platform` and `shared`, `shared` only `shared`.
- Another module is imported only through its `index.ts` with the alias `@/`: `@/features/room`, `@/features/room/ui`, `@/shared/i18n`, `@/app/ui`. `@/platform/bridge` is a plain file. The alias is set in `tsconfig.json` (paths), `vite.config.ts` and the root `vitest.config.mts`.
- Inside a module imports are relative and point at files (not at the module's own `index.ts`).
- A feature has `index.ts` and only the folders `api/ model/ lib/ ui/` (and `test/` for tests across its files), one level deep. `api/` talks to the outside (the relay socket, bridge storage, IndexedDB, the network). `model/` is plain code: types, pure functions, protocol rules. `lib/` holds the controllers and factories (`create*`). `ui/` is the phone screen's part of the feature: Solid components and signals.
- `shared/` is made of modules (a folder with `index.ts`), no loose files.
- No UI in non-UI code: `api/ model/ lib/` never import `ui/`, and the `ui` entry (`@/features/x/ui`) is imported only by `app/` or by another feature's `ui/`. So `@/features/x` loads without Solid in the node tests.
- No cycles among the features and the shared modules.
- Tests follow the layers too (a test in a feature does not import `app/`; such a test is in `app/`), use `@/` across modules, and may import any file of another module (not only its `index.ts`) to build their rig. Code never imports a test.

## The phone screen (`app/ui/` and `features/<name>/ui/`)

Solid 2 (`solid-js`, `@solidjs/web`, `@solidjs/vite-plugin`), no UI library: small components on plain CSS with the Even Hub phone tokens (dark and light palettes as `light-dark()` tokens, yellow accent, 4/8 px grid). The theme follows the phone; Settings can force one (`shared/ui-kit/theme.ts`, `data-theme` on `<html>`).

```
app/ui/
  index.ts        the public face: mountUi and the types app/ uses
  App.tsx         mountUi(root, { store }) -> { connect(intents), fillForm, putBack, showFeed, speech }; the root component
  Bar.tsx, Settings.tsx
  styles.css
  test/           the screen's tests in happy-dom (dom.ts: mount, find, press) 
features/room/ui/       Join (+ joinForm.ts: the fields), QrSheet, Say
features/speech/ui/     Models, ModelRow, FindModels, speechModels.ts (the speech models as speechSettings.ts tells them (SpeechView), the sheet's actions (SpeechActions))
features/messages/ui/   Feed
features/status/ui/     useStore.ts (the app store as a signal, select() for one part of it)
shared/ui-kit/          Button (every <button>: type="button" by default, variant ghost|tool|icon, small; the rest by class), Sheet (native <dialog>), Seg (radio group), Progress, Check (the check code), icons, copied;
                        dom (viewport, fields kept in view, hold tooltips, backdrop tap, clipboard), text (t() and worded(): the words follow the language and the clock format)
```

- Data comes in from the store (`useStore` + `select` from `@/features/status/ui`, `phoneStatus` from `@/features/status`) or through what `mountUi` returns: `showFeed` (handed to `features/messages`) and `speech.show` / `speech.progress` (handed to `features/speech`'s `createSpeechSettings`); their signals are made in `mountUi` and passed down as props. What the user does goes out through `intents` (`join`, `leave`, `say`, `scan`, `speech`), connected with `ui.connect()` once the controllers exist. A tap before that does nothing.
- Native state stays native: a `<dialog>` or `<details>` keeps its own open state and is opened through a ref (`createSheet()`); typed text is a signal (the join fields, the message draft) so the app can fill it (`fillForm`, `putBack`).
- Solid 2 applies writes in a microtask (`flush()` applies them now). The tests draw pending updates before they look (`redraw()` in `app/ui/test/dom.ts`).

Files in the app root: `app.json` (manifest: `network` permission with the relay and Hugging Face whitelist, `camera` for reading a room QR code, `g2-microphone`), `.env.example` (`VITE_RELAY_URL`, the default relay), the store icon, texts and screenshots live in `assets/` (`icon.png`, `store/description.md`, `store/release-notes.md`, `store/screenshots/`).

## Code style

oxlint (`.oxlintrc.json` in the repo root) enforces the structure, not only correctness; `bun run check` fails on any of it. The rules and why:

- `curly: all`: every `if`/`else`/`for`/`while` body in braces, also a one-line `if (x) { return }`. A body cannot silently grow out of its branch.
- Blank lines (`@stylistic/padding-line-between-statements`, an ESLint plugin loaded through oxlint `jsPlugins`; oxlint and oxfmt have no such rule): before and after every block (`if`, `for`, `while`, `switch`, `try`, a function, a multi-line arrow), before `return`, after the imports. The blocks of a function read as paragraphs.
- Size: a function at most 60 lines (`max-lines-per-function`, blank lines and comments not counted), 25 statements (`max-statements`), complexity 12, nesting depth 3, 3 nested callbacks, 4 parameters (`max-params`); a file at most 300 lines (`max-lines`). Above that a function is cut into named steps, nesting is flattened with an early `return`.
- Readability: `no-nested-ternary`, `no-negated-condition`, `no-else-return`, `no-lonely-if`, `no-shadow`, `prefer-const`, `no-param-reassign` (a parameter is not reassigned; changing an object passed in is allowed), `no-use-before-define` (functions may be declared below their use: the file reads top-down, helpers last).

Tests (`*.test.ts`, `test/` folders) are exempt from the size rules (`describe` blocks are long by nature); braces and blank lines apply there too. A factory keeps its state and short inner functions in one closure; a longer one is cut by responsibility (`features/room/api/relay.ts` = `link.ts` + `ping.ts` + `frames.ts` + `outbox.ts` + `inbox.ts`), not into helpers for the line count. Two state machines stay whole on purpose, so that the table of transitions at the top of the file and the code are read on one screen: `createPtt` (`features/speech/lib/ptt.ts`) and `createLink` (`features/room/model/link.ts`) carry `// oxlint-disable-next-line eslint/max-lines-per-function -- <reason>`. Any other exception is such a comment, with the reason after `--`.

Braces and blank lines are fixed by the linter itself; formatting is oxfmt's:

```sh
bunx oxlint --fix            # from the repo root: braces, blank lines, prefer-const ...
bunx oxfmt                   # then the formatting
bun run check                # typecheck, oxlint, oxfmt --check, tests
```
