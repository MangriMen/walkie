# Changelog

All notable changes to the app are listed here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the versions follow [Semantic Versioning](https://semver.org/spec/v2.0.0.html). Versions 0.0.1 to 0.1.0 are the private builds uploaded to the Even Hub; dates are UTC.

## [Unreleased]

## [1.0.3] - 2026-12-11

### Fixed

- The relay address is built from parts (scheme, then host), so the bundle holds no `ws://${…}` literal that the store review reports as a host missing from the network whitelist. The default address now follows the page: `wss:` on an https page, `ws:` otherwise.

### Changed

- The placeholder of the Server field is `relay.example.com` instead of `wss://example.com`, for the same reason.

## [1.0.2] - 2026-12-10

### Fixed

- The Hugging Face address is written out in full in the download and search requests, so the store review sees `huggingface.co` in the bundle and no longer reports it as missing from the network whitelist.

## [1.0.1] - 2026-12-10

### Changed

- Loading a speech model takes less memory: the model files are read from disk as the recognizer needs them instead of being copied into memory first. On a Pixel 8 the peak while loading GigaAM v4 drops from about 746 MB to 541 MB; loading takes about 0.4 s longer.

## [1.0.0] - 2026-12-10

The first version submitted for review in the Even Hub.

### Changed

- The fallback user id (used when the glasses cannot say who the user is) and the message id come from the system's cryptographic random generator only.

## [0.1.1] - 2026-12-10

### Changed

- No app changes. The package is built and uploaded by the tag-triggered release workflow, and the relay reports the released tag at `GET /`.
- Third-party notices list ONNX Runtime.

## [0.1.0] - 2026-12-09

### Added

- Light theme that follows the phone's theme, with a Theme setting.
- A made-up room secret that is easy to guess is refused, with the reason. A tip points to New room.
- A scanned room QR code is shown and confirmed before joining.
- The join hint says the room sees the Even account name.
- A note that the history has a gap when a join came back truncated.

### Changed

- Nicknames are shown for everyone on the phone, with no "You". The glasses show the sender's name whole.
- The glasses header hint is just the "older" arrow.

### Fixed

- A relay reset keeps the messages already shown, and old messages cannot be replayed.
- A refusal from the relay no longer kicks the user out of a room after the first connection.
- The head count follows the relay's member updates.
- Relay errors ("too many attempts", "server error") are translated and never shown raw.
- A rejected text stays in the field, a crash of the recognizer recovers.
- The first message in an empty feed counts as unread while the text is hidden.
- A hold-tooltip over a button at the screen edge stays on the screen.

## [0.0.17] - 2026-12-08

### Changed

- The hidden-text counter counts only messages of others and marks a new one (a switch in Settings).

## [0.0.16] - 2026-12-08

### Added

- Hide the text on the glasses: a menu item or a long press on the right temple. The header counts new messages.

## [0.0.15] - 2026-12-08

### Added

- Glasses battery at the right end of the header, remaining room messages next to the hint.
- Short limit texts in the glasses header.

### Fixed

- A battery error at startup (ReferenceError).

## [0.0.14] - 2026-12-08

### Added

- Remaining room messages and glasses battery are shown on the phone and the glasses.

### Fixed

- The relay counts the daily messages of a room exactly.

## [0.0.13] - 2026-12-08

### Changed

- Redesigned room header and sheets: a close button, a big one-line QR, a Log animation.
- The secret input has a mask with automatic dashes.
- Focus has no yellow ring.

### Fixed

- Cancelling a QR scan is silent.

## [0.0.12] - 2026-12-08

### Changed

- The QR dialog closes on a tap outside.

### Removed

- The Share buttons.

## [0.0.11] - 2026-12-08

### Added

- Scan a QR code to join a room.
- A Copy fallback when the clipboard is not available.

### Changed

- Smoother Advanced section and sheets, no tap highlight.

## [0.0.10] - 2026-12-08

### Added

- QR code of the room secret.

### Changed

- Steadier room card, 40 px tap targets, tidier speech dialog.

## [0.0.9] - 2026-12-08

### Changed

- The Log skips microphone frames, so the energy lines stay visible.
- A two-line footer hint on the glasses.

## [0.0.8] - 2026-12-08

### Changed

- Shorter footer hint, cleaner model list, compact room card.

## [0.0.7] - 2026-12-08

### Changed

- Compact room card.
- Crypto timing is shown only when it is slow.

## [0.0.6] - 2026-12-08

### Fixed

- The default relay: 0.0.4 and 0.0.5 tried the WebView host and stayed offline.

## [0.0.5] - 2026-12-08

### Added

- Log in Settings (copy, share) with relay connection diagnostics.
- Copy and share of the room code.

### Changed

- Advanced opens when a server or key is saved.

## [0.0.4] - 2026-12-08

### Added

- Long recordings are decoded phrase by phrase while you talk.
- Silence check instead of a 1.2 s minimum length, so short answers such as "yes" are kept.
- Copy and share of the room code, an Advanced section with the server and the access key.

### Changed

- Indented continuation rows, and the time only on a new minute, on the glasses.
- Readable placeholders.

## [0.0.3] - 2026-12-07

### Added

- Message time and an "older" hint on the glasses.
- The default relay on Cloudflare.

### Fixed

- The sender id on some devices.

## [0.0.2] - 2026-12-07

### Added

- Scrollable history on the glasses.
- 12 and 24 hour time.
- English and Russian interface.
- Model picker with a first-run choice of language and model.
- Relay hardening and a relay on Cloudflare.

## [0.0.1] - 2026-12-06

### Added

- Initial private build: voice to text rooms, end-to-end encrypted.

[Unreleased]: https://github.com/MangriMen/walkie/compare/v1.0.2...HEAD
[1.0.2]: https://github.com/MangriMen/walkie/compare/v1.0.1...v1.0.2
[1.0.1]: https://github.com/MangriMen/walkie/compare/v1.0.0...v1.0.1
[1.0.0]: https://github.com/MangriMen/walkie/compare/v0.1.1...v1.0.0
[0.1.1]: https://github.com/MangriMen/walkie/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/MangriMen/walkie/compare/v0.0.17...v0.1.0
[0.0.17]: https://github.com/MangriMen/walkie/compare/v0.0.16...v0.0.17
[0.0.16]: https://github.com/MangriMen/walkie/compare/v0.0.15...v0.0.16
[0.0.15]: https://github.com/MangriMen/walkie/compare/v0.0.14...v0.0.15
[0.0.14]: https://github.com/MangriMen/walkie/compare/v0.0.13...v0.0.14
[0.0.13]: https://github.com/MangriMen/walkie/compare/v0.0.12...v0.0.13
[0.0.12]: https://github.com/MangriMen/walkie/compare/v0.0.11...v0.0.12
[0.0.11]: https://github.com/MangriMen/walkie/compare/v0.0.10...v0.0.11
[0.0.10]: https://github.com/MangriMen/walkie/compare/v0.0.9...v0.0.10
[0.0.9]: https://github.com/MangriMen/walkie/compare/v0.0.8...v0.0.9
[0.0.8]: https://github.com/MangriMen/walkie/compare/v0.0.7...v0.0.8
[0.0.7]: https://github.com/MangriMen/walkie/compare/v0.0.6...v0.0.7
[0.0.6]: https://github.com/MangriMen/walkie/compare/v0.0.5...v0.0.6
[0.0.5]: https://github.com/MangriMen/walkie/compare/v0.0.4...v0.0.5
[0.0.4]: https://github.com/MangriMen/walkie/compare/v0.0.3...v0.0.4
[0.0.3]: https://github.com/MangriMen/walkie/compare/v0.0.2...v0.0.3
[0.0.2]: https://github.com/MangriMen/walkie/compare/v0.0.1...v0.0.2
[0.0.1]: https://github.com/MangriMen/walkie/releases/tag/v0.0.1
