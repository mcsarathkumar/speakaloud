import type { JSX } from 'preact'

export interface ToggleProps {
  checked: boolean
  onChange(v: boolean): void
  label: string
  description?: string
}

/** A native button with role="switch". Space/Enter are handled explicitly and their default action is
 *  suppressed so a browser's own click synthesis cannot toggle twice. */
export function Toggle(p: ToggleProps): JSX.Element {
  const flip = (): void => p.onChange(!p.checked)
  return (
    <button
      type="button"
      role="switch"
      class="os-toggle"
      aria-checked={p.checked}
      onClick={flip}
      onKeyDown={(e) => {
        if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); if (!e.repeat) flip() }
      }}
      onKeyUp={(e) => { if (e.key === ' ') e.preventDefault() }}
    >
      <span class="os-toggle__text">
        <span class="os-toggle__label">{p.label}</span>
        {p.description ? <span class="os-toggle__desc">{p.description}</span> : null}
      </span>
      <span class="os-toggle__track" aria-hidden="true"><span class="os-toggle__thumb" /></span>
    </button>
  )
}
