# Vynluma Web — RedNote Downloader API

Muse (or anyone) sends a RedNote link and gets back the post's original,
watermark-free media: videos as MP4, full-size images, live-photo videos.
No RedNote login. RedNote only — nothing else from the Vynluma app.

Includes a simple web page too (paste a link → Download all).

## The API

`POST /api/download` with JSON `{ "url": "<RedNote link>" }`.
Full request/response details and error codes: **MUSE_AGENT.md**.

Quick test:

```bash
curl -X POST https://YOUR-SITE/api/download \
  -H "Content-Type: application/json" \
  -d '{"url":"http://xhslink.com/o/xxxx"}'
```

Other addresses:

| Address | What it does |
|---|---|
| `/` | Web page |
| `/?url=<link>` | Web page with the post already loaded |
| `/api/file?...` | Streams a file (the `proxy_url` values point here) |
| `/health` | Returns `{"ok":true}` for uptime checks |

`/api/file` only fetches RedNote media servers (`*.xhscdn.com`), so the server
can't be used as a proxy for anything else.

## Optional key

Set the environment variable `API_KEY` on the host. `POST /api/download` then
requires the header `X-Api-Key: <that value>`. Leave it unset for no key.

## Hosting (must stay up on its own)

Muse calls this unattended, so host it somewhere always on, not a laptop.

**Render (simplest):**
1. Put these files in a GitHub repo (e.g. `vynluma-web`).
2. Render → **New + → Blueprint** → pick the repo (`render.yaml` sets everything up).
3. Use the Render URL as Muse's base URL.

`render.yaml` uses the **Starter** plan (about $7/month) because the free plan
sleeps after 15 minutes idle and the first call then takes ~50 seconds, which
can make Muse's scheduled calls time out. To try it free first, change
`plan: starter` to `plan: free`.

Any VPS, Railway or Fly.io also works: Node 18+, run `node server.js`, the
port comes from `PORT` (default 8080). No packages to install.

## Run locally

```bash
node server.js     # http://localhost:8080
npm test           # offline tests
```
