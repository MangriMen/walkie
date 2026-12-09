# walkie: app

The Even G2 app (Vite + TypeScript, SDK 0.0.16, bun). Running, building the `.ehpk` and the relay: see the [root README](../README.md).

```sh
bun install
bun run dev      # Vite on :5173; /relay is proxied to a local relay on :8766 (server-node)
bun run build    # tsc --noEmit + vite build into dist/
bun run check    # tsc (tests, oxlint and oxfmt run from the repo root: bun run check there covers everything)
```

The wasm files (`src/asr/sherpa/asr.js|wasm`, not in git) are built as described in [wasm/README.md](../wasm/README.md). Tests (vitest) run from the repo root: `bunx vitest run app` (`relay.test.ts` starts server-node itself); the phone screen alone, in happy-dom: `bunx vitest run --project ui` (`test/ui-*.test.ts`, helpers in `test/ui-dom.ts`).

## `src/`

Dependencies point one way: `main` -> `app` -> {`room`, `asr`, `speech`, `glasses`, `ui`, `platform`} -> `state` -> `shared`. Modules below `app/` hardly know each other; `app/` connects them. `state/` imports only `shared/`.

What the app knows lives in one store (`state/`). The controllers in `app/` write it with `store.set({...})`; nothing calls a redraw: the phone screen (`ui/`, Solid) follows the store by itself, and `app/redraw.ts` follows the store (and language changes) and asks the glasses display for a redraw. The texts both show are pure functions of the state (`state/status.ts`).

| Folder / file | What |
|---|---|
| `main.ts` | Entry point, read top to bottom: the store and the phone screen (`mountUi`; its buttons are connected last, once the controllers exist), the recognizer (the speech model loads while the bridge connects), the adapters, the controllers, what follows the store. Each part is created after the parts it needs; the one link back (transcripts go to the room, the room stops the push-to-talk) is `talk.sendTo(room)`. No logic. |
| `app/` | Glue: `redraw.ts` (the one redraw of the glasses: store -> glasses), `messages.ts` (last 100 messages, drawn on the phone through `ui.showFeed`), `room.ts` (the room's life: join, leave, switch, rejoin at startup), `roomLink.ts` (the room's link: a join waits for the keys and the user info, then starts the relay; a join still waiting is aborted by the next one, the relay is closed by it), `roomEvents.ts` (what the relay reports -> store and feed), `roomStorage.ts` (server, key and room in the bridge storage), `roomForm.ts` (checking the join form, the room secret scanned from a photo, a refused typed message back into the field), `recognizer.ts` (the speech model: phases `unchosen/loading/ready/missing/failed`, a replaced model's late loading is ignored, errors straight into the store), `talk.ts` (the push-to-talk bound to the recognizer in one place: text and failures one way, begin/end/cancel the other; a new recording clears the errors, a model change cancels the recording), `speechSettings.ts` (`createSpeechSettings`: the model sheet; it tells the sheet through `ui.speech` and returns the sheet's actions, connected as `intents.speech`), `speechChoice.ts` (`loadSpeechChoice()`: the chosen model and Whisper language, saved on the phone; which change restarts the recognizer; the 0.0.1 upgrade), `modelFiles.ts` (the models on the phone: download with progress and cancel, delete), `glassesDevice.ts` (the glasses page, the battery), `glassesInput.ts` (tap, menu, foreground/background). `redraw.ts` also has `followLanguage` (the glasses menu on a language change). |
| `state/` | `store.ts` (`createStore`: get, set by patch, subscribe), `model.ts` (the `State` type, its first value, derived values: the error shown, the note, the daily limit), `status.ts` (pure: `glassesHeader(state, now, view)` and `phoneStatus(state, now)` as data). |
| `glasses/` | Glasses: `page.ts` (two containers and the menu), `display.ts` (`createDisplay`: what the reader does: flipping at the edges (false swipes after a write and bounces ignored), back to the live page, hiding the text, a new menu), `painter.ts` (the one view `live/history/hidden` and its one debounced redraw: the sooner one wins, the feed counted as seen, a failed write drawn again), `feedView.ts` (pure: the rows, history pages, the count of hidden messages and its mark, the header line for a view), `writer.ts` (writes into the containers: skips an unchanged text, a failed write is drawn again with a growing delay, a refused body halves the byte budget), `rows.ts` (pixel-width wrapping and the right end of the header, cleaning untrusted text, UTF-8 bytes), `events.ts` (glasses event routing). The feed comes from `app/messages.ts` with its `generation` (bumped when the feed is cleared: another room, a server reset) and the count of messages `added`: a replaced feed is not new to the hidden-text count. |
| `platform/` | `bridge.ts`: one queue for the bridge calls that must not overlap (page rebuilds and text updates, bridge storage, user info). The mic (`audioControl`), the battery (`getDeviceInfo`), the camera and the album call the bridge directly: the mic must not wait up to 8 s behind a hung render. |
| `room/` | Network: `relay.ts` (relay client `startRelay`: puts the parts below together; silent after `close()`; the server address), `link.ts` (the socket: a state machine `connecting/joining/joined/backoff/failed/closed`, reconnects with backoff, "online" and the app visible again), `ping.ts` (a half-open socket: a ping every 10 s, given up after 15 s unanswered), `frames.ts` (the join frame out, the relay's frames in: joined, msg, limit, error; a refusal retried or fatal), `outbox.ts` (what goes out: long text cut to fit the wire, says not yet echoed, resent after a reconnect), `inbox.ts` (what came in: the position in the room's history, replays dropped), `crypto.ts` (secret -> room id and keys, AES-GCM), `scan.ts` (the room secret from a QR photo). |
| `speech/` | Walkie-talkie: `ptt.ts` (record on tap, 2 minute limit), `label.ts` (model language label). |
| `asr/` | Recognition engine: `modelStore.ts` (catalog, Hugging Face, IndexedDB), `worker.ts` (sherpa-onnx in a Web Worker), `localStt.ts` (the recognizer on the phone: the recording cut into chunks at pauses, the worker), `transcript.ts` (which answer belongs to which chunk, cancelled ones dropped, the text joined once whole), `stt.ts` (recognizer interface). |
| `ui/` | Phone screen in Solid 2 (JSX), see below. Only `ui` (`index.ts`) is imported from outside. |
| `shared/` | `i18n.ts` (language and clock preferences, `t`), `strings/en.ts`, `strings/ru.ts` (the interface texts), `util.ts` (`utcDay`, `abortable`, `fallbackUid`), `timers.ts` (timers cancelled together; `createSoonest`: one run waiting, the sooner one wins), `teardown.ts` (what stops when the page goes away), `types.ts` (`RelayMsg`, `JoinForm`). |

