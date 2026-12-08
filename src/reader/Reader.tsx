// A reader page, whatever its format: the shell around the document's pages. The pages themselves are the format's own
// DOM (canvases, flowing text), outside this tree.
import { render, type JSX } from 'preact'
import { ReaderShell } from './reader-shell'
import type { ReaderSource } from './source'
import { useOpenDocument } from './use-open-document'

export interface ReaderProps {
  source: ReaderSource
  /** The container the format draws its pages in. */
  pages: HTMLElement
}

export function Reader({ source, pages }: ReaderProps): JSX.Element {
  const shell = useOpenDocument(source)
  return <ReaderShell {...shell} pages={pages} />
}

export function renderReader(el: HTMLElement, pages: HTMLElement, source: ReaderSource): void {
  render(<Reader source={source} pages={pages} />, el)
}
