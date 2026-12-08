// A small OpenDocument text file built in code.
import { zip } from './epub-fixture'

const NS = ['office:office', 'text:text', 'style:style', 'table:table', 'draw:drawing', 'fo:xsl-fo-compatible', 'svg:svg-compatible']
  .map((n) => `xmlns:${n.split(':')[0]}="urn:oasis:names:tc:opendocument:xmlns:${n.split(':')[1]}:1.0"`).join(' ') +
  ' xmlns:xlink="http://www.w3.org/1999/xlink"'
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==', 'base64')

const STYLES = `<office:automatic-styles>
  <style:style style:name="B" style:family="text"><style:text-properties fo:font-weight="bold"/></style:style>
  <style:style style:name="I" style:family="text"><style:text-properties fo:font-style="italic"/></style:style>
  <text:list-style style:name="Numbers"><text:list-level-style-number text:level="1"/></text:list-style>
  <text:list-style style:name="Bullets"><text:list-level-style-bullet text:level="1"/><text:list-level-style-bullet text:level="2"/></text:list-style>
</office:automatic-styles>`

const item = (text: string, extra = '') => `<text:list-item><text:p>${text}</text:p>${extra}</text:list-item>`
const cell = (text: string, attrs = '') => `<table:table-cell ${attrs}><text:p>${text}</text:p></table:table-cell>`

export const ODT_BODY = [
  '<text:tracked-changes><text:changed-region><text:deletion><text:p>removed words</text:p></text:deletion></text:changed-region></text:tracked-changes>',
  '<text:table-of-content><text:index-body><text:p>Contents page 7</text:p></text:index-body></text:table-of-content>',
  '<text:h text:outline-level="1">First part</text:h>',
  '<text:p><text:bookmark text:name="top"/>Plain, <text:span text:style-name="B">bold</text:span><text:s text:c="1"/>and <text:span text:style-name="I">slanted</text:span>' +
    '<text:note text:note-class="footnote"><text:note-citation>1</text:note-citation><text:note-body><text:p>a footnote</text:p></text:note-body></text:note>' +
    '<office:annotation><text:p>a comment</text:p></office:annotation>.</text:p>',
  `<text:list text:style-name="Bullets">${item('Bullet one', `<text:list>${item('Nested')}</text:list>`)}${item('Bullet two')}</text:list>`,
  `<text:list text:style-name="Numbers">${item('Step one')}</text:list>`,
  `<table:table><table:table-header-rows><table:table-row>${cell('Cell A')}${cell('Cell B', 'table:number-columns-spanned="2"')}<table:covered-table-cell/></table:table-row></table:table-header-rows></table:table>`,
  '<text:p><draw:frame><draw:image xlink:href="Pictures/dot.png"/><svg:desc>A dot</svg:desc></draw:frame><draw:frame><draw:image xlink:href="https://evil.example/x.png"/></draw:frame></text:p>',
  '<text:h text:outline-level="1">Second part</text:h>',
  '<text:section><text:p><text:a xlink:href="#top">Back</text:a><text:line-break/>to the <text:a xlink:href="https://evil.example/">web</text:a>.</text:p></text:section>',
].join('')

export function odt(body = ODT_BODY): Buffer {
  return zip({
    mimetype: 'application/vnd.oasis.opendocument.text',
    'content.xml': `<?xml version="1.0"?><office:document-content ${NS}>${STYLES}<office:body><office:text>${body}</office:text></office:body></office:document-content>`,
    'Pictures/dot.png': PNG,
  })
}

/** An .odt saved with a password: its list of files says so, and content.xml is scrambled. */
export function lockedOdt(): Buffer {
  return zip({
    mimetype: 'application/vnd.oasis.opendocument.text',
    'META-INF/manifest.xml': '<?xml version="1.0"?><manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0">' +
      '<manifest:file-entry manifest:full-path="content.xml"><manifest:encryption-data/></manifest:file-entry></manifest:manifest>',
    'content.xml': 'q8#x!',
  })
}
