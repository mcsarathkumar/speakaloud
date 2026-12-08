// A small Word file built in code.
import { zip } from './epub-fixture'

const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"'
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==', 'base64')

export const p = (text: string, style = '', extra = ''): string =>
  `<w:p><w:pPr>${style && `<w:pStyle w:val="${style}"/>`}${extra}</w:pPr><w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`
const item = (text: string, num: number, level = 0): string => p(text, '', `<w:numPr><w:ilvl w:val="${level}"/><w:numId w:val="${num}"/></w:numPr>`)

export const BODY = [
  p('Contents page 7', 'TOC1'),
  p('The report', 'Title'),
  p('First part', 'Heading1', '').replace('<w:r>', '<w:bookmarkStart w:id="0" w:name="_Toc1"/><w:r>'),
  `<w:p><w:r><w:t xml:space="preserve">Plain, </w:t></w:r><w:r><w:rPr><w:b/><w:i w:val="0"/></w:rPr><w:t>bold</w:t></w:r><w:del w:id="1"><w:r><w:delText> removed</w:delText></w:r></w:del><w:ins w:id="2"><w:r><w:t xml:space="preserve"> and added</w:t></w:r></w:ins><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText>PAGE</w:instrText></w:r><w:r><w:t>.</w:t></w:r></w:p>`,
  item('Bullet one', 1),
  item('Nested', 1, 1),
  item('Bullet two', 1),
  item('Step one', 2),
  p('Between the steps.'),
  item('Step two', 2),
  '<w:tbl><w:tr><w:tc><w:p><w:r><w:t>Cell A</w:t></w:r></w:p></w:tc><w:tc><w:tcPr><w:gridSpan w:val="2"/></w:tcPr><w:p><w:r><w:t>Cell B</w:t></w:r></w:p></w:tc></w:tr><w:sdt><w:sdtContent><w:tr><w:sdt><w:sdtContent><w:tc><w:p><w:r><w:t>Wrapped cell</w:t></w:r></w:p></w:tc></w:sdtContent></w:sdt></w:tr></w:sdtContent></w:sdt></w:tbl>',
  '<w:p><w:r><w:drawing><wp:inline><wp:docPr id="1" name="p" descr="A dot"/><a:graphic><a:graphicData><a:blip r:embed="rId1"/></a:graphicData></a:graphic></wp:inline></w:drawing></w:r><w:r><w:drawing><a:blip r:link="rId2"/></w:drawing></w:r></w:p>',
  p('Second part', 'Heading1'),
  `<w:sdt><w:sdtContent><w:p><w:hyperlink w:anchor="_Toc1"><w:r><w:t>Back</w:t></w:r></w:hyperlink><w:r><w:br/><w:t xml:space="preserve">to the </w:t></w:r><w:hyperlink r:id="rId2"><w:r><w:t>web.</w:t></w:r></w:hyperlink></w:p></w:sdtContent></w:sdt>`,
].join('')

const style = (id: string, name: string, extra = ''): string => `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/>${extra}</w:style>`

export function docx(body = BODY): Buffer {
  return zip({
    'word/document.xml': `<?xml version="1.0"?><w:document ${NS}><w:body>${body}<w:sectPr/></w:body></w:document>`,
    'word/styles.xml': `<?xml version="1.0"?><w:styles ${NS}>${style('Title', 'Title')}${style('Heading1', 'heading 1')}${style('TOC1', 'toc 1')}</w:styles>`,
    'word/numbering.xml': `<?xml version="1.0"?><w:numbering ${NS}><w:abstractNum w:abstractNumId="10"><w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/></w:lvl><w:lvl w:ilvl="1"><w:numFmt w:val="bullet"/></w:lvl></w:abstractNum><w:abstractNum w:abstractNumId="11"><w:lvl w:ilvl="0"><w:numFmt w:val="decimal"/></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="10"/></w:num><w:num w:numId="2"><w:abstractNumId w:val="11"/></w:num></w:numbering>`,
    'word/_rels/document.xml.rels': '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Target="media/dot.png"/><Relationship Id="rId2" Target="https://evil.example/x" TargetMode="External"/></Relationships>',
    'word/media/dot.png': PNG,
  })
}
