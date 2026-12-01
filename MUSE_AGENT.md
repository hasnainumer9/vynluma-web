# RedNote Downloader API — for Muse

Base URL: `https://YOUR-SITE`  (replace with the deployed address)

## Call

`POST https://YOUR-SITE/api/download`
Header: `Content-Type: application/json`
(Only if the owner turned on a key: also send `X-Api-Key: <key>`.)

```json
{ "url": "http://xhslink.com/o/xxxx" }
```

Accepted links: `xhslink.com` / `xhslink.cn` short links, `xiaohongshu.com/explore/<id>?xsec_token=...`,
`rednote.com` post links, or the whole share text (the link is picked out of it).
One link per request. Always send the full share link, including `xsec_token`.

## Success

```json
{
  "ok": true,
  "note_id": "6745a1b2000000000703c1d2",
  "title": "Strawberry cake",
  "author": "Baker Ann",
  "type": "image",
  "media": [
    { "type": "image", "url": "https://sns-img-bd.xhscdn.com/1040g...", "filename": "6745..._1.jpg", "proxy_url": "https://YOUR-SITE/api/file?..." },
    { "type": "video", "live_photo": true, "url": "https://sns-video-...mp4", "filename": "6745..._1_live.mp4", "proxy_url": "https://YOUR-SITE/api/file?..." }
  ]
}
```

- `type` is `"video"` or `"image"` (for the post and for each file).
- `url` is the original, watermark-free CDN file.
- `live_photo: true` marks the short video that belongs to a live photo.

## How to save each file

1. Download `url` and save it as `filename`.
2. If that fails (403 or an empty file), download `proxy_url` instead. It fetches
   the same file through the downloader with the headers RedNote expects.

## Failure

```json
{ "ok": false, "error": "not_found", "message": "This post does not exist or was deleted." }
```

| error | Meaning | What to do |
|---|---|---|
| `invalid_url` | Not a RedNote link | Skip |
| `private` | Post is private | Skip |
| `not_found` | Deleted / doesn't exist | Skip |
| `expired` | Share link/token no longer valid | Get a fresh share link from the logged-in browser and retry once |
| `login_required` | RedNote hid the post without a login | Retry with the full link incl. `xsec_token`; if it still fails, skip and report |
| `rate_limited` | RedNote is limiting or blocking the server | Wait 10+ minutes, then retry; space requests ~5–10 s apart |
| `unauthorized` | Missing/wrong `X-Api-Key` | Check the key |
