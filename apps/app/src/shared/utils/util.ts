/** The message of a caught error, for showing to the user. */
export const errText = (err: unknown) => (err instanceof Error ? err.message : String(err))

/** The UTC day of `now` (ms, default: now) as YYYY-MM-DD: the relay's daily limits end with the UTC day. */
export const utcDay = (now = Date.now()) => new Date(now).toISOString().slice(0, 10)

/**
 * Waits for p, unless the signal is aborted first: then it rejects at once with the signal's reason. p itself goes on
 * (a key derivation cannot be stopped); its result, or its error, is ignored.
 */
export function abortable<T>(p: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) {
    return Promise.reject(signal.reason)
  }

  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason)
    signal.addEventListener('abort', onAbort, { once: true })
    p.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort))
  })
}

// --- localStorage that never throws (a blocked or full storage is the same as an empty one) ---

export function load(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

export function save(key: string, value: string) {
  try {
    localStorage.setItem(key, value)
  } catch {}
}

/** A random id for this installation, for when the glasses cannot say who the user is: with the same id (0) for
 *  everyone, each person would see the others' messages as their own. Kept in the storage, so it stays the same. */
export function fallbackUid(): number {
  const saved = Number(load('uid'))

  if (Number.isSafeInteger(saved) && saved > 0) {
    return saved
  }

  const [bits] = crypto.getRandomValues(new Uint32Array(1))
  const id = 2 ** 31 + (bits >>> 1) // above real Even ids (32-bit), a safe integer
  save('uid', String(id))

  return id
}
