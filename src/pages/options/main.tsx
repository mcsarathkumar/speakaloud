import { render } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import { OllamaClient, SynthError } from '../../ollama/client'
import { DEFAULT_SETTINGS, isLocalBaseUrl, validateBaseUrl, type ThemeSetting } from '../../shared/settings'
import { HealthBanner } from '../../ui/HealthBanner'
import { ModelSelect } from '../../ui/ModelSelect'
import { useAppearance, useHealth, useSettings } from '../../ui/hooks'
import { currentPlatform } from '../../ui/platform'
import { SpeedSlider } from '../../ui/SpeedSlider'
import { VoiceSelect } from '../../ui/VoiceSelect'
import { ColorSwatches, Segmented } from '../../ui/kit/components'
import '../../ui/kit/tokens.css'
import '../../ui/kit/components.css'
import './options.css'
import { Pronunciations } from './Pronunciations'

const THEMES: { value: ThemeSetting; label: string }[] = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
]

const PLATFORM = currentPlatform()
const SAMPLE = 'This is a voice test.'
const SHORTCUTS_URL = 'chrome://extensions/shortcuts'

type PitchAudio = HTMLAudioElement & { preservesPitch: boolean }

function Options() {
  const [settings, update] = useSettings()
  useAppearance(settings ?? DEFAULT_SETTINGS)
  const [health, recheck] = useHealth(settings?.baseUrl, settings?.model)
  const [draft, setDraft] = useState('')
  const [urlError, setUrlError] = useState<string | null>(null)
  const [testStatus, setTestStatus] = useState<string | null>(null)
  const [shortcutsFailed, setShortcutsFailed] = useState(false)
  const audioRef = useRef<HTMLAudioElement>(null)
  const objectUrl = useRef<string | null>(null)
  /** The model just picked here, until its voices arrive. */
  const picked = useRef<string | null>(null)

  // The field follows the stored address (initial load, or a change made elsewhere).
  useEffect(() => {
    if (settings) setDraft(settings.baseUrl)
  }, [settings?.baseUrl])

  const releaseAudio = () => {
    if (objectUrl.current) URL.revokeObjectURL(objectUrl.current)
    objectUrl.current = null
  }
  useEffect(() => releaseAudio, [])

  // A voice the newly picked model lacks gives way to its default (or first) one. Only after picking a model: a saved
  // voice is otherwise never changed behind the user's back.
  useEffect(() => {
    if (!health?.ok || health.model !== picked.current || !settings) return
    picked.current = null
    if (health.voices.length && !health.voices.includes(settings.voice)) {
      update({ voice: health.voices.includes('default') ? 'default' : health.voices[0]! })
    }
  }, [health])

  if (!settings) return <main class="options"><p>Loading…</p></main>

  const draftCheck = validateBaseUrl(draft)
  const saveUrl = (e: Event) => {
    e.preventDefault()
    const r = validateBaseUrl(draft)
    if (!r.ok) {
      setUrlError(r.message)
      return
    }
    setUrlError(null)
    update({ baseUrl: r.url })
  }

  const testVoice = async () => {
    const audio = audioRef.current as PitchAudio | null
    if (!audio) return
    audio.pause()
    releaseAudio()
    setTestStatus('Synthesizing…')
    try {
      const blob = await new OllamaClient(settings.baseUrl, undefined, settings.model).synthesize(SAMPLE, settings.voice)
      const url = URL.createObjectURL(blob)
      objectUrl.current = url
      audio.src = url
      // Loading a source resets playbackRate to defaultPlaybackRate: set both after src.
      audio.defaultPlaybackRate = settings.speed
      audio.playbackRate = settings.speed
      audio.preservesPitch = true
      audio.onended = () => {
        releaseAudio()
        setTestStatus('Done')
      }
      audio.onerror = () => {
        releaseAudio()
        setTestStatus('The test audio could not be played.')
      }
      await audio.play()
      setTestStatus('Playing')
    } catch (err) {
      releaseAudio()
      setTestStatus(err instanceof SynthError ? err.info.message : `Test failed: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  const openShortcuts = () => {
    chrome.tabs.create({ url: SHORTCUTS_URL }).catch(() => setShortcutsFailed(true))
  }

  return (
    <main class="options">
      <h1>openspeech_phonon settings</h1>

      <section aria-labelledby="look-h">
        <h2 id="look-h">Appearance</h2>
        <div class="row">
          <Segmented label="Theme" value={settings.theme} options={THEMES} onChange={(theme) => update({ theme })} />
        </div>
        <div class="row">
          <span aria-hidden="true">Colour theme</span>
          <ColorSwatches label="Colour theme" value={settings.cursorColor} onChange={(cursorColor) => update({ cursorColor })} />
        </div>
      </section>

      <section aria-labelledby="conn-h">
        <h2 id="conn-h">Ollama connection</h2>
        <form class="base-url" onSubmit={saveUrl} noValidate>
          <label for="base-url">Ollama address</label>
          <input
            class="os-field"
            id="base-url"
            type="url"
            value={draft}
            spellcheck={false}
            aria-invalid={urlError ? 'true' : undefined}
            aria-describedby={urlError ? 'base-url-error' : undefined}
            onInput={(e) => {
              setDraft((e.currentTarget as HTMLInputElement).value)
              setUrlError(null)
            }}
          />
          <button type="submit" class="os-btn os-btn--primary">Save address</button>
        </form>
        {urlError && <p id="base-url-error" class="field-error" role="alert">{urlError}</p>}
        {draftCheck.ok && !isLocalBaseUrl(draftCheck.url) && (
          <p class="base-url-note">
            The extension only has permission to reach localhost and 127.0.0.1; other addresses work only if you grant
            it access to that site.
          </p>
        )}
        <div class="health-panel">
          <p class="health-status" role="status">
            {health === null ? 'Checking…' : health.ok ? `Connected, ${health.voices.length} voices` : 'Not connected'}
          </p>
          {health && <HealthBanner health={health} platform={PLATFORM} onRetry={recheck} />}
          {health?.ok && <button type="button" class="os-btn os-btn--primary" onClick={recheck}>Check again</button>}
        </div>
      </section>

      <section aria-labelledby="voice-h">
        <h2 id="voice-h">Voice and speed</h2>
        {health?.ok && (
          <ModelSelect
            models={health.models}
            value={health.model}
            onChange={(model) => {
              picked.current = model
              update({ model })
            }}
          />
        )}
        <div class="row">
          <VoiceSelect
            voices={health?.ok ? health.voices : []}
            value={settings.voice}
            onChange={(voice) => update({ voice })}
          />
          <button type="button" class="os-btn os-btn--primary" onClick={recheck}>Refresh voices</button>
        </div>
        <SpeedSlider value={settings.speed} onChange={(speed) => update({ speed })} />
        <div class="row">
          <button type="button" class="os-btn os-btn--primary" onClick={() => void testVoice()}>Test voice</button>
          {testStatus && <span class="test-voice-status" role="status">{testStatus}</span>}
        </div>
        <audio ref={audioRef} />
      </section>

      <section aria-labelledby="reading-h">
        <h2 id="reading-h">Reading</h2>
        <label class="check">
          <input
            type="checkbox"
            checked={settings.highlight}
            onChange={(e) => update({ highlight: (e.currentTarget as HTMLInputElement).checked })}
          />
          Highlight the sentence being read
        </label>
        <label class="check">
          <input
            type="checkbox"
            checked={settings.followScroll}
            onChange={(e) => update({ followScroll: (e.currentTarget as HTMLInputElement).checked })}
          />
          Scroll to follow the reading
        </label>
        <label class="check">
          <input
            type="checkbox"
            checked={settings.skipClutter}
            onChange={(e) => update({ skipClutter: (e.currentTarget as HTMLInputElement).checked })}
          />
          Skip citations, references and infoboxes
        </label>
      </section>

      <Pronunciations />

      <section aria-labelledby="keys-h">
        <h2 id="keys-h">Keyboard shortcuts</h2>
        <p>Play / pause is Alt+A by default.</p>
        <button type="button" class="os-btn os-btn--primary" onClick={openShortcuts}>Keyboard shortcuts</button>
        {shortcutsFailed && <p role="status">Open {SHORTCUTS_URL} in a new tab to change them.</p>}
      </section>
    </main>
  )
}

render(<Options />, document.getElementById('app')!)
