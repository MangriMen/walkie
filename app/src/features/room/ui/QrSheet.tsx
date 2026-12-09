// The room code as a QR image for a friend standing next to you: their camera app reads it as text to paste into
// Join. Drawn here, on the phone (the secret never goes to a QR service); the encoder loads only when it is needed.
import { Show, createEffect } from 'solid-js'
import { Check } from '@/shared/ui-kit'
import { Sheet, type SheetControl } from '@/shared/ui-kit'
import { t } from '@/shared/ui-kit'

/** The QR code of `text` as an SVG string. */
export async function qrImage(text: string): Promise<string> {
  const { default: qrcode } = await import('qrcode-generator')
  const qr = qrcode(0, 'M')
  qr.addData(text)
  qr.make()

  return qr.createSvgTag({ cellSize: 4, margin: 0, scalable: true })
}

interface QrSheetProps {
  control: SheetControl
  /** The room code ('' = outside a room: the sheet closes, the code of a room that was left must not stay on screen). */
  code: string
  /** The check code ('' = the key is still being derived). */
  check: string
  /** The image, from qrImage(). */
  svg: string
}

export function QrSheet(props: QrSheetProps) {
  createEffect(
    () => props.code,
    code => {
      if (!code) {
        props.control.close()
      }
    },
  )

  return (
    <Sheet control={props.control} id="qrSheet" titleId="qrTitle" title={t('qrTitle')}>
      <div id="qrBox" class="qr" role="img" aria-label={t('qrAria')} innerHTML={props.svg} />
      <p class="qr-code" id="qrText">
        {props.code}
      </p>
      <p class="sub qr-check" hidden={!props.check}>
        <span id="qrCheck">
          <Show when={props.check}>
            <Check code={props.check} />:
          </Show>
        </span>{' '}
        <span>{t('checkExplain')}</span>
      </p>
    </Sheet>
  )
}