## The phone screen (`ui/`)

Solid 2 (`solid-js`, `@solidjs/web`, `@solidjs/vite-plugin`), no UI library: small components on plain CSS with the Even Hub phone tokens (dark palette, yellow accent, 4/8 px grid).

```
ui/
  index.ts        the public face: mountUi and the types app/ uses
  App.tsx         mountUi(root, { store }) -> { connect(intents), fillForm, putBack, showFeed, speech }; the root component
  useStore.ts     the app store as a signal (subscribe/unsubscribe), select() for one part of it
  speech.ts       the speech models as app/speechSettings.ts tells them (SpeechView), the sheet's actions (SpeechActions)
  text.ts         t() and worded(): the words follow the language and the clock format
  dom.ts          viewport, fields kept in view, hold tooltips, backdrop tap, clipboard
  styles.css
  components/     Sheet (native <dialog>), Seg (radio group), Progress, Check (the check code), icons, copied
  screens/        Bar, Join (+ joinForm.ts: the fields), Feed, Say, QrSheet, Settings, Models, ModelRow, FindModels
```

- Data comes in from the store (`useStore` + `select`, `phoneStatus` from `state/status.ts`) or through what `mountUi` returns: `showFeed` (handed to `app/messages.ts`) and `speech.show` / `speech.progress` (handed to `app/speechSettings.ts`); their signals are made in `mountUi` and passed down as props. What the user does goes out through `intents` (`join`, `leave`, `say`, `scan`, `speech`), connected with `ui.connect()` once the controllers exist. A tap before that does nothing.
- Native state stays native: a `<dialog>` or `<details>` keeps its own open state and is opened through a ref (`createSheet()`); typed text is a signal (the join fields, the message draft) so the app can fill it (`fillForm`, `putBack`).
- Solid 2 applies writes in a microtask (`flush()` applies them now). The tests draw pending updates before they look (`redraw()` in `test/ui-dom.ts`).

Files in the app root: `app.json` (manifest: `network` permission with the relay and Hugging Face whitelist, `g2-microphone`), `.env.example` (`VITE_RELAY_URL`, the default relay), the store icon, texts and screenshots live in `../assets/`.

## Code style

oxlint (`.oxlintrc.json` in the repo root) enforces the structure, not only correctness; `bun run check` fails on any of it. The rules and why:

- `curly: all`: every `if`/`else`/`for`/`while` body in braces, also a one-line `if (x) { return }`. A body cannot silently grow out of its branch.
- Blank lines (`@stylistic/padding-line-between-statements`, an ESLint plugin loaded through oxlint `jsPlugins`; oxlint and oxfmt have no such rule): before and after every block (`if`, `for`, `while`, `switch`, `try`, a function, a multi-line arrow), before `return`, after the imports. The blocks of a function read as paragraphs.
- Size: a function at most 60 lines (`max-lines-per-function`, blank lines and comments not counted), 25 statements (`max-statements`), complexity 12, nesting depth 3, 3 nested callbacks, 4 parameters (`max-params`); a file at most 300 lines (`max-lines`). Above that a function is cut into named steps, nesting is flattened with an early `return`.
- Readability: `no-nested-ternary`, `no-negated-condition`, `no-else-return`, `no-lonely-if`, `no-shadow`, `prefer-const`, `no-param-reassign` (a parameter is not reassigned; changing an object passed in is allowed), `no-use-before-define` (functions may be declared below their use: the file reads top-down, helpers last).

Tests (`*/test/**`, `test/`) are exempt from the size rules (`describe` blocks are long by nature); braces and blank lines apply there too. A factory keeps its state and short inner functions in one closure; a longer one is cut by responsibility (`room/relay.ts` = `link.ts` + `ping.ts` + `frames.ts` + `outbox.ts` + `inbox.ts`), not into helpers for the line count. Two state machines stay whole on purpose, so that the table of transitions at the top of the file and the code are read on one screen: `createPtt` (`speech/ptt.ts`) and `createLink` (`room/link.ts`) carry `// oxlint-disable-next-line eslint/max-lines-per-function -- <reason>`. Any other exception is such a comment, with the reason after `--`.

Braces and blank lines are fixed by the linter itself; formatting is oxfmt's:

```sh
bunx oxlint --fix            # from the repo root: braces, blank lines, prefer-const ...
bunx oxfmt                   # then the formatting
bun run check                # typecheck, oxlint, oxfmt --check, tests
```
