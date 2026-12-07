/** The message of a caught error, for showing to the user. */
export const errText = (err: unknown) => (err instanceof Error ? err.message : String(err))

/** localStorage that never throws (a blocked or full storage is the same as an empty one). */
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
  if (Number.isSafeInteger(saved) && saved > 0) return saved
  const id = 2 ** 31 + Math.floor(Math.random() * 2 ** 31) // above real Even ids (32-bit), a safe integer
  save('uid', String(id))
  return id
}
