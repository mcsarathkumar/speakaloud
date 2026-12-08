// Small readers for the XML inside office files, by local name (the namespace prefixes are only a convention).

export const parse = (text: string): Document => new DOMParser().parseFromString(text, 'application/xml')
export const children = (el: Element, name?: string): Element[] => [...el.children].filter((c) => !name || c.localName === name)
export const child = (el: Element | undefined, name: string): Element | undefined => el && children(el, name)[0]
export const all = (root: Element | Document, name: string): Element[] => [...root.getElementsByTagNameNS('*', name)]
export const attr = (el: Element | undefined, name: string): string | undefined =>
  el && [...el.attributes].find((a) => a.localName === name)?.value
/** The val attribute of a child element (Word's w:val). */
export const val = (el: Element | undefined, name: string): string | undefined => attr(child(el, name), 'val')
