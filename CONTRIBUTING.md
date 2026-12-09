# Development

A bun workspace. Requirements: [bun](https://bun.sh), Node ≥ 22.18 (runs `.ts` directly), the speech-recognition wasm files (build: [tools/wasm/README.md](tools/wasm/README.md)).

| Folder | What |
|---|---|
| [`apps/app/`](apps/app/README.md) | The G2 app: Vite + TypeScript, Even Hub SDK 0.0.16; also its release steps and the store texts in `apps/app/assets/` ([portal checklist](apps/app/assets/store/PORTAL.md)) |
| [`apps/server-node/`](apps/server-node/README.md) | The relay on Node/Bun |
| [`apps/server-cf/`](apps/server-cf/README.md) | The same relay on Cloudflare Workers |
| [`packages/relay-core/`](packages/relay-core/README.md) | Relay rules independent of the platform: protocol v2, rooms, limits |
| [`tools/wasm/`](tools/wasm/README.md) | sherpa-onnx build for the phone |
| `test/e2e.mjs` | End-to-end test for both relays |
| `docs/` | Screenshots for the README |

## Run

```sh
bun install                                  # once, in the root
cd apps/server-node && node src/main.ts      # relay on 127.0.0.1:8766
cd apps/app && bun run dev                   # Vite on :5173, /relay goes to the local relay
bunx evenhub qr --url http://<LAN-IP>:5173   # open it in the Even app
```

A Node relay without `RELAY_KEY` listens on this computer only. For phones on your LAN set a key (16 to 64 characters of `A-Za-z0-9._~-`) or `OPEN_RELAY=1`, and allow port 8766 in the firewall.

## Checks

`bun run check` in the root runs types of every package, oxlint, oxfmt and all unit tests; `bun run fmt` formats. Markdown is not checked, so after moving a file check its links by hand. Tests are vitest: `bunx vitest run apps/app` (or `packages/relay-core`, `apps/server-node`, `apps/server-cf`) runs one package. The end-to-end test runs against a live relay:

```sh
IP_ROOMS_10MIN=1000 IP_CONNECTS_10MIN=1000 node apps/server-node/src/main.ts
node test/e2e.mjs --url ws://127.0.0.1:8766
```

## Release

Building, packing and uploading the app to Even Hub: see [apps/app/README.md](apps/app/README.md#release).

## Commits

Conventional Commits. Run `bun run check` before committing.
