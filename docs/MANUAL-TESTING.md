# Manual testing checklist

Automated tests cover the logic, the extension against a mock Ollama, and a short live run against a real Ollama
in headless Chrome (`npm run e2e:live`). They cannot listen to the audio, click Chrome's own permission prompts, use a
headed browser profile or change how Ollama is started. This checklist covers those steps. Nothing below has been
signed off by a person until someone runs it and reports the results.

## Setup

1. `npm install && npm run build`.
2. Ollama is running with the `phonon` model (`ollama pull phonon`) and `OLLAMA_ORIGINS` is set (see the README).
3. In a normal (headed) Chrome 116 or later: `chrome://extensions`, turn on Developer mode, **Load unpacked**, choose `dist/`.
   **Expected:** the openspeech_phonon card appears with no errors, and the toolbar icon is available (pin it).

## Checklist

| # | Step | Expected result |
|---|------|-----------------|
| 1 | Open a long article (a news or Wikipedia page). Click the toolbar icon, then **Read page**. | Speech starts within a few seconds (the first request after Ollama has been idle can take longer). The sentence being read is highlighted and the page scrolls to follow it. The popup shows the position (`n / total`). There is sound (no "Chrome blocked audio playback." message): this is the headed-Chrome check of the autoplay exemption that the automated tests only show in headless mode. |
| 2 | Listen to at least a minute. | Sentences follow each other with no long gaps, nothing is skipped or repeated, and boilerplate (navigation, footer) is not read. |
| 3 | Pause from the popup, wait **40 s**, then **Resume**. | Reading resumes at the sentence that was paused (it restarts from that sentence's beginning). No error is shown. This is the case where Chrome has closed the audio document. |
| 4 | Mid-read, move the speed slider to **3.0×**. | The voice speeds up at once without restarting the sentence, and the pitch stays natural (no chipmunk effect). Move it back to 1.0×. |
| 5 | Mid-read, pick a different voice in the popup. | The current sentence finishes in the old voice and the following sentences use the new voice. |
| 6 | Select a paragraph, then click **Read selection** (or right-click and choose **Read selection aloud**). | Only the selected text is read and highlighted. |
| 7 | Right-click on an empty part of a page and choose **Read this page aloud**. | The page is read as in step 1. |
| 8 | Open a multi-page text PDF from the web (an `https://` URL ending in `.pdf`). Click the icon, then **Read this PDF**, and accept Chrome's site-access prompt. | The PDF opens in the extension's viewer. **Read PDF** reads it, the text being read is highlighted in the page, and reading carries on to the following pages. Declining the prompt shows a message instead of failing silently. |
| 9 | Download that PDF and open it from disk (`file://...`). (a) With **Allow access to file URLs** off on the extension's details page, click the icon, then **Read this PDF**. (b) Turn the toggle on, reload the viewer tab, go back to the `file://` tab and click **Read this PDF** again; Chrome asks to allow access to local files: decline once, then try again and accept. (c) Move or delete the file and reload the viewer tab. | (a) After Chrome's local-files prompt (accept it if it appears), the viewer says to turn on **Allow access to file URLs** and links to `chrome://extensions/?id=...`. (b) Declining shows "Without access to local files the PDF cannot be read." in the popup; accepting opens the PDF, which reads as in step 8. Both the toggle and the granted access are needed. (A viewer opened without the prompt shows "openspeech_phonon needs permission to read local files." with an **Allow access to local files** button that asks and reloads.) (c) The viewer says the file could not be read (moved, deleted or not readable), not the toggle hint, with the technical reason in small print. |
| 10 | Open a scanned (image-only) PDF in the viewer. | The viewer says: "This PDF has no text layer. OCR is not supported yet." |
| 11 | Quit Ollama and start it without `OLLAMA_ORIGINS` (for example `OLLAMA_ORIGINS= ollama serve` in a terminal). Open the popup. | A banner says Ollama rejected the extension origin and shows the fix for your OS. Restore `OLLAMA_ORIGINS`, restart Ollama, and use the banner's retry: the banner clears. |
| 12 | Quit Ollama completely and open the popup. | A banner says Ollama cannot be reached and shows how to start it. |
| 13 | Open `chrome://extensions/shortcuts`. | openspeech_phonon lists Play / pause (Alt+A), Next sentence (Alt+Shift+.) and Previous sentence (Alt+Shift+,). If another extension holds a key, set your own. |
| 14 | On an article page, press **Alt+A**, then Alt+A again, then **Alt+Shift+.** and **Alt+Shift+,**. | Alt+A starts reading (the selection if there is one, otherwise the page), then pauses. Next and previous move one sentence. |
| 15 | In the popup click **Open reader panel**. | The side panel opens with the same controls and a list of sentences. Clicking a sentence jumps there. |
| 16 | Options page (right-click the icon, then **Options**): turn off **Highlight the sentence being read** and **Scroll to follow the reading**, then read a page. | No highlight and no scrolling. Turn them back on. |
| 17 | Proxy: copy the extension ID from `chrome://extensions`, then run `npm run proxy -- --allow-extension <id>`. Start Ollama **without** `OLLAMA_ORIGINS`. In the options page set the Ollama address to `http://127.0.0.1:11435`, save, and read a page. | Reading works through the proxy, and the proxy logs `POST /v1/audio/speech 200 ...` lines on stderr. Set the address back to `http://localhost:11434` afterwards. |
| 18 | Proxy with a cache: restart it with `--cache-dir <some private dir>` and read the same page twice. | The second read logs `cache hit` for the repeated sentences. |

## What to report

For each step: pass or fail, and on failure what you saw (screenshot of the popup or viewer, the text of any banner,
the sentence where it went wrong). Include your OS, Chrome version (`chrome://version`), Ollama version
(`ollama --version`), the extension version (`chrome://extensions`), and for audio problems the voice and speed.
Errors from the extension's own pages are on the extension's card in `chrome://extensions` (**Errors**), and the
service worker console opens from **Inspect views**. Do not paste the text of private pages you read into public issues.
