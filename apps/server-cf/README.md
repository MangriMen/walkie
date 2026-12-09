# walkie-relay (Cloudflare Workers)

A relay on Cloudflare Workers + Durable Objects: free, no server of your own, `wss://` out of the box. The room rules are shared with the Node version (`packages/relay-core`); this package is only an adapter: routing, hibernating sockets, SQLite history, alarm. The room is chosen in the URL (`wss://…/?room=<id>`, the client adds it), subprotocols `walkie-v2` and `k.<key>`. The relay does not see text: messages are encrypted on the clients.

## Deploy

```sh
cd apps/server-cf
bun install
bunx wrangler login                 # once, in the browser
bunx wrangler secret put RELAY_KEY  # shared access key: 16–64 characters of A–Z a–z 0–9 . _ ~ -
bunx wrangler deploy                # prints an address like https://walkie-relay.<account>.workers.dev
```

In the app: Server = `walkie-relay.<account>.workers.dev` (this gives `wss://`), Access key = the key. Only for your own `.ehpk` build: add `wss://walkie-relay.<account>.workers.dev` to the whitelist in `apps/app/app.json` and set `VITE_RELAY_URL=wss://…` when building.

The key is required in practice, although the config does not demand it (so as not to break existing deployments): without `RELAY_KEY` anyone who knows the address spends your quota. The key is checked in the Worker; wrong keys are counted per IP in the Gate, and after 10 in 10 minutes the IP is refused on any attempt. The block survives the Gate being unloaded, but the count before it lives in memory, so protection against guessing rests mainly on the length of the key.

`ALLOWED_ORIGINS` (`[vars]`, comma-separated origins): only pages of these origins may connect; empty = any. With a list set, a client without `Origin` is refused.

Logs: Workers Logs are on, but `invocation_logs = false`, because a logged request would contain `?room=`. The key arrives in the `Sec-WebSocket-Protocol` header and the room id in `?room=`; the relay does not log them or return the key. If you put your own proxy or Logpush in front of the Worker, exclude this header and the query string.

Local run and tests: `bunx wrangler dev --var IP_ROOMS_10MIN:1000 --var IP_CONNECTS_10MIN:1000` (port 8787), then `node test/e2e.mjs --url ws://127.0.0.1:8787`. See [CONTRIBUTING.md](../../CONTRIBUTING.md#testing-the-cloudflare-relay) for the other modes.

## Limits

Free plan: 100 thousand Workers requests and 100 thousand Durable Objects row writes per day. Over the quota Cloudflare refuses everything until 00:00 UTC; no bill is issued (watch it in Cloudflare → Workers → Metrics; the paid plan, about $5 a month, needs no code change). The limits below keep one person from using up the quota; change them in `[vars]` in `wrangler.toml`.

| What | Default | Where |
|---|---|---|
| Access | shared key `RELAY_KEY` (a secret, not in the `.ehpk`); a wrong key is rejected before any work | Worker |
| Wrong key | 10 in 10 minutes per IP, then refusal on any attempt | Gate |
| Connections from one IP | 60 in 10 minutes, at most 10 different rooms; 4 times more with the right key; IPv6 by /64 | Gate |
| Connections in total | 20 000 per day, split over 8 Gate shards. A quota safeguard, not flood protection (see below) | Gate |
| Messages from one IP | 5 000 per day across all rooms, 4 times more with the right key. Over it `say` is rejected (`daily limit for your address`), the socket stays open | Room + Gate |
| People in a room | 20; sockets in a room (joined or not) at most 40 | Room |
| Dead sockets | silent for 45 s (the app pings every 10 s) or not joined within 15 s: closed when the room object wakes up | Room |
| Frame size | 4096 characters (otherwise closed, code 1009) | Room |
| Message length | 3200 characters of ciphertext (≈500 of text); longer is rejected, not cut | Room |
| Message rate | a burst of 5 frames, then 2 per second per connection (`slow down`); after 20 refusals the connection is closed (4429) | Room |
| Messages in a room | 5000 per day (`room limit reached for today`) | Room |
| History | the last 100 messages. An empty room is deleted 5 minutes after the connection drops (at once if the last person left on their own). While someone is joined an alarm fires every 5 minutes (about 290 row writes a day for a room busy all day) and closes dead links | Room |

Client pings (`{"type":"ping"}`) are answered automatically and do not wake the object, so they cost no quota. How the budget is shared between the Room and the Gate is described at the top of `src/budget.ts` and `src/gate.ts`.

### What the limits do not cover

A distributed flood from many IPs: each attempt already costs a Worker request and a Gate request, and the daily cap only switches the relay off until midnight instead of producing a bill. Only a WAF rule (below) cuts flood off before the Worker. For hobby use a key is enough; for open publication give the key only to your own people, or add Turnstile or authorization.

## Flood: a WAF rule

WAF rules work only on your own domain (a zone in Cloudflare); requests to `*.workers.dev` do not pass through them.

1. Attach the Worker to a domain: Workers & Pages → walkie-relay → Settings → Domains & Routes → Add → Custom domain (for example `relay.example.com`).
2. Turn off `workers.dev` (`workers_dev = false` in `wrangler.toml`), otherwise flood bypasses the rule. Put the new address in the app, in `VITE_RELAY_URL` and in the `app.json` whitelist.
3. Security → Security rules → Create rule → Rate limiting rules. The free plan allows one rule, counted by IP only, period and block of 10 seconds each, only the path in the expression:

| Field | Value |
|---|---|
| Expression | `(http.request.uri.path eq "/")` |
| With the same characteristics | IP |
| When rate exceeds | 10 requests per 10 seconds |
| Then take action | Block, duration 10 seconds |

The app connects to `/` (when the Server field has no path of its own) and one connection is one HTTP request; messages inside the socket are not counted. An ordinary user does not make 10 connections in 10 seconds, even with reconnects; a blocked client sees a drop (1006) and retries with a pause.
