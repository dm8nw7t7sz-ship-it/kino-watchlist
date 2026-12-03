// Cloudflare Worker: holt eine öffentliche Letterboxd-Watchlist und gibt sie als JSON zurück.
// Aufruf: https://<worker>.workers.dev/watchlist?u=<letterboxd-name>
// Ergebnisse werden 3 Stunden zwischengespeichert, damit Letterboxd nicht unnötig oft gefragt wird.

const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Safari/537.36';
const MAX_PAGES = 40; // 28 Filme pro Seite -> bis ~1100 Filme
const CACHE_SECONDS = 3 * 3600;

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
};

const json = (data, status = 200, extra = {}) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', ...cors, ...extra } });

const decode = (s = '') => s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'")
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n)).trim();

function parsePage(html) {
  const items = [...html.matchAll(/data-item-name="([^"]+)"[\s\S]*?data-item-slug="([^"]+)"/g)].map((m) => {
    const full = decode(m[1]);
    const ym = full.match(/^(.*)\s\((\d{4})\)$/);
    return { name: ym ? ym[1] : full, year: ym ? +ym[2] : null, slug: m[2] };
  });
  const pages = [...html.matchAll(/\/watchlist\/page\/(\d+)\//g)].map((m) => +m[1]);
  return { items, lastPage: pages.length ? Math.max(...pages) : 1 };
}

async function getPage(user, page) {
  const r = await fetch(`https://letterboxd.com/${user}/watchlist/page/${page}/`, {
    headers: { 'User-Agent': UA, 'Accept-Language': 'en,de;q=0.8' },
  });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error('letterboxd ' + r.status);
  return parsePage(await r.text());
}

export default {
  async fetch(request, env, ctx) {
    if (request.method === 'OPTIONS') return new Response(null, { headers: cors });
    const url = new URL(request.url);
    if (url.pathname !== '/watchlist') return json({ ok: true, hint: '/watchlist?u=name' });

    const user = (url.searchParams.get('u') || '').trim().toLowerCase();
    if (!/^[a-z0-9_]{1,40}$/.test(user)) return json({ error: 'ungültiger Name' }, 400);

    const cache = caches.default;
    const cacheKey = new Request(`https://cache.local/watchlist/${user}`);
    const hit = await cache.match(cacheKey);
    if (hit) return new Response(hit.body, { headers: { ...Object.fromEntries(hit.headers), ...cors, 'X-Cache': 'hit' } });

    try {
      const first = await getPage(user, 1);
      if (!first) return json({ error: 'nicht gefunden' }, 404);
      const items = [...first.items];
      const last = Math.min(first.lastPage, MAX_PAGES);
      for (let p = 2; p <= last; p += 4) {
        const batch = await Promise.all([p, p + 1, p + 2, p + 3].filter((n) => n <= last).map((n) => getPage(user, n)));
        for (const b of batch) if (b) items.push(...b.items);
      }
      const res = json({ user, updated: new Date().toISOString(), items }, 200, { 'Cache-Control': `public, max-age=${CACHE_SECONDS}` });
      ctx.waitUntil(cache.put(cacheKey, res.clone()));
      return res;
    } catch (e) {
      return json({ error: String(e.message || e) }, 502);
    }
  },
};
