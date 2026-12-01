'use strict';
/**
 * RedNote (Xiaohongshu) link resolver.
 * No login, no cookies: reads the public post page and pulls the
 * original (watermark-free) image / video / live-photo addresses.
 */

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const PAGE_HEADERS = {
  'User-Agent': UA,
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9,zh-CN;q=0.8',
};

/** Only these hosts may be fetched for media — the server is not an open proxy. */
const MEDIA_HOST = /(^|\.)xhscdn\.com$|(^|\.)xiaohongshu\.com$/i;

/** Hosts a RedNote post link may live on. */
const LINK_HOST = /(^|\.)(xiaohongshu\.com|xhslink\.com|xhslink\.cn|rednote\.com)$/i;

/** Pull the first RedNote URL out of pasted text (share text has extra words around it). */
function extractUrl(text) {
  if (!text) return null;
  const m = String(text).match(/https?:\/\/[^\s"'<>，。、]+/i);
  let url = m ? m[0] : String(text).trim();
  if (!/^https?:\/\//i.test(url)) {
    if (/^(www\.)?(xiaohongshu\.com|xhslink\.(com|cn)|rednote\.com)\//i.test(url)) url = 'https://' + url;
    else return null;
  }
  try {
    const u = new URL(url);
    if (!LINK_HOST.test(u.hostname)) return null;
    return u.toString();
  } catch {
    return null;
  }
}

/** Post id from a full RedNote URL. */
function noteIdFromUrl(url) {
  const m = String(url).match(
    /\/(?:explore|discovery\/item|user\/profile\/[0-9a-f]+)\/([0-9a-f]{24})/i,
  );
  return m ? m[1] : null;
}

/** Follow xhslink.com short links (manually, so we only ever touch RedNote hosts). */
async function expandShortLink(url, fetchImpl = fetch) {
  let current = url;
  for (let i = 0; i < 6; i++) {
    if (noteIdFromUrl(current)) return current;
    const res = await fetchImpl(current, { headers: PAGE_HEADERS, redirect: 'manual' });
    const loc = res.headers.get('location');
    if (!loc) return current;
    const next = new URL(loc, current);
    if (!LINK_HOST.test(next.hostname)) return current;
    current = next.toString();
  }
  return current;
}

/** Parse window.__INITIAL_STATE__ out of the page HTML. */
function parseState(html) {
  const m = String(html).match(/window\.__INITIAL_STATE__\s*=\s*(\{[\s\S]*?\})\s*<\/script>/);
  if (!m) return null;
  try {
    return JSON.parse(m[1].replace(/\bundefined\b/g, 'null'));
  } catch {
    return null;
  }
}

/** Find the note object in either the desktop or the mobile page layout. */
function findNote(state, id) {
  if (!state) return null;
  const map = state.note && state.note.noteDetailMap;
  if (map) {
    if (id && map[id] && map[id].note && map[id].note.noteId) return map[id].note;
    for (const k of Object.keys(map)) {
      if (map[k] && map[k].note && map[k].note.noteId) return map[k].note;
    }
  }
  const mobile = state.noteData && state.noteData.data && state.noteData.data.noteData;
  if (mobile && (mobile.noteId || mobile.imageList || mobile.video)) return mobile;
  return null;
}

/** "http://host/2024.../hash/1040g...!nd_dft" → "1040g..." (keeps folders such as spectrum/). */
function imageToken(url) {
  if (!url) return null;
  const parts = String(url).split('?')[0].split('/');
  if (parts.length < 6) return null;
  const token = parts.slice(5).join('/').split('!')[0];
  return token || null;
}

function bestStream(stream) {
  if (!stream) return null;
  const all = [].concat(stream.h265 || [], stream.h264 || [], stream.av1 || [], stream.h266 || []);
  const usable = all.filter((s) => s && (s.masterUrl || (s.backupUrls && s.backupUrls[0])));
  if (!usable.length) return null;
  usable.sort(
    (a, b) =>
      (b.height || 0) * (b.width || 0) - (a.height || 0) * (a.width || 0) ||
      (b.videoBitrate || b.avgBitrate || 0) - (a.videoBitrate || a.avgBitrate || 0),
  );
  const s = usable[0];
  return s.masterUrl || s.backupUrls[0];
}

function safeName(s, max = 40) {
  return (
    String(s || '')
      .replace(/[\\/:*?"<>|\r\n\t#%]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, max) || 'rednote'
  );
}

function https(u) {
  return u ? String(u).replace(/^http:\/\//i, 'https://') : u;
}

/** Turn a note object into a clean list of downloadable media. */
function mediaFromNote(note) {
  const id = note.noteId || note.id || 'post';
  const author = safeName((note.user && (note.user.nickname || note.user.nickName)) || 'rednote', 30);
  const base = `${author}_${id}`;
  const items = [];

  const isVideo = note.type === 'video' || (note.video && !(note.imageList || []).length);

  if (isVideo && note.video) {
    const key = note.video.consumer && note.video.consumer.originVideoKey;
    const stream = bestStream(note.video.media && note.video.media.stream);
    const primary = key ? `https://sns-video-bd.xhscdn.com/${key}` : https(stream);
    const fallback = key ? https(stream) : null;
    if (primary) {
      const cover = (note.imageList || [])[0];
      items.push({
        kind: 'video',
        url: primary,
        fallback,
        preview: cover ? https(cover.urlDefault || cover.url) : null,
        name: base,
      });
    }
  } else {
    (note.imageList || []).forEach((img, i) => {
      const n = String(i + 1).padStart(2, '0');
      const original =
        img.urlDefault ||
        img.url ||
        ((img.infoList || []).find((x) => /DFT/.test(x.imageScene)) || {}).url ||
        ((img.infoList || [])[0] || {}).url;
      const token = imageToken(original) || img.traceId;
      const primary = token ? `https://sns-img-bd.xhscdn.com/${token}` : https(original);
      items.push({
        kind: 'image',
        url: primary,
        fallback: https(original) !== primary ? https(original) : null,
        preview: https(img.urlPre || original),
        name: `${base}_${n}`,
      });
      const live = img.livePhoto && img.stream ? bestStream(img.stream) : null;
      if (live) {
        items.push({
          kind: 'live',
          url: https(live),
          fallback: null,
          preview: https(img.urlPre || original),
          name: `${base}_${n}_live`,
        });
      }
    });
  }

  return {
    id,
    title: note.title || (note.desc || '').split('\n')[0].slice(0, 80) || '',
    author,
    type: isVideo ? 'video' : 'images',
    items,
  };
}

/** code is one of: invalid_url | private | expired | not_found | login_required | rate_limited */
class ResolveError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

/** Full flow: pasted text → list of media. */
async function resolve(text, fetchImpl = fetch) {
  let url = extractUrl(text);
  if (!url) {
    throw new ResolveError('invalid_url', 'Not a RedNote link. Send an xhslink.com, xiaohongshu.com or rednote.com link.');
  }
  url = await expandShortLink(url, fetchImpl);
  const id = noteIdFromUrl(url);
  if (!id) {
    if (/login|captcha|verify/i.test(url)) {
      throw new ResolveError('rate_limited', 'RedNote asked for a verification check. Try again later.');
    }
    throw new ResolveError('expired', 'This short link no longer points to a post (expired or removed).');
  }

  // Always open the desktop explore page, keeping the share token if present.
  const src = new URL(url);
  const page = new URL(`https://www.xiaohongshu.com/explore/${id}`);
  for (const k of ['xsec_token', 'xsec_source']) {
    const v = src.searchParams.get(k);
    if (v) page.searchParams.set(k, v);
  }
  const hasToken = !!page.searchParams.get('xsec_token');
  if (hasToken && !page.searchParams.get('xsec_source')) page.searchParams.set('xsec_source', 'pc_share');

  const res = await fetchImpl(page.toString(), { headers: PAGE_HEADERS, redirect: 'follow' });
  const finalUrl = String(res.url || '');
  if (res.status === 429 || res.status === 461 || res.status === 471 || /captcha|website-login\/error/i.test(finalUrl)) {
    throw new ResolveError('rate_limited', 'RedNote is limiting requests right now. Try again in a few minutes.');
  }
  if (/\/login/i.test(finalUrl)) {
    throw new ResolveError('login_required', 'RedNote wants a login for this post. Send the full share link (with xsec_token).');
  }
  if (res.status === 404 || /\/404/.test(finalUrl)) {
    throw new ResolveError('not_found', 'This post does not exist or was deleted.');
  }

  const html = await res.text();
  const state = parseState(html);
  const note = findNote(state, id);
  if (!note) {
    if (/私密|仅自己可见|private/i.test(html)) {
      throw new ResolveError('private', 'This post is private.');
    }
    if (/笔记不见了|暂时无法浏览|已被删除|not_found|404/i.test(html) && state) {
      throw new ResolveError('not_found', 'This post does not exist or was deleted.');
    }
    if (!state || !hasToken) {
      throw new ResolveError('login_required', 'RedNote did not show this post without a login. Send the full share link (it includes xsec_token).');
    }
    throw new ResolveError('expired', 'The share link has expired. Get a fresh share link for this post.');
  }
  const out = mediaFromNote(note);
  if (!out.items.length) throw new ResolveError('not_found', 'No downloadable media found in this post.');
  return out;
}

module.exports = {
  UA,
  MEDIA_HOST,
  LINK_HOST,
  PAGE_HEADERS,
  ResolveError,
  extractUrl,
  noteIdFromUrl,
  expandShortLink,
  parseState,
  findNote,
  imageToken,
  bestStream,
  mediaFromNote,
  resolve,
};
