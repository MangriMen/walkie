// The rules of one room, independent of the platform. A call takes the connection state and the room's store
// and returns what to do: the new state, frames for the sender, frames for everybody joined (sender included),
// frames for the other joined members, and optionally a close. Timers (empty-room wipe, idle sockets), sockets and
// addressing stay in the adapters.
import { type Limits, STRIKES_MAX, utcDay } from './limits.ts'
import {
  type Att,
  type StoredMsg,
  CLOSE_BUSY,
  ERR_BAD_MESSAGE,
  ERR_BAD_ROOM,
  ERR_ROOM_FULL,
  ERR_ROOM_LIMIT,
  ERR_SLOW,
  ERR_TOO_LONG,
  IP_DAY_LIMIT,
  PING,
  PONG,
  errorFrame,
  limitFrame,
  membersFrame,
  wire,
} from './protocol.ts'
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
  /** Frames for the joined members except the sender. */
  others?: object[]
  close?: { code: number; reason: string }
  /** The sender just joined (adapters cancel their empty-room timer). */
  joined?: boolean
  /** The sender just left properly (adapters may wipe the room). */
  left?: boolean
}

export const newAtt = (limits: Limits, now: number): Att => ({
  joined: false,
  uid: 0,
  tokens: limits.sayBurst,
  at: now,
  strikes: 0,
})

/** Sends the frames of a Result: `self` to the sender, `all` to every joined socket, `others` to the joined ones but
 *  the sender. `joined` = the joined sockets after the state change; closing and timers stay with the adapter. */
export function fanOut<S>(res: Result, sender: S, joined: S[], send: (to: S, frame: object) => void) {
  for (const m of res.self) send(sender, m)
  if (res.all.length) for (const s of joined) for (const m of res.all) send(s, m)
  if (res.others?.length) for (const s of joined) if (s !== sender) for (const m of res.others) send(s, m)
}

const err = (att: Att, message: string): Result => ({ att, self: [errorFrame(message)], all: [] })
const safeInt = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v)
const B64 = /^[A-Za-z0-9+/]+={0,2}$/
const MIN_CIPHER = 40 // 12 bytes iv + 16 bytes tag, in base64

export function handleFrame(raw: string, att: Att, ctx: Ctx): Result {
  const nothing: Result = { att, self: [], all: [] }
  if (raw === PING) return { ...nothing, self: [JSON.parse(PONG)] }
  if (raw.length > ctx.limits.maxFrame) return { ...nothing, close: { code: 1009, reason: 'message too big' } }
  // Every other frame costs a token (join, leave and junk too): leave + join on one socket must not refill the burst.
  const tokens = Math.min(ctx.limits.sayBurst, att.tokens + ((ctx.now - att.at) / 1000) * ctx.limits.sayRate)
  if (tokens < 1) {
    const strikes = (att.strikes ?? 0) + 1
    const slow = err({ ...att, tokens, at: ctx.now, strikes }, ERR_SLOW)
    return strikes >= STRIKES_MAX ? { ...slow, close: { code: CLOSE_BUSY, reason: 'too many requests' } } : slow
  }
  const paid: Att = { ...att, tokens: tokens - 1, at: ctx.now }
  let data: Record<string, unknown>
  try {
    const v = JSON.parse(raw)
    if (typeof v !== 'object' || v === null || Array.isArray(v)) return { ...nothing, att: paid }
    data = v
  } catch {
    return { ...nothing, att: paid }
  }
  switch (data.type) {
    case 'join':
      return paid.joined ? { ...nothing, att: paid } : join(paid, data, ctx)
    case 'leave':
      return paid.joined
        ? { ...nothing, att: { ...paid, joined: false }, left: true, others: [membersFrame(ctx.others)] }
        : { ...nothing, att: paid }
    case 'say':
      return paid.joined ? say(paid, data, ctx) : { ...nothing, att: paid }
    default:
      return { ...nothing, att: paid }
  }
}

/** Messages the room can still take today (the app shows it before the limit hits). */
const roomLeft = (ctx: Ctx, day: string) => Math.max(0, ctx.limits.maxRoomMsgsDay - ctx.store.dayCount(day))

function join(att: Att, data: Record<string, unknown>, ctx: Ctx): Result {
  if (String(data.room ?? '').toUpperCase() !== ctx.room) return err(att, ERR_BAD_ROOM)
  if (ctx.others >= ctx.limits.maxRoomUsers) return err(att, ERR_ROOM_FULL)
  const uid = safeInt(data.uid) ? data.uid : 0
  const epoch = ctx.store.epoch()
  const last = data.epoch === epoch && safeInt(data.lastSeenId) ? data.lastSeenId : 0
  const backlog = ctx.store.since(last, ctx.limits.history)
  const truncated = backlog.length > 0 && backlog[0].id > last + 1 // messages between lastSeenId and the backlog are gone
  const members = ctx.others + 1
  // A limit already reached is told at once, so the app can warn before anyone records or types a message.
  const day = utcDay(ctx.now)
  const limit =
    ctx.store.dayCount(day) >= ctx.limits.maxRoomMsgsDay
      ? ERR_ROOM_LIMIT
      : att.left !== undefined && att.day === day && att.left <= 0
        ? IP_DAY_LIMIT
        : ''
  return {
    att: { ...att, joined: true, uid }, // tokens are kept: a join is not a refill
    joined: true,
    self: [
      {
        type: 'joined',
        room: ctx.room,
        epoch,
        members,
        ...(truncated ? { truncated: true } : {}),
        ...(limit ? { limit } : {}),
        left: roomLeft(ctx, day),
        cap: ctx.limits.maxRoomMsgsDay,
      },
      ...backlog.map(wire),
    ],
    all: [],
    others: [membersFrame(members)],
  }
}

function say(att: Att, data: Record<string, unknown>, ctx: Ctx): Result {
  const { limits, store, now } = ctx
  const c = data.c
  if (typeof c !== 'string' || c.length < MIN_CIPHER || !B64.test(c)) return err(att, ERR_BAD_MESSAGE)
  if (c.length > limits.maxCipher) return err(att, ERR_TOO_LONG)
  const cid = safeInt(data.cid) ? data.cid : null
  if (cid !== null && store.hasCid(att.uid, cid)) return { att, self: [], all: [] } // a resend of what the room already has
  const day = utcDay(now)
  if (store.dayCount(day) >= limits.maxRoomMsgsDay) return err(att, ERR_ROOM_LIMIT)
  let next = att
  if (att.left !== undefined) {
    const fresh = att.day === day
    if (fresh && att.left <= 0) return err(att, IP_DAY_LIMIT)
    // a new UTC day: this one goes through, and left = 0 makes the adapter fetch today's budget (needsSync)
    next = { ...att, day, left: fresh ? att.left - 1 : 0, pend: (att.pend ?? 0) + 1 }
  }
  store.countDay(day)
  const m: StoredMsg = store.append(att.uid, c, Math.floor(now / 1000), cid)
  // The message that used up a budget says so, so the next one is not recorded in vain: the room's budget to everyone,
  // the sender's own address budget to the sender only.
  const all: object[] = [{ ...wire(m), left: roomLeft(ctx, day) }]
  if (store.dayCount(day) >= limits.maxRoomMsgsDay) all.push(limitFrame(ERR_ROOM_LIMIT))
  const self = next.left !== undefined && next.day === day && next.left <= 0 ? [limitFrame(IP_DAY_LIMIT)] : []
  return { att: next, self, all }
}
