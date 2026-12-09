// Reading a download into a Blob in folded pieces. Run: bun run test from the repo root.
import { expect, test } from 'vitest'

Object.assign(globalThis, { window: globalThis, indexedDB: undefined })
const { readToBlob } = await import('../src/features/speech/api/modelStore')

const stream = (chunks: Uint8Array[]) => {
  let i = 0

  return new ReadableStream<Uint8Array>({
    pull: c => (i < chunks.length ? c.enqueue(chunks[i++]) : c.close()),
  }).getReader()
}

const chunk = (n: number, fill: number) => new Uint8Array(n).fill(fill)

test('an empty body is an empty Blob', async () => {
  expect((await readToBlob(stream([]))).size).toBe(0)
})

test('a small body: every byte, in order', async () => {
  const blob = await readToBlob(stream([chunk(3, 1), chunk(2, 2), chunk(1, 3)]))
  expect([...new Uint8Array(await blob.arrayBuffer())]).toEqual([1, 1, 1, 2, 2, 3])
})

test('a body larger than the fold size keeps its order and size, and reports every byte', async () => {
  const MB = 1 << 20
  const chunks = [chunk(10 * MB, 1), chunk(10 * MB, 2), chunk(10 * MB, 3), chunk(5, 4)] // folds after the second and fourth chunk
  let seen = 0
  const blob = await readToBlob(stream(chunks), n => (seen += n))
  expect(blob.size).toBe(30 * MB + 5)
  expect(seen).toBe(30 * MB + 5)
  const head = new Uint8Array(await blob.slice(0, 1).arrayBuffer())[0]
  const middle = new Uint8Array(await blob.slice(15 * MB, 15 * MB + 1).arrayBuffer())[0]
  const tail = [...new Uint8Array(await blob.slice(30 * MB).arrayBuffer())]
  expect([head, middle, tail]).toEqual([1, 2, [4, 4, 4, 4, 4]])
})
