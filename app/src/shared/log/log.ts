// The last lines of the console, kept in memory so that the settings can show them and the user can copy them
// (the Even WebView has no developer tools). Nothing leaves the phone by itself.
const MAX_LINES = 300
const MAX_LINE = 400
const lines: string[] = []

const show = (v: unknown): string => {
  if (typeof v === 'string') {
    return v
  }

  if (v instanceof Error) {
    return `${v.name}: ${v.message}`
  }

  try {
    return JSON.stringify(v) ?? String(v)
  } catch {
    return String(v)
  }
}

function add(level: string, args: unknown[]) {
  // the Even SDK logs every 100 ms microphone frame (a 400-character line each): 30 s of recording would push everything else out
  if (
    typeof args[0] === 'string' &&
    args[0].startsWith('[EvenAppBridge]') &&
    show(args[1]).includes('audioPcm')
  ) {
    return
  }

  const t = new Date()
  const stamp = `${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}:${String(t.getSeconds()).padStart(2, '0')}`
  lines.push(`${stamp} ${level} ${args.map(show).join(' ')}`.slice(0, MAX_LINE))

  if (lines.length > MAX_LINES) {
    lines.shift()
  }
}

/** Starts collecting console output and uncaught errors (the console itself keeps working). Call once, first thing. */
export function installLog(version: string) {
  for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    const original = console[level].bind(console)

    console[level] = (...args: unknown[]) => {
      add(level, args)
      original(...args)
    }
  }

  window.addEventListener('error', e => add('error', [e.message]))
  window.addEventListener('unhandledrejection', e => add('error', ['unhandled', e.reason]))
  add('info', [`Walkie ${version}`, navigator.userAgent])
}

/** The collected lines, oldest first. */
export const logText = () => lines.join('\n')
