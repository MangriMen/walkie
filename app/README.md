# walkie: app

The Even G2 app (Vite + TypeScript, SDK 0.0.16, bun). Running, building the `.ehpk` and the relay: see the [root README](../README.md).

```sh
bun install
bun run dev      # Vite on :5173; /relay is proxied to a local relay on :8766 (server-node)
bun run build    # tsc --noEmit + vite build into dist/
bun run check    # tsc (tests, oxlint and oxfmt run from the repo root: bun run check there covers everything)
```

The wasm files (`src/asr/sherpa/asr.js|wasm`, not in git) are built as described in [wasm/README.md](../wasm/README.md). Tests (vitest) run from the repo root: `bunx vitest run app` (`relay.test.ts` starts server-node itself).

## `src/`

Dependencies point one way: `main` -> `app` -> {`room`, `asr`, `speech`, `glasses`, `ui`, `platform`} -> `state` -> `shared`. Modules below `app/` hardly know each other; `app/` connects them. `state/` imports only `shared/`.

What the app knows lives in one store (`state/`). The controllers in `app/` write it with `store.set({...})`; nothing calls a redraw: `app/redraw.ts` follows the store (and language changes) and draws the phone status line (once per frame) and asks the glasses display for a redraw. The texts both show are pure functions of the state (`state/status.ts`).

| Folder / file | What |
|---|---|
| `main.ts` | Entry point, read top to bottom: the store and the recognizer (the speech model loads while the bridge connects), the adapters, the controllers, what follows the store. Each part is created after the parts it needs; the one link back (transcripts go to the room, the room stops the push-to-talk) is `talk.sendTo(room)`. No logic. |
| `app/` | Glue: `redraw.ts` (the one redraw: store -> phone and glasses), `messages.ts` (last 100 messages), `room.ts` (the room's life: join, leave, switch, rejoin at startup; a join waiting for the keys is aborted by the next one), `roomEvents.ts` (what the relay reports -> store and feed), `roomStorage.ts` (server, key and room in the bridge storage), `roomForm.ts` (checking the join form, the room secret scanned from a photo, a refused typed message back into the field), `recognizer.ts` (the speech model: phases `unchosen/loading/ready/missing/failed`, a replaced model's late loading is ignored, errors straight into the store), `talk.ts` (the push-to-talk bound to the recognizer in one place: text and failures one way, begin/end/cancel the other; a new recording clears the errors, a model change cancels the recording), `speechSettings.ts` (`loadSpeechChoice()`: the chosen model and Whisper language; `createSpeechSettings`: choose, download, delete models), `glassesDevice.ts` (the glasses page, the battery), `glassesInput.ts` (tap, menu, foreground/background). `redraw.ts` also has `followLanguage` (the feed and the glasses menu on a language change). |
| `state/` | `store.ts` (`createStore`: get, set by patch, subscribe), `model.ts` (the `State` type, its first value, derived values: the error shown, the note, the daily limit), `status.ts` (pure: `glassesHeader(state, now, view)` and `phoneStatus(state, now)` as data). |
| `glasses/` | Glasses: `page.ts` (two containers and the menu), `display.ts` (`createDisplay`: one view `live/history/hidden`, one debounced redraw, flipping at the edges), `feedView.ts` (pure: the rows, history pages, the count of hidden messages and its mark, the header line for a view), `writer.ts` (writes into the containers: skips an unchanged text, a failed write is drawn again with a growing delay, a refused body halves the byte budget), `rows.ts` (pixel-width wrapping and the right end of the header, cleaning untrusted text, UTF-8 bytes), `events.ts` (glasses event routing). The feed comes from `app/messages.ts` with its `generation` (bumped when the feed is cleared: another room, a server reset) and the count of messages `added`: a replaced feed is not new to the hidden-text count. |
| `platform/` | `bridge.ts`: one queue for the bridge calls that must not overlap (page rebuilds and text updates, bridge storage, user info). The mic (`audioControl`), the battery (`getDeviceInfo`), the camera and the album call the bridge directly: the mic must not wait up to 8 s behind a hung render. |
| `room/` | Network: `relay.ts` (relay client: a link state machine `connecting/joining/joined/backoff/failed/closed`, reconnects, splitting long text; silent after `close()`), `crypto.ts` (secret -> room id and keys, AES-GCM). |
| `speech/` | Walkie-talkie: `ptt.ts` (record on tap, 2 minute limit), `label.ts` (model language label). |
| `asr/` | Recognition engine: `modelStore.ts` (catalog, Hugging Face, IndexedDB), `worker.ts` (sherpa-onnx in a Web Worker), `localStt.ts`, `stt.ts` (recognizer interface). |
| `ui/` | Phone screen: `index.ts` (header, join, typed input, settings), `models.ts` (model sheet), `feed.ts`, `styles.ts`, `dom.ts`. Only `ui` is imported from outside. |
| `shared/` | `i18n.ts` (en/ru), `util.ts` (`utcDay`, `abortable`, `fallbackUid`), `timers.ts` (timers cancelled together), `teardown.ts` (what stops when the page goes away), `types.ts` (`RelayMsg`, `JoinForm`). |

Files in the app root: `app.json` (manifest: `network` permission with the relay and Hugging Face whitelist, `g2-microphone`), `.env.example` (`VITE_RELAY_URL`, the default relay), the store icon, texts and screenshots live in `../assets/`.
