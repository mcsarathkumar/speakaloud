# openspeech_phonon

Read webpages and PDFs aloud in Chrome with your own local text-to-speech: the Ollama `phonon` model.
No accounts, no telemetry. The extension talks only to the Ollama (or proxy) address you configure.

## What it does

- Reads the current page (the main article text) or just your selection.
- Reads PDFs in its own viewer (PDF.js, bundled), from the web or from disk.
- Playback controls: play/pause, stop, next/previous sentence, next/previous paragraph.
- Voices come from your Ollama `phonon` model. Speed runs from 0.5× to 3× with pitch preserved.
- Highlights the sentence being read and scrolls to follow it (both can be turned off).
- Popup, side panel (with a clickable sentence list), context menus, keyboard shortcuts and an options page.
- A setup check that says what is wrong (Ollama not running, model missing, origin blocked) and how to fix it.

## Requirements

- Chrome 116 or later (Manifest V3).
- [Ollama](https://ollama.com) with the `phonon` model:

  ```sh
  ollama pull phonon
  ```

  At the time of writing, Ollama's announcement lists `phonon` for Apple Silicon Macs. Whether it runs on Windows
  and Linux depends on Ollama's support for those platforms. The extension does not hard-code a platform.
- Node.js and npm, to build the extension: Node 22.22.2 or later on the 22 line, 24.15 or later on the 24 line, or 26
  and later (the floor of the build and test toolchain, set in `package.json` `engines`; developed with Node 24.19).
  The optional proxy alone runs on Node 18.3 or later.

## Install

```sh
git clone <this repository>
cd openspeech_phonon
npm install
npm run build
```

Then in Chrome open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and choose the
`dist/` folder.

**Packaged zip:** `npm run package` builds the extension and writes `release/openspeech_phonon-<version>.zip`. It
contains the contents of `dist/`, with `manifest.json` at the root. Unzip it anywhere and load that folder with
**Load unpacked**.

## Let Chrome extensions reach Ollama (`OLLAMA_ORIGINS`)

Ollama rejects requests from `chrome-extension://` origins with HTTP 403 unless `OLLAMA_ORIGINS` allows them. The
extension detects this and shows the fix for your OS. These are the same instructions:

**macOS (Ollama app)**

```
Run: launchctl setenv OLLAMA_ORIGINS "chrome-extension://*"
Then quit and reopen the Ollama app.
```

Check it with `launchctl getenv OLLAMA_ORIGINS`. `launchctl setenv` lasts only until you log out or reboot. To make
it permanent, create a LaunchAgent that runs the same command at login, for example
`~/Library/LaunchAgents/local.ollama-origins.plist`:

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>local.ollama-origins</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/launchctl</string><string>setenv</string>
    <string>OLLAMA_ORIGINS</string><string>chrome-extension://*</string>
  </array>
  <key>RunAtLoad</key><true/>
</dict>
</plist>
```

Load it once with `launchctl load ~/Library/LaunchAgents/local.ollama-origins.plist`, then restart Ollama.

**Linux (systemd service)**

```
Run: sudo systemctl edit ollama
Add under [Service]: Environment="OLLAMA_ORIGINS=chrome-extension://*"
Then run: sudo systemctl restart ollama
```

**Windows**

```
Run: setx OLLAMA_ORIGINS "chrome-extension://*"
Then quit and restart Ollama.
```

**Caveat and a safer variant:** `chrome-extension://*` lets *every* installed extension call your Ollama. Once you
know this extension's ID (`chrome://extensions`, Developer mode, the 32-letter ID on its card), you can scope the
setting to it alone, e.g. `launchctl setenv OLLAMA_ORIGINS "chrome-extension://<your-extension-id>"`, and restart
Ollama. The same scoped value works in the Linux and Windows commands above: put
`chrome-extension://<your-extension-id>` where they have `chrome-extension://*`. An unpacked extension's ID depends on
the folder it was loaded from, so it changes if you load it from another path.

## Optional: the local proxy (no `OLLAMA_ORIGINS` needed)

If you would rather not change how Ollama starts, run the bundled zero-dependency Node proxy. It listens on
`127.0.0.1:11435` and forwards only the three routes the extension uses to Ollama, without the `Origin` header. It
allows CORS only for the extension IDs you name. Details and security notes are in [proxy/README.md](proxy/README.md).

1. Find the extension ID: `chrome://extensions`, Developer mode, copy the ID on the openspeech_phonon card.
2. Start the proxy:

   ```sh
   npm run proxy -- --allow-extension <extension-id>
   # same as: node proxy/server.mjs --allow-extension <extension-id>
   ```

3. In the extension's options page, set **Ollama address** to `http://127.0.0.1:11435` and click **Save address**.

With `--cache-dir <dir>`, synthesized sentences are cached on disk and replayed (`X-OpenSpeech-Cache: hit`). Only
requests whose body has exactly the fields `model`, `voice` and `input` are cached. Any other speech request is
forwarded unchanged with `X-OpenSpeech-Cache: bypass` and is never stored. The cache holds audio of what you
listened to, so keep that directory private.

## Usage

- **Popup** (toolbar icon): **Read page**, **Read selection**, transport buttons, voice and speed. It also has
  **Open reader panel** for the side panel.
- **Context menu**: right-click a selection, then **Read selection aloud**. Right-click a page, then
  **Read this page aloud**.
- **Keyboard**: `Alt+A` plays and pauses. It reads the selection if there is one, otherwise the page.
  `Alt+Shift+.` and `Alt+Shift+,` go to the next and previous sentence. Change them at `chrome://extensions/shortcuts`.
- **Side panel**: the same controls plus the list of sentences. Click one to jump to it.
- **After an error mid-read** (for example Ollama restarted, or one sentence could not be synthesized): **Retry** (or
  `Alt+A`) tries the failed sentence again, and next/previous or a click in the sentence list skip past it.
- **Errors with no popup open** (after `Alt+A` or a context-menu read) show as **!** on the toolbar button. Hover it
  for the message, or open the popup for the fix. The badge clears when reading starts again.
- **PDFs**: on a tab showing a `.pdf`, the popup offers **Read this PDF**, which opens it in the extension's viewer
  (for other pages it offers **Open current tab in PDF reader**). For a website's PDF, Chrome asks once for access to
  that site: the viewer has to download the file. In the viewer, press Play in the player at the bottom.
- **Local PDFs** (`file://`): Chrome needs two things before the extension can read a file from your computer, and
  both are required:
  1. **Allow access to file URLs** turned on for openspeech_phonon (its details page in `chrome://extensions`).
     Without it the viewer says so and links to that page; turn it on, then reload the viewer tab.
  2. Access to local files granted to the extension. Click **Read this PDF** in the popup and Chrome asks to allow
     access to your local files: accept. (If you open the viewer some other way, it shows
     **Allow access to local files**, which asks the same and reloads the tab.)

  If both are on and the PDF still does not open, the viewer says the file could not be read (it may have been moved,
  deleted or is not readable), with the technical reason in small print. The permission prompts themselves cannot be
  driven by the automated tests (Playwright cannot click Chrome's permission dialog), so they are covered by step 9 of
  the manual checklist ([docs/MANUAL-TESTING.md](docs/MANUAL-TESTING.md)) instead.
- **Scanned PDFs** have no text layer and are not read. There is no OCR in v1.
- **Options page**: Ollama address, voice (with **Test voice**), speed, sentence highlight and scroll-follow toggles.

## The PDF reader

The PDF viewer is a themed reader. What is listed here is what exists.

- **Header:** the file title and a **Settings** button (three dots) that opens the settings menu (below).
- **Floating player:** a pill at the bottom of the window with, left to right: mute, voice, previous sentence,
  play/pause (it becomes **Retry** after an error), next sentence, the speed (a plain number such as `1.2`), and
  close. While a read is loaded, a thin accent line along the pill's top edge shows the reading progress (sentence n
  of total). Closing stops the read and collapses the pill into a round **Listen** button (accessible name "Listen
  (show player)") that brings it back. Below 440 px of window width the pill switches to smaller controls.
- **Voice:** opens a list of your Ollama voices with a search box.
- **Speed:** the number in the pill opens the speed panel: a minus/plus stepper (0.05 steps), preset chips 0.8×, 1×,
  1.2×, 1.5×, 2× and 2.5×, a vertical slider from 0.5× to 3× filled up to the current value, an estimate of the time
  left, and a close button. **Speed up automatically** raises the speed by 0.05× every 650 words read, up to 2.5×.
  It is off by default. Each sentence counts once per read, so going back and reading it again does not count it
  twice. An Auto-Skip change during a read rebuilds the read (see below), and the word count starts again from zero
  at that point; the speed reached so far is kept.
- **Hover and click (Click to Listen):** hovering any sentence tints it grey. Click it to jump there. A single click
  without selected text is acted on after a short 300 ms delay, so that a double-click (select a word) and a
  drag-select still select text and do not jump. With **Click to Listen** off in the settings menu, there is no hover
  tint and a click on the text only selects or does nothing.
- **Reading band:** the sentence being read is marked with a band in the cursor colour (blue by default).
- **Sentence-exact bands:** the hover tint and the reading band are one padded box per line that covers exactly the
  sentence: they start at its first word and end after its last character, mid-line, also when two sentences share a
  line. On such a line, the half under the pointer decides which sentence is tinted and where a click jumps. When the
  hovered sentence is the one being read, only the reading band shows.
- **Current word (an estimate):** inside the reading band, a darker box marks the word being spoken. The voice model
  gives no word timings, so the viewer shares the sentence's audio out over its words by length (digits count as
  longer words, punctuation as a pause) and follows the audio clock, also after a speed change. On ordinary prose the
  box is usually within about one word of the voice. On number-heavy text (figures, dates, amounts) it can lag 2 to 4
  words behind, because the voice reads a number as several words. The box ends before text that Auto-Skip cut
  out, so it never covers words that are not spoken. It has no animation.
- **List items:** a numbered or bulleted list in the PDF is read one item at a time, and each item gets its own band
  that includes its marker. Numbers and letters ("1.", "a)", "iv.") are spoken; bullet glyphs are silent.
- **Scroll to listening:** while a read is active (or paused) and the sentence is out of view after you scrolled
  away, a small tab appears just above the pill. It shows a chevron and the first word of the sentence being read
  (accessible name "<word>, scroll to listening"; the chevron points up when the sentence is above, down when it is
  below). Click it to return to the reading. With follow-scroll on (options page), the viewer keeps the sentence in
  view. When you scroll away yourself, following pauses until you press the tab, use the player's
  resume/next/previous controls, click a sentence, or scroll back to the reading.
- **Where Play starts:** Play begins at the first sentence of the first page in view, not always at page 1.

### Settings menu

The **Settings** button in the header opens a menu. Every choice is saved in your settings and applies at once.

- **Theme:** System, Light or Dark. System follows the browser. Pages stay white in every theme.
- **Cursor colour:** the colour of the reading band and the word box: Blue (default), Pink, Red, Green or Orange.
  The band sits on the white page, so it looks the same in both themes.
- **Highlight Sentence:** the reading band and the current-word box. Off: neither is drawn, and the viewer no longer
  scrolls to follow the reading. This is the same setting as **Highlight the sentence being read** on the options
  page.
- **Auto-Skip Content:** opens the Auto-Skip dialog (below).
- **Auto-Play Audio:** start reading when a PDF opens (off by default). It is decided once per opened document. It
  never replaces a read in another tab: when another tab has a read that is loading, playing or paused, the PDF opens
  without starting, and you press Play when you want it.
- **Click to Listen:** the hover tint and click-to-jump described above (on by default).
- **Keyboard Shortcuts:** opens a list of the shortcuts below.
- **Help and feedback:** a link that opens the project's issue tracker on GitHub in a new tab.

The menu and both dialogs work with the keyboard alone: Tab and the arrow keys move inside them, Escape closes them,
and focus goes back to the Settings button.

### Keyboard shortcuts in the viewer

| Keys | Action |
|------|--------|
| Space | Play or pause |
| `Alt+A` | Play or pause (the extension command; change it at `chrome://extensions/shortcuts`) |
| `Alt+S` / `Alt+D` | Slower / faster by 0.05× (hold to keep stepping) |
| `Alt+W` / `Alt+E` | Previous / next sentence |

On macOS, Alt is the Option key (⌥). Space and the Alt keys are left alone while you type in a field (such as the
voice search), while a button, slider, switch or menu has focus (Space then presses that control), and while a dialog
is open. The speed keys save the speed like the speed panel does. The Alt shortcuts have been checked on macOS only.

### Auto-Skip Content

The Auto-Skip dialog has one switch per kind of content to leave out of what is read. Everything is worked out on
your computer from the PDF's layout and text ("Classic mode", the only mode). The page itself is unchanged: skipped
text is still shown, it is just not read.

| Switch | What it leaves out | Default |
|--------|--------------------|---------|
| Headers | Running titles at the top of pages, and page numbers there | On |
| Footers | Page numbers and running footers at the bottom of pages | On |
| Footnotes | Notes at the foot of a page, and their markers (superscript numbers) in the text | On |
| Tables (experimental) | Paragraphs made mostly of numbers | Off |
| Formulas (experimental) | Equations such as a = b + c | Off |
| Citations | `(Author, 2001)` and `[12]` style references | Off |
| URLs | Web addresses such as `example.org/page` | On |
| Parentheses | Text in ( ) | Off |
| Brackets | Text in [ ] | Off |
| Braces | Text in { } | Off |

- Changing a switch during a read rebuilds the read at once, with no reload. A playing read goes on from the same
  sentence (or the next one that is still read), and a paused read stays paused there.
- When the switches leave nothing to read, the viewer says "Everything here is skipped by Auto-Skip Content." with an
  **Auto-Skip settings** button that opens the dialog. Switching a category off brings the text back. (A PDF with no
  text layer at all keeps its own "no text layer" message instead.)
- The rules are heuristics and prefer reading too much to skipping real content. Known misses: a header that changes
  on every page (a per-page section title) is read; on a two-column page, footnotes at the bottom of the left column
  are read; a small numbered list or caption at the very bottom of a page can be taken for footnotes; Tables catches
  only paragraphs that are mostly numbers, not tables of text; a formula inside a prose paragraph is read; narrative
  citations such as "Smith (2019)" are read; "g(x, y)" is cut when Parentheses is on.

Limits of the PDF reader:

- No search inside the document, no zoom, thumbnails or go-to-page.
- No voice filters or favourites. The voice list is a plain searchable list.
- The current-word box is an estimate (see above), not a timing from the voice.
- The reader is designed for Chrome 124 and later. The vertical speed slider relies on `writing-mode` for range
  inputs (Chrome 124+). On Chrome 116 to 123 it is expected to fall back to a short horizontal slider (about 40 px
  wide), which is hard to drag; use the stepper or the preset chips there. This fallback was not checked in a real
  Chrome 116-123.
- The bands are measured when they are drawn. There is no zoom yet; a later zoom must redraw them after any layout
  change.
- Word counts and the time estimate assume about 150 words per minute at 1×. They undercount languages written
  without spaces (Chinese, Japanese).
- Speed is applied in the browser (see Limitations below).

## Privacy

- No accounts, no telemetry, no analytics, no ads, no remote code or remote configuration.
- The extension makes network requests only to:
  - your configured Ollama address (by default `http://localhost:11434`, or the proxy). It sends the text being read
    and the voice name, and asks for the model list and voices;
  - the PDF you chose to read, which the viewer downloads (or reads from disk for `file://`).

  These are the only `fetch`/`XMLHttpRequest` calls in the source (`src/ollama/client.ts`, `src/pdf/viewer.ts`,
  `src/pdf/file-access.ts`).
  PDF.js is bundled, not loaded from a CDN.
- Settings (Ollama address, voice, speed, mute, highlight and scroll toggles, and the PDF viewer's theme, cursor colour,
  Auto-Skip, Auto-Play and Click to Listen choices) live in `chrome.storage.sync`. If Chrome sync is on, Chrome may
  copy them to your other signed-in devices. They contain nothing else.
- While a read is active, its sentences, the source tab and that tab's URL are kept in `chrome.storage.session`. This
  is held in memory, removed when the read ends or is stopped, and cleared when the browser closes. It lets a paused
  read survive Chrome closing the audio document. Nothing else is stored.
- The optional proxy stores audio on disk only if you pass `--cache-dir` (see above). It never logs the text.

## Limitations (v1)

- On web pages, highlighting is per sentence. Phonon gives no word timings; the PDF viewer shows an estimated current
  word (see above), web pages do not.
- Text extraction targets the main article. Text in bare `<div>`s is read, but results vary on layout-heavy pages
  and web apps.
- No OCR (scanned PDFs, images), no voice typing, no Google Docs mode.
- PDF reading order is heuristic. Multi-column layouts, tables, drop caps and footnotes can come out in an odd order.
  PDFs that need CJK CMaps are not guaranteed to work. Sentences are not merged across page breaks.
- Ollama's speech endpoint supports only speed 1, so speed is applied in the browser (`playbackRate` with pitch
  preserved).
