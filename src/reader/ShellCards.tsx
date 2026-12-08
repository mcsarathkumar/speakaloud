// Cards the reader shell shows on the canvas: loading / load problems (with the file-permission button), the password
// question and a playback error with its fix. Props-driven: no chrome.* here.
import type { JSX } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import type { ErrorInfo } from '../shared/types'
import type { Notice } from './notice'

function PasswordForm({ submit }: { submit(value: string): void }): JSX.Element {
  const field = useRef<HTMLInputElement>(null)
  useEffect(() => field.current?.focus(), [])
  return (
    <form class="pdf-notice-password" onSubmit={(e) => {
      e.preventDefault()
      const value = field.current?.value
      if (!value) return
      field.current!.value = ''
      submit(value)
    }}>
      <input ref={field} type="password" aria-label="Password" autocomplete="off" />
      <button type="submit" class="os-btn os-btn--primary">Open</button>
    </form>
  )
}

export function NoticeCard({ notice }: { notice: Notice }): JSX.Element {
  const [note, setNote] = useState<string | null>(null)
  useEffect(() => setNote(null), [notice])
  const run = () => {
    const done = notice.action?.run()
    if (done) void done.then((n) => n && setNote(n))
  }
  return (
    <section class="os-card rd-card pdf-notice" data-notice-kind={notice.kind} aria-label="Document status">
      <p class="rd-card__message" role={notice.kind === 'loading' ? 'status' : 'alert'}>{notice.message}</p>
      {notice.detail && <p class="pdf-notice-detail">{notice.detail}</p>}
      {notice.password && <PasswordForm submit={notice.password.submit} />}
      {notice.action && (
        <button type="button" class="os-btn os-btn--primary" onClick={run}>
          {notice.action.label}
        </button>
      )}
      {note && <p class="pdf-notice-result" role="status">{note}</p>}
      {notice.debug && (
        <p class="pdf-notice-debug">
          <small>{notice.debug}</small>
        </p>
      )}
    </section>
  )
}

export function PlaybackErrorCard({ error }: { error: ErrorInfo }): JSX.Element {
  return (
    <section class="os-card rd-card rd-error" data-error-kind={error.kind} aria-label="Reading problem">
      <p class="rd-card__message" role="alert">{error.message}</p>
      {error.fix && <pre class="rd-fix">{error.fix}</pre>}
    </section>
  )
}
