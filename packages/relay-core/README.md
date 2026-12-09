# walkie-relay-core

Relay rules that do not depend on the platform: protocol v2, rooms, limits. `apps/server-node` and `apps/server-cf` are adapters around it. The boundary: this package does not know a platform (no Node, no Workers API, no sockets); the adapters import it as `walkie-relay-core/<file>`, and the app imports `walkie-relay-core/protocol` and `limits`.

`src/`:

| File | What |
|---|---|
| `protocol.ts` | wire format, frames, close codes, connection state |
| `limits.ts` | limits, env names, UTC day, staleness |
| `entry.ts` | subprotocols, room code, origin, access key, IP key |
| `room.ts` | rules of a room: join, say, leave, rate |
| `gate.ts` | admission and per-IP message budget |
| `store.ts` | storage port |
| `memoryStore.ts` | in-memory store |

Tests: `bunx vitest run packages/relay-core` from the repo root.
