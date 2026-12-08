// One voice preview at a time: a short sentence from Ollama, played here. Starting one pauses an active read
// (never resumed); pressing again, choosing a voice, closing the menu or leaving stops the audio and aborts the request.
import { useCallback, useEffect, useRef, useState } from 'preact/hooks'
import { OllamaClient } from '../../ollama/client'

export const PREVIEW_TEXT = 'Hello, this is how I sound.'

interface Run { voice: string; abort: AbortController; audio: HTMLAudioElement | null; url: string | null }

export interface VoicePreview {
  /** The voice whose preview is loading or playing. */
  active: string | null
  failed: boolean
  toggle(voice: string): void
  stop(): void
}

export function useVoicePreview(server: { baseUrl: string; model?: string }, reading: boolean, pauseRead: () => void): VoicePreview {
  const [active, setActive] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  const run = useRef<Run | null>(null)
  const latest = useRef({ server, reading, pauseRead })
  latest.current = { server, reading, pauseRead }

  const end = useCallback((r: Run | null): void => {
    if (!r) return
    r.abort.abort()
    r.audio?.pause()
    if (r.url) URL.revokeObjectURL(r.url)
    if (run.current === r) { run.current = null; setActive(null) }
  }, [])
  const stop = useCallback((): void => { end(run.current); setFailed(false) }, [end])
  useEffect(() => stop, [stop])
  // The read starting again (Alt+A, Resume, the side panel) ends the preview: starting one pauses the read, so this
  // only fires on a later false -> true change, never from the preview itself.
  useEffect(() => { if (reading) stop() }, [reading, stop])

  const toggle = useCallback((voice: string): void => {
    const was = run.current
    end(was)
    setFailed(false)
    if (was?.voice === voice) return
    const { server: { baseUrl, model }, reading: isReading, pauseRead: pause } = latest.current
    if (isReading) pause()
    const r: Run = { voice, abort: new AbortController(), audio: null, url: null }
    run.current = r
    setActive(voice)
    new OllamaClient(baseUrl, undefined, model).synthesize(PREVIEW_TEXT, voice, r.abort.signal).then((blob) => {
      if (run.current !== r) return
      r.url = URL.createObjectURL(blob)
      r.audio = new Audio(r.url)
      r.audio.onended = () => end(r)
      r.audio.onerror = () => { setFailed(true); end(r) }
      return r.audio.play()
    }).catch(() => {
      if (run.current !== r) return
      setFailed(true)
      end(r)
    })
  }, [end])

  return { active, failed, toggle, stop }
}
