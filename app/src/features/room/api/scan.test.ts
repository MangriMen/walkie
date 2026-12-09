// Run: bun run test from the repo root. A QR code with the room secret is read back from its pixels.
import qrcode from 'qrcode-generator'
import { expect, test } from 'vitest'

import { decodePixels, secretFromQr } from './scan'

/** RGBA pixels of a QR code: black modules on white, `scale` px per module, a 4-module quiet zone. */
function pixels(text: string, scale: number) {
  const qr = qrcode(0, 'M')
  qr.addData(text)
  qr.make()
  const n = qr.getModuleCount() + 8
  const size = n * scale
  const data = new Uint8ClampedArray(size * size * 4).fill(255)

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const r = Math.floor(y / scale) - 4
      const c = Math.floor(x / scale) - 4

      if (r >= 0 && c >= 0 && r < n - 8 && c < n - 8 && qr.isDark(r, c)) {
        data.fill(0, (y * size + x) * 4, (y * size + x) * 4 + 3)
      }
    }
  }

  return { data, size }
}

test('the secret is read back from a QR picture, big or small', async () => {
  for (const scale of [3, 6, 10]) {
    const { data, size } = pixels('7Q0S-JFJN-07CV-49XK', scale)

    expect(await decodePixels(data, size, size), `${scale} px per module`).toBe(
      '7Q0S-JFJN-07CV-49XK',
    )
  }
})

test('a picture without a QR code gives nothing', async () => {
  expect(await decodePixels(new Uint8ClampedArray(200 * 200 * 4).fill(255), 200, 200)).toBeNull()
})

test('only something that looks like a room secret is accepted', () => {
  expect(secretFromQr(' 7q0s-jfjn-07cv-49xk \n')).toBe('7Q0S-JFJN-07CV-49XK')
  expect(secretFromQr('hello')).toBeNull()
  expect(secretFromQr(null)).toBeNull()
  expect(secretFromQr('x'.repeat(200))).toBeNull()
})

test('a phrase from a QR code keeps its letters: no blanket upper-casing ("ß" must not become "SS")', () => {
  expect(secretFromQr('  große straße 12 \n')).toBe('große straße 12')
  expect(secretFromQr('abcdefgh jklmnpqrs')).toBe('abcdefgh jklmnpqrs') // a phrase, not a code: as is
})
