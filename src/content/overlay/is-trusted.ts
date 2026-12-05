// The one test of "the user did this". The page can reach our shadow roots and window listeners, but what it
// synthesizes (element.click(), dispatchEvent) is never trusted. A module of its own so that unit tests can replace it;
// the built content script has no switch for it.
export const isTrusted = (e: Event): boolean => e.isTrusted
