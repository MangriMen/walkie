// The storage port of a room: what the rules in room.ts need from history. Adapters: memoryStore.ts (Node, tests),
// apps/server-cf/src/sqlStore.ts (Durable Object SQLite).
import type { StoredMsg } from './protocol.ts'

/** Storage of one room. Synchronous on purpose: Durable Object SQL is, and the core stays free of async races. */
export interface RoomStore {
  epoch(): string
  /** Stores a message and returns it with its id. */
  append(uid: number, c: string, ts: number, cid: number | null): StoredMsg
  /** Up to `limit` newest messages with id > lastId, oldest first. */
  since(lastId: number, limit: number): StoredMsg[]
  hasCid(uid: number, cid: number): boolean
  /** Messages stored today (UTC) and one more counted. */
  dayCount(day: string): number
  countDay(day: string): void
}
