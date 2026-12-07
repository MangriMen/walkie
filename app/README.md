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

Dependencies point downward: `main` -> `app` -> everything else. Modules below `app/` hardly know each other; `app/` connects them.

| Folder / file | What |
|---|---|
| `main.ts` | Entry point: builds the parts and connects them. No logic. |
| `app/` | Glue: `state.ts` (what is known now), `status.ts` (glasses header and phone status line derived from the state), `messages.ts` (last 100 messages), `room.ts` (joining, relay, bridge storage), `recognizer.ts` (start and restart of the speech model), `speechSettings.ts` (choose, download, delete models), `glassesInput.ts` (tap, menu, foreground/background). |
| `glasses/` | Glasses: `page.ts` (two containers and the menu), `queue.ts` (one queue for bridge calls), `display.ts` (feed pages, flipping at the edges), `rows.ts` (pixel-width wrapping, cleaning untrusted text), `events.ts` (glasses event routing). |
| `room/` | Network: `relay.ts` (relay client, reconnects, splitting long text), `crypto.ts` (secret -> room id and keys, AES-GCM). |
| `speech/` | Walkie-talkie: `ptt.ts` (record on tap, 2 minute limit), `label.ts` (model language label). |
| `asr/` | Recognition engine: `modelStore.ts` (catalog, Hugging Face, IndexedDB), `worker.ts` (sherpa-onnx in a Web Worker), `localStt.ts`, `stt.ts` (recognizer interface). |
| `ui/` | Phone screen: `index.ts` (header, join, typed input, settings), `models.ts` (model sheet), `feed.ts`, `styles.ts`, `dom.ts`. Only `ui` is imported from outside. |
| `shared/` | `i18n.ts` (en/ru), `util.ts`, `types.ts` (`RelayMsg`). |

Files in the app root: `app.json` (manifest: `network` permission with the relay and Hugging Face whitelist, `g2-microphone`), `.env.example` (`VITE_RELAY_URL`, the default relay), the store icon, texts and screenshots live in `../assets/`.