- The first request after Ollama has been idle can take a few seconds while the model loads.
- Chrome closes the extension's audio (offscreen) document about 30 seconds after playback stops being audible. A
  paused read is restored automatically. Muted playback counts as silence: about 30 s after you mute mid-read, the read
  pauses at the sentence it was on (every player shows it paused). On resume, the paused sentence is synthesized again
  and plays from its beginning.
- The default `chrome-extension://*` value of `OLLAMA_ORIGINS` admits all extensions (see the safer variant above).
- Only the top frame of a page is read. Text inside iframes and shadow DOM is not.
- In incognito windows the extension works only if you allow it there (**Allow in Incognito** on its details page in
  `chrome://extensions`).
- Access you grant to a site (or to local files) for reading its PDFs stays until you remove it (the extension's
  details page in `chrome://extensions`, **Site access**).
- The read's sentences are rewritten to `chrome.storage.session` (10 MB quota) as the read moves on. A very long PDF
  could exceed that quota; the read still plays, but it may then not survive Chrome closing the audio document while
  paused.
- Audio plays in the extension's offscreen document without a click there. Chrome's autoplay policy exempts it (checked
  in headless Chrome 156 by `tests/e2e/autoplay-policy.spec.ts`; headed Chrome is checked by hand). If Chrome ever
  blocks it, the popup says "Chrome blocked audio playback." rather than blaming Ollama.

