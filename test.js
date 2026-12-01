'use strict';
// Offline tests: run with `npm test`. No network needed.
const assert = require('assert');
const rn = require('./lib/rednote');
const { createServer, allowedMedia } = require('./server');

const ID_IMG = '6745a1b2000000000703c1d2';
const ID_VID = '6745a1b2000000000703c9f9';

function page(state) {
  // Real pages embed `undefined` (invalid JSON) inside the state.
  const json = JSON.stringify(state).replace('"__U__"', 'undefined');
  return `<html><head></head><body><div id="app"></div><script>window.__INITIAL_STATE__=${json}</script></body></html>`;
}

const imageState = {
  note: {
    noteDetailMap: {
      [ID_IMG]: {
        note: {
          noteId: ID_IMG, type: 'normal', title: 'Strawberry cake', desc: 'yum', user: { nickname: 'Baker/Ann' },
          imageList: [
            { urlDefault: 'http://sns-webpic-qc.xhscdn.com/202412011200/abcdef0123/1040g2sg31abc!nd_dft_wlteh_webp_3', urlPre: 'http://sns-webpic-qc.xhscdn.com/202412011200/abcdef0123/1040g2sg31abc!nd_prv_wlteh_webp_3', livePhoto: false, extra: '__U__' },
            { urlDefault: 'http://sns-webpic-qc.xhscdn.com/202412011200/ffff/spectrum/1040g0k031xyz!nd_dft_wgth_webp_3', livePhoto: true,
              stream: { h264: [{ masterUrl: 'http://sns-video-qc.xhscdn.com/stream/live_low.mp4', width: 720, height: 960 }],
                        h265: [{ masterUrl: 'http://sns-video-qc.xhscdn.com/stream/live_hi.mp4', width: 1080, height: 1440 }] } },
          ],
        },
      },
    },
  },
};

const videoState = {
  note: {
    noteDetailMap: {
      [ID_VID]: {
        note: {
          noteId: ID_VID, type: 'video', title: '', desc: 'Cake video\nsecond line', user: { nickname: 'Chef' },
          imageList: [{ urlDefault: 'http://sns-webpic-qc.xhscdn.com/202412011200/aa/cover1!nd_dft' }],
          video: {
            consumer: { originVideoKey: 'pre_post/1040g2t031origin' },
            media: { stream: { h264: [{ masterUrl: 'http://sns-video-bd.xhscdn.com/stream/v720.mp4', width: 720, height: 1280 }],
                               h265: [{ masterUrl: 'http://sns-video-bd.xhscdn.com/stream/v1080.mp4', width: 1080, height: 1920 }] } },
          },
        },
      },
    },
  },
};

const mobileState = {
  noteData: { data: { noteData: {
    noteId: ID_VID, type: 'video', title: 'Mobile', user: { nickName: 'M' },
    video: { media: { stream: { h264: [{ masterUrl: 'http://sns-video-hw.xhscdn.com/stream/m.mp4', width: 720, height: 1280 }] } } },
  } } },
};

let passed = 0;
async function t(name, fn) {
  try { await fn(); passed++; console.log('  ok  ' + name); }
  catch (e) { console.error('  FAIL ' + name + '\n', e); process.exitCode = 1; }
}

function fakeFetch(routes) {
  return async (url, opts = {}) => {
    for (const [match, resp] of routes) {
      if (url.includes(match)) {
        return {
          ok: true,
          status: resp.status || 200,
          url: resp.finalUrl || url,
          headers: { get: (h) => (h.toLowerCase() === 'location' ? resp.location || null : null) },
          text: async () => resp.html || '',
        };
      }
    }
    throw new Error('unexpected fetch ' + url);
  };
}

