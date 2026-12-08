/** A small element builder: a tag, a class and plain text (never HTML). */
export function el(tag: string, cls: string, text = ''): HTMLElement {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  e.textContent = text
  return e
}

/**
 * A tap on the backdrop closes a dialog. Its own padding is the dialog element too, so the target alone
 * cannot tell them apart: only a click outside its box counts.
 */
export function closeOnBackdrop(d: HTMLDialogElement) {
  d.addEventListener('click', e => {
    if (e.target !== d) return
    const r = d.getBoundingClientRect()
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) d.close()
  })
}

/**
 * The page is as big as the part of the screen that is really visible. On iPhone the keyboard does not always shrink
 * the layout viewport: it covers the page, or the browser scrolls the whole page up. The visual viewport knows both
 * (its height, and how far it was moved), so the app takes its height and offset (--vvh, --vvt, see styles.ts).
 * The empty touchstart listener makes :active work on iOS.
 */
export function trackViewport() {
  const vv = window.visualViewport
  const root = document.documentElement
  const apply = () => {
    if (!vv) return
    root.style.setProperty('--vvh', `${Math.round(vv.height)}px`)
    root.style.setProperty('--vvt', `${Math.round(vv.offsetTop)}px`)
    if (window.scrollY) window.scrollTo(0, 0) // the page itself never scrolls: the feed does
  }
  vv?.addEventListener('resize', apply)
  vv?.addEventListener('scroll', apply)
  window.addEventListener('scroll', apply)
  apply()
  document.addEventListener('touchstart', () => {}, { passive: true })
}

/**
 * Icon buttons say what they do when held (a touch screen has no hover): a bubble with the button's label above it.
 * The tap that ends a hold is not a click.
 */
export function holdTooltips(root: HTMLElement, holdMs = 400) {
  let timer = 0
  let tip: HTMLElement | null = null
  let shown = false
  const hide = () => {
    clearTimeout(timer)
    tip?.remove()
    tip = null
  }
  root.addEventListener('pointerdown', e => {
    const btn = (e.target as Element).closest<HTMLElement>('.tool')
    if (!btn) return
    shown = false
    timer = window.setTimeout(() => {
      const label = btn.getAttribute('aria-label')
      if (!label) return
      shown = true
      tip = document.createElement('div')
      tip.className = 'tip'
      tip.textContent = label
      const r = btn.getBoundingClientRect()
      const half = 60 // keeps a long label inside the screen
      tip.style.left = `${Math.min(Math.max(r.left + r.width / 2, half), window.innerWidth - half)}px`
      // the page starts right under the host's header: a button at the top has no room above it for the bubble
      const below = r.top < 48
      tip.classList.toggle('below', below)
      tip.style.top = `${below ? r.bottom + 6 : r.top - 6}px`
      document.body.append(tip)
    }, holdMs)
  })
  for (const type of ['pointerup', 'pointercancel', 'pointerleave']) root.addEventListener(type, hide, true)
  root.addEventListener('contextmenu', e => (e.target as Element).closest('.tool') && e.preventDefault())
  root.addEventListener(
    'click',
    e => {
      if (!shown || !(e.target as Element).closest('.tool')) return
      shown = false
      e.stopPropagation()
      e.preventDefault()
    },
    true,
  )
}

/**
 * A field in a scrolling form must stay in view when the keyboard opens: it covers the lower part, and the form
 * is then shorter than its content. The field is scrolled to the middle once the viewport has its new size.
 */
export function keepFieldVisible(form: HTMLElement) {
  const show = () => {
    const a = document.activeElement
    if (a instanceof HTMLInputElement && form.contains(a)) a.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }
  form.addEventListener('focusin', () => setTimeout(show, 300))
  window.visualViewport?.addEventListener('resize', show)
}
