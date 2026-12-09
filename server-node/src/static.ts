import { readFile } from 'node:fs/promises'
// The HTTP side of the Node relay: a plain answer, or with STATIC_DIR (LAN mode) the files of a built page.
// staticFile maps the URL path to a file inside the directory, or null.
import type { IncomingMessage, ServerResponse } from 'node:http'
import { extname, resolve, sep } from 'node:path'

export const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.wasm': 'application/wasm',
  '.onnx': 'application/octet-stream',
}

/** The file for a request URL, or null when it would leave `dir` (`..`, encoded slashes or backslashes, NUL). */
export function staticFile(dir: string, url: string): string | null {
  let path: string

  try {
    path = decodeURIComponent(new URL(url, 'http://x').pathname)
  } catch {
    return null // malformed %-escape
  }

  if (path.includes('\0')) {
    return null
  }

  const root = resolve(dir)
  const file = resolve(
    root,
    `.${path.endsWith('/') || path.endsWith('\\') ? `${path}index.html` : path}`,
  )

  return file.startsWith(root + sep) ? file : null
}

/** The request handler of the HTTP server; `dir` = STATIC_DIR (unset: only the plain answer). */
export const httpHandler =
  (dir: string | undefined) => async (req: IncomingMessage, res: ServerResponse) => {
    try {
      await serve(dir, req, res)
    } catch {
      if (!res.headersSent) {
        res.writeHead(400)
      }

      res.end()
    }
  }

async function serve(dir: string | undefined, req: IncomingMessage, res: ServerResponse) {
  if (!dir || (req.method !== 'GET' && req.method !== 'HEAD')) {
    res.writeHead(200, { 'content-type': 'text/plain' }).end('walkie relay\n')

    return
  }

  const file = staticFile(dir, req.url ?? '/')

  try {
    if (!file) {
      throw new Error('outside')
    }

    const body = await readFile(file)

    res
      .writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' })
      .end(body)
  } catch {
    res.writeHead(404).end('not found')
  }
}
