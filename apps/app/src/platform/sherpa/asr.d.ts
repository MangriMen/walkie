export interface FsNode {
  id: number
  mode: number
  usedBytes: number
  node_ops: unknown
  stream_ops: unknown
}
export interface SherpaModule {
  FS: {
    writeFile(path: string, data: Uint8Array, opts?: { canOwn?: boolean }): void
    unlink(path: string): void
    root: unknown
    createNode(parent: unknown, name: string, mode: number, rdev: number): FsNode
    ErrnoError: new (errno: number) => Error
  }
  HEAPF32: Float32Array
  _malloc(n: number): number
  _free(p: number): void
  _asr_create(kind: number, a: number, b: number, c: number, tokens: number, lang: number): number
  _asr_recognize(handle: number, samples: number, n: number): number
  UTF8ToString(p: number): string
  stringToNewUTF8(s: string): number
}
export default function createSherpaModule(): Promise<SherpaModule>
