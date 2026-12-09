# Walkie

A walkie-talkie for Even G2 glasses: tap, speak, and your words appear as text on the glasses of everyone in your room. Speech is recognized on your phone, offline, and the text is end-to-end encrypted: the server only relays ciphertext.

<p align="center">
  <img src="docs/screenshots/glasses-feed.png" alt="The room feed on the glasses" width="608">
</p>

> **Status: beta.** Walkie is in beta on Even Hub; testers are added by invitation.

## How it works

- **Tap to talk.** Tap the glasses to record, tap again to send. You can also type on the phone.
- **Recognized on your phone.** An offline speech model runs on the phone. Your voice never leaves the device.
- **Encrypted end to end.** A room is a shared secret. Only people who know it can read the room, the server cannot.
- **History.** Newest messages are on top; swipe to read older ones. Someone who joins late gets the last 100 messages.

<p align="center">
  <img src="docs/screenshots/glasses-recording.png" alt="Recording on the glasses" width="400">
  <img src="docs/screenshots/glasses-menu.png" alt="The glasses menu" width="400">
</p>

## Get started

You need G2 glasses, the Even app on your phone and a network connection.

1. Install Walkie from Even Hub (for now, as a beta tester).
2. **Pick a speech model.** On first start the app asks which language you will speak. The model is downloaded once and then works offline.
3. **Create a room.** Tap *Create a new room*: you get a secret like `K7M2-QX9R-ABCD-EFGH`. Send it to your people over a channel you trust.
4. **Join.** The others paste the secret and tap *Join*. Everyone sees the same 4-character check code (`#K7QF` on the glasses): if yours differs, the secret has a typo.
5. **Talk.** Tap the glasses, speak, tap again.

<p align="center">
  <img src="docs/screenshots/phone-model.png" alt="Choosing a speech model on the phone" width="260">
  <img src="docs/screenshots/phone-room.png" alt="A room on the phone" width="260">
</p>

| On the glasses | Does |
|---|---|
| Tap | start recording; tap again to send (at most 2 minutes) |
| Swipe | scroll through older messages |
| Tap, then long press | menu: *Latest messages*, *Cancel recording*, *Hide / show text* |
| Long press (right temple) | hide the text, leaving the header with a count of new messages; again to show it |
| Double tap | exit |

Long text goes out as several messages of at most 500 characters. Interface language (English, Russian) and 12/24-hour time are in the phone menu.

## Privacy

The secret never leaves your phone. From it the phone derives (PBKDF2-SHA256, 600 000 rounds, then HKDF) the room id, an AES-256-GCM key, a sender tag and the check code.

| The relay sees | The relay does not see |
|---|---|
| a hash of the secret (the room id) | the secret |
| ciphertext, padded to 64 bytes | text, names, user ids |
| timing, message sizes, member count | your voice (it never leaves the phone) |
| a stable anonymous sender tag per room | |
| your IP address (for rate limits) | |

