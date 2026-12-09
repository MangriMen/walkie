// Timers that belong together and are cancelled together (the timers of one phase of a state machine).

export interface Timers {
  /** Runs fn once after ms. */
  after(ms: number, fn: () => void): number
  /** Cancels every timer that has not fired yet. */
  clear(): void
}

export function createTimers(): Timers {
  const pending = new Set<number>()

  return {
    after(ms, fn) {
      const id = window.setTimeout(() => {
        pending.delete(id)
        fn()
      }, ms)
      pending.add(id)

      return id
    },

    clear() {
      for (const id of pending) {
        clearTimeout(id)
      }

      pending.clear()
    },
  }
}
