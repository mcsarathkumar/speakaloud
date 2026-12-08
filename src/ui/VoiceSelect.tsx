// Voice picker. The list comes from Ollama (api/show); a stored voice missing from it stays selectable and marked,
// so rendering never silently changes the saved value. Props-driven: no chrome.* here.
import { useState } from 'preact/hooks'

export interface VoiceSelectProps {
  voices: string[]
  value: string
  onChange(v: string): void
}

let seq = 0

export function VoiceSelect({ voices, value, onChange }: VoiceSelectProps) {
  const [id] = useState(() => `voice-${++seq}`)
  const missing = !voices.includes(value)
  return (
    <div class="voice-select">
      <label for={id}>Voice</label>
      <select class="os-field" id={id} value={value} onChange={(e) => onChange((e.currentTarget as HTMLSelectElement).value)}>
        {missing && <option value={value}>{`${value} (not available)`}</option>}
        {voices.map((v) => (
          <option key={v} value={v}>{v}</option>
        ))}
      </select>
    </div>
  )
}
