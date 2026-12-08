// Setup check result: what is wrong with the Ollama connection and how to fix it. Props-driven: no chrome.* here.
import { useEffect, useState } from 'preact/hooks'
import type { Health } from '../ollama/client'
import { fixFor } from '../ollama/fixes'
import type { ErrorKind } from '../shared/types'
import type { Platform } from './platform'

export interface HealthBannerProps {
  health: Health
  platform: Platform
  onRetry(): void
}

const TITLE: Record<ErrorKind, string> = {
  'origin-blocked': 'Ollama is blocking the extension',
  unreachable: 'Ollama is not reachable',
  'model-missing': 'The phonon model is missing',
  'synthesis-failed': 'Ollama could not synthesize speech',
  'no-text': 'Nothing to read',
}

export function HealthBanner({ health, platform, onRetry }: HealthBannerProps) {
  const [copied, setCopied] = useState<'idle' | 'copied' | 'failed'>('idle')
  const kind = health.ok ? null : health.error.kind
  useEffect(() => setCopied('idle'), [kind, platform])
  if (health.ok) return null

  const { error } = health
  const fix = fixFor(error.kind, platform)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(fix)
      setCopied('copied')
    } catch {
      setCopied('failed')
    }
  }

  return (
    <section class="health-banner" data-health-kind={error.kind} aria-label="Ollama setup check">
      <strong>{TITLE[error.kind]}</strong>
      <p role="alert">{error.message}</p>
      <pre class="health-fix">{fix}</pre>
      <div class="health-actions">
        <button type="button" class="os-btn" onClick={() => void copy()}>Copy</button>
        <button type="button" class="os-btn" onClick={onRetry}>Retry</button>
        {copied !== 'idle' && (
          <span role="status">{copied === 'copied' ? 'Copied' : 'Copy failed: select the text instead'}</span>
        )}
      </div>
    </section>
  )
}
