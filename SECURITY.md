# Security policy

## Reporting a vulnerability

Please report it privately through GitHub: the **Security** tab of this repository, **Report a vulnerability**. Do not open a public issue for a security problem.

You can expect a first answer within a few days. This is a small hobby project maintained by one person.

## What is in scope

- The relay (`apps/server-node`, `apps/server-cf`, `packages/relay-core`): admission, limits, room isolation.
- The app's end-to-end encryption (`apps/app/src/features/room/model/crypto.ts`): the relay must only ever see ciphertext.
- The release workflow (`.github/workflows/release.yml`).

## Design notes

- Messages are encrypted on the client with a key derived from the room secret; the relay never sees plain text.
- The public relay is open and protected by per-IP and daily limits; do not send anything through it that you would not accept being rate-limited.
- The Cloudflare token lives only in a protected GitHub Environment and never in the `.ehpk`. No Even Hub credentials are stored in GitHub: the package is uploaded to the hub by hand.
