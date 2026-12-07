# walkie: a walkie-talkie for Even G2 glasses

Voice -> on-device speech recognition -> end-to-end encrypted text -> other users' glasses.

- `app/`: the G2 app (Vite + TS, SDK 0.0.16, packages via bun). Layout and checks: `app/README.md`.
- `relay-core/`: platform-independent relay rules (protocol v2, rooms, limits). `server-node/`: relay on Node/Bun. `server-cf/`: the same relay on Cloudflare Workers. `test/e2e.mjs` tests both. Messages are encrypted on the client (`app/src/room/crypto.ts`); the relay sees ciphertext only.

Rules:
- Check SDK work against the `everything-evenhub:*` skills before writing code.
- Secrets live on the server only, never in the `.ehpk`. No Enterprise SDK, no custom firmware.
- Long-distance communication goes through a server only (Bluetooth is not available to plugins).
- Use bun, not npm. Run `bun run check` in the repo root before committing (a bun workspace: app, relay-core, server-node, server-cf; shared oxlint, oxfmt and `tsconfig.base.json` at the root).
- Commits: Conventional Commits, no `Co-Authored-By` or other attribution trailers.
- Do not upload, publish or promote to the hub without the user's explicit go-ahead.
