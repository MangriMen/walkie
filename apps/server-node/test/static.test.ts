import { join, resolve, sep } from 'node:path'

// STATIC_DIR path resolution: requests cannot leave the directory. Run: bun run test from the repo root
import { expect, test } from 'vitest'

import { staticFile } from '../src/static.ts'

const ok = (cond: unknown, what: string) => expect(cond, what).toBeTruthy()

const dir = resolve('some', 'dist')

test('staticFile stays inside the directory', () => {
  ok(staticFile(dir, '/') === join(dir, 'index.html'), '/ -> index.html')
  ok(staticFile(dir, '/?room=X') === join(dir, 'index.html'), 'the query is ignored')

  ok(
    staticFile(dir, '/assets/app.js') === join(dir, 'assets', 'app.js'),
    'a file in a subdirectory',
  )

  ok(
    staticFile(dir, '/assets/') === join(dir, 'assets', 'index.html'),
    'a directory -> its index.html',
  )

  ok(
    staticFile(dir, '/a/../index.html') === join(dir, 'index.html'),
    '.. inside the directory is fine',
  )

  for (const url of [
    '/../secret',
    '/../../etc/passwd',
    '/%2e%2e/secret',
    '/%2E%2E%2Fsecret',
    '/..%2f..%2fsecret',
    '/..%5c..%5csecret', // backslashes (Windows)
    '/assets/../../secret',
    '/%2e%2e',
    '/..',
    '/%00',
    '/%zz',
  ]) {
    const f = staticFile(dir, url) // the URL parser itself resolves plain and %2e dot segments; encoded slashes are ours

    ok(
      f === null || f.startsWith(dir + sep),
      `${url} stays inside (${f === null ? '404' : f.slice(dir.length)})`,
    )
  }

  ok(
    staticFile(dir, '/..%2fdist-secret/x') === null,
    'a sibling directory with the same prefix is outside',
  )

  ok(
    staticFile(dir, '/..%2f..%2fsecret') === null &&
      staticFile(dir, '/%00') === null &&
      staticFile(dir, '/%zz') === null,
    'encoded ../, NUL, bad escape -> 404',
  )
})