(async () => {
  console.log('RedNote parser');

  await t('extracts URL from Chinese share text', () => {
    const txt = `69 小红书 发布了一篇笔记，快来看吧！😆 http://xhslink.com/a/AbC123，复制本条信息，打开【小红书】App查看精彩内容！`;
    assert.strictEqual(rn.extractUrl(txt), 'http://xhslink.com/a/AbC123');
  });
  await t('accepts xhslink.cn and rednote.com links', () => {
    assert.strictEqual(rn.extractUrl('look http://xhslink.cn/o/9xYz'), 'http://xhslink.cn/o/9xYz');
    assert.strictEqual(rn.noteIdFromUrl(rn.extractUrl(`https://www.rednote.com/explore/${ID_IMG}?xsec_token=a`)), ID_IMG);
  });
  await t('rejects non-RedNote links', () => {
    assert.strictEqual(rn.extractUrl('https://evil.com/explore/' + ID_IMG), null);
    assert.strictEqual(rn.extractUrl('hello'), null);
  });
  await t('reads post id from all URL shapes', () => {
    assert.strictEqual(rn.noteIdFromUrl(`https://www.xiaohongshu.com/explore/${ID_IMG}?xsec_token=x`), ID_IMG);
    assert.strictEqual(rn.noteIdFromUrl(`https://www.xiaohongshu.com/discovery/item/${ID_IMG}`), ID_IMG);
    assert.strictEqual(rn.noteIdFromUrl(`https://www.xiaohongshu.com/user/profile/5f1a2b3c4d5e6f7a8b9c0d1e/${ID_IMG}`), ID_IMG);
  });
  await t('image token keeps sub-folders and drops the !style suffix', () => {
    assert.strictEqual(rn.imageToken(imageState.note.noteDetailMap[ID_IMG].note.imageList[0].urlDefault), '1040g2sg31abc');
    assert.strictEqual(rn.imageToken(imageState.note.noteDetailMap[ID_IMG].note.imageList[1].urlDefault), 'spectrum/1040g0k031xyz');
  });
  await t('parses state containing undefined', () => {
    const s = rn.parseState(page(imageState));
    assert.ok(s && s.note);
  });
  await t('image post → watermark-free photos + HD live photo', () => {
    const out = rn.mediaFromNote(rn.findNote(rn.parseState(page(imageState)), ID_IMG));
    assert.strictEqual(out.type, 'images');
    assert.strictEqual(out.items.length, 3);
    assert.strictEqual(out.items[0].url, 'https://sns-img-bd.xhscdn.com/1040g2sg31abc');
    assert.ok(out.items[0].fallback.startsWith('https://sns-webpic-qc.xhscdn.com/'));
    assert.strictEqual(out.items[1].url, 'https://sns-img-bd.xhscdn.com/spectrum/1040g0k031xyz');
    assert.strictEqual(out.items[2].kind, 'live');
    assert.strictEqual(out.items[2].url, 'https://sns-video-qc.xhscdn.com/stream/live_hi.mp4');
    assert.strictEqual(out.items[0].name, `Baker Ann_${ID_IMG}_01`);
  });
  await t('video post → original video, best stream as fallback', () => {
    const out = rn.mediaFromNote(rn.findNote(rn.parseState(page(videoState)), ID_VID));
    assert.strictEqual(out.type, 'video');
    assert.strictEqual(out.items.length, 1);
    assert.strictEqual(out.items[0].url, 'https://sns-video-bd.xhscdn.com/pre_post/1040g2t031origin');
    assert.strictEqual(out.items[0].fallback, 'https://sns-video-bd.xhscdn.com/stream/v1080.mp4');
    assert.strictEqual(out.title, 'Cake video');
  });
  await t('mobile page layout works too', () => {
    const out = rn.mediaFromNote(rn.findNote(rn.parseState(page(mobileState)), ID_VID));
    assert.strictEqual(out.items[0].url, 'https://sns-video-hw.xhscdn.com/stream/m.mp4');
    assert.strictEqual(out.author, 'M');
  });
  await t('full resolve: short link → redirect → post, token kept', async () => {
    let pageUrl = null;
    const f = fakeFetch([
      ['xhslink.com/a/AbC123', { location: `https://www.xiaohongshu.com/discovery/item/${ID_IMG}?xsec_token=TOK&xsec_source=app_share` }],
      [`/explore/${ID_IMG}`, { html: page(imageState) }],
    ]);
    const spy = async (u, o) => { if (u.includes('/explore/')) pageUrl = u; return f(u, o); };
    const out = await rn.resolve('see http://xhslink.com/a/AbC123 here', spy);
    assert.strictEqual(out.id, ID_IMG);
    assert.ok(pageUrl.includes('xsec_token=TOK') && pageUrl.includes('xsec_source=app_share'));
  });
  await t('login wall / missing post gives a clear error', async () => {
    const f = fakeFetch([[`/explore/${ID_IMG}`, { html: '<html>login</html>' }]]);
    await assert.rejects(() => rn.resolve(`https://www.xiaohongshu.com/explore/${ID_IMG}`, f), /xsec_token/);
  });

  await t('error codes: expired short link, login wall, rate limit, deleted, private', async () => {
    const id = `https://www.xiaohongshu.com/explore/${ID_IMG}`;
    const code = async (routes, link) => { try { await rn.resolve(link, fakeFetch(routes)); } catch (e) { return e.code; } return 'none'; };
    assert.strictEqual(await code([['xhslink.com/o/old', { location: 'https://www.xiaohongshu.com/' }], ['www.xiaohongshu.com/', {}]], 'http://xhslink.com/o/old'), 'expired');
    assert.strictEqual(await code([['/explore/', { finalUrl: 'https://www.xiaohongshu.com/login?redirect=x' }]], id), 'login_required');
    assert.strictEqual(await code([['/explore/', { status: 461 }]], id), 'rate_limited');
    assert.strictEqual(await code([['/explore/', { finalUrl: 'https://www.xiaohongshu.com/website-login/captcha?x' }]], id), 'rate_limited');
    assert.strictEqual(await code([['/explore/', { finalUrl: 'https://www.xiaohongshu.com/404?source=note' }]], id), 'not_found');
    assert.strictEqual(await code([['/explore/', { html: page({ note: { noteDetailMap: {} } }) + '仅自己可见' }]], id + '?xsec_token=t'), 'private');
    assert.strictEqual(await code([['/explore/', { html: page({ note: { noteDetailMap: {} } }) }]], id + '?xsec_token=t'), 'expired');
    assert.strictEqual(await code([], 'https://google.com/x'), 'invalid_url');
  });

  console.log('Server');
  const fakeResolve = async (text) => {
    if (text.includes('bad')) throw new rn.ResolveError('not_found', 'nope');
    if (text.includes('vid')) return rn.mediaFromNote(rn.findNote(rn.parseState(page(videoState)), ID_VID));
    return rn.mediaFromNote(rn.findNote(rn.parseState(page(imageState)), ID_IMG));
  };
  const fakeSniff = async (u) => (u.includes('sns-img-bd') ? { ok: true, ext: 'png' } : u.includes('origin') ? { ok: false, ext: 'mp4' } : { ok: true, ext: 'mp4' });
  const srv = createServer({ resolve: fakeResolve, sniff: fakeSniff });
  await new Promise((r) => srv.listen(0, r));
  const base = `http://127.0.0.1:${srv.address().port}`;

  await t('serves the page', async () => {
    const r = await fetch(base + '/');
    assert.strictEqual(r.status, 200);
    assert.ok((await r.text()).includes('id="download-all"'));
  });
  await t('/api/resolve returns ready download links', async () => {
    const r = await fetch(base + '/api/resolve?url=' + encodeURIComponent('https://www.xiaohongshu.com/explore/' + ID_IMG));
    const j = await r.json();
    assert.strictEqual(r.status, 200);
    assert.strictEqual(j.items.length, 3);
    assert.ok(j.items[0].download.startsWith('/api/file?u=https%3A%2F%2Fsns-img-bd.xhscdn.com'));
    assert.ok(j.items[0].download.includes('fb='));
    assert.ok(j.items[0].thumb.includes('inline=1'));
  });
  await t('/api/resolve passes friendly errors', async () => {
    const r = await fetch(base + '/api/resolve?url=bad');
    assert.strictEqual(r.status, 422);
    assert.strictEqual((await r.json()).error, 'nope');
  });
  const post = (body, headers = {}) => fetch(base + '/api/download', { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body });
  await t('POST /api/download — image post matches the spec', async () => {
    const r = await post(JSON.stringify({ url: 'https://www.xiaohongshu.com/explore/' + ID_IMG }));
    const j = await r.json();
    assert.strictEqual(r.status, 200);
    assert.strictEqual(j.ok, true);
    assert.strictEqual(j.note_id, ID_IMG);
    assert.strictEqual(j.type, 'image');
    assert.strictEqual(j.media.length, 3);
    assert.deepStrictEqual(j.media.map((m) => m.filename), [`${ID_IMG}_1.png`, `${ID_IMG}_2.png`, `${ID_IMG}_2_live.mp4`]);
    assert.strictEqual(j.media[0].url, 'https://sns-img-bd.xhscdn.com/1040g2sg31abc');
    assert.strictEqual(j.media[2].type, 'video');
    assert.strictEqual(j.media[2].live_photo, true);
    assert.ok(j.media[0].proxy_url.startsWith(base + '/api/file?'));
  });
  await t('POST /api/download — video post, falls back when original is unreachable', async () => {
    const j = await (await post(JSON.stringify({ url: 'vid http://xhslink.com/o/x' }))).json();
    assert.strictEqual(j.type, 'video');
    assert.strictEqual(j.media[0].filename, `${ID_VID}.mp4`);
    assert.strictEqual(j.media[0].url, 'https://sns-video-bd.xhscdn.com/stream/v1080.mp4');
  });
  await t('POST /api/download — failures use ok:false + error code', async () => {
    let r = await post(JSON.stringify({ url: 'bad' }));
    assert.strictEqual(r.status, 404);
    assert.deepStrictEqual(await r.json(), { ok: false, error: 'not_found', message: 'nope' });
    r = await post('not json');
    assert.strictEqual((await r.json()).error, 'invalid_url');
    r = await fetch(base + '/api/download');
    assert.strictEqual(r.status, 405);
  });
  await t('POST /api/download — X-Api-Key enforced only when API_KEY is set', async () => {
    process.env.API_KEY = 's3cret';
    try {
      const body = JSON.stringify({ url: 'https://www.xiaohongshu.com/explore/' + ID_IMG });
      assert.strictEqual((await post(body)).status, 401);
      assert.strictEqual((await post(body, { 'X-Api-Key': 'wrong' })).status, 401);
      assert.strictEqual((await post(body, { 'X-Api-Key': 's3cret' })).status, 200);
    } finally { delete process.env.API_KEY; }
  });
  await t('/api/file refuses anything that is not RedNote media (not an open proxy)', async () => {
    for (const u of ['https://example.com/a.jpg', 'http://169.254.169.254/latest', 'file:///etc/passwd', 'https://xhscdn.com.evil.io/x']) {
      const r = await fetch(base + '/api/file?u=' + encodeURIComponent(u));
      assert.strictEqual(r.status, 400, u);
    }
    const r2 = await fetch(base + '/api/file?u=' + encodeURIComponent('https://sns-img-bd.xhscdn.com/x') + '&fb=' + encodeURIComponent('https://example.com/'));
    assert.strictEqual(r2.status, 400);
    assert.ok(allowedMedia('https://sns-video-bd.xhscdn.com/a'));
  });
  await t('other methods and paths are closed', async () => {
    assert.strictEqual((await fetch(base + '/api/resolve', { method: 'POST' })).status, 405);
    assert.strictEqual((await fetch(base + '/api/file', { method: 'DELETE' })).status, 405);
    assert.strictEqual((await fetch(base + '/admin')).status, 404);
  });

  srv.close();
  console.log(`\n${passed} passed${process.exitCode ? ', some FAILED' : ''}`);
})();