## Development

| Command | What it does |
|---------|--------------|
| `npm run dev` | Vite dev server (CRXJS). Page reading works only from `npm run build`: the content script is built only there |
| `npm run build` | Production build into `dist/`, including `dist/licenses/` and `dist/THIRD_PARTY_NOTICES.txt` |
| `npm test` | Unit tests (Vitest, jsdom) |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run e2e` | Build, then Playwright end-to-end tests with the extension loaded, against a mock Ollama |
| `npm run e2e:live` | Build, then the live Playwright tests against your real Ollama (`OLLAMA_URL` overrides the address) |
| `npm run test:proxy` | Proxy tests (`node --test`) |
| `npm run proxy` | Start the optional proxy (pass options after `--`) |
| `npm run package` | Build and zip into `release/openspeech_phonon-<version>.zip` |

If Playwright's bundled Chromium is not installed, point `OPENSPEECH_CHROME` at a Chrome or Chromium binary. Chrome
for Testing works:

```sh
OPENSPEECH_CHROME="/path/to/Google Chrome for Testing" npm run e2e
```

Tests are layered:

1. **Unit** (`tests/unit`): text extraction and segmentation, the playback controller, the Ollama client, the UI,
   the worker, the third-party notices and the packager.
2. **End to end, mock Ollama** (`tests/e2e`, `tests/support/mock-ollama.ts`): headless Chrome with the built
   extension. These tests also check that no request leaves localhost.
3. **Live** (opt-in): `OLLAMA_LIVE=1 npx vitest run tests/live` checks the client against a real Ollama from Node.
   Node sends no `Origin`, so it does not test `OLLAMA_ORIGINS`. `npm run e2e:live` runs the extension against the real
   model: the origin path, reading a page, speed and voice changes, a 35-second pause and resume, and a PDF. The live
   e2e needs `OLLAMA_ORIGINS=chrome-extension://*`, because the test extension's ID is random.
