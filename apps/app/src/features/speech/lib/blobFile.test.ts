import { expect, test } from 'vitest'

import { mountBlob, type BlobFs, type BlobNode } from './blobFile'

class Errno extends Error {
  constructor(readonly errno: number) {
    super(`errno ${errno}`)
  }
}

function setup(bytes: number[]) {
  const node: BlobNode = { id: 7, mode: 0, usedBytes: 0, node_ops: null, stream_ops: null }
  const made: { name: string; mode: number }[] = []
  const fs: BlobFs = {
    root: 'root',
    ErrnoError: Errno,
    createNode(_parent, name, mode) {
      made.push({ name, mode })
      node.mode = mode

      return node
    },
  }
  const reads: number[] = []
  // a Blob cannot be read synchronously outside a worker: the fake slice carries its bytes to the fake reader
  type Part = { part: number[] }
  const blob = {
    size: bytes.length,
    slice: (start: number, end: number): Part => ({ part: bytes.slice(start, end) }),
  } as unknown as Blob
  const reader = {
    readAsArrayBuffer(b: Blob) {
      const { part } = b as unknown as Part

      reads.push(part.length)

      return new Uint8Array(part).buffer
    },
  }
  mountBlob(fs, 'encoder', blob, reader)

  return { node, made, reads }
}

const ops = (node: BlobNode) =>
  node.stream_ops as {
    read(s: unknown, buf: Uint8Array, offset: number, length: number, position: number): number
    llseek(s: { position: number }, offset: number, whence: number): number
  }

test('the node is a read-only regular file of the Blob size', () => {
  const { node, made } = setup([1, 2, 3, 4, 5])

  expect(made).toEqual([{ name: 'encoder', mode: 0o100444 }])
  expect(node.usedBytes).toBe(5)
  expect((node.node_ops as { getattr(n: BlobNode): { size: number } }).getattr(node).size).toBe(5)
})

test('read copies the asked range into the buffer at the offset and returns its length', () => {
  const { node } = setup([1, 2, 3, 4, 5])
  const buf = new Uint8Array(8)

  expect(ops(node).read(null, buf, 2, 3, 1)).toBe(3)
  expect([...buf]).toEqual([0, 0, 2, 3, 4, 0, 0, 0])
})

test('read stops at the end of the file and returns 0 past it, without touching the Blob', () => {
  const { node, reads } = setup([1, 2, 3, 4, 5])
  const buf = new Uint8Array(8)

  expect(ops(node).read(null, buf, 0, 8, 3)).toBe(2)
  expect(buf.slice(0, 2)).toEqual(new Uint8Array([4, 5]))
  expect(ops(node).read(null, buf, 0, 8, 5)).toBe(0)
  expect(reads).toEqual([2])
})

test('llseek handles set, current and end, and rejects a negative position', () => {
  const { node } = setup([1, 2, 3, 4, 5])
  const s = { position: 2 }

  expect(ops(node).llseek(s, 3, 0)).toBe(3)
  expect(ops(node).llseek(s, 1, 1)).toBe(3)
  expect(ops(node).llseek(s, -1, 2)).toBe(4)
  expect(() => ops(node).llseek(s, -3, 1)).toThrow(Errno)
})
