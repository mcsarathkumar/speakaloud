// A small PowerPoint file built in code: two slides out of file order, and a hidden one.
import { zip } from './epub-fixture'

const NS = 'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"'
const TYPE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==', 'base64')

const rels = (list: [string, string, string, string?][]) =>
  `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list
    .map(([id, type, target, mode]) => `<Relationship Id="${id}" Type="${TYPE}/${type}" Target="${target}"${mode ? ` TargetMode="${mode}"` : ''}/>`).join('')}</Relationships>`

const para = (text: string, properties = '') => `<a:p>${properties}<a:r><a:t>${text}</a:t></a:r></a:p>`
const shape = (body: string, type = '') =>
  `<p:sp><p:nvSpPr><p:nvPr>${type && `<p:ph type="${type}"/>`}</p:nvPr></p:nvSpPr><p:txBody>${body}</p:txBody></p:sp>`
const slide = (tree: string, attrs = '') => `<?xml version="1.0"?><p:sld ${NS} ${attrs}><p:cSld><p:spTree>${tree}</p:spTree></p:cSld></p:sld>`
const cell = (text: string, attrs = '') => `<a:tc ${attrs}><a:txBody>${para(text)}</a:txBody></a:tc>`

const FIRST = slide(
  shape(para('Body before the title in the file.')) +
    shape(para('Quarterly results'), 'title') +
    shape('<a:p><a:r><a:rPr b="1"/><a:t>Sales</a:t></a:r><a:r><a:t> rose.</a:t></a:r></a:p>') +
    `<p:grpSp>${shape(para('Grouped point', '<a:pPr><a:buChar char="•"/></a:pPr>') + para('Numbered point', '<a:pPr><a:buAutoNum type="arabicPeriod"/></a:pPr>'))}</p:grpSp>` +
    shape(para('7'), 'sldNum') +
    `<p:graphicFrame><a:graphic><a:graphicData><a:tbl><a:tr>${cell('Cell A', 'gridSpan="2"')}${cell('', 'hMerge="1"')}</a:tr></a:tbl></a:graphicData></a:graphic></p:graphicFrame>` +
    '<p:pic><p:nvPicPr><p:cNvPr id="4" name="p" descr="A dot"/></p:nvPicPr><p:blipFill><a:blip r:embed="rId2"/></p:blipFill></p:pic>' +
    '<p:pic><p:blipFill><a:blip r:link="rId3"/></p:blipFill></p:pic>',
)
const NOTES = `<?xml version="1.0"?><p:notes ${NS}><p:cSld><p:spTree>${shape(para('Say this part slowly.'), 'body')}${shape(para('3'), 'sldNum')}</p:spTree></p:cSld></p:notes>`

export function pptx(): Buffer {
  return zip({
    'ppt/presentation.xml': `<?xml version="1.0"?><p:presentation ${NS}><p:sldIdLst><p:sldId id="256" r:id="rId2"/><p:sldId id="257" r:id="rId3"/><p:sldId id="258" r:id="rId1"/></p:sldIdLst></p:presentation>`,
    'ppt/_rels/presentation.xml.rels': rels([['rId1', 'slide', 'slides/slide1.xml'], ['rId2', 'slide', 'slides/slide2.xml'], ['rId3', 'slide', 'slides/slide3.xml']]),
    'ppt/slides/slide2.xml': FIRST,
    'ppt/slides/_rels/slide2.xml.rels': rels([['rId1', 'notesSlide', '../notesSlides/notesSlide1.xml'], ['rId2', 'image', '../media/dot.png'], ['rId3', 'image', 'https://evil.example/x.png', 'External']]),
    'ppt/slides/slide3.xml': slide(shape(para('Hidden words.')), 'show="0"'),
    'ppt/slides/slide1.xml': slide(shape(para('No title on this one.'))),
    'ppt/notesSlides/notesSlide1.xml': NOTES,
    'ppt/media/dot.png': PNG,
  })
}
