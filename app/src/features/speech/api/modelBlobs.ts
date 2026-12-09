// The model files on the phone: IndexedDB storage (modelStore.ts decides what is stored and when) and reading a
// downloaded body into a Blob.

// Written last: a half-downloaded model never looks installed. (v1 stored files under their original names
// with a '.complete' marker; those installs read as not installed and are cleaned up by the next download.)
export const DONE = '.complete2'

function db(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const req = indexedDB.open('walkie-models', 1)
    req.onupgradeneeded = () => req.result.createObjectStore('files')
    req.onsuccess = () => res(req.result)
    req.onerror = () => rej(req.error)
  })
}

async function tx<T>(
  mode: IDBTransactionMode,
  fn: (s: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const d = await db()

  try {
    return await new Promise<T>((res, rej) => {
      const t = d.transaction('files', mode)
      const r = fn(t.objectStore('files'))
      t.oncomplete = () => res(r.result)
      t.onerror = t.onabort = () => rej(t.error)
    })
  } finally {
    d.close()
  }
}

/** A model file: a Blob (older installs: ArrayBuffer; the marker: a string), undefined if missing. */
export const getFile = (id: string, file: string) =>
  tx<Blob | ArrayBuffer | string | undefined>('readonly', s => s.get(`${id}/${file}`))
export const putFile = (id: string, file: string, data: Blob | string) =>
  tx('readwrite', s => s.put(data, `${id}/${file}`))
export const deleteFile = (id: string, file: string) =>
  tx('readwrite', s => s.delete(`${id}/${file}`))

const FOLD_BYTES = 16 << 20

/**
 * Reads a response body into a Blob. The chunks are folded into the Blob every FOLD_BYTES, so the page never holds
 * more than that in its own memory (a model file is up to a few hundred MB; the browser keeps big Blobs outside the
 * JS heap, and the last `new Blob(allChunks)` would copy the whole file once more).
 */
export async function readToBlob(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  onBytes?: (n: number) => void,
): Promise<Blob> {
  let blob = new Blob()
  let parts: Uint8Array[] = []
  let held = 0

  for (;;) {
    const { done, value } = await reader.read()

    if (done) {
      break
    }

    parts.push(value)
    held += value.length
    onBytes?.(value.length)

    if (held >= FOLD_BYTES) {
      blob = new Blob([blob, ...(parts as BlobPart[])])
      parts = []
      held = 0
    }
  }

  return parts.length ? new Blob([blob, ...(parts as BlobPart[])]) : blob
}
