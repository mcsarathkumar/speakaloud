// The screen for a locked file, in the middle of the window. It stays while the password is tried, so nothing jumps
// between attempts. The password is handed over once and kept nowhere. Props-driven: no chrome.* here.
import type { JSX } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import { IconButton } from '../ui/kit/components/IconButton'
import { Icon } from '../ui/kit/icons'
import type { Notice } from './notice'

export function PasswordCard({ notice }: { notice: Notice & Required<Pick<Notice, 'password'>> }): JSX.Element {
  const { wrong, busy, submit } = notice.password
  const field = useRef<HTMLInputElement>(null)
  const [shown, setShown] = useState(false)
  useEffect(() => {
    if (!busy) field.current?.focus()
  }, [busy])
  const failed = wrong && !busy

  const onSubmit = (e: Event): void => {
    e.preventDefault()
    const value = field.current!.value
    if (busy || !value) return
    field.current!.value = ''
    setShown(false)
    submit(value)
  }

  return (
    <div class="rd-lock">
      <section class="os-card rd-lock__card pdf-notice" data-notice-kind={notice.kind} aria-label="Document status">
        <span class="rd-lock__icon"><Icon name="lock" size={28} /></span>
        <h2>{notice.message}</h2>
        <p id="rd-password-help" class="rd-lock__help">{notice.detail}</p>
        <form onSubmit={onSubmit}>
          <label for="rd-password">Password</label>
          <div class="rd-lock__field">
            <input ref={field} id="rd-password" class="os-field" {...(shown ? { type: 'text' as const } : { type: 'password' as const })} autocomplete="off"
              spellcheck={false} readOnly={busy} aria-invalid={failed ? 'true' : undefined}
              aria-describedby={failed ? 'rd-password-help rd-password-error' : 'rd-password-help'} />
            <IconButton size="sm" icon={shown ? 'eye-off' : 'eye'} label={shown ? 'Hide password' : 'Show password'}
              onClick={() => setShown(!shown)} />
          </div>
          {failed && <p id="rd-password-error" class="rd-lock__error" role="alert">Wrong password. Try again.</p>}
          <button type="submit" class="os-btn os-btn--primary os-btn--lg" disabled={busy}>
            {busy ? 'Opening…' : 'Open'}
          </button>
        </form>
      </section>
    </div>
  )
}
