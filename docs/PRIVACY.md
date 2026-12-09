# Privacy

Walkie sends your speech as end-to-end encrypted text. The relay forwards it and cannot read it.

## What leaves the phone
- **Voice:** recognized on the phone by an offline model. The audio is not stored and not sent anywhere.
- **Text:** encrypted on the phone (AES-GCM, key derived from the room secret, which never leaves the phone) before it is sent to the relay.
- **Speech models:** downloaded once per model from `huggingface.co` / `us.aws.cdn.hf.co`.
- **Camera:** takes a photo of a room QR code to join the room. The photo is read on the phone and is not stored or sent.

## What the relay sees
The default relay is `wss://walkie-relay.mangrimen.workers.dev` (Cloudflare Workers and Durable Objects, run by the developer). You can point the app at your own relay instead.

- the connection IP address (used only for rate limits),
- a hash of the room secret (the room id),
- an anonymous per-room sender tag,
- message size and time,
- the encrypted payload.

Messages are kept encrypted, up to the last 100, only while the room is active. They are deleted when the last member leaves, or about 5 minutes after the last connection drops. If a phone disappears without closing its connection, the relay notices within about 6 minutes and deletes the room the same way.

## On the phone
Local storage holds the room secret, the relay address, an optional access key, the interface language, the time format and the chosen speech model. Leaving a room clears the saved secret.

## Not collected
No accounts, no analytics, no ads, no third-party trackers. Nothing is collected for the developer's use. Room members see each other's Even account name.

The relay is open source in this repository (`apps/server-cf`, `apps/server-node`, `packages/relay-core`).
