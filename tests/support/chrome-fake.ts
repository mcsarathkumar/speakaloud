type Changes = Record<string, { oldValue?: unknown; newValue?: unknown }>
type ChangeListener = (changes: Changes, area: string) => void

class FakeArea {
  data: Record<string, unknown> = {}
  constructor(
    private name: string,
    private emit: (changes: Changes, area: string) => void,
  ) {}

  async get(key: string | string[] | null): Promise<Record<string, unknown>> {
    const keys = key === null ? Object.keys(this.data) : Array.isArray(key) ? key : [key]
    const out: Record<string, unknown> = {}
    for (const k of keys) if (k in this.data) out[k] = structuredClone(this.data[k])
    return out
  }

  async set(items: Record<string, unknown>): Promise<void> {
    const changes: Changes = {}
    for (const [k, v] of Object.entries(items)) {
      changes[k] = { oldValue: this.data[k], newValue: structuredClone(v) }
      this.data[k] = structuredClone(v)
    }
    this.emit(changes, this.name)
  }

  async remove(key: string | string[]): Promise<void> {
    const changes: Changes = {}
    for (const k of Array.isArray(key) ? key : [key]) {
      if (!(k in this.data)) continue
      changes[k] = { oldValue: this.data[k] }
      delete this.data[k]
    }
    if (Object.keys(changes).length > 0) this.emit(changes, this.name)
  }
}

/** Installs a minimal in-memory chrome.storage (sync, session, onChanged) on globalThis. */
export function installChromeFake(): { reset(): void } {
  const listeners = new Set<ChangeListener>()
  const emit = (changes: Changes, area: string) => {
    for (const l of [...listeners]) l(changes, area)
  }
  const sync = new FakeArea('sync', emit)
  const session = new FakeArea('session', emit)
  const onChanged = {
    addListener: (l: ChangeListener) => void listeners.add(l),
    removeListener: (l: ChangeListener) => void listeners.delete(l),
  }
  ;(globalThis as unknown as { chrome: unknown }).chrome = {
    storage: { sync, session, onChanged },
  }
  return {
    reset() {
      sync.data = {}
      session.data = {}
      listeners.clear()
    },
  }
}
