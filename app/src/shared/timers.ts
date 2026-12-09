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

/**
 * One run of `fn` waiting at a time: the returned function asks for a run in `delay` ms, and the sooner run wins (a
 * later ask while one is due sooner changes nothing; a sooner one replaces it). `fn` reads everything when it runs.
 */
export function createSoonest(fn: () => void): (delay: number) => void {
  const timer = createTimers()
  let due = Infinity // when the waiting run is due (performance.now()); Infinity = none is waiting

  function run() {
    due = Infinity
    fn()
  }

  return delay => {
    const at = performance.now() + delay

    if (at >= due) {
      return
    }

    timer.clear()
    due = at
    timer.after(delay, run)
  }
}
