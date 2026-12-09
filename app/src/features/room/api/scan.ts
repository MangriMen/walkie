// Reads the room secret from a photo of a QR code (the phone camera, through the Even bridge). The decoder (jsQR) loads
// only when a photo is taken; nothing leaves the phone.
import { MAX_SECRET, formatSecret, secretOk } from '../model/crypto'

/**
 * Longest sides of the picture the decoder sees, tried in turn. A 12-megapixel photo is slow and no easier to read; a
 * photo of a screen has moire that a smaller picture averages out, so a code missed at 1280 px is often found at 640.
 */
const SIDES = [1280, 800, 480]

/** The text of the QR code in the RGBA pixels, or null. */
export async function decodePixels(
  data: Uint8ClampedArray,
  width: number,
  height: number,
): Promise<string | null> {
  const { default: jsQR } = await import('jsqr')

  return jsQR(data, width, height, { inversionAttempts: 'attemptBoth' })?.data ?? null
}

/**
 * A secret the join form accepts, from the QR text: trimmed and shown as typed (formatSecret: only a code gets upper
 * case and dashes; a phrase stays as it is, "ß" included); null if the QR holds something else. The join screen still
 * asks before joining.
 */
export function secretFromQr(text: string | null): string | null {
  const s = text?.trim() ?? ''

  return s && s.length <= MAX_SECRET && secretOk(s) ? formatSecret(s) : null
}

/** What a scan found, for the log. */
function outcome(found: string | null, sawQr: boolean): string {
  if (found) {
    return 'room secret'
  }

  return sawQr ? 'a QR code, but not a room secret' : 'no QR code'
}

/** The picture from the camera (base64 of an image file) to the secret in it, or null (no QR, not a secret, unreadable). */
export async function scanPhoto(mimeType: string, base64: string): Promise<string | null> {
  try {
    const blob = await (await fetch(`data:${mimeType || 'image/jpeg'};base64,${base64}`)).blob()
    const bitmap = await createImageBitmap(blob)
    const canvas = document.createElement('canvas')
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!
    let found: string | null = null
    let sawQr = false

    for (const side of SIDES) {
      const k = Math.min(1, side / Math.max(bitmap.width, bitmap.height))
      canvas.width = Math.round(bitmap.width * k)
      canvas.height = Math.round(bitmap.height * k)
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
      const text = await decodePixels(
        ctx.getImageData(0, 0, canvas.width, canvas.height).data,
        canvas.width,
        canvas.height,
      )

      if (text) {
        sawQr = true
      }

      found = secretFromQr(text)

      if (found) {
        break
      }
    }

    console.log(
      `scan: photo ${bitmap.width}x${bitmap.height} ${mimeType} ${Math.round((base64.length * 0.75) / 1024)} KB -> ${outcome(found, sawQr)}`,
    )

    bitmap.close()

    return found
  } catch (e) {
    console.warn('scan: could not read the photo', e)

    return null
  }
}
