// Reads the room secret from a photo of a QR code (the phone camera, through the Even bridge). The decoder (jsQR) loads
// only when a photo is taken; nothing leaves the phone.
import { secretOk } from './crypto'

/** Longest side of the picture the decoder sees: a 12-megapixel photo is slow and no easier to read. */
const MAX_SIDE = 1280

/** The text of the QR code in the RGBA pixels, or null. */
export async function decodePixels(data: Uint8ClampedArray, width: number, height: number): Promise<string | null> {
  const { default: jsQR } = await import('jsqr')
  return jsQR(data, width, height, { inversionAttempts: 'attemptBoth' })?.data ?? null
}

/** A secret the join form accepts, from the QR text: trimmed and upper-cased; null if the QR holds something else. */
export function secretFromQr(text: string | null): string | null {
  const s = text?.trim().toUpperCase() ?? ''
  return s && s.length <= 64 && secretOk(s) ? s : null
}

/** The picture from the camera (base64 of an image file) to the secret in it, or null (no QR, not a secret, unreadable). */
export async function scanPhoto(mimeType: string, base64: string): Promise<string | null> {
  try {
    const blob = await (await fetch(`data:${mimeType || 'image/jpeg'};base64,${base64}`)).blob()
    const bitmap = await createImageBitmap(blob)
    const k = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height))
    const w = Math.round(bitmap.width * k)
    const h = Math.round(bitmap.height * k)
    const canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!
    ctx.drawImage(bitmap, 0, 0, w, h)
    bitmap.close()
    return secretFromQr(await decodePixels(ctx.getImageData(0, 0, w, h).data, w, h))
  } catch (e) {
    console.warn('scan: could not read the photo', e)
    return null
  }
}
