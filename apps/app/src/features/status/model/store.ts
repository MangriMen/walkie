// A store: one value, replaced by patches, and the functions told after each change. No dependencies.

export interface Store<T> {
  /** The value now (a new object after every change: keep it, it does not change under you). */
  get(): T
  /** Applies the patch and tells every subscriber. */
  set(patch: Partial<T>): void
  /** fn runs after every change; returns the function that stops it. */
  subscribe(fn: (value: T) => void): () => void
}

export function createStore<T extends object>(initial: T): Store<T> {
  let value = initial
  const subscribers = new Set<(value: T) => void>()

  return {
    get: () => value,

    set(patch) {
      value = { ...value, ...patch }

      for (const fn of subscribers) {
        fn(value)
      }
    },

    subscribe(fn) {
      subscribers.add(fn)

      return () => void subscribers.delete(fn)
    },
  }
}
