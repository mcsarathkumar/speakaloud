// Which phonon model speaks. The list is what Ollama has installed (api/tags). Props-driven: no chrome.* here.
export function ModelSelect(p: { models: string[]; value: string; onChange(model: string): void }) {
  return (
    <div class="voice-select">
      <label for="model">Model</label>
      <select class="os-field" id="model" value={p.value} onChange={(e) => p.onChange((e.currentTarget as HTMLSelectElement).value)}>
        {!p.models.includes(p.value) && <option value={p.value}>{p.value}</option>}
        {p.models.map((m) => (
          <option key={m} value={m}>{m}</option>
        ))}
      </select>
    </div>
  )
}
