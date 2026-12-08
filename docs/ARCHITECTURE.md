# Architecture

## Layers

| Folder | What it holds | May use |
|---|---|---|
| `src/shared/` | settings, messages, types | nothing above it |
| `src/ui-kit/`, `src/ui/` | design tokens and small components | shared |
| `src/text/`, `src/ollama/` | sentence extraction; the speech client | shared |
| `src/reader/` | the reader every document uses: shell, header, player, highlight, search, scrolling, resume, start-up | the above, never a format |
| `src/formats/` | reading files: the registry and one folder per format | reader (types and pieces), text, shared |
| `src/viewers/` | the two reader pages: `pdf` (rendered pages) and `book` (flowing text) | everything above |
| `src/library/` | the reader's home page, recent files, ways into the readers | formats/registry |
| `src/background/`, `src/offscreen/`, `src/content/`, `src/sidepanel/`, `src/options/` | the extension's other parts | |

`npm run lint` enforces the rules for `shared`, `reader` and `formats`, no import cycles, no `any`, and a file length
limit. `npm run check` runs everything CI runs.

## How a reader page works

A viewer opens its file and returns a `ReaderView` (`src/reader/boot.ts`): the sentences, where each is, how to mark
the one being read and its current word, and the header's controls. `bootReader()` does the rest the same way for every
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
`src/formats/common/sections.ts`. Formats that are zips share `zip.ts`, `xml.ts`, `pictures.ts` and (Office Open XML)
`relationships.ts`.

**A file is untrusted.** A reader page is an extension page: never assign HTML strings. Build elements, or render HTML
through `src/formats/common/safe-html.ts`, which keeps an allow-list of elements and attributes. Load nothing from the network.
