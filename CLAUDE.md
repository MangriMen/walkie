# walkie: a walkie-talkie for Even G2 glasses

Voice -> on-device speech recognition -> end-to-end encrypted text -> other users' glasses.

- `apps/app/`: the G2 app (Vite 8 + TypeScript 6, Solid 2 for the phone screen, SDK 0.0.16, packages via bun). Structure, import rules and code style: `apps/app/README.md`. Store icon and listing texts: `apps/app/assets/`.
- `packages/relay-core/`: platform-independent relay rules (protocol v2, rooms, limits; knows no platform). `apps/server-node/`: relay on Node/Bun. `apps/server-cf/`: the same relay on Cloudflare Workers. Both import the core as `walkie-relay-core/<file>`. `test/e2e.mjs` (repo root) tests both. Messages are encrypted on the client (`apps/app/src/features/room/model/crypto.ts`); the relay sees ciphertext only.
- `tools/wasm/`: build of the on-device recognizer (sherpa-onnx); its output goes to `apps/app/src/platform/sherpa/` and is not in git. `docs/`: README screenshots.

Rules:
- Check SDK work against the `everything-evenhub:*` skills before writing code.
- Secrets live on the server only, never in the `.ehpk`. No Enterprise SDK, no custom firmware.
- Long-distance communication goes through a server only (Bluetooth is not available to plugins).
- Use bun, not npm. Run `bun run check` in the repo root before committing (a bun workspace: `apps/*`, `packages/*`; shared oxlint, oxfmt and `tsconfig.base.json` at the root). It also runs `apps/app/src/architecture.test.ts`.
- Code in `apps/app/src` follows the layout `app -> features -> platform, shared`: other modules only through their `index.ts` with the `@/` alias, no cycles, no UI (Solid) in a feature's non-`ui/` folders. The lint rules (short functions, `curly`, padding lines, no nested ternaries) are errors, not advice: split the code instead of disabling a rule.
- Commits: Conventional Commits, no `Co-Authored-By` or other attribution trailers.
- Do not upload, publish or promote to the hub without the user's explicit go-ahead.
