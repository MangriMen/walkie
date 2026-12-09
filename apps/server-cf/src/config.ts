// Bindings and variables of the Cloudflare relay (wrangler.toml) and the limits read from them.
import { type Limits, limitsFrom } from 'walkie-relay-core/limits'

import type { Gate } from './gate.ts'
import type { Room } from './room.ts'

export interface Env {
  ROOM: DurableObjectNamespace<Room>
  GATE: DurableObjectNamespace<Gate>
  RELAY_KEY?: string // secret: `wrangler secret put RELAY_KEY`; unset = open relay
  ALLOWED_ORIGINS?: string // comma list of page origins allowed to connect; unset = any
  RELEASE_TAG?: string // set by the release workflow (`wrangler deploy --var RELEASE_TAG:vX.Y.Z`); shown by GET /
  [limit: string]: unknown
}

export const limitsOf = (env: Env): Limits => limitsFrom(n => env[n])
