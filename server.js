'use strict';
/**
 * Vynluma Web — RedNote downloader.
 * One job only: paste a RedNote link, get the post's photos / videos / live
 * photos without watermark. No login, no accounts, no other platforms.
 * Zero dependencies (Node 18+).
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const { Readable } = require('stream');
const rn = require('./lib/rednote');

const PORT = Number(process.env.PORT) || 8080;
/** Optional: set API_KEY on the host to require an X-Api-Key header on POST /api/download. */

const STATUS = { invalid_url: 400, unauthorized: 401, private: 403, login_required: 403, not_found: 404, expired: 410, rate_limited: 429 };
const INDEX = path.join(__dirname, 'public', 'index.html');

const EXT = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/heic': 'heic',
  'image/heif': 'heif',
  'image/gif': 'gif',
  'image/avif': 'avif',
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
};

function sendJson(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

function allowedMedia(u) {
  try {
    const x = new URL(u);
    return (x.protocol === 'https:' || x.protocol === 'http:') && rn.MEDIA_HOST.test(x.hostname);
  } catch {
    return false;
  }
}

async function fetchMedia(u) {
  return fetch(u, {
    headers: { 'User-Agent': rn.UA, Referer: 'https://www.xiaohongshu.com/' },
    redirect: 'follow',
  });
}

async function handleFile(req, res, q) {
  const primary = q.get('u');
  const fallback = q.get('fb');
  const inline = q.get('inline') === '1';
  const name = (q.get('name') || 'rednote').replace(/[\\/:*?"<>|\r\n]+/g, '_').slice(0, 120);

  if (!primary || !allowedMedia(primary) || (fallback && !allowedMedia(fallback))) {
    return sendJson(res, 400, { error: 'Only RedNote media addresses are allowed.' });
  }

  let up = null;
  for (const u of [primary, fallback].filter(Boolean)) {
    try {
      const r = await fetchMedia(u);
      if (r.ok && r.body) { up = r; break; }
    } catch { /* try next */ }
  }
  if (!up) return sendJson(res, 502, { error: 'RedNote refused the file. Try resolving the link again.' });

  const type = (up.headers.get('content-type') || 'application/octet-stream').split(';')[0].trim();
  const ext = EXT[type] || (type.startsWith('video/') ? 'mp4' : type.startsWith('image/') ? 'jpg' : 'bin');
  const file = `${name}.${ext}`;
  const ascii = file.replace(/[^\x20-\x7e]/g, '_');
  const headers = {
    'Content-Type': type,
    'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(file)}`,
    'Cache-Control': inline ? 'public, max-age=3600' : 'no-store',
  };
  const len = up.headers.get('content-length');
  if (len) headers['Content-Length'] = len;
  res.writeHead(200, headers);
  const stream = Readable.fromWeb(up.body);
  stream.on('error', () => res.destroy());
  req.on('close', () => stream.destroy());
  stream.pipe(res);
}


function readJson(req, limit = 16 * 1024) {
  return new Promise((resolve) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { req.destroy(); resolve(null); } else chunks.push(c);
    });
    req.on('end', () => {
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); } catch { resolve(null); }
    });
    req.on('error', () => resolve(null));
  });
}

/** Ask the CDN what format a file is (so filenames get the right extension). */
async function sniffExt(u, fallback) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 4000);
  try {
    const r = await fetch(u, {
      method: 'HEAD',
      headers: { 'User-Agent': rn.UA, Referer: 'https://www.xiaohongshu.com/' },
      signal: ctl.signal,
    });
    if (!r.ok) return { ok: false, ext: fallback };
    const type = (r.headers.get('content-type') || '').split(';')[0].trim();
    return { ok: true, ext: EXT[type] || fallback };
  } catch {
    return { ok: false, ext: fallback };
  } finally {
    clearTimeout(timer);
  }
}

function baseUrl(req) {
  const proto = (req.headers['x-forwarded-proto'] || 'http').split(',')[0].trim();
  return `${proto}://${req.headers['x-forwarded-host'] || req.headers.host}`;
}