**Not provided:** forward secrecy (anyone with the secret can read the room's history), proof of who sent a message (all members share one key), and protection from a relay that delays or drops messages.

**Retention.** The relay keeps the last 100 messages, encrypted, only while the room is in use. When the last member leaves, the room is deleted at once; after a dropped connection, 5 minutes later. If a phone vanishes without closing its connection and nobody comes back, the encrypted history can stay on the Cloudflare relay until someone next joins that room.

A secret made by *Create a new room* has 80 bits of randomness. Your own phrase of 12+ characters also works but is weaker: the relay sees the room id and the ciphertext, so it could try guesses offline, and a common phrase falls in hours. Details: [`apps/app/src/features/room/model/crypto.ts`](apps/app/src/features/room/model/crypto.ts), wire protocol: [`packages/relay-core/src/protocol.ts`](packages/relay-core/src/protocol.ts).

## Speech models

Pick a model with the language chip at the top of the phone screen. It is downloaded from Hugging Face on first use and kept on the phone.

| Model | Language | Size | Notes |
|---|---|---|---|
| Zipformer small | English | 28 MB | fast, no punctuation |
| Zipformer small | Russian | 27 MB | fast, no punctuation |
| Zipformer ru | Russian | 72 MB | accurate for its size, no punctuation |
| GigaAM v4 | Russian | 247 MB | best: punctuation, digits, English words in Latin |
| GigaAM v2 CTC | Russian | 237 MB | accurate, no punctuation |
| Whisper tiny | many | 104 MB | punctuation, rough on Russian |
| Whisper base | many | 161 MB | more accurate than tiny |

Models above about 150 MB need a lot of phone memory. Any [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) model on Hugging Face can be added by search or as `owner/name`.

## Your own relay

By default the app uses a relay run by the developer on Cloudflare's free plan. You can run your own and enter it in the *Server* field on the phone: `192.168.1.5:8766`, `relay.example.com` (becomes `wss://`) or a full `ws(s)://` URL. If the relay has an access key, enter it in *Access key*.

- **Cloudflare Workers:** free, no server to keep, `wss://` out of the box. See [apps/server-cf/README.md](apps/server-cf/README.md).
- **Node or Bun:** for your LAN, your computer or a VPS. See [apps/server-node/README.md](apps/server-node/README.md).

## Development

A bun workspace. Requirements: [bun](https://bun.sh), Node ≥ 22.18 (runs `.ts` directly), the speech-recognition wasm files (build: [tools/wasm/README.md](tools/wasm/README.md)).

| Folder | What |
|---|---|
| [`apps/app/`](apps/app/README.md) | The G2 app: Vite + TypeScript, Even Hub SDK 0.0.16; store icon, listing texts, screenshots in `apps/app/assets/` ([portal checklist](apps/app/assets/store/PORTAL.md)) |
| [`apps/server-node/`](apps/server-node/README.md) | The relay on Node/Bun |
| [`apps/server-cf/`](apps/server-cf/README.md) | The same relay on Cloudflare Workers |
| [`packages/relay-core/`](packages/relay-core/README.md) | Relay rules independent of the platform: protocol v2, rooms, limits |
| [`tools/wasm/`](tools/wasm/README.md) | sherpa-onnx build for the phone |
| `test/e2e.mjs` | End-to-end test for both relays |
| `docs/` | Screenshots for this README |

```sh
bun install                                  # once, in the root
cd apps/server-node && node src/main.ts      # relay on 127.0.0.1:8766
cd apps/app && bun run dev                   # Vite on :5173, /relay goes to the local relay
bunx evenhub qr --url http://<LAN-IP>:5173   # open it in the Even app
```

A Node relay without `RELAY_KEY` listens on this computer only. For phones on your LAN set a key (16 to 64 characters of `A-Za-z0-9._~-`) or `OPEN_RELAY=1`, and allow port 8766 in the firewall.

**Checks.** `bun run check` in the root runs types of every package, oxlint, oxfmt and all unit tests; `bun run fmt` formats. Tests are vitest: `bunx vitest run apps/app` (or `packages/relay-core`, `apps/server-node`, `apps/server-cf`) runs one package. The end-to-end test runs against a live relay:

```sh
IP_ROOMS_10MIN=1000 IP_CONNECTS_10MIN=1000 node apps/server-node/src/main.ts
node test/e2e.mjs --url ws://127.0.0.1:8766
```

**Release.**

```sh
cd apps/app
bun run build                       # the default relay is VITE_RELAY_URL from apps/app/.env.production (a build without it joins the WebView host, not the relay)
bunx evenhub pack app.json dist -o walkie.ehpk --sdk-ver 0.0.16
bunx evenhub upload walkie.ehpk -m "what changed"   # bump the version in app.json first
```

A build stays private until testers are added (`evenhub testers add`, `evenhub promote <version> --to beta`). A public release goes through review in the Even Hub portal. The `app.json` whitelist lists the relay and Hugging Face. Developer mode reaches other hosts too; whether an installed beta build does is not checked yet, so add your relay there.
