// What stops when the page goes away: the parts add their stop functions as they start; run() stops them all once.

export interface Teardown {
  /** Stopped by run(), in the order added. */
  add(...stops: (() => void)[]): void
  /** Stops everything added; a second call does nothing. */
  run(): void
}

export function createTeardown(): Teardown {
  const stops: (() => void)[] = []
  let done = false

  return {
    add(...more) {
      stops.push(...more)
    },

    run() {
      if (done) {
        return
      }

      done = true

      for (const stop of stops) {
        stop()
      }
    },
  }
}
