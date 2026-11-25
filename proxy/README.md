# OpenSpeech local proxy (optional)

Ollama answers requests whose `Origin` is a `chrome-extension://...` origin with
`403` unless you start it with `OLLAMA_ORIGINS`. This tiny zero-dependency Node
script removes that setup step: the extension talks to the proxy, the proxy talks
to Ollama server-side (no `Origin` header) and adds CORS for your extension only.

## Run

```sh
node proxy/server.mjs --allow-extension <extension-id>
# or: npm run proxy -- --allow-extension <extension-id>
```

Options: `--port 11435`, `--upstream http://127.0.0.1:11434`, `--host 127.0.0.1`,
`--cache-dir <dir>`, `--cache-max-mb 512`, `--timeout-ms 120000`, `--quiet`.
Multiple `--allow-extension` flags are allowed. Needs Node 18.3 or later (`util.parseArgs`; tested on 18.19 and 24.19).

**Extension ID:** open `chrome://extensions`, enable Developer mode, and copy the
32-letter ID shown on the OpenSpeech card.

**Extension setting:** set the Base URL to `http://127.0.0.1:11435` in the options page.

## What it forwards

Only `GET /api/tags`, `POST /api/show` and `POST /v1/audio/speech`; everything
else is `404` and never reaches Ollama (no pull/delete/generate). Request bodies
are limited to 1 MiB. Responses are streamed as they arrive. `Origin`, `Referer`
and `Cookie` are not forwarded.

## Security notes

- Binds to loopback only. A non-loopback `--host` is refused unless you also pass
  `--i-know-this-is-exposed`; doing so removes the Host-header check and exposes
  Ollama's speech/model-listing routes to your network. Don't.
- Requests with an `Origin` other than an allowed extension (web pages, other
  extensions, `null`) get `403`. Requests without `Origin` (curl, local tools)
  are allowed, as are any local processes: this is not authentication.
- `Host` must be `127.0.0.1`, `localhost` or `[::1]` (DNS-rebinding guard).
- `--allow-any-extension` accepts every installed extension's origin. Any extension
  on your machine could then use your Ollama; prefer explicit IDs.
- Request bodies (the text being read) are never logged. Logs (stderr) show
  `METHOD path status ms [cache hit|miss]` only; `--quiet` turns them off.

## Cache

With `--cache-dir`, successful `POST /v1/audio/speech` responses are stored as
`<sha256(model\nvoice\ninput)>.wav` plus a small `.json`, and replayed with
`X-OpenSpeech-Cache: hit` (misses say `miss`). Only bodies with exactly the
fields `model`, `voice` and `input` (strings; no newline in model/voice) are
cacheable; any other speech request (extra fields such as `speed` or
`response_format`, invalid JSON, other types) is forwarded untouched with
`X-OpenSpeech-Cache: bypass` and never stored. Without a cache dir the header is
absent. Only complete `200` responses are stored: truncated, non-200 and
client-aborted responses leave nothing behind. The directory is created if
missing; a path that is a file is refused. When the total would exceed
`--cache-max-mb`, the oldest entries are deleted first. The cache contains the
audio of text you listened to, so keep the directory private: a directory the proxy creates is owner-only (0700) and its files are written 0600 (an existing directory keeps its permissions). Delete it anytime.
