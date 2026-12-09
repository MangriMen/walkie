// Gate Durable Object: GATE_SHARDS objects, an IP always on the same one; it admits connections and counts the
// IP's messages in batches (rules: packages/relay-core/src/gate.ts). Day, total, blocks and heavy senders are persisted.
import { DurableObject } from 'cloudflare:workers'
import type { KeyCheck, Refusal } from 'walkie-relay-core/entry'
import { AdmissionGate, type GateState, gateShard } from 'walkie-relay-core/gate'
import type { Limits } from 'walkie-relay-core/limits'

import { type Env, limitsOf } from './config.ts'

// Gate objects; an IP always lands on the same one (gateShard), so its counters are exact. Changing this mid-day
// moves IPs to other shards with fresh counters until midnight UTC.
export const GATE_SHARDS = 8
export const gateFor = (env: Env, ip: string) =>
  env.GATE.get(env.GATE.idFromName(`gate-${gateShard(ip, GATE_SHARDS)}`))

export class Gate extends DurableObject<Env> {
  private gate = new AdmissionGate()
  private loaded = false
  // Each shard enforces its share of the daily connection cap: the sum is the cap. One busy IP (or NAT) can fill
  // only its own shard, i.e. lock out about 1/GATE_SHARDS of the users, and the cap is reached a bit early when
  // the shards are uneven (the hash spread is a few percent). It is a backstop anyway: the real flood protection
  // is a WAF rule (README, "Flood: a WAF rule").
  private limits: Limits

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    const l = limitsOf(env)
    this.limits = { ...l, dailyConnectCap: Math.ceil(l.dailyConnectCap / GATE_SHARDS) }
  }

  /** null refusal = let in; `left` = the IP's message budget for today (wrong keys are counted here too). */
  async admit(
    ip: string,
    room: string,
    key: KeyCheck,
  ): Promise<{ refusal: Refusal | null; left: number }> {
    const now = await this.load()
    const refusal = this.gate.admit(ip, room, now, this.limits, key)
    const left = refusal ? 0 : this.gate.msgsLeft(ip, now, this.limits, key)
    await this.save(now)

    return { refusal, left }
  }

  /** A room reports `n` messages of the IP (in batches of BUDGET_SYNC); returns what is left today. */
  async spend(ip: string, n: number, key: KeyCheck): Promise<number> {
    const now = await this.load()
    const left = this.gate.spend(ip, n, now, this.limits, key)
    await this.save(now)

    return left
  }

  /** Day, total, blocks and heavy senders survive eviction; the 10-minute windows are memory only. */
  private async load(): Promise<number> {
    if (!this.loaded) {
      const saved = await this.ctx.storage.get<GateState>('state')

      if (saved) {
        this.gate.restore(saved, Date.now())
      }

      this.loaded = true
    }

    return Date.now()
  }
  /** One row write, only when a step was crossed or a block added (see AdmissionGate.snapshot). */
  private async save(now: number) {
    if (!this.gate.dirty) {
      return
    }

    this.gate.dirty = false
    await this.ctx.storage.put('state', this.gate.snapshot(now))
  }
}
