// PowerPoint (.pptx, .pptm, .ppsx): a zip of XML. A section per slide, in the order shown, with its speaker notes; not
// the layout, charts, diagrams or animations. Hidden slides and macros are never looked at.
import { HAS_PASSWORD, isEncryptedOffice } from '../common/password'
import { pictures } from '../common/pictures'
import { relationships } from '../common/relationships'
import type { BookSection, LoadBook, TocEntry } from '../types'
import { all, attr, parse } from '../common/xml'
import { openZip, type Zip } from '../common/zip'
import { notes, slide, titleOf } from './slide'

const NOT_PPTX = 'This is not a modern PowerPoint file. If it is an old .ppt, save it as .pptx.'
const PRESENTATION = 'ppt/presentation.xml'

function open(bytes: Uint8Array): Zip {
  try {
    const zip = openZip(bytes)
    if (zip.has(PRESENTATION)) return zip
  } catch {
    /* not a zip at all */
  }
  throw new Error(isEncryptedOffice(bytes) ? HAS_PASSWORD : NOT_PPTX)
}

export const load: LoadBook = async (bytes) => {
  const zip = open(bytes)
  const image = pictures((path) => zip.read(path))
  const slides = await relationships(zip, PRESENTATION)
  const sections: BookSection[] = []
  const toc: TocEntry[] = []
  for (const id of all(parse(await zip.text(PRESENTATION)), 'sldId')) {
    // r:id, not the slide's own number, which is also called id.
    const ref = [...id.attributes].find((a) => a.localName === 'id' && a.namespaceURI)?.value
    const path = slides.get(ref ?? '')?.path
    if (!path || !zip.has(path)) continue
    const xml = parse(await zip.text(path))
    if (attr(xml.documentElement, 'show') === '0') continue
    const targets = await relationships(zip, path)
    const notesPath = [...targets.values()].find((r) => r.type === 'notesSlide')?.path
    const notesXml = notesPath && zip.has(notesPath) ? parse(await zip.text(notesPath)) : null
    toc.push({ label: titleOf(xml) || `Slide ${sections.length + 1}`, section: sections.length, anchor: null, depth: 0 })
    sections.push({
      render(into) {
        slide(xml, into, {
          picture(img, relation) {
            const target = targets.get(relation)?.path
            if (target && zip.has(target)) image(img, target)
            else img.remove()
          },
        })
        if (notesXml) notes(notesXml, into)
      },
    })
  }
  if (!sections.length) throw new Error('This presentation has no slides to read.')
  return { sections, toc }
}
