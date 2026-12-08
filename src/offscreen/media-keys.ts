// Headphone buttons and keyboard media keys, through the browser's media session: play, pause, and previous and next
// track for the previous and next sentence.
import type { PlaybackStatus } from '../shared/types'

/** The part of navigator.mediaSession used here. */
export type MediaKeys = Pick<MediaSession, 'playbackState' | 'setActionHandler'>

export interface ReadControls { resume(): void; pause(): void; prev(): void; next(): void }

const SHOWN: Record<PlaybackStatus, MediaSessionPlaybackState> = {
  idle: 'none',
  loading: 'playing',
  playing: 'playing',
  paused: 'paused',
  error: 'paused',
}

/** Sends the media keys to `controls`; returns what to call with each new playback status. */
export function connectMediaKeys(controls: ReadControls, session: MediaKeys | undefined): (status: PlaybackStatus) => void {
  if (!session) return () => {}
  session.setActionHandler('play', () => controls.resume())
  session.setActionHandler('pause', () => controls.pause())
  session.setActionHandler('previoustrack', () => controls.prev())
  session.setActionHandler('nexttrack', () => controls.next())
  return (status) => {
    session.playbackState = SHOWN[status]
  }
}
