# Architecture

## Layers

**Entry points** are what Chrome runs. Everything else is code they share.

| Folder | What it holds | Must not import |
|---|---|---|
| `src/background/` | the service worker | reader, pages |
| `src/offscreen/` | the audio document | reader, pages |
| `src/content/` | the script on web pages: `controls/`, `reading/`, `reader-view/` | reader, pages |
| `src/pages/` | one folder per screen: `library`, `sidepanel`, `options`, `pdf`, `book` | |
| `src/reader/` | what the `pdf` and `book` screens share: shell, start-up, search, resume, `header/`, `player/` | formats, pages, content |
| `src/library/` | recent files and the ways into the reader (no screen) | reader, pages |
| `src/highlight/` | marking and following the sentence being read | reader, formats, library, pages, content |
| `src/formats/` | reading files: the registry, `common/` and one folder per format | reader, highlight, library, ui, pages, content, background, offscreen |
| `src/text/`, `src/ollama/` | sentence extraction; the speech client | reader, formats, library, pages, content |
| `src/ui/` | widgets that know about settings and Ollama | reader, formats, pages, content |
| `src/ui/kit/` | plain components, icons, colours | reader, formats, library, pages, content, ollama |
| `src/shared/` | settings, messages, types, small pure helpers | anything outside it |

Nothing imports `pages/`. `npm run lint` enforces this table, no import cycles, no `any`, and a file length limit.
`npm run check` runs the same checks as the release workflow; it also runs the browser tests before releasing.

## Where a new file goes

1. Used by one screen: that screen's folder in `pages/`.
2. Used by both the PDF and book readers: `reader/`.
3. Used by web pages and the readers: `highlight/`.
4. Reads a file and draws no screen: `formats/`.
5. No DOM and no Chrome APIs, used widely: `shared/`.

Tests in `tests/unit/` follow the same folders; test helpers and generated fixtures are in `tests/support/`.

## Styles

Plain CSS, no preprocessor: colours and themes are CSS variables that change while a page is open.

- `src/ui/kit/tokens.css` and `themes.css`: colours, spacing, radii, fonts. Use these rather than new values.
- `src/ui/kit/components.css`: shared pieces, such as `.os-btn`, `.os-field` and `.os-card`. Use them before writing a
  new button or field.
- Everything else sits beside what it styles. `src/reader/screen.css` only imports the reader pages' parts.
- `src/content/overlay.css` is separate on purpose: it styles our controls inside other people's web pages.

## How a reader page works

A viewer opens its file and returns a `ReaderView` (`src/reader/source.ts`): the sentences, where each is, how to mark
the one being read and its current word, and the header's controls. `<Reader>` (`src/reader/Reader.tsx`) does the rest the same way for every
format: the player, resume, notices and errors.

## Adding a file type

A format shown as flowing text (everything but PDF) is three small steps. The file picker, the home page, the side
panel, the service worker and the reader follow from them.

1. `src/formats/<name>/index.ts` exporting `load: LoadBook` (`src/formats/types.ts`): bytes in, a `BookDocument` out
   (title, sections that render into an element, contents).
2. A row in `src/formats/registry.ts`: its extensions, the book viewer, and what a part of the file is called.
3. A line in `src/pages/book/loaders.ts`.

Add a unit test with a file generated in code (see `tests/support/epub-fixture.ts`) and a browser test in `tests/e2e/`.

Formats made of one long run of blocks (Markdown, Word, OpenDocument, Rich Text) get their sections and contents from
`src/formats/common/sections.ts`. Formats that are zips share, in `src/formats/common/`, `zip.ts`, `xml.ts`, `pictures.ts` and (Office Open XML)
`relationships.ts`.

**A file is untrusted.** A reader page is an extension page: never assign HTML strings. Build elements, or render HTML
through `src/formats/common/safe-html.ts`, which keeps an allow-list of elements and attributes. Load nothing from the network.
