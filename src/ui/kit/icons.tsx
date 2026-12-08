import type { JSX } from 'preact'
import {
  ArrowDownToLine, BookOpen, ChevronDown, ChevronRight, ChevronsLeft, ChevronsRight, ChevronUp, CircleQuestionMark, Ellipsis, Eye, EyeOff, Gauge, Heart, House,
  Keyboard, List, Lock,
  Minus, Monitor, Moon, PanelLeft, Pause, Play, Plus, RotateCcw, Search, Settings, SkipBack, SkipForward, Square, Sun,
  UserRound, Volume2, VolumeX, X,
} from 'lucide-preact'

export type IconName = 'play' | 'pause' | 'skip-back' | 'skip-forward' | 'rotate-ccw' | 'volume-2' | 'volume-x' | 'x'
  | 'search' | 'chevron-up' | 'chevron-down' | 'chevron-right' | 'chevrons-left' | 'chevrons-right' | 'plus' | 'minus' | 'settings' | 'arrow-down-to-line'
  | 'heart' | 'user-round' | 'square' | 'list' | 'moon' | 'sun' | 'monitor' | 'gauge'
  | 'ellipsis' | 'keyboard' | 'circle-help' | 'book-open' | 'panel-left' | 'home'
  | 'lock' | 'eye' | 'eye-off'

const ICONS = {
  play: Play, pause: Pause, 'skip-back': SkipBack, 'skip-forward': SkipForward, 'rotate-ccw': RotateCcw,
  'volume-2': Volume2, 'volume-x': VolumeX, x: X, search: Search, 'chevron-up': ChevronUp, 'chevron-down': ChevronDown,
  'chevron-right': ChevronRight, 'chevrons-left': ChevronsLeft, 'chevrons-right': ChevronsRight, plus: Plus, minus: Minus, settings: Settings, 'arrow-down-to-line': ArrowDownToLine,
  heart: Heart, 'user-round': UserRound, square: Square, list: List, moon: Moon, sun: Sun, monitor: Monitor, gauge: Gauge,
  ellipsis: Ellipsis, keyboard: Keyboard, 'circle-help': CircleQuestionMark,
  'book-open': BookOpen, 'panel-left': PanelLeft, home: House,
  lock: Lock, eye: Eye, 'eye-off': EyeOff,
} satisfies Record<IconName, unknown>

/** Decorative (aria-hidden) unless `title` is given, then an img with that accessible name. */
export function Icon(p: { name: IconName; size?: number; title?: string }): JSX.Element {
  const Cmp = ICONS[p.name]
  const a11y = p.title ? { role: 'img' as const, 'aria-label': p.title } : { 'aria-hidden': 'true' as const }
  return <Cmp size={p.size ?? 20} {...a11y} />
}
