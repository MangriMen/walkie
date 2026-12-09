// A read-only file in the wasm file system whose bytes stay in the Blob and are read on demand, as WORKERFS does (the
// sherpa build has no WORKERFS). Writing a model into the in-memory file system instead keeps a second full copy of it in
// JS memory while the recognizer is built: ~250 MB for GigaAM, 205 MB of the peak on a Pixel 8.
// Worker only: FileReaderSync does not exist on the main thread.

const S_IFREG = 0o100000
const READ_ONLY = 0o444
const EINVAL = 28
const BLOCK = 4096
const SEEK_CUR = 1
const SEEK_END = 2

/** The part of the Emscripten `FS` this needs. */
export interface BlobFs {
  root: unknown
  createNode(parent: unknown, name: string, mode: number, rdev: number): BlobNode
  ErrnoError: new (errno: number) => Error
}

export interface BlobNode {
  id: number
  mode: number
  usedBytes: number
  node_ops: unknown
  stream_ops: unknown
}

export interface SyncReader {
  readAsArrayBuffer(blob: Blob): ArrayBuffer
}

declare const FileReaderSync: new () => SyncReader

function attrsOf(node: BlobNode, size: number) {
  const zero = new Date(0)

  return {
    dev: 1,
    ino: node.id,
    mode: node.mode,
    nlink: 1,
    uid: 0,
    gid: 0,
    rdev: 0,
    size,
    atime: zero,
    mtime: zero,
    ctime: zero,
    blksize: BLOCK,
    blocks: Math.ceil(size / BLOCK),
  }
}

function origin(whence: number, current: number, size: number): number {
  if (whence === SEEK_CUR) {
    return current
  }

  return whence === SEEK_END ? size : 0
}

/** [offset in the buffer, length asked, position in the file] */
type Range = [number, number, number]

/** Copies up to `length` bytes from `position` into `buffer` at `offset`; returns how many (0 at the end). */
function readRange(
  blob: Blob,
  reader: SyncReader,
  buffer: Uint8Array,
  [offset, length, position]: Range,
): number {
  const size = Math.max(0, Math.min(length, blob.size - position))

  if (size > 0) {
    buffer.set(
      new Uint8Array(reader.readAsArrayBuffer(blob.slice(position, position + size))),
      offset,
    )
  }

  return size
}

/** Creates `/<name>` in the file system, backed by `blob`. Remove it with `FS.unlink` as any other file. */
export function mountBlob(
  fs: BlobFs,
  name: string,
  blob: Blob,
  reader: SyncReader = new FileReaderSync(),
): void {
  const node = fs.createNode(fs.root, name, S_IFREG | READ_ONLY, 0)

  node.usedBytes = blob.size
  node.node_ops = { getattr: (n: BlobNode) => attrsOf(n, blob.size), setattr: () => {} }

  node.stream_ops = {
    // Emscripten's signature: read(stream, buffer, offset, length, position)
    read: (...a: [unknown, Uint8Array, number, number, number]) =>
      readRange(blob, reader, a[1], a.slice(2) as Range),
    llseek(stream: { position: number }, offset: number, whence: number) {
      const position = origin(whence, stream.position, blob.size) + offset

      if (position < 0) {
        throw new fs.ErrnoError(EINVAL)
      }

      return position
    },
  }
}
