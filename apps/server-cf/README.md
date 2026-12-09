# walkie-relay (Cloudflare Workers)

A relay on Cloudflare Workers + Durable Objects: free, no server of your own, `wss://` out of the box. The room rules are shared with the Node version (`packages/relay-core`, imported as `walkie-relay-core`, which knows no platform: the Workers API stays in this package); this is only an adapter: routing, hibernating sockets, SQLite history, alarm. The room is chosen in the URL (`wss://…/?room=<id>`, the client adds it itself), subprotocols `walkie-v2` and `k.<key>`. The relay does not see text: messages are encrypted on the clients.

## Deploy

```sh
cd apps/server-cf
bun install
bunx wrangler login                 # once, in the browser
bunx wrangler secret put RELAY_KEY  # shared access key, 16+ random characters; without it the relay is open to everyone
bunx wrangler deploy                # prints an address like https://walkie-relay.<account>.workers.dev
```

In the app: Server = `walkie-relay.<account>.workers.dev` (this gives `wss://`), Access key = the key. In `apps/app/app.json` add `wss://walkie-relay.<account>.workers.dev` to the whitelist, and when building the `.ehpk` set `VITE_RELAY_URL=wss://…`.

The key is required in practice, although the config does not demand it (so as not to break existing deployments): without `RELAY_KEY` anyone who knows the address spends your quota. The Node version without a key does not listen on the network. The key is checked in the Worker; wrong keys are counted per IP in the Gate: after 10 in 10 minutes the IP is refused on any attempt ("too many attempts"). The block itself is kept in the Gate's storage and survives the Gate being unloaded, but the count of wrong attempts before it lives in memory, so the protection against guessing rests mainly on the length of the key.

`ALLOWED_ORIGINS` (`[vars]`, comma-separated origins): connections are allowed only from pages of these origins; empty = any.

Logs: `[observability] enabled = true` in `wrangler.toml` (Workers Logs), but `invocation_logs = false`: logging of every request is off, because it would contain the URL with `?room=`. The key arrives in the `Sec-WebSocket-Protocol` header, the room id in `?room=`; the relay code does not log them and does not return the key in its response. If you have your own proxy or Logpush in front of the Worker, exclude this header and the query string from the logs.

Tests without Cloudflare: `bun run check` in the root (types, oxlint, oxfmt, unit tests, including `packages/relay-core/test/gate.test.ts`: message budget, Gate snapshot, shards).

Locally: `bunx wrangler dev --var IP_ROOMS_10MIN:1000 --var IP_CONNECTS_10MIN:1000` (port 8787, no per-IP limits, otherwise the test runs into them), the test from the repo root: `node test/e2e.mjs --url ws://127.0.0.1:8787`. With a key: add `--var RELAY_KEY:secret-key-123456789` and `--key secret-key-123456789`. Per-IP limit: `--var IP_ROOMS_10MIN:3` and `--only gate`. Dead sockets: `--var IDLE_MS:2000 --var UNJOINED_MS:1000` and `--only idle`. Per-IP message budget: `--var IP_MSGS_DAY:3` and `--only budget` (on a clean state: `--persist-to <empty folder>`, otherwise the budget is already spent by the previous run). To keep wrangler off the network: `WRANGLER_SEND_METRICS=false WRANGLER_HIDE_BANNER=true`.

## Files

`src/`:

| File | What |
|---|---|
| `index.ts` | Worker entry: checks, Gate, routing to the room; exports `Room` and `Gate` |
| `room.ts` | Room Durable Object |
| `gate.ts` | Gate Durable Object, shards |
| `budget.ts` | room side of the message budget |
| `sockets.ts` | socket attachment, send, 101 answers |
| `sqlStore.ts` | history in SQLite |
| `config.ts` | bindings, limits |

## Limits

Free plan: 100 thousand Workers requests and 100 thousand Durable Objects row writes per day. Over the limit Cloudflare refuses until 00:00 UTC; no bill is issued. The limits below keep one person from using up the quota; the values are changed in `[vars]` in `wrangler.toml`.

| What | Default limit | Where |
|---|---|---|
| Access | shared key `RELAY_KEY` (a secret, not in the `.ehpk`); a wrong key is rejected before any work | Worker |
| Wrong key | 10 in 10 minutes per IP, then refusal on any attempt | Gate |
| Connections from one IP | 60 in 10 minutes, at most 10 different rooms; 4 times more with the right key; IPv6 is counted by /64 | Gate |
| Connections in total | 20 000 per day (one connection ≈ 3 requests of 100 000); split equally between 8 Gate shards (2 500 each). This is a quota safeguard, not flood protection: see "Flood: a WAF rule" | Gate |
| Messages from one IP | 5 000 per day across all rooms (`IP_MSGS_DAY`), 4 times more with the right key; IPv6 by /64. Over the limit `say` is rejected (`daily limit for your address`), the socket is not closed, reading still works | Room + Gate |
| People in a room | 20; sockets in a room (joined or not) at most 40 | Room |
| Dead sockets | silent for 45 s (the app pings every 10 s) or has not joined a room within 15 s: closed when the room object wakes up (connection, message, alarm) | Room |
| Size of one frame | 4096 characters (otherwise the connection is closed, code 1009) | Room |
| Message length | 3200 characters of ciphertext (≈500 characters of text); longer is rejected, not cut (`message too long`) | Room |
| Message rate | a burst of 5 frames, then 2 per second per connection (`slow down`); join and leave spend a token too; after 20 refusals the connection is closed (4429) | Room |
| Messages in a room | 5000 per day (`room limit reached for today`) | Room |
| History | the last 100 messages; an empty room is deleted 5 minutes after the connection drops (at once if the last person left on their own). While someone is joined, an alarm fires every 5 minutes and closes dead links, so a connection that died without a close signal is swept within about 6 minutes and the room is then deleted as above. Each alarm is one written row (about 290 a day for a room that is busy all day; the free plan gives 100 000 per day, see "Limits"); its daily counter is deleted at the next midnight UTC (alarm), after which the object stores nothing | Room |

