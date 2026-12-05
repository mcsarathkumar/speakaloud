// The guard of everything in the page layer that sends a command or changes the read: `act` runs for the user's events
// only. Put it on the handler itself, not on an ancestor: the page can move our elements out of our shadow roots.
import { isTrusted } from './is-trusted'

export const byUser = (act: () => void) => (e: Event): void => {
  if (isTrusted(e)) act()
}
