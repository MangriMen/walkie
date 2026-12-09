// What the screen does with the browser itself: the visible viewport, fields kept in view, the hold tooltips of the
// icon buttons, a tap on a dialog's backdrop, the clipboard.

/**
 * The page is as big as the part of the screen that is really visible. On iPhone the keyboard does not always shrink
 * the layout viewport: it covers the page, or the browser scrolls the whole page up. The visual viewport knows both
 * (its height, and how far it was moved), so the app takes its height and offset (--vvh, --vvt, see styles.css).
 * The empty touchstart listener makes :active work on iOS.
 */
export function trackViewport() {
  const vv = window.visualViewport
  const root = document.documentElement

  function apply() {
    if (!vv) {
      return
    }

    root.style.setProperty('--vvh', `${Math.round(vv.height)}px`)
    root.style.setProperty('--vvt', `${Math.round(vv.offsetTop)}px`)

    if (window.scrollY) {
      window.scrollTo(0, 0) // the page itself never scrolls: the feed does
    }
  }

  vv?.addEventListener('resize', apply)
  vv?.addEventListener('scroll', apply)
  window.addEventListener('scroll', apply)
  apply()
  document.addEventListener('touchstart', () => {}, { passive: true })
}

/**
 * A field in a scrolling form must stay in view when the keyboard opens: it covers the lower part, and the form
 * is then shorter than its content. The field is scrolled to the middle once the viewport has its new size.
 */
export function keepFieldVisible(form: HTMLElement) {
  function show() {
    const a = document.activeElement

    if (a instanceof HTMLInputElement && form.contains(a)) {
      a.scrollIntoView({ block: 'center', behavior: 'smooth' })
    }
  }

  form.addEventListener('focusin', () => setTimeout(show, 300))
  window.visualViewport?.addEventListener('resize', show)
}

/**
 * Icon buttons (.tool) say what they do when held (a touch screen has no hover): a bubble with the button's label
 * above it. The tap that ends a hold is not a click.
 */
export function holdTooltips(root: HTMLElement, holdMs = 400) {
  let timer = 0
  let tip: HTMLElement | null = null
  let shown = false

  function hide() {
    clearTimeout(timer)
    tip?.remove()
    tip = null
  }

  function hold(e: PointerEvent) {
    const btn = (e.target as Element).closest<HTMLElement>('.tool')

    if (!btn) {
      return
    }

    shown = false

    timer = window.setTimeout(() => {
      const label = btn.getAttribute('aria-label')

      if (label) {
        shown = true
        tip = showTip(btn, label)
      }
    }, holdMs)
  }

  /** The click that ends a hold does nothing. */
  function swallow(e: MouseEvent) {
    if (!shown || !(e.target as Element).closest('.tool')) {
      return
    }

    shown = false
    e.stopPropagation()
    e.preventDefault()
  }

  root.addEventListener('pointerdown', hold)

  for (const type of ['pointerup', 'pointercancel', 'pointerleave']) {
    root.addEventListener(type, hide, true)
  }

  root.addEventListener(
    'contextmenu',
    e => (e.target as Element).closest('.tool') && e.preventDefault(),
  )

  root.addEventListener('click', swallow, true)
}

const EDGE = 8 // px kept free between a bubble and the side of the screen

/** The bubble over (or under) `btn`, on <body>. */
function showTip(btn: HTMLElement, label: string): HTMLElement {
  const tip = document.createElement('div')
  tip.className = 'tip'
  tip.textContent = label
  const r = btn.getBoundingClientRect()
  // the page starts right under the host's header: a button at the top has no room above it for the bubble
  const below = r.top < 48
  tip.classList.toggle('below', below)
  tip.style.top = `${below ? r.bottom + 6 : r.top - 6}px`
  document.body.append(tip)
  // centred on the button, but the whole bubble (as wide as its label, wrapped at the screen) stays on the screen
  const half = tip.offsetWidth / 2
  const centre = Math.min(
    Math.max(r.left + r.width / 2, half + EDGE),
    window.innerWidth - half - EDGE,
  )
  tip.style.left = `${centre}px`

  return tip
}

/**
 * A tap on the backdrop closes a dialog. Its own padding is the dialog element too, so the target alone cannot tell
 * them apart: only a click outside its box counts.
 */
export function closeOnBackdrop(e: MouseEvent & { currentTarget: HTMLDialogElement }) {
  const d = e.currentTarget

  if (e.target !== d) {
    return
  }

  const r = d.getBoundingClientRect()

  if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) {
    d.close()
  }
}

/**
 * Puts the text on the clipboard. The async clipboard needs a secure context; without one (a dev server on the local
 * network) the text is selected with select() and copied by the old way. False: nothing was copied, but the text stays
 * selected, so the reader can copy it by hand.
 */
export async function copyText(text: string, select: () => void): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)

    return true
  } catch {
    select()

    return copyOldWay(text)
  }
}

/** document.execCommand('copy') of the selection, with `text` itself put on the clipboard. */
function copyOldWay(text: string): boolean {
  // the selection is not always the text as it is (the room code is drawn in groups): the clipboard gets the text itself
  const own = (e: ClipboardEvent) => {
    e.clipboardData?.setData('text/plain', text)
    e.preventDefault()
  }

  document.addEventListener('copy', own, { once: true })

  try {
    const done = document.execCommand('copy')

    if (done) {
      getSelection()?.removeAllRanges() // copied: no need to leave the text highlighted

      ;(document.activeElement as HTMLElement | null)?.blur()
    }

    return done
  } catch {
    document.removeEventListener('copy', own)

    return false
  }
}