Client pings (`{"type":"ping"}`) are answered automatically and do not wake the object, so they spend no quota.
Writes are counted sparingly: the history is a ring buffer (`slot = id % 100`), a message is one row overwrite, with no secondary index and no bulk deletes (it used to be ≈ 5 writes per message: the row, the index, `sqlite_sequence`, trimming). A duplicate by `cid` is found by scanning ≤ 100 rows (reads are cheaper than writes). Daily counters are written in steps. Rooms of the first version (table `msgs`) are moved into the buffer on first access with the same ids and epoch.
If the quota runs out, the service is silent until midnight UTC; to watch it: Cloudflare → Workers → Metrics. For constant public load there is the paid Workers plan (about $5 a month), no code change needed.

### How Gate and the message budget work

- **Shards.** The Gate is 8 objects (`GATE_SHARDS` in `src/gate.ts`); an IP always lands in the same one by the hash of its key (`ipKey`, IPv6 by /64), so the counters of one IP are exact. Each shard keeps the daily connection limit itself: `DAILY_CONNECT_CAP / 8`. The sum equals the limit, but it is approximate: with an uneven spread one shard hits its limit earlier (the hash spread is on the order of a few percent), and then only its share of users is refused. A plus: one IP or NAT eats not the whole limit but one eighth. Changing the number of shards in the middle of a day moves IPs to other shards with zero counters until midnight UTC.
- **A budget without a request per message.** On connect the Worker gets the IP's remaining budget from the Gate and passes it to the room (`X-IP`, `X-Key`, `X-Left`, like `X-Room`; the client never reaches the room directly). The room spends the remainder in the socket state and reports the accumulated count to the Gate every 20 messages (`BUDGET_SYNC`), when the known remainder runs out and when the socket closes, getting a fresh remainder. Cost: one request to the Gate per 20 messages. Accuracy: an IP with k sockets at once can exceed the budget by about 20·k; a socket that dies together with the room object (a deploy) loses up to 19 messages not yet sent to the Gate.
- **What the Gate stores.** In storage (one key `state`, one row write): the day, the number of connections that day, blocks for key guessing and the message counters of IPs that went past 100 for the day. It is written only when a counter passes a step (every 10 connections of the shard, every 100 messages of an IP) or a block appears. Values are exact at the time of the write, so an unloaded Gate (this happens after a few minutes of idle) forgets fewer than 10 connections and fewer than 100 messages per IP. Rounding up is not allowed: a shard reloads many times a day, and each time it would add a step. The 10-minute windows (connections, rooms, wrong keys before a block) live in memory only. Each in-memory table holds at most 5 000 entries per shard: on overflow expired windows and light senders (< 100 messages) go first, then the oldest.

### What the limits do not cover

Many different IPs at once (distributed flood): each attempt already costs a Worker request and a Gate request, and `DAILY_CONNECT_CAP` only switches the relay off until midnight instead of producing a bill. Only a WAF rule (below) can cut off flood before the Worker. For hobby use a key is enough; for open publication the key must be given only to your own people, or Turnstile/authorization added.

## Flood: a WAF rule

WAF rules work only on your own domain (a zone in Cloudflare); requests to `*.workers.dev` do not pass through them.

1. Attach the Worker to a domain: Workers & Pages → walkie-relay → Settings → Domains & Routes → Add → Custom domain (for example `relay.example.com`).
2. Turn off `workers.dev`, otherwise flood will bypass the rule: `workers_dev = false` in `wrangler.toml`. Put the new address in the app, in `VITE_RELAY_URL` and in the whitelist of `apps/app/app.json`.
3. The rule: the domain → Security → Security rules → Create rule → Rate limiting rules (in the old interface: Security → WAF → Rate limiting rules → Create rule). Free plan: one rule, counting by IP only, period and block of 10 seconds each, only the path in the expression.

| Field | Value |
|---|---|
| Expression (Edit expression) | `(http.request.uri.path eq "/")` |
| With the same characteristics | IP |
| When rate exceeds | 10 requests per 10 seconds |
| Then take action | Block, duration 10 seconds |

The app connects to `/` (if the Server field has no path of its own), and one connection is one HTTP request; messages inside the socket are not counted by the rule. 10 connections in 10 seconds from one IP are not needed by an ordinary user, even with reconnects. A blocked client sees a drop (1006) and retries with a pause.

Without your own domain the rate can be limited in the Worker itself (the `[[ratelimits]]` binding, counted per data center, approximate): this saves requests to Durable Objects, but the Worker request is already spent. This relay does not do it.
