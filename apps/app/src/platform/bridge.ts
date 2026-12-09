// One queue for the bridge calls that must not overlap: a page rebuild or a text update on the glasses running at the
// same time as a bridge storage or user info call can crash the BLE link. Callers: glasses/api/writer.ts and glasses/lib/display.ts, room/lib/room.ts, room/api/roomStorage.ts.
//
// Not queued, on purpose (they call the bridge directly):
// - audioControl (the mic): a tap must switch it at once, not wait up to 8 s behind a hung render;
// - getDeviceInfo and onDeviceStatusChanged (battery, glasses/api/glassesDevice.ts), the camera and the album (room/model/roomForm.ts);
// - the first createStartUpPageContainer (glasses/model/page.ts: runs before anything else is drawn) and shutDownPageContainer on exit.

// A call that hangs (flaky BLE hop, up to ~30 s) must not block everything behind it, hence the cap.
const TIMEOUT_MS = 8000

let chain: Promise<unknown> = Promise.resolve()

/** Runs fn after every call queued before it has finished (or timed out). */
export function queued<T>(fn: () => Promise<T>): Promise<T> {
  const run = chain.then(() => withTimeout(fn))
  chain = run.catch(err => console.error('bridge call failed:', err))

  return run
}

function withTimeout<T>(fn: () => Promise<T>): Promise<T> {
  let timer: number | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = window.setTimeout(() => reject(new Error('bridge call timed out')), TIMEOUT_MS)
  })
  // fn runs inside the chain: a synchronous throw is a rejection, and the timer is cleared either way
  const call = Promise.resolve().then(fn)

  return Promise.race([call, timeout]).finally(() => clearTimeout(timer))
}
