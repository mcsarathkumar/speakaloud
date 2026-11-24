export interface SentenceItem { id: number; text: string; paragraph: number }
export type ErrorKind = 'unreachable'|'origin-blocked'|'model-missing'|'synthesis-failed'|'no-text'
export interface ErrorInfo { kind: ErrorKind; message: string; fix?: string }
export type PlaybackStatus = 'idle'|'loading'|'playing'|'paused'|'error'
export interface PlaybackState { status: PlaybackStatus; index: number; total: number; voice: string; speed: number; error?: ErrorInfo }
