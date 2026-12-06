// The rules of one room, independent of the platform. A call takes the connection state and the room's store
// and returns what to do: the new state, frames for the sender, frames for everybody joined (sender included),
// and optionally a close. Timers (empty-room wipe), sockets and addressing stay in the adapters.
import { type Att, type Limits, type StoredMsg, PING, PONG, wire, utcDay } from './protocol.ts'
import type { RoomStore } from './store.ts'

export interface Ctx {
  store: RoomStore
  room: string // the room of the URL
  /** Connections of this room that are joined, not counting the sender. */
  others: number
  limits: Limits
  now: number
}

export interface Result {
  att: Att
  self: object[]
  all: object[]
  close?: { code: number; reason: string }
  /** The sender just joined (adapters cancel their empty-room timer). */
  joined?: boolean
  /** The sender just left properly (adapters may wipe the room). */
  left?: boolean
}

export const newAtt = (limits: Limits, now: number): Att => ({ joined: false, uid: 0, tokens: limits.sayBurst, at: now })

const err = (att: Att, message: string): Result => ({ att, self: [{ type: 'error', message }], all: [] })
const safeInt = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v)
const B64 = /^[A-Za-z0-9+/]+={0,2}$/
const MIN_CIPHER = 40 // 12 bytes iv + 16 bytes tag, in base64

export function handleFrame(raw: string, att: Att, ctx: Ctx): Result {
  const nothing: Result = { att, self: [], all: [] }
  if (raw === PING) return { ...nothing, self: [JSON.parse(PONG)] }
  if (raw.length > ctx.limits.maxFrame) return { ...nothing, close: { code: 1009, reason: 'message too big' } }
  let data: Record<string, unknown>
  try {
    const v = JSON.parse(raw)
    if (typeof v !== 'object' || v === null || Array.isArray(v)) return nothing
    data = v
  } catch {
    return nothing
  }
  switch (data.type) {
    case 'join':
      return att.joined ? nothing : join(att, data, ctx)
    case 'leave':
      return att.joined ? { ...nothing, att: { ...att, joined: false }, left: true } : nothing
    case 'say':
      return att.joined ? say(att, data, ctx) : nothing
    default:
      return nothing
  }
}

function join(att: Att, data: Record<string, unknown>, ctx: Ctx): Result {
  if (String(data.room ?? '').toUpperCase() !== ctx.room) return err(att, 'bad room code')
  if (ctx.others >= ctx.limits.maxRoomUsers) return err(att, 'room is full')
  const uid = safeInt(data.uid) ? data.uid : 0
  const epoch = ctx.store.epoch()
  const last = data.epoch === epoch && safeInt(data.lastSeenId) ? data.lastSeenId : 0
  const joinedAtt: Att = { joined: true, uid, tokens: ctx.limits.sayBurst, at: ctx.now }
  return {
    att: joinedAtt,
    joined: true,
    self: [{ type: 'joined', room: ctx.room, epoch, members: ctx.others + 1 }, ...ctx.store.since(last, ctx.limits.history).map(wire)],
    all: [],
  }
}

function say(att: Att, data: Record<string, unknown>, ctx: Ctx): Result {
  const { limits, store, now } = ctx
  const c = data.c
  if (typeof c !== 'string' || c.length < MIN_CIPHER || !B64.test(c)) return err(att, 'bad message')
  if (c.length > limits.maxCipher) return err(att, 'message too long')
  const tokens = Math.min(limits.sayBurst, att.tokens + ((now - att.at) / 1000) * limits.sayRate)
  if (tokens < 1) return err({ ...att, tokens, at: now }, 'slow down')
  const cid = safeInt(data.cid) ? data.cid : null
  if (cid !== null && store.hasCid(att.uid, cid)) return { att, self: [], all: [] } // a resend of what the room already has
  const day = utcDay(now)
  if (store.dayCount(day) >= limits.maxRoomMsgsDay) return err(att, 'room limit reached for today')
  store.countDay(day)
  const m: StoredMsg = store.append(att.uid, c, Math.floor(now / 1000), cid)
  return { att: { ...att, tokens: tokens - 1, at: now }, self: [], all: [wire(m)] }
}
