import { describe, expect, it } from 'vitest'
import { load as loadDoc } from '../../../src/formats/doc'
import { load as loadDocx } from '../../../src/formats/docx'
import { load as loadOdt } from '../../../src/formats/odt'
import { load as loadPptx } from '../../../src/formats/pptx'
import type { LoadBook } from '../../../src/formats/types'
import { doc, lockedOffice } from '../../support/doc-fixture'
import { lockedOdt } from '../../support/odt-fixture'

const HAS_PASSWORD = 'This file has a password. Save a copy without one, then open that.'

describe('a file with a password says so', () => {
  const cases: [string, LoadBook, () => Buffer][] = [
    ['.docx', loadDocx, lockedOffice],
    ['.pptx', loadPptx, lockedOffice],
    ['.doc', loadDoc, () => doc({ encrypted: true })],
    ['a .doc that is a protected .docx inside', loadDoc, lockedOffice],
    ['.odt', loadOdt, lockedOdt],
  ]
  it.each(cases)('%s', async (_name, load, file) => {
    await expect(load(new Uint8Array(file()))).rejects.toThrow(HAS_PASSWORD)
  })

  it('an old Word file renamed .docx is not called protected', async () => {
    await expect(loadDocx(new Uint8Array(doc()))).rejects.toThrow('not a modern Word file')
  })
})