/** POST /api/download — the API Muse calls. */
async function handleDownload(req, res, resolveFn, sniff = sniffExt) {
  const body = await readJson(req);
  const text = body && typeof body.url === 'string' ? body.url : '';
  if (!text) return sendJson(res, 400, { ok: false, error: 'invalid_url', message: 'Send JSON like {"url": "<RedNote link>"}' });

  let note;
  try {
    note = await resolveFn(text);
  } catch (e) {
    const code = e instanceof rn.ResolveError ? e.code : 'rate_limited';
    const message = e instanceof rn.ResolveError ? e.message : 'Could not reach RedNote (it may be blocking this server). Try again later.';
    return sendJson(res, STATUS[code] || 502, { ok: false, error: code, message });
  }

  const origin = baseUrl(req);
  let n = 0;
  const media = await Promise.all(
    note.items.map(async (it) => {
      const isVideo = it.kind !== 'image';
      const num = it.kind === 'image' ? ++n : n;
      // If the clean original isn't reachable, hand out the fallback address instead.
      let url = it.url;
      let sniffed = await sniff(url, isVideo ? 'mp4' : 'jpg');
      if (!sniffed.ok && it.fallback) {
        const fb = await sniff(it.fallback, isVideo ? 'mp4' : 'jpg');
        if (fb.ok) { url = it.fallback; sniffed = fb; }
      }
      const stem =
        it.kind === 'video' ? note.id : it.kind === 'live' ? `${note.id}_${num}_live` : `${note.id}_${num}`;
      const p = new URLSearchParams({ u: url, name: stem });
      if (it.fallback && it.fallback !== url) p.set('fb', it.fallback);
      return {
        type: isVideo ? 'video' : 'image',
        ...(it.kind === 'live' ? { live_photo: true } : {}),
        url,
        filename: `${stem}.${isVideo ? 'mp4' : sniffed.ext}`,
        proxy_url: `${origin}/api/file?${p}`,
      };
    }),
  );

  sendJson(res, 200, {
    ok: true,
    note_id: note.id,
    title: note.title,
    author: note.author,
    type: note.type === 'video' ? 'video' : 'image',
    media,
  });
}

function createServer(opts = {}) {
  const resolveFn = opts.resolve || ((t) => rn.resolve(t));
  const sniffFn = opts.sniff || sniffExt;
  return http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://localhost');
    try {
      if (u.pathname === '/api/download') {
        const key = process.env.API_KEY || '';
        if (key && req.headers['x-api-key'] !== key) {
          return sendJson(res, 401, { ok: false, error: 'unauthorized', message: 'Missing or wrong X-Api-Key header.' });
        }
        if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method_not_allowed', message: 'Use POST with JSON {"url": "..."}' });
        return await handleDownload(req, res, resolveFn, sniffFn);
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        return sendJson(res, 405, { error: 'Method not allowed' });
      }
      if (u.pathname === '/' || u.pathname === '/index.html') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
        return fs.createReadStream(INDEX).pipe(res);
      }
      if (u.pathname === '/health') return sendJson(res, 200, { ok: true });
      if (u.pathname === '/api/resolve') {
        const text = u.searchParams.get('url');
        if (!text) return sendJson(res, 400, { error: 'Add ?url=<RedNote link>' });
        try {
          const out = await resolveFn(text);
          // Ready-made download links so an agent can use them directly.
          out.items = out.items.map((it) => {
            const p = new URLSearchParams({ u: it.url, name: it.name });
            if (it.fallback) p.set('fb', it.fallback);
            const prev = it.preview ? new URLSearchParams({ u: it.preview, name: it.name, inline: '1' }) : null;
            return { ...it, download: `/api/file?${p}`, thumb: prev ? `/api/file?${prev}` : null };
          });
          return sendJson(res, 200, out);
        } catch (e) {
          const known = e instanceof rn.ResolveError;
          return sendJson(res, known ? 422 : 502, {
            error: known ? e.message : 'Could not reach RedNote right now. Try again in a moment.',
          });
        }
      }
      if (u.pathname === '/api/file') return await handleFile(req, res, u.searchParams);
      sendJson(res, 404, { error: 'Not found' });
    } catch (e) {
      if (!res.headersSent) sendJson(res, 500, { error: 'Server error' });
      else res.destroy();
    }
  });
}

if (require.main === module) {
  createServer().listen(PORT, () => {
    console.log(`Vynluma Web (RedNote downloader) running on http://localhost:${PORT}`);
  });
}

module.exports = { createServer, allowedMedia };
