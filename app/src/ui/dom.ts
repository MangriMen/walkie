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
