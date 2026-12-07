// Static files for STATIC_DIR (LAN mode): the URL path -> a file inside the directory, or null.
import { resolve, sep } from 'node:path'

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
  if (path.includes('\0')) return null
  const root = resolve(dir)
  const file = resolve(root, `.${path.endsWith('/') || path.endsWith('\\') ? `${path}index.html` : path}`)
  return file.startsWith(root + sep) ? file : null
}
