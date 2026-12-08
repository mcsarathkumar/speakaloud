// The layer's elements: one <speakaloud-overlay> (not yet in the page) with an open shadow root, its style, and the root
// that the bands and the controls are drawn into.
import css from './overlay.css?inline'

const HOST = 'speakaloud-overlay'

export function createLayerDom(doc: Document) {
  // A content script from before an extension reload leaves its (dead) host behind.
  for (const stale of doc.querySelectorAll(`html > ${HOST}`)) stale.remove()
  const host = doc.createElement(HOST)
  const shadow = host.attachShadow({ mode: 'open' })
  const style = doc.createElement('style')
  style.textContent = css
  const root = doc.createElement('div')
  root.className = 'os-root'
  shadow.append(style, root)
  return { host, shadow, root }
}
