# walkie: a walkie-talkie for Even G2 glasses

Voice -> on-device speech recognition -> end-to-end encrypted text -> other users' glasses.

- `app/`: the G2 app (Vite 8 + TypeScript 6, Solid 2 for the phone screen, SDK 0.0.16, packages via bun). Structure, import rules and code style: `app/README.md`.
- `relay-core/`: platform-independent relay rules (protocol v2, rooms, limits). `server-node/`: relay on Node/Bun. `server-cf/`: the same relay on Cloudflare Workers. `test/e2e.mjs` tests both. Messages are encrypted on the client (`app/src/features/room/model/crypto.ts`); the relay sees ciphertext only.
- `wasm/`: build of the on-device recognizer (sherpa-onnx); its output goes to `app/src/platform/sherpa/` and is not in git.

Rules:
- Check SDK work against the `everything-evenhub:*` skills before writing code.
- Secrets live on the server only, never in the `.ehpk`. No Enterprise SDK, no custom firmware.
- Long-distance communication goes through a server only (Bluetooth is not available to plugins).
- Use bun, not npm. Run `bun run check` in the repo root before committing (a bun workspace: app, relay-core, server-node, server-cf; shared oxlint, oxfmt and `tsconfig.base.json` at the root). It also runs `app/test/architecture.test.ts`.
- Code in `app/src` follows the layout `app -> features -> platform, shared`: other modules only through their `index.ts` with the `@/` alias, no cycles, no UI (Solid) in a feature's non-`ui/` folders. The lint rules (short functions, `curly`, padding lines, no nested ternaries) are errors, not advice: split the code instead of disabling a rule.
- Commits: Conventional Commits, no `Co-Authored-By` or other attribution trailers.
- Do not upload, publish or promote to the hub without the user's explicit go-ahead.
