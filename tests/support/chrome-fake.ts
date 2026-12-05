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

/** A chrome.events.Event stand-in whose listeners tests can fire synchronously. */
export class FakeEvent<L extends (...args: never[]) => unknown> {
  listeners: L[] = []
  addListener = (l: L) => void this.listeners.push(l)
  removeListener = (l: L) => void (this.listeners = this.listeners.filter((x) => x !== l))
  hasListener = (l: L) => this.listeners.includes(l)
  dispatch(...args: Parameters<L>): void {
    for (const l of [...this.listeners]) l(...args)
  }
}

type TabListener = (...args: never[]) => unknown

function makeTabs() {
  return {
    // Tests replace these with spies; the defaults behave like a tab with no receiver.
    sendMessage: async (_tabId: number, _msg: unknown): Promise<unknown> => {
      throw new Error('Could not establish connection. Receiving end does not exist.')
    },
    get: async (tabId: number) => ({ id: tabId, url: `http://localhost/${tabId}` }),
    query: async (_q: object): Promise<{ id?: number }[]> => [],
    onRemoved: new FakeEvent<TabListener>(),
    onUpdated: new FakeEvent<TabListener>(),
    onActivated: new FakeEvent<TabListener>(),
  }
}

/** executeScript, plus dynamic content script registrations kept as Chrome keeps them (a duplicate id rejects). */
function makeScripting() {
  const scripting = {
    registered: [] as { id: string; [k: string]: unknown }[],
    executeScript: async (_o: object): Promise<unknown[]> => [],
    getRegisteredContentScripts: async (f?: { ids?: string[] }) =>
      scripting.registered.filter((s) => !f?.ids || f.ids.includes(s.id)),
    registerContentScripts: async (list: { id: string; [k: string]: unknown }[]) => {
      for (const s of list) {
        if (scripting.registered.some((r) => r.id === s.id)) throw new Error(`Duplicate script ID '${s.id}'`)
        scripting.registered.push(s)
      }
    },
    unregisterContentScripts: async (f: { ids: string[] }) => {
      scripting.registered = scripting.registered.filter((s) => !f.ids.includes(s.id))
    },
  }
  return scripting
}

/** chrome.permissions: `granted` holds the origin patterns the user has granted. */
function makePermissions() {
  const permissions = {
    granted: new Set<string>(),
    contains: async (p: { origins: string[] }) => p.origins.every((o) => permissions.granted.has(o)),
    request: async (p: { origins: string[] }) => {
      for (const o of p.origins) permissions.granted.add(o)
      permissions.onAdded.dispatch({ origins: p.origins })
      return true
    },
    onAdded: new FakeEvent<(p: { origins: string[] }) => unknown>(),
    onRemoved: new FakeEvent<(p: { origins: string[] }) => unknown>(),
  }
  return permissions
}

type MenuListener = (...args: never[]) => unknown

/** chrome.contextMenus: records created items (removeAll clears them, as Chrome does). */
function makeContextMenus() {
  const menus = {
    items: [] as Record<string, unknown>[],
    calls: [] as string[],
    create: (props: Record<string, unknown>) => {
      menus.calls.push(`create:${String(props.id)}`)
      if (menus.items.some((i) => i.id === props.id)) throw new Error(`Cannot create item with duplicate id ${String(props.id)}`)
      menus.items.push(props)
      return props.id
    },
    removeAll: async () => {
      menus.calls.push('removeAll')
      menus.items = []
    },
    onClicked: new FakeEvent<MenuListener>(),
  }
  return menus
}

function makeCommands() {
  return { onCommand: new FakeEvent<(command: string) => unknown>() }
}

/** chrome.action: keeps the badge text and title as Chrome would show them. */
function makeAction() {
  const action = {
    badgeText: '',
    title: 'openspeech_phonon',
    calls: [] as string[],
    onClicked: new FakeEvent<(tab: { id?: number; url?: string }) => unknown>(),
    setBadgeText: async ({ text }: { text: string }) => {
      action.calls.push(`badge:${text}`)
      action.badgeText = text
    },
    setTitle: async ({ title }: { title: string }) => {
      action.calls.push(`title:${title}`)
      action.title = title
    },
  }
  return action
}

function makeSidePanel() {
  return {
    open: async (_o: object): Promise<void> => {},
    setOptions: async (_o: object): Promise<void> => {},
  }
}

/**
 * Installs a minimal in-memory chrome.storage (sync, local, session, onChanged), chrome.permissions plus chrome.tabs
 * (sendMessage, get, query, onRemoved, onUpdated, onActivated), chrome.scripting (executeScript and content script
 * registration), chrome.contextMenus
 * (create, removeAll, onClicked), chrome.commands.onCommand, chrome.sidePanel (open, setOptions) and chrome.action
 * (setBadgeText, setTitle, onClicked) on globalThis.
 */
export function installChromeFake(): { reset(): void } {
  const listeners = new Set<ChangeListener>()
  const emit = (changes: Changes, area: string) => {
    for (const l of [...listeners]) l(changes, area)
  }
  const sync = new FakeArea('sync', emit)
  const session = new FakeArea('session', emit)
  const local = new FakeArea('local', emit)
  const onChanged = {
    addListener: (l: ChangeListener) => void listeners.add(l),
    removeListener: (l: ChangeListener) => void listeners.delete(l),
  }
  const c = {
    storage: { sync, local, session, onChanged },
    permissions: makePermissions(),
    tabs: makeTabs(),
    scripting: makeScripting(),
    contextMenus: makeContextMenus(),
    commands: makeCommands(),
    sidePanel: makeSidePanel(),
    action: makeAction(),
  }
  ;(globalThis as unknown as { chrome: unknown }).chrome = c
  return {
    reset() {
      sync.data = {}
      session.data = {}
      local.data = {}
      c.permissions = makePermissions()
      listeners.clear()
      c.tabs = makeTabs()
      c.scripting = makeScripting()
      c.contextMenus = makeContextMenus()
      c.commands = makeCommands()
      c.sidePanel = makeSidePanel()
      c.action = makeAction()
    },
  }
}
