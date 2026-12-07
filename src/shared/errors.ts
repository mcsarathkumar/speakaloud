import type { ErrorInfo } from './types'

/** A page the extension may not script (chrome://, the Web Store, ...). */
export const UNREADABLE: ErrorInfo = { kind: 'no-text', message: 'This page cannot be read.' }
