// The offscreen audio document's lifecycle: creating it, restoring a stored read into a new one, and keeping it
// configured.
import { type PlaybackCommand } from '../shared/messages'
import { loadPronunciations, onPronunciationsChanged } from '../shared/pronunciations'
import { loadSettings, onSettingsChanged, type Settings } from '../shared/settings'
import { readSnapshot } from './stored-read'

export const OFFSCREEN_PATH = 'src/offscreen/offscreen.html'

/** chrome.runtime.sendMessage that never rejects ("Receiving end does not exist" when nobody listens). */
export async function send(msg: PlaybackCommand): Promise<void> {
  try {
    await chrome.runtime.sendMessage(msg)
  } catch {
    /* no receiver */
  }
}

export async function hasOffscreen(): Promise<boolean> {
  const contexts = await chrome.runtime.getContexts({
    contextTypes: ['OFFSCREEN_DOCUMENT' as chrome.runtime.ContextType],
  })
  return contexts.length > 0
}

type ConfigureCommand = Extract<PlaybackCommand, { type: 'cmd/configure' }>

/** The settings and pronunciations the offscreen document uses, as its cmd/configure. */
async function configureCommand(s: Settings): Promise<ConfigureCommand> {
  const pronunciations = await loadPronunciations()
  return { type: 'cmd/configure', baseUrl: s.baseUrl, model: s.model, voice: s.voice, speed: s.speed, muted: s.muted, pronunciations }
}

/**
 * The last ATTEMPTED cmd/configure (JSON; set before the send, whether or not it arrived), so a change to settings the
 * offscreen document does not use sends nothing. Correctness relies on two things: every new offscreen document is
 * configured in `ensureOffscreen` (a fresh document never depends on this cache), and nothing sends cmd/set-speed,
 * cmd/set-voice or other cmd/set-* commands (the UI changes those settings through saved settings only), so the
 * document's settings never drift from what this remembers.
 */
let lastConfigure: string | null = null

function sendConfigure(cmd: ConfigureCommand): Promise<void> {
  lastConfigure = JSON.stringify(cmd)
  return send(cmd)
}

async function configure(): Promise<void> {
  await sendConfigure(await configureCommand(await loadSettings()))
}

let creating: Promise<boolean> | null = null
/**
 * True while a new document is being restored and configured. A fresh document's controller is idle with the
 * default voice and speed until then, so an `evt/state idle` it emits in that window (e.g. from configure's
 * setVoice/setSpeed) says nothing about the read and must not delete the snapshot being restored.
 * The window lasts only for the restore + configure round trips (milliseconds).
 */
let restoring = false

/** Make sure the offscreen document exists. Resolves true if this call (or a concurrent one) created it. */
export function ensureOffscreen(): Promise<boolean> {
  creating ??= (async () => {
    if (await hasOffscreen()) return false
    await chrome.offscreen.createDocument({
      url: OFFSCREEN_PATH,
      reasons: ['AUDIO_PLAYBACK' as chrome.offscreen.Reason],
      justification: 'Plays speech synthesized by the local Ollama phonon model.',
    })
    // Read the snapshot before anything reaches the new document, and restore before configuring: once restored
    // the controller is paused with its items, so configure's voice/speed changes emit a paused state, not idle.
    const snap = await readSnapshot()
    restoring = !!snap
    try {
      if (snap) await send({ type: 'cmd/restore', items: snap.items, index: snap.index, sourceTabId: snap.sourceTabId })
      await configure()
    } finally {
      restoring = false
    }
    return true
  })().finally(() => {
    creating = null
  })
  return creating
}

/** The creation in progress, if any: a command broadcast meanwhile did not reach the new document. */
export const pendingDocument = (): Promise<boolean> | null => creating
/** True while a new document is being restored and configured. */
export const isRestoring = (): boolean => restoring

/**
 * Playback events are the offscreen controller's alone: an evt/* from any other context (a UI page, a content script)
 * would otherwise rewrite the snapshot and redirect the relay away from the tab actually being read. The sender URL
 * (fragment and query ignored) must be the offscreen document's.
 */
export function fromOffscreen(sender: chrome.runtime.MessageSender | undefined): boolean {
  const url = typeof sender?.url === 'string' ? sender.url.split(/[?#]/)[0] : ''
  return url !== '' && url === chrome.runtime.getURL(OFFSCREEN_PATH)
}

/** theme, autoSpeed, highlight and the like are not the document's: re-sending an unchanged configure would only make
 * its controller re-emit its state. A new document is always configured on creation (ensureOffscreen). */
async function sendIfChanged(s: Settings): Promise<void> {
  const cmd = await configureCommand(s)
  if (JSON.stringify(cmd) !== lastConfigure) await sendConfigure(cmd)
}

/** Sends the document what it uses whenever that changes. */
export function watchSettings(): void {
  onSettingsChanged((s) => void sendIfChanged(s).catch(() => {}))
  onPronunciationsChanged(() => void loadSettings().then(sendIfChanged).catch(() => {}))
}
