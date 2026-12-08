// Renders every section of a loaded book into the page, as the book viewer does.
import type { BookDocument } from '../../src/formats/types'

export async function renderBook(book: BookDocument): Promise<HTMLElement[]> {
  const out: HTMLElement[] = []
  for (const section of book.sections) {
    const into = document.createElement('div')
    document.body.append(into)
    await section.render(into)
    out.push(into)
  }
  return out
}
