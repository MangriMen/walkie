import type { JSX } from '@solidjs/web'
// The one button: `type="button"` unless said otherwise (a button in a form must not submit by accident), and the
// look as a variant. No variant is the main button (the accent). The shape-specific buttons (`new`, `sq`, `code-btn`,
// `model-pick`, `welcome-card`) take their class from the screen that lays them out.
import { omit } from 'solid-js'

export type ButtonVariant = 'ghost' | 'tool' | 'icon'

export type ButtonProps = JSX.ButtonHTMLAttributes<HTMLButtonElement> & {
  /** `ghost`: an outline; `tool`: a square icon button of the bar; `icon`: a small icon in a row. */
  variant?: ButtonVariant
  /** The 36 px button instead of 48 px. */
  small?: boolean
}

export function Button(props: ButtonProps) {
  const rest = omit(props, 'variant', 'small', 'class')

  return (
    <button type="button" {...rest} class={[props.variant, { small: props.small }, props.class]} />
  )
}
