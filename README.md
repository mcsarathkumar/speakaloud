# SpeakAloud

Read webpages and documents aloud in Chrome with your own local text-to-speech: the Ollama `phonon` model.
No accounts, no telemetry. The extension talks only to the Ollama (or proxy) address you configure.

## What it does

- Reads the current web page (the main article text) or just your selection.
- Reads PDFs in its own viewer (PDF.js, bundled), from the web or from disk.
- Reads EPUB books and Word, OpenDocument, Rich Text, PowerPoint, Markdown and plain text files from your computer in
  the same kind of reader.
- A side panel player: play/pause, next/previous sentence, voice, speed, mute, and a clickable list of sentences.
- Controls on the web page itself: a control rail, a **Listen** bar under the title, play from a paragraph, click a
  sentence to jump there, and a reader view.
- Voices come from your Ollama `phonon` model. Speed runs from 0.5× to 3× with pitch preserved.
- Highlights the sentence and (estimated) word being read and scrolls to follow (both can be turned off).
- Context menus, keyboard shortcuts and an options page.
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
git clone https://github.com/mcsarathkumar/speakaloud.git
cd speakaloud
npm install
npm run build
```

Then in Chrome open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and choose the
`dist/` folder.

**Packaged zip:** `npm run package` builds the extension and writes `release/speakaloud-<version>.zip`. It
contains the contents of `dist/`, with `manifest.json` at the root. Unzip it anywhere and load that folder with
**Load unpacked**. (The `-store.zip` beside it is for uploading to the Chrome Web Store.)

## Let the extension reach Ollama (`OLLAMA_ORIGINS`)

Ollama answers a Chrome extension with HTTP 403 until `OLLAMA_ORIGINS` allows it. (`OLLAMA_HOST` is a different
setting: the address Ollama listens on. Leave it alone.)

**1. Find the extension's ID.** Open `chrome://extensions`, turn on **Developer mode**, and copy the 32-letter ID on the
SpeakAloud card. It is `gepgcpcdjffacolihgbfphlpklelnpcf` for every build of this repository (the manifest carries the
Chrome Web Store item's public key). When Ollama refuses the extension, the extension shows the command below with your ID already
filled in, ready to copy.

**2. Allow it and restart Ollama.** Replace `<id>` with your ID.

| System | What to do |
|---|---|
| macOS (Ollama app) | `launchctl setenv OLLAMA_ORIGINS "chrome-extension://<id>"`, then quit Ollama from its menu bar icon and open it again |
| Linux (systemd) | `sudo systemctl edit ollama`, add `Environment="OLLAMA_ORIGINS=chrome-extension://<id>"` under `[Service]`, then `sudo systemctl restart ollama` |
| Windows | `setx OLLAMA_ORIGINS "chrome-extension://<id>"`, then quit Ollama from its tray icon and start it again |
| `ollama serve` in a terminal | `OLLAMA_ORIGINS="chrome-extension://<id>" ollama serve` |

**3. Check it.** This prints `200` when the extension is allowed and `403` when it is not:

```sh
curl -s -o /dev/null -w "%{http_code}\n" -H "Origin: chrome-extension://<id>" http://localhost:11434/api/tags
```

**Other things already allowed?** The setting is one list, separated by commas, and setting it replaces it. Keep what is
there: `launchctl setenv OLLAMA_ORIGINS "https://example.com,chrome-extension://<id>"` (`launchctl getenv
OLLAMA_ORIGINS` shows the current value).

**macOS: keep it after a reboot.** `launchctl setenv` lasts until you log out. To set it at every login, save this as
`~/Library/LaunchAgents/local.ollama-origins.plist` (with your ID), run
`launchctl load ~/Library/LaunchAgents/local.ollama-origins.plist` once, and restart Ollama:

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>local.ollama-origins</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/launchctl</string><string>setenv</string>
    <string>OLLAMA_ORIGINS</string><string>chrome-extension://&lt;id&gt;</string>
  </array>
  <key>RunAtLoad</key><true/>
</dict>
</plist>
```

**The ID changed?** An unpacked extension's ID depends on the folder it was loaded from, so loading it from another path
needs the new ID here. `chrome-extension://*` avoids that, but lets **every** installed extension use your Ollama.

## Optional: the local proxy (no `OLLAMA_ORIGINS` needed)

If you would rather not change how Ollama starts, run the bundled zero-dependency Node proxy. It listens on
`127.0.0.1:11435` and forwards only the three routes the extension uses to Ollama, without the `Origin` header. It
allows CORS only for the extension IDs you name. Details and security notes are in [proxy/README.md](proxy/README.md).

1. Find the extension ID: `chrome://extensions`, Developer mode, copy the ID on the SpeakAloud card.
2. Start the proxy:

   ```sh
   npm run proxy -- --allow-extension <extension-id>
   # same as: node proxy/server.mjs --allow-extension <extension-id>
   ```

3. In the extension's options page, set **Ollama address** to `http://127.0.0.1:11435` and click **Save address**.

With `--cache-dir <dir>`, synthesized sentences are cached on disk and replayed (`X-SpeakAloud-Cache: hit`). Only
requests whose body has exactly the fields `model`, `voice` and `input` are cached. Any other speech request is
forwarded unchanged with `X-SpeakAloud-Cache: bypass` and is never stored. The cache holds audio of what you
listened to, so keep that directory private.

## Usage

**Start:** open a page and click the toolbar button. The **side panel** opens and the page gets its on-page controls.
Nothing is read until you press Play (in the panel, the rail or the **Listen** bar).

### The reader's home page

**Open reader**, at the top of the side panel or in the toolbar icon's right-click menu, opens the extension's own
page. **Open file** (or drop a file on the page) reads a PDF, an EPUB book, a document or a presentation from your
computer; no "Allow access to file URLs" is needed this way. The last 10 files you opened are listed under **Recent**, with a button to remove each. The **Home**
button in a reader's header comes back here. The left pane (thumbnails or contents) is open when there is something to
show and the window is wide enough.

### EPUB books

Open an `.epub` from the reader's home page. The chapters are one scrolling page in the reader's own light or dark
typography (the book's styling is not used), with the same player, voices, speed, highlight, click to listen, auto-play,
cursor colour, shortcuts and search as the PDF reader. The differences:

- The page field is a **chapter** field, and the thumbnails button shows the book's **contents**.
- The slider changes the **text size** (50 to 300%); **Reset** goes back to 100%.
- A book resumes at the chapter and sentence you last listened to.

A book that is a folder on disk (as Apple Books keeps them) opens with **Open file**, not by dropping it.
Copy-protected (DRM) books cannot be read. A book is
treated as untrusted: none of its scripts, styles, frames or web addresses are used, only its text and pictures.

### Documents and presentations

Open them from the reader's home page. They are shown and read like a book, in the reader's own typography, with a
**section** field (a **slide** field for a presentation) instead of a chapter field. A document is divided at its
headings, which also make the **contents**; without headings there is no contents pane.

| File | Shown and read | Left out |
|---|---|---|
| Word (`.docx`, `.docm`, `.dotx`) | headings, paragraphs, bold and italic, lists, tables, pictures, text boxes | layout, headers, footers, footnotes, comments, deleted tracked changes, the printed table of contents, macros |
| Old Word (`.doc`, `.dot`) | the text: paragraphs and table rows | headings and contents, bold and italic, pictures, headers, footnotes. Tracked deletions are not told apart, so they are read |
| OpenDocument (`.odt`, `.ott`) | headings, paragraphs, bold and italic, lists, tables, pictures, text boxes | layout, headers, footers, footnotes, comments, deleted tracked changes, the printed table of contents |
| Rich Text (`.rtf`) | headings, paragraphs, bold and italic, tables, list markers, any alphabet | pictures, headers, footers, footnotes, embedded objects, hidden text |
| PowerPoint (`.pptx`, `.pptm`, `.ppsx`) | a section per slide: title, text, tables, pictures, then the speaker notes | layout, charts, SmartArt, animations, hidden slides, slide numbers and footers |
| Markdown (`.md`, `.markdown`) | what the Markdown describes | code blocks are shown but not read; front matter; pictures kept beside the file (their description is shown) |
| Text (`.txt`) | paragraphs at blank lines; a short line keeps its line break | |

Old `.ppt` files cannot be read: save them as `.pptx`. Of files with a password, only PDFs can be opened; for the others,
save a copy without one. Like a book, these files are treated as untrusted.

### Side panel

- At the bottom, the player: mute, voice, previous paragraph and sentence, play/pause, next sentence and paragraph, and
  speed. A thin line along its top shows how far the read is. A very narrow panel leaves out the paragraph buttons.
- Above it, the list of sentences. Click one to jump there (while a read is loaded).
- **Read selection** reads the text you selected. Play reads the whole page.
- The gear opens the options page.
- **Settings for <site>** (a collapsed section) holds the per-site switches and **Show on every site** (below).
- The panel works on the window's active tab. After switching to a tab you have not used the extension on, click the
  toolbar button there first, or the panel says the page cannot be read. (Not needed while Chrome access to all sites
  is granted.)

### On the web page

The controls appear when you click the toolbar button, when a page is read (Play, Alt+A, the right-click menu), or by
themselves in all-sites mode (below). They are drawn over the page; only the Listen bar takes space in it.
None are put on a PDF shown by Chrome's own viewer: there the toolbar button only opens the side panel (see PDFs).

- **Control rail** (right edge): play/pause, previous and next sentence, reader view, speed and settings (both open
  the side panel), and close. Close stops this tab's read and removes the on-page controls; the toolbar button brings
  them back. When the page's text would sit under the rail (a narrow window, or the side panel open), the rail folds
  into a round button at the bottom right.
- **Listen bar** under the page's first heading: **Listen · N min**, then **Pause** or **Resume**. It is shown only
  when that heading is part of what would be read and the page's layout leaves room for it above the text.
- **Play from this paragraph:** point at a paragraph and a small play button appears beside it.
- **Click to jump:** while a read is loaded, point at a sentence to tint it and click to read from there. Links,
  buttons, form fields and other clickable parts of the page behave as usual, and double-click and drag still select.
  **Click to Listen** (the PDF reader's Settings menu) turns this off for web pages too.
- **Highlight and follow:** the sentence being read gets a band, with a darker box on the word being spoken (an
  estimate, as in the PDF reader). The page scrolls to follow. Scroll away and following pauses; a "scroll to
  listening" chip, or the rail's Play, Previous or Next, brings it back. With the highlight off, nothing is scrolled.
- **Reader view** (book button on the rail): the title and the text being read, or what would be read, over the whole
  window, with headings, lists and quotations kept. The current sentence and word are marked, and a click on a
  sentence reads from there. Images, links and other formatting are left out. Press Escape or **Close reader view**.

The theme (System, Light, Dark) and cursor colour chosen in the PDF reader's Settings menu apply to these controls too.

### What web page reading skips

Reading takes the page's `<article>` when there is exactly one (not counting articles inside it, such as comments) and
it is not beside the page's `<main>` content. Otherwise it takes the main content, else the whole body, so a page that
lists several articles is read whole. The page's first heading is read as well. Navigation,
sidebars, footers, forms, buttons, menus, code blocks (`pre`) and hidden text are never read.

With **Skip citations, references and infoboxes** on (the options page; on by default) a page read also leaves out
citation markers, infoboxes, navigation boxes and maintenance notices, tables that have header cells, figure and table
captions, sections headed References, Notes, Footnotes, Citations, Bibliography, Further reading, External links or
See also, and text that Mozilla Readability does not count as part of the article. (If that last step would drop more
than half of the text, it is not applied.) Turn the switch off to hear those too. A selection read leaves out only
citation markers and Wikipedia's edit links, besides what is never read. A change applies from the next read.

### Per-site settings

Open **Settings for <site>** in the side panel. **Side player** (the rail), **Listening bar** and **Paragraph play**
are on by default, apply at once and are remembered for that site. They are offered for `http` and `https` pages.
The reader view is opened from the rail only, so with **Side player** off a site has no reader view.

### Show on every site

On by default: the extension asks for access to all sites when you install it, and uses it only to show its controls
and read the page when you press Play. When on, the on-page controls appear by themselves on web pages that look like an article (Mozilla Readability's quick check, which
wants some longer paragraphs) and have at least about 150 words to read, in pages you open or reload.
Nothing is read until you press Play. The check runs once, when the page has loaded. After you close the
rail, the controls do not come back by themselves until the page is loaded again.

Turning it off keeps the access (the PDF reader uses it), and tabs that already show the controls keep them until
reloaded. Turning it on again needs the access: Chrome asks if you removed it.

### Other ways to read

- **Context menu**: right-click a selection, then **Read selection aloud**. Right-click a page, then
  **Read this page aloud**.
- **Keyboard**: `Alt+A` plays and pauses. It reads the selection if there is one, otherwise the page.
  `Alt+Shift+.` and `Alt+Shift+,` go to the next and previous sentence. Change them at `chrome://extensions/shortcuts`.
- **After an error mid-read** (for example Ollama restarted, or one sentence could not be synthesized): **Retry** (or
  `Alt+A`) tries the failed sentence again, and next/previous or a click in the sentence list skip past it.
- **Errors with the side panel closed** (after `Alt+A` or a context-menu read) show as **!** on the toolbar button.
  Hover it for the message, or open the panel. The badge clears when reading starts again.

### PDFs

- On a tab showing a `.pdf` (Chrome's own viewer), no controls are put on the page. The side panel offers **Read this PDF**, which opens it in the extension's viewer (for
  other web pages it offers **Open current tab in PDF reader**). For a website's PDF, Chrome asks once for access to
  that site: the viewer has to download the file. In the viewer, press Play in the player at the bottom.
- **Local PDFs** (`file://`): Chrome needs two things before the extension can read a file from your computer, and
  both are required:
  1. **Allow access to file URLs** turned on for SpeakAloud (its details page in `chrome://extensions`).
     Without it the viewer says so and links to that page; turn it on, then reload the viewer tab.
  2. Access to local files granted to the extension. Click **Read this PDF** in the side panel and Chrome asks to
     allow access to your local files: accept. (If you open the viewer some other way, it shows
     **Allow access to local files**, which asks the same and reloads the tab.)

  If both are on and the PDF still does not open, the viewer says the file could not be read (it may have been moved,
  deleted or is not readable), with the technical reason in small print. The permission prompts themselves cannot be
  driven by the automated tests (Playwright cannot click Chrome's permission dialog), so they are covered by step 9 of
  the manual checklist ([docs/MANUAL-TESTING.md](docs/MANUAL-TESTING.md)) instead.
- **Password-protected PDFs:** the viewer asks for the password and opens the file with it. The password is never saved
  or sent anywhere, so you are asked again the next time.
- **Scanned PDFs** have no text layer and are not read. There is no OCR in v1.

### Options page

Light or dark, colour theme, Ollama address, model, voice (with **Test voice**), speed, sentence highlight, scroll-follow and skipping of citations,
references and infoboxes.

**Pronunciation** changes how words are spoken ("SQL" as "sequel"): whole words or phrases, in any case, up to 100 of
up to 40 characters each. Only the text sent to be spoken changes, never what is shown or highlighted. The list is kept
with the settings (`chrome.storage.sync`). A change applies from the next sentence made.

**Model** lists every installed `phonon` model (`phonon`, `phonon:<tag>`); the voices shown are the chosen model's. A
voice the new model does not have gives way to its default. If the saved model is removed from Ollama, `phonon:latest`
(or the first installed one) is used.

## The PDF reader

The PDF viewer is a themed reader. What is listed here is what exists.

- **Header:** the file title and a **Settings** button (three dots) that opens the settings menu (below).
- **Floating player:** a pill at the bottom of the window with, left to right: mute, voice, previous paragraph and
  sentence, play/pause (it becomes **Retry** after an error), next sentence and paragraph and the speed (a plain number
  such as `1.2`). Some narrow widths leave out the paragraph buttons. While a read is loaded, a thin accent line along the
  pill's top edge shows the reading progress (sentence n of total). Below 440 px of window width the pill switches to smaller controls.
- **Voice:** opens a list of your Ollama voices with a search box, filter chips, favourites, recents and a preview
  (see "Choosing a voice" below).
- **Header tools:** thumbnails, page number and zoom, and search sit beside the file title (see below).
- **Speed:** the number in the pill opens the speed panel: a minus/plus stepper (0.05 steps), preset chips 0.8×, 1×,
  1.2×, 1.5×, 2× and 2.5×, a vertical slider from 0.5× to 3× filled up to the current value, an estimate of the time
  left, and a close button. **Speed up automatically** raises the speed by 0.05× every 650 words read, up to 2.5×.
  It is off by default. Each sentence counts once per read, so going back and reading it again does not count it
  twice.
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
  words behind, because the voice reads a number as several words. It has no animation.
- **List items:** a numbered or bulleted list in the PDF is read one item at a time, and each item gets its own band
  that includes its marker. Numbers and letters ("1.", "a)", "iv.") are spoken; bullet glyphs are silent.
- **Scroll to listening:** while a read is active (or paused) and the sentence is out of view after you scrolled
  away, a small tab appears just above the pill. It shows a chevron and the word being read, which moves with the
  voice (an estimate, like the word highlight)
  (accessible name "<word>, scroll to listening"; the chevron points up when the sentence is above, down when it is
  below). Click it to return to the reading. With follow-scroll on (options page), the viewer keeps the sentence in
  view. When you scroll away yourself, following pauses until you press the tab, use the player's
  resume/next/previous controls, click a sentence, or scroll back to the reading.
- **Where Play starts:** Play begins at the first sentence of the first page in view, not always at page 1.

### Zoom and go to page

- **Page field:** the header shows the page in view as "Page [n] / total". Type a number and press Enter to go there
  (a number outside the document is moved to the nearest page; Escape or leaving the field puts the current page back).
- **Zoom:** a slider from 50% to 300%, with **−** and **+** (steps of 10), the current percentage, and **Fit** (the
  width of the window, never larger than the normal reading size). 100% is the page's real size (a US Letter page is
  about 816 px wide). In a narrow window the slider is hidden and − and + remain. The place you were reading stays in
  view when you change zoom, and the reading band and word box are redrawn on the new size. Fit follows the window as
  you resize it. The browser's own zoom (Cmd/Ctrl + and -) enlarges the whole reader, pages included; a page wider
  than the window then scrolls sideways.

### Resume where you stopped

The viewer remembers the page and sentence you last **listened** to in each PDF. Open the file again (or reload the
tab or the extension) and it scrolls there and highlights it; Play carries on from that sentence. Scrolling around
does not move the saved place, and if that sentence is off screen when you press Play, reading starts at the page you
are looking at. The file is recognised by its content, so renaming or moving it keeps the place. Only the page and
sentence numbers are stored, in this browser; removing the extension forgets them.

### Search in the file

Press the search button in the header, or **Cmd+F** (macOS) / **Ctrl+F** (Windows, Linux), to open the search bar. It
searches the whole file as you type (after a short pause), ignoring upper and lower case and treating any run of
spaces or line breaks as one space, so a phrase that wraps onto a second line is found. The bar shows "current/total".

- **Enter** or **Next match** goes to the next match, **Shift+Enter** or **Previous match** to the one before.
  Matches are marked on the page (the current one in orange, the others in yellow-green) and the page scrolls to the
  current one.
- **Escape** or **Close search** closes the bar and removes the marks. Searching does not stop or move a read, and a
  match you have scrolled to does not take the reading away: use the "scroll to listening" tab to return to it.
- Cmd/Ctrl+F is left to the browser while the settings menu or the shortcuts dialog is open.
- Searching a PDF with no text layer finds nothing.

### Page thumbnails

The panel-left button in the header opens a strip of page thumbnails down the left side; click one to go to that
page. The page in view is marked and the strip follows it (it stops following for a few seconds after you scroll the
strip yourself). Tab reaches the current thumbnail, the arrow keys move between thumbnails, Escape closes the strip,
and Space on a thumbnail opens that page (Space elsewhere still plays and pauses). On a wide window the page narrows to
make room (and **Fit** follows); on a narrow window (up to 440 px) the strip floats over the page. Thumbnails are drawn
only for the pages near the strip's view, so a long PDF stays responsive.

### Choosing a voice

The pill's voice button opens the voice list. It has a search box and filter chips: **All**, **Favourites**,
**Standard**, **Character** (and **Unlabelled** only if some voice is neither). Each voice has two buttons:

- **Favourite** (heart): adds or removes the voice from **Favourites**.
- **Preview** (play): speaks "Hello, this is how I sound." in that voice, using Ollama. Starting a preview pauses a
  read in progress (it is not resumed for you), pressing the button again stops it, only one preview plays at a time,
  and previewing never changes your voice. If Ollama cannot make it, the list says "Could not preview this voice".

The last five voices you chose are listed under **Recent** (when the filter is **All** and the search box is empty).
These lists are kept on this computer only.

### Settings menu

The **Settings** button in the header opens a menu. Every choice is saved in your settings and applies at once.

- **Theme:** System, Light or Dark. System follows the browser. Pages stay white in every theme.
- **Colour theme:** Blue (default), Pink, Red, Green or Orange, for the whole extension: buttons, switches, sliders,
  the player and the reading highlight, here, on the home page, in the side panel, on the settings page and on web
  pages. The highlight on a PDF page, which is white, looks the same in light and dark.
- **Highlight Sentence:** the reading band and the current-word box. Off: neither is drawn, and the viewer no longer
  scrolls to follow the reading. This is the same setting as **Highlight the sentence being read** on the options
  page.
- **Skip page numbers and headers** (PDFs only, on by default): leaves out a bare page number, and a line repeated at
  the same height on three or more pages, when it stands in the top or bottom 8% of the page. A repeated line set larger
  than the text (a heading) is read. Search still finds everything. Changing it opens the file again, and the saved
  place can then be a sentence or two off.
- **Auto-Play Audio:** start reading when a PDF opens (off by default). It is decided once per opened document. It
  never replaces a read in another tab: when another tab has a read that is loading, playing or paused, the PDF opens
  without starting, and you press Play when you want it.
- **Click to Listen:** the hover tint and click-to-jump described above (on by default).
- **Keyboard Shortcuts:** opens a list of the shortcuts below.
- **Help and feedback:** a link that opens the project's issue tracker on GitHub in a new tab.

The menu and the shortcuts dialog work with the keyboard alone: Tab and the arrow keys move inside them, Escape closes them,
and focus goes back to the Settings button.

### Keyboard shortcuts in the viewer

| Keys | Action |
|------|--------|
| Space | Play or pause |
| `Alt+A` | Play or pause (the extension command; change it at `chrome://extensions/shortcuts`) |
| `Alt+S` / `Alt+D` | Slower / faster by 0.05× (hold to keep stepping) |
| `Alt+W` / `Alt+E` | Previous / next sentence |
| `Alt+Shift+W` / `Alt+Shift+E` | Previous / next paragraph |

On macOS, Alt is the Option key (⌥). Space and the Alt keys are left alone while you type in a field (such as the
voice search), while a button, slider, switch or menu has focus (Space then presses that control), and while a dialog
is open. The speed keys save the speed like the speed panel does. The Alt shortcuts have been checked on macOS only.

Limits of the PDF reader:

- The current-word box is an estimate (see above), not a timing from the voice.
- The reader is designed for Chrome 124 and later. The vertical speed slider relies on `writing-mode` for range
  inputs (Chrome 124+). On Chrome 116 to 123 it is expected to fall back to a short horizontal slider (about 40 px
  wide), which is hard to drag; use the stepper or the preset chips there. This fallback was not checked in a real
  Chrome 116-123.
- **Zoom is not remembered.** Each time a PDF opens it starts at **Fit**.
- **Search** looks for your words inside one paragraph. A phrase that runs from one paragraph or page into the next is
  not found. A hyphen you type can miss a word that the PDF split with a hyphen at the end of a line (search for the
  whole word without the hyphen, or for one part of it). It does not offer case or whole-word options, shows at most
  2000 matches, and finds text only on pages that have a text layer.
- **Thumbnails** are drawn again each time you scroll them into view (they are not kept), and whether the panel is open
  is not remembered. In a window between about 441 and 600 px wide the panel stays beside the page and the player
  pill can sit over its lower thumbnails (below 441 px the panel floats over the page).
- **Voice labels** are only **Standard** and **Character** (a voice that is neither shows as **Unlabelled**). Ollama
  reports voice names only, so there is no language, accent or gender label.
- **Favourite and recent voices** are kept on this computer only (`chrome.storage.local`). They are not synced to
  your other devices, and the list of favourites has no size limit.
- At a high zoom on a large or high-density screen, a page takes a lot of memory. To limit it the viewer keeps fewer
  pages drawn at once (down to one), and a page can flash white for a moment while it is redrawn after a zoom.
- Word counts and the time estimate assume about 150 words per minute at 1×. They undercount languages written
  without spaces (Chinese, Japanese).
- Speed is applied in the browser (see Limitations below).

## Privacy

- No accounts, no telemetry, no analytics, no ads, no remote code or remote configuration.
- The extension makes network requests only to:
  - your configured Ollama address (by default `http://localhost:11434`, or the proxy). It sends the text being read
    and the voice name, and asks for the model list and voices;
  - the PDF you chose to read, which the viewer downloads (or reads from disk for `file://`).

  These are the only `fetch`/`XMLHttpRequest` calls in the source (`src/ollama/client.ts`, `src/pages/pdf/viewer.ts`,
  `src/pages/pdf/file-access.ts`).
  PDF.js is bundled, not loaded from a CDN.
- The extension's script runs in a web page when you ask for it (toolbar button, a read) or, in all-sites mode, in
  every `http` and `https` page you load, where it looks at the text to decide whether to show the controls. Page text
  is sent to your Ollama address only for a read.
- Settings (Ollama address, voice, speed, mute, highlight, scroll and skip toggles, and the theme, cursor colour,
  Auto-Play and Click to Listen choices) live in `chrome.storage.sync`. So do the per-site switches: for each site
  where you changed one, **the site's address** is stored with them. If Chrome sync is on, Chrome may copy all of this
  to your other signed-in devices. The all-sites choice stays on this device (`chrome.storage.local`).
- While a read is active, its sentences, the source tab and that tab's URL are kept in `chrome.storage.session`. This
  is held in memory, removed when the read ends or is stopped, and cleared when the browser closes. It lets a paused
  read survive Chrome closing the audio document.
- Files opened from the reader's home page are **copied into the extension's own storage** (IndexedDB) so they can be
  opened again: the last 10, each removable from the list; removing the extension deletes them all. For each PDF you
  listen to, and each other file, the page (or chapter or section) and sentence reached are kept (`chrome.storage.local`), to resume there. Nothing else is stored.
- The optional proxy stores audio on disk only if you pass `--cache-dir` (see above). It never logs the text.

## Limitations (v1)

- The Phonon voices speak English. Text in another script (Tamil, for example) is shown correctly, but what is spoken
  is not that language.
- An EPUB's footnotes are shown but not read, and a scanned book with page numbers in its text has them read out.
- The current-word box is an estimate on web pages too: Phonon gives no word timings.
- Text extraction targets the main article, and results vary on layout-heavy pages and web apps. On a page without a
  `<main>`, a lone `<article>` is taken for the content even if it is only a teaser. Some footnote markers (a
  superscript inside a link) are still read, and very large pages can take a second or more to prepare. On such a page
  that keeps changing, the **Listen** bar and paragraph play are brought up to date less often.
- Only the top frame of a page is read: text inside iframes is not, and neither is text inside shadow DOM (open or
  closed).
- Chrome's own pages (`chrome://`), the Chrome Web Store and other extensions' pages cannot be read.
- Single-page apps: changing views without loading a new page does not start the all-sites check again, and the
  on-page controls or reader view can be out of step with what is now shown. Reload the page.
- Local web pages (`file://`) have no per-site switches and all-sites mode does not cover them.
- Per-site switches are limited by Chrome sync's storage quota (roughly 500 sites); beyond it a change is not saved,
  with no message.
- Web page reads do not speed up automatically (the PDF viewer does).
- Next, Previous or a jump made from the side panel or a keyboard shortcut does not resume page scrolling that you
  paused by scrolling away.
- Highlight bands are drawn over the page, so they can show over a sticky header or clipped content, and a page that
  transforms or zooms its whole document may shift them.
- In some layouts the Listen bar sits beside the title or is left out, the paragraph button can cover a neighbouring
  column, and the folded rail button covers a few characters at the bottom right. The minutes on the bar may not count
  text that loads later.
- After **Read selection**, click-to-jump, paragraph play and the reader view cover only the selection while that read
  is loaded. Selecting text inside the reader view and reading it is not supported.
- Reader view: its sentences cannot be reached with the keyboard (use the rail's Previous and Next), and a page's own
  pop-up dialog can appear above it.
- A hostile page cannot press the on-page buttons itself, but it could move or restyle them to attract your click.
- The side panel checks Ollama when it opens and when you press the warning's **Retry**, not continuously, and it does
  not mark a saved voice that is no longer available (the options page does).
- No OCR (scanned PDFs, images), no voice typing, no Google Docs mode.
- The PDF viewer reads footnotes, tables and web addresses along with the text. Page numbers and running headers are
  left out only where the rule under Settings menu recognises them.
- PDF reading order is heuristic. Multi-column layouts, tables, drop caps and footnotes can come out in an odd order.
  PDFs that need CJK CMaps are not guaranteed to work. Sentences are not merged across page breaks.
- Ollama's speech endpoint supports only speed 1, so speed is applied in the browser (`playbackRate` with pitch
  preserved).
- The first request after Ollama has been idle can take a few seconds while the model loads.
- Chrome closes the extension's audio (offscreen) document about 30 seconds after playback stops being audible. A
  paused read is restored automatically. Muted playback counts as silence: about 30 s after you mute mid-read, the read
  pauses at the sentence it was on (every player shows it paused). On resume, the paused sentence is synthesized again
  and plays from its beginning.
- Setting `OLLAMA_ORIGINS` to `chrome-extension://*` admits all extensions; name this one's ID instead (see above).
- In incognito windows the extension works only if you allow it there (**Allow in Incognito** on its details page in
  `chrome://extensions`).
- Access you grant to a site (or to local files) for reading its PDFs stays until you remove it (the extension's
  details page in `chrome://extensions`, **Site access**).
- The read's sentences are rewritten to `chrome.storage.session` (10 MB quota) as the read moves on. A very long PDF
  could exceed that quota; the read still plays, but it may then not survive Chrome closing the audio document while
  paused.
- Audio plays in the extension's offscreen document without a click there. Chrome's autoplay policy exempts it (checked
  in headless Chrome 156 by `tests/e2e/autoplay-policy.spec.ts`; headed Chrome is checked by hand). If Chrome ever
  blocks it, the side panel says "Chrome blocked audio playback." rather than blaming Ollama.

## Development

| Command | What it does |
|---------|--------------|
| `npm run dev` | Vite dev server (CRXJS). Page reading works only from `npm run build`: the content script is built only there |
| `npm run build` | Production build into `dist/`, including `dist/licenses/` and `dist/THIRD_PARTY_NOTICES.txt` |
| `npm test` | Unit tests (Vitest, jsdom) |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run lint` | `oxlint`: the layer rules, no import cycles, no `any`, file length |
| `npm run check` | Typecheck, lint, unit tests, proxy tests and build: what every push to `main` must pass |
| `npm run e2e` | Build, then Playwright end-to-end tests with the extension loaded, against a mock Ollama |
| `npm run e2e:live` | Build, then the live Playwright tests against your real Ollama (`OLLAMA_URL` overrides the address) |
| `npm run test:proxy` | Proxy tests (`node --test`) |
| `npm run proxy` | Start the optional proxy (pass options after `--`) |
| `npm run package` | Build and zip into `release/speakaloud-<version>.zip` |

If Playwright's bundled Chromium is not installed, point `SPEAKALOUD_CHROME` at a Chrome or Chromium binary. Chrome
for Testing works:

```sh
SPEAKALOUD_CHROME="/path/to/Google Chrome for Testing" npm run e2e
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
src/background/       service worker: offscreen lifecycle, playback, tabs, menus, shortcuts
src/offscreen/        audio document: playback controller and <audio> engine
src/content/          content script: the controls, marking and reader view on web pages
src/pages/            the screens: library, side panel, options, pdf and book readers
src/reader/           what the pdf and book readers share: header, player, search, resume
src/highlight/        marking and following the sentence being read (web pages and readers)
src/formats/          the list of file types, and one folder per format that reads it
src/library/          recent files and the ways into the reader
src/text/             article extraction and sentence segmentation
src/ollama/           Ollama client and per-OS fix messages
src/ui/               shared UI widgets; ui/kit has the plain components, icons and colours
src/shared/           settings, messages, types and small pure helpers
proxy/                optional localhost proxy (standalone Node)
scripts/              packaging, notices, icon and PDF fixture generators
tests/                unit, e2e, live, fixtures and test support
```

The layers, and how to add a file type, are in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Releasing

Every push to `main` is checked by `.github/workflows/release.yml`, the only workflow: pull requests and other branches
are not checked on GitHub. When the commits since the last release call for one, the workflow also runs the browser
tests, raises the version, tags it and publishes a GitHub release with the packaged zip. The commit prefixes decide:

| Commits contain | The version raises |
|---|---|
| `type!:` or `BREAKING CHANGE:` | major (minor while the version is `0.x`) |
| `feat:` | minor |
| `fix:` or `perf:` | patch |
| only other prefixes (`docs:`, `chore:`, `refactor:` …) | nothing is released |

- The version lives in `package.json` only, and only the workflow changes it.
- The workflow commits the new version to `main`: **run `git pull` before your next push.**
- If a run fails before publishing, nothing is released; push a fix. If it tagged a version but failed to publish it,
  use **Re-run job**.
- The Chrome Web Store upload is done by hand, with the release's `-store.zip` (the same files without the manifest
  `key`).

## Contributing

Issues and pull requests are welcome. Before opening a PR, run `npm run check` and `npm run e2e`, and add tests for behaviour you change. Keep the project's
constraints: no telemetry, no remote code, no network traffic beyond the configured Ollama address and the PDF
being read, and no new runtime dependencies without a good reason.

## Credits and third-party licenses

- [PDF.js](https://mozilla.github.io/pdf.js/) by Mozilla (`pdfjs-dist`), Apache-2.0.
- [Readability](https://github.com/mozilla/readability) by Mozilla (`@mozilla/readability`), Apache-2.0.
- [Preact](https://preactjs.com), MIT.
- [marked](https://marked.js.org) (Markdown), MIT.
- [Lucide](https://lucide.dev) icons through `lucide-preact`, ISC.
- The Phonon text-to-speech model by Gradium, distributed through Ollama. The model is not included here: you pull it
  with Ollama under its own terms.

The built extension includes these licenses in `dist/licenses/` and lists them, with versions, in
`dist/THIRD_PARTY_NOTICES.txt`.

This project is not affiliated with Ollama or Gradium.

## License and credit

[Apache License 2.0](LICENSE). Use, change, share and sell it freely. If you pass on this code, or something built from
it, you must include the [NOTICE](NOTICE) file's credit, keep the license, and mark the files you changed. The line to
carry:

> This product includes software from SpeakAloud: https://github.com/mcsarathkumar/speakaloud
