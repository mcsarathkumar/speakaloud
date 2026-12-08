/** A loading message or a load problem the viewer shows as a card on its canvas. */
export interface Notice {
  kind: string
  message: string
  detail?: string
  /** A short technical note on the failure (e.g. "XHR failed (status 0)"), shown small. */
  debug?: string
  /** A button; when run() resolves to a message (e.g. the user declined), it is shown under the button. */
  action?: { label: string; run(): void | Promise<string | undefined | void> }
  /** The file is locked (PasswordCard.tsx): `wrong` after a wrong password, `busy` while one is tried. */
  password?: { wrong: boolean; busy: boolean; submit(value: string): void }
}
