// The actions on the panel's tab (read its selection, its PDF in the reader) and the settings button.
import type { JSX } from 'preact'
import { useEffect, useState } from 'preact/hooks'
import type { PlaybackCommand, TabRequest } from '../../shared/messages'
import { IconButton } from '../../ui/kit/components'
import { openReader } from '../../library/open-reader'
import { openInPdfReader, pdfActionFor } from '../../library/pdf-action'
import type { TargetTab } from './use-target-tab'

export interface PanelActionsProps {
  tab: TargetTab
  send(msg: PlaybackCommand | TabRequest): void
}

export function PanelActions({ tab, send }: PanelActionsProps): JSX.Element {
  const [note, setNote] = useState<string | null>(null)
  const { id, url } = tab
  useEffect(() => setNote(null), [id, url])
  const pdf = pdfActionFor(url, location.origin)

  // Runs in the click handler: a permission request needs the user's gesture.
  const openPdf = () => {
    if (id === null || !url) return
    setNote(null)
    void openInPdfReader(id, url, chrome.permissions, send).then((r) => {
      if (r === 'denied') {
        setNote(`Without access to ${url.startsWith('file:') ? 'local files' : 'this site'} the PDF cannot be read.`)
      }
    })
  }

  return (
    <div class="panel-actions">
      <div class="panel-actions__row">
        {/* Always there, whatever the tab: the way to the reader's own page. */}
        <button type="button" class="panel-btn" onClick={() => void openReader()}>
          Open reader
        </button>
        {pdf === 'read-pdf' && (
          <button type="button" class="panel-btn panel-btn--accent" data-pdf-action="read-pdf" onClick={openPdf}>
            Read this PDF
          </button>
        )}
        {/* The viewer has no DOM selection to extract. */}
        {pdf !== 'viewer' && (
          <button
            type="button"
            class="panel-btn"
            disabled={id === null}
            onClick={() => id !== null && send({ type: 'tab/read', tabId: id, mode: 'selection' })}
          >
            Read selection
          </button>
        )}
        <span class="panel-actions__settings">
          <IconButton icon="settings" label="Settings" onClick={() => void chrome.runtime.openOptionsPage()} />
        </span>
      </div>
      {pdf === 'offer-open' && (
        <button type="button" class="panel-link" data-pdf-action="offer-open" onClick={openPdf}>
          Open current tab in PDF reader
        </button>
      )}
      {pdf === 'viewer' && <p class="panel-note">Use the controls in the reader tab.</p>}
      {note && <p class="panel-note" role="status">{note}</p>}
    </div>
  )
}
