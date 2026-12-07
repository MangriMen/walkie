// All bridge calls go through one queue: concurrent render + storage calls can crash the BLE link.
let bridgeChain: Promise<unknown> = Promise.resolve()
// A call that hangs (flaky BLE hop, up to ~30 s) must not block everything behind it, hence the cap.
export function queued<T>(fn: () => Promise<T>): Promise<T> {
  const run = bridgeChain.then(() => {
    let t: number
    const timeout = new Promise<never>((_, rej) => (t = window.setTimeout(() => rej(new Error('bridge call timed out')), 8000)))
    return Promise.race([fn(), timeout]).finally(() => clearTimeout(t))
  })
  bridgeChain = run.catch(err => console.error('bridge call failed:', err))
  return run
}
