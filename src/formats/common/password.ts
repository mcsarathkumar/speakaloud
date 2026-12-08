// Files saved with a password. They cannot be read (only PDFs can, in their viewer), so each format says so.
import { openCompoundFile } from './compound-file'

export const HAS_PASSWORD = 'This file has a password. Save a copy without one, then open that.'

/** A .docx or .pptx with a password: Office wraps the encrypted zip in a compound file. */
export function isEncryptedOffice(bytes: Uint8Array): boolean {
  try {
    return !!openCompoundFile(bytes)?.stream('EncryptionInfo')
  } catch {
    return false // damaged: not something to blame on a password
  }
}
