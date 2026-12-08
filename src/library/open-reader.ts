// Goes to the reader's home page from anywhere: the side panel's button and the toolbar icon's menu.
export const LIBRARY_PATH = 'src/pages/library/library.html'

/**
 * Switches to the home page if a tab has it, else opens it in a new tab. (Not in a blank new tab's place: without the
 * "tabs" permission Chrome does not tell an extension which tab that is.)
 */
export async function openReader(): Promise<void> {
  const url = chrome.runtime.getURL(LIBRARY_PATH)
  const open = (await chrome.tabs.query({})).find((t) => t.url === url)
  if (open?.id !== undefined) {
    await chrome.tabs.update(open.id, { active: true })
    await chrome.windows.update(open.windowId, { focused: true })
    return
  }
  await chrome.tabs.create({ url })
}
