# Walkie

A walkie-talkie for Even G2 glasses: tap, speak, and your words appear as text on the glasses of everyone in your room. Speech is recognized on your phone, offline, and the text is end-to-end encrypted: the server only relays ciphertext.

[Русский](README.ru.md) · [Changelog](CHANGELOG.md)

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
3. **Create a room.** Tap *New room*: you get a secret like `K7M2-QX9R-ABCD-EFGH`. Send it to your people over a channel you trust, or show them the QR code (*Show QR*).
4. **Join.** The others paste the secret and tap *Join*, or scan the QR code (*Scan QR*, or *From photo*). Everyone sees the same 4-character check code (`#K7QF` on the glasses): if yours differs, the secret has a typo.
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
| Long press (on a temple with no custom action set in the Even app) | hide the text, leaving the header with a count of new messages; again to show it |
| Double tap | exit (asks to confirm) |

Long text goes out as several messages of at most 500 characters. The phone menu sets the interface language (English, Russian), 12/24-hour time, the theme, and whether new messages are marked while the text is hidden.

## Troubleshooting

- **The check codes differ.** The secret was typed or pasted with a mistake. Copy it again, or scan the QR code.
- **A secret you made up is refused.** It is too easy to guess. *New room* makes a strong one.
- **The speech model does not load or the app crashes.** Large models need a lot of phone memory: choose a smaller one in the language chip at the top, and close other apps.
- **"Too many attempts".** The relay limits connections per IP address. Wait a few minutes.
- **No connection.** Check the network and the *Server* field (empty means the default relay).

## Privacy

The secret never leaves your phone. From it the phone derives (PBKDF2-SHA256, 600 000 rounds, then HKDF) the room id, an AES-256-GCM key, a sender tag and the check code.

| The relay sees | The relay does not see |
|---|---|
| a hash of the secret (the room id) | the secret |
| ciphertext, padded to a multiple of 64 bytes | text, names, user ids |
| timing, message sizes, member count | your voice (it never leaves the phone) |
| a stable anonymous sender tag per room | |
| your IP address (for rate limits) | |

Other members of the room do see your Even account name, as the sender of your messages.

**Not provided:** forward secrecy (anyone with the secret can read the room's history), proof of who sent a message (all members share one key), and protection from a relay that delays or drops messages.

**Retention.** The relay keeps the last 100 messages, encrypted, only while the room is in use:

- when the last member leaves, the room is deleted at once (if a connection dropped in the last 5 minutes, then 5 minutes after the drop);
- after a dropped connection with nobody left, 5 minutes later;
- if a phone vanishes without closing its connection, the relay notices within about 6 minutes and then deletes the room like any other empty one.

A secret made by *New room* has 80 bits of randomness. Your own phrase of 12+ characters also works if it is not an obvious one (repeats, runs, keyboard rows and common passwords are refused), but it is weaker: the relay sees the room id and the ciphertext, so it could try guesses offline, and a common phrase falls in hours. Details: [`apps/app/src/features/room/model/crypto.ts`](apps/app/src/features/room/model/crypto.ts), wire protocol: [`packages/relay-core/src/protocol.ts`](packages/relay-core/src/protocol.ts).

## Speech models

Pick a model with the language chip at the top of the phone screen. It is downloaded from Hugging Face on first use and kept on the phone.

- **Russian:** GigaAM v4 (247 MB), the best: punctuation, digits, English words in Latin. Zipformer small (27 MB) is the fast one, without punctuation.
- **English:** Zipformer small (28 MB): fast, no punctuation.
- **Other languages:** Whisper base (161 MB), or Whisper tiny (104 MB) which is rougher.

The picker lists more models, with sizes. Any [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) model on Hugging Face can be added by search or as `owner/name`. Models above about 150 MB need a lot of phone memory. Each model has its own license on its Hugging Face page.

## Your own relay

By default the app uses a relay run by the developer on Cloudflare's free plan. You can run your own and enter it in the *Server* field on the phone: `192.168.1.5:8766`, `relay.example.com` (becomes `wss://`) or a full `ws(s)://` URL. If the relay has an access key, enter it in *Access key*. Any host works, including the installed beta build; it does not have to be on a list.

- **Cloudflare Workers:** free, no server to keep, `wss://` out of the box. See [apps/server-cf/README.md](apps/server-cf/README.md).
- **Node or Bun:** for your LAN, your computer or a VPS. See [apps/server-node/README.md](apps/server-node/README.md).

## Development

See [CONTRIBUTING.md](CONTRIBUTING.md): running the app and the relay, checks, tests. The app's structure and release steps: [apps/app/README.md](apps/app/README.md).

## License

[MIT](LICENSE). Bundled third-party code: [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