4. **Proxy** (`proxy/*.test.mjs`).

A checklist for what automation cannot cover (real audio, permission prompts, headed Chrome) is in
[docs/MANUAL-TESTING.md](docs/MANUAL-TESTING.md).

```
manifest.config.ts    extension manifest (CRXJS)
vite.config.ts        build, content-script bundle, third-party notices
src/background/       service worker: offscreen lifecycle, tabs, menus, shortcuts
src/offscreen/        audio document: playback controller and <audio> engine
src/content/          content script: extraction and highlight in the page
src/text/             extraction, sentence segmentation, highlighting
src/ollama/           Ollama client and per-OS fix messages
src/pdf/              PDF viewer (PDF.js)
src/popup/ src/sidepanel/ src/options/ src/ui/   extension pages and shared UI
proxy/                optional localhost proxy (standalone Node)
scripts/              packaging, notices, icon and PDF fixture generators
tests/                unit, e2e, live, fixtures and test support
```

## Contributing

Issues and pull requests are welcome. Before opening a PR, run `npm test`, `npm run typecheck`, `npm run e2e` and
(if you touched `proxy/`) `npm run test:proxy`, and add tests for behaviour you change. Keep the project's
constraints: no telemetry, no remote code, no network traffic beyond the configured Ollama address and the PDF
being read, and no new runtime dependencies without a good reason.

## Credits and third-party licenses

- [PDF.js](https://mozilla.github.io/pdf.js/) by Mozilla (`pdfjs-dist`), Apache-2.0.
- [Preact](https://preactjs.com), MIT.
- [Lucide](https://lucide.dev) icons through `lucide-preact`, ISC.
- The Phonon text-to-speech model by Gradium, distributed through Ollama. The model is not included here: you pull it
  with Ollama under its own terms.

The built extension includes these licenses in `dist/licenses/` and lists them, with versions, in
`dist/THIRD_PARTY_NOTICES.txt`.

This project is not affiliated with Speechify, Ollama or Gradium. Its feature set was inspired by text-to-speech
reader extensions, but it contains none of their code, assets or branding.

## License

MIT. See [LICENSE](LICENSE).
