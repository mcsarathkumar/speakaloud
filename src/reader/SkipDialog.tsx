// Auto-Skip Content: one switch per category the PDF viewer can leave out of what is read (Classic mode: the layout
// rules of skip-blocks.ts and the text rules of skip-text.ts, all worked out locally). Tables and Formulas are
// experimental. Every change hands onChange a complete SkipSettings built from the `skip` prop.
import type { JSX } from 'preact'
import { Dialog, Toggle } from '../ui-kit/components'
import type { SkipSettings } from '../shared/settings'

export interface SkipDialogProps {
  open: boolean
  onClose(): void
  skip: SkipSettings
  onChange(next: SkipSettings): void
}

const ROWS: { key: keyof SkipSettings; label: string; description: string }[] = [
  { key: 'headers', label: 'Headers', description: 'Running titles at the top of pages' },
  { key: 'footers', label: 'Footers', description: 'Page numbers and running footers' },
  { key: 'footnotes', label: 'Footnotes', description: 'Notes at the foot of a page and their markers' },
  { key: 'tables', label: 'Tables', description: 'Rows of figures (experimental)' },
  { key: 'formulas', label: 'Formulas', description: 'Equations such as a = b + c (experimental)' },
  { key: 'citations', label: 'Citations', description: '(Author, 2001) and [12]' },
  { key: 'urls', label: 'URLs', description: 'Web addresses such as example.org/page' },
  { key: 'parentheses', label: 'Parentheses', description: 'Text in ( )' },
  { key: 'brackets', label: 'Brackets', description: 'Text in [ ]' },
  { key: 'braces', label: 'Braces', description: 'Text in { }' },
]

export function SkipDialog(p: SkipDialogProps): JSX.Element | null {
  return (
    <Dialog
      open={p.open}
      onClose={p.onClose}
      title="Auto-Skip Content"
      footer={<p class="rd-skip__note">Classic mode: layout and text rules, worked out on this computer.</p>}
    >
      <div class="rd-skip">
        {ROWS.map((r) => (
          <div class="rd-skip__row" key={r.key}>
            <Toggle label={r.label} description={r.description} checked={p.skip[r.key]} onChange={(v) => p.onChange({ ...p.skip, [r.key]: v })} />
          </div>
        ))}
      </div>
    </Dialog>
  )
}
