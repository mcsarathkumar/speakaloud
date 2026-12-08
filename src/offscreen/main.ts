// Offscreen audio document. Uses chrome.runtime ONLY (offscreen documents get no other chrome.* API):
// settings arrive via 'cmd/configure', a recreated document is rehydrated via 'cmd/restore'.
import { OFFSCREEN_PORT, type PlaybackCommand, type PlaybackEvent, type Snapshot } from '../shared/messages'
import { pronounce, type Pronunciation } from '../shared/pronunciations'
import { DEFAULT_SETTINGS } from '../shared/settings'
import type { SentenceItem } from '../shared/types'
import { OllamaClient } from '../ollama/client'
import { PlaybackController, type Player, type Synth } from './controller'
import { AudioEngine } from './engine'
import { connectMediaKeys } from './media-keys'

const engine = new AudioEngine()
let baseUrl = DEFAULT_SETTINGS.baseUrl
let model = DEFAULT_SETTINGS.model
let client = new OllamaClient(baseUrl)
let items: SentenceItem[] = []
let sourceTabId: number | null = null

let pronunciations: Pronunciation[] = []

// The controller keeps this adapter; swapping `client` retargets every later request.
const synth: Synth = { synthesize: (text, voice, signal) => client.synthesize(pronounce(text, pronunciations), voice, signal) }

/** Broadcast that never throws or rejects (nobody may be listening). */
function emit(evt: PlaybackEvent): void {
  try {
    chrome.runtime.sendMessage(evt).catch(() => {})
  } catch {
    /* extension context invalidated */
  }
}

/** The sentence whose audio the engine holds: evt/timing is labelled with this, not with wherever the read is now. */
let audioIndex = 0
// The controller calls play() with its index already on the sentence being played.
const player: Player = {
  play: (blob, rate) => {
    audioIndex = controller.state.index
    return engine.play(blob, rate)
  },
  pause: () => engine.pause(),
  resume: () => engine.resume(),
  setRate: (rate) => engine.setRate(rate),
  stop: () => engine.stop(),
}

const controller = new PlaybackController({
  synth,
  player,
  voice: DEFAULT_SETTINGS.voice,
  speed: DEFAULT_SETTINGS.speed,
  onState: (state) => {
    showOnMediaKeys(state.status)
    emit({ type: 'evt/state', state, sourceTabId })
  },
  onSentence: (index) => emit({ type: 'evt/sentence', index, sourceTabId }),
})
const showOnMediaKeys = connectMediaKeys(controller, navigator.mediaSession)
engine.onTiming = (t) => emit({ type: 'evt/timing', index: audioIndex, ...t, sourceTabId })

function load(next: SentenceItem[], tab: number | null): void {
  items = [...next]
  sourceTabId = tab
  emit({ type: 'evt/doc', items, sourceTabId })
}

function handle(cmd: PlaybackCommand, reply: (r: Snapshot) => void): void {
  switch (cmd.type) {
    case 'cmd/read':
      load(cmd.items, cmd.sourceTabId)
      controller.read(items, cmd.startIndex ?? 0)
      break
    case 'cmd/restore': load(cmd.items, cmd.sourceTabId); controller.restore(items, cmd.index); break
    case 'cmd/configure':
      if (cmd.baseUrl !== baseUrl || cmd.model !== model) {
        ;({ baseUrl, model } = cmd)
        client = new OllamaClient(baseUrl, undefined, model)
        controller.resynthesize()
      }
      if (cmd.pronunciations && JSON.stringify(cmd.pronunciations) !== JSON.stringify(pronunciations)) {
        pronunciations = cmd.pronunciations
        controller.resynthesize()
      }
      controller.setVoice(cmd.voice)
      controller.setSpeed(cmd.speed)
      if (typeof cmd.muted === 'boolean') engine.setMuted(cmd.muted) // absent (older sender): unchanged
      break
    case 'cmd/get-snapshot': reply({ state: controller.state, items: [...items], sourceTabId }); break
    case 'cmd/toggle': controller.toggle(); break
    case 'cmd/pause': controller.pause(); break
    case 'cmd/resume': controller.resume(); break
    case 'cmd/stop': controller.stop(); break
    case 'cmd/next': controller.next(); break
    case 'cmd/prev': controller.prev(); break
    case 'cmd/next-paragraph': controller.nextParagraph(); break
    case 'cmd/prev-paragraph': controller.prevParagraph(); break
    case 'cmd/jump': controller.jump(cmd.index); break
    case 'cmd/set-voice': controller.setVoice(cmd.voice); break
    case 'cmd/set-speed': controller.setSpeed(cmd.speed); break
  }
}

chrome.runtime.onMessage.addListener((msg: { type?: unknown }, _sender, sendResponse) => {
  if (typeof msg?.type !== 'string' || !msg.type.startsWith('cmd/')) return undefined
  handle(msg as PlaybackCommand, sendResponse)
  return undefined // get-snapshot is answered synchronously
})

/**
 * Keep a port open to the worker: when Chrome closes this document (~30 s without audible audio, e.g. muted), the
 * port disconnects and the worker reports the read as paused. The worker being stopped disconnects it too: reconnect,
 * at most once a second, so a connect that keeps failing does not spin.
 */
const RECONNECT_GAP_MS = 1000
let connectedAt = 0
function watchedByWorker(): void {
  connectedAt = Date.now()
  try {
    chrome.runtime.connect({ name: OFFSCREEN_PORT }).onDisconnect.addListener(() => {
      const wait = connectedAt + RECONNECT_GAP_MS - Date.now()
      if (wait > 0) setTimeout(watchedByWorker, wait)
      else watchedByWorker()
    })
  } catch {
    /* extension context invalidated */
  }
}
watchedByWorker()

// Read-only hook for the e2e harness. The offscreen document is reachable only from the extension itself.
;(globalThis as { __openspeech?: unknown }).__openspeech = {
  AudioEngine,
  audioState: () => ({
    playbackRate: engine.audio.playbackRate,
    preservesPitch: engine.audio.preservesPitch,
    muted: engine.audio.muted,
    paused: engine.audio.paused,
    readyState: engine.audio.readyState,
    currentTime: engine.audio.currentTime,
    error: engine.audio.error?.code ?? null,
    state: controller.state,
    baseUrl,
  }),
}
