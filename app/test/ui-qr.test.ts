// @vitest-environment happy-dom
// The QR sheet: when the QR code cannot be made (the lazy chunk does not load) the tap is caught: no unhandled
// rejection, and the sheet stays shut.
import { afterEach, expect, it, vi } from 'vitest'

import { $, button, mount, settle } from './ui-dom'

vi.mock('qrcode-generator', () => {
  throw new Error('chunk failed to load')
})

afterEach(() => vi.restoreAllMocks())

it('a QR code that fails to build is logged, not thrown, and the sheet does not open', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  const unhandled = vi.fn()
  process.on('unhandledRejection', unhandled)
  const ui = await mount()
  ui.set({ room: 'correct horse battery staple' })
  button('Show QR').click()
  await settle()
  await settle()
  process.off('unhandledRejection', unhandled)
  expect(unhandled).not.toHaveBeenCalled()
  expect(log).toHaveBeenCalled()
  expect($<HTMLDialogElement>('#qrSheet').open).toBe(false)
})
