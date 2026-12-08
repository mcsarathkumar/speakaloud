/** A loading message or a load problem the viewer shows as a card on its canvas. */
export interface Notice {
  kind: string
  message: string
  detail?: string
  /** A short technical note on the failure (e.g. "XHR failed (status 0)"), shown small. */
  debug?: string
  /** A button; when run() resolves to a message (e.g. the user declined), it is shown under the button. */
  action?: { label: string; run(): void | Promise<string | undefined | void> }
  /** Asks for the file's password. The value is handed over once and kept nowhere. */
  password?: { submit(value: string): void }
}
