# walkie-relay (Node / Bun)

A relay for a local network, your own computer or a VPS. The room rules are shared with the Cloudflare version (`packages/relay-core`, imported as `walkie-relay-core`, which knows no platform: Node APIs and `ws` stay in this package). Runs on Node ≥ 22.18 (which runs `.ts` directly) and on Bun, with no build step.

```sh
cd apps/server-node
bun install                      # in the repo root: this package needs the workspace package walkie-relay-core
node src/main.ts                 # or: bun src/main.ts; without a key, this computer only
```

Port 8766. Without a key the relay listens on `127.0.0.1` only (for development through the Vite proxy and for tests) and says so at startup. Wi-Fi/LAN needs a key: `RELAY_KEY=<16+ random characters> node src/main.ts`, and in the app set Server = `192.168.1.5:8766` (the computer's Wi-Fi address) and Access key = the key. An open relay without a key: `OPEN_RELAY=1`. The port must be allowed in the firewall's inbound rules. The relay does not see message text: messages are encrypted on the phones.

Environment variables (all optional):

| Variable | Meaning |
|---|---|
| `PORT`, `HOST` | `8766`; `HOST` defaults to `0.0.0.0` with a key or `OPEN_RELAY=1`, otherwise `127.0.0.1` (a different `HOST` without a key: the relay does not start) |
| `RELAY_KEY` | access key, 16–64 characters from `A–Z a–z 0–9 . _ ~ -` (shorter, or with other characters: the relay does not start). With the right key the per-IP limits are 4 times higher; after 10 wrong keys in 10 minutes the IP is refused on any attempt |
| `OPEN_RELAY=1` | run without a key for the whole network (on purpose) |
| `TRUST_PROXY` | comma-separated proxy IPs whose `X-Forwarded-For` is trusted (the last address is used); `1` = a proxy on this same machine (`127.0.0.1`, `::1`). The header from other addresses is ignored |
| `ALLOWED_ORIGINS` | comma-separated list of page origins that may connect; empty = any. With a list set, a client without `Origin` is rejected |
| `STATIC_DIR` | serve the built page (`apps/app/dist`) over HTTP; needed only for checking through a QR code |
| `DAILY_CONNECT_CAP` | total connection limit per day; off by default on Node (needed only for the Cloudflare quota) |
| `IP_MSGS_DAY` | messages from one IP (IPv6: /64) per day across all rooms, 4 times more with the right key; over the limit `say` is rejected (`daily limit for your address`), the socket stays open. Off by default on Node |
| `MAX_ROOM_USERS`, `MAX_FRAME_BYTES`, `MAX_CIPHER`, `MAX_ROOM_MSGS_DAY`, `IP_CONNECTS_10MIN`, `IP_ROOMS_10MIN`, `IP_SOCKETS` (open sockets from one IP, 50; ×4 with a key), `HISTORY`, `SAY_BURST`, `SAY_RATE` | limits, defaults in `packages/relay-core/src/limits.ts` |
| `IDLE_MS`, `UNJOINED_MS` | `45000`, `15000`: a socket with no frames (the app pings every 10 s) or one that has not joined a room is closed; changed for tests |

Rooms are kept in memory: restarting the relay erases the history (a room's daily message count survives the room being deleted, but not a restart). On SIGTERM/SIGINT the relay closes sockets with code 1012 (clients reconnect) and exits. Every 10 minutes the counters are written to the log (open sockets, rooms, connections, refusals, closed for being idle), without keys, rooms or addresses.

Protection: every frame except a ping spends a connection token (join and leave too); after 20 "slow down" refusals the connection is closed (4429). Dead sockets (silent for 45 s), sockets that have not joined a room within 15 s and sockets that do not read (buffer > 1 MB) are closed; a room has at most `2 × MAX_ROOM_USERS` sockets. IPv6 is counted by /64.

### Behind a proxy (internet)

For the internet the relay needs TLS in front (Caddy/nginx → `wss://`), or use the Cloudflare version. The relay then listens locally only and takes the client IP from the proxy:

```sh
HOST=127.0.0.1 TRUST_PROXY=1 RELAY_KEY=... node src/main.ts
```

The key arrives in the `Sec-WebSocket-Protocol` header (`k.<key>`), the room id in `?room=`. The relay does not return the key in its response, but the proxy must not write this header or the query string to its logs (nginx: its own `log_format` without `$request_uri`/`$http_sec_websocket_protocol`; Caddy: `log` with a filter on `request>uri` and `request>headers>Sec-Websocket-Protocol`).

## Files

`src/`:

| File | What |
|---|---|
| `main.ts` | composition root |
| `config.ts` | environment, key rules, `TRUST_PROXY` |
| `clientIp.ts` | the client's address for per-IP limits (socket peer, or `X-Forwarded-For` from a trusted proxy) |
| `admission.ts` | who gets in: entry checks, the admission gate, the room's socket cap, open sockets per IP |
| `connection.ts` | one socket from upgrade to close: admitted, its frames through the core rules, the Result applied, the drop |
| `rooms.ts` | room registry, empty-room timers, daily counts, `sendJson` |
| `reaper.ts` | dead sockets, counters log |
| `static.ts` | HTTP and `STATIC_DIR` |

## Tests

```sh
bun run test                                                    # in the repo root: vitest, all packages
IP_ROOMS_10MIN=1000 IP_CONNECTS_10MIN=1000 node src/main.ts   # and in another window:
node ../../test/e2e.mjs --url ws://127.0.0.1:8766
```

More e2e modes: `--key K` (relay with `RELAY_KEY=K`), `--only gate` (relay with `IP_ROOMS_10MIN=3`, or `1` with `--key`), `--only idle` (relay with `IDLE_MS=2000 UNJOINED_MS=1000`), `--only budget` (a freshly started relay with `IP_MSGS_DAY=3`, or `2` with `--key`).
