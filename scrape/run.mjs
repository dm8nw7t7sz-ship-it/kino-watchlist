// Sammelt jede Nacht das Berliner Kinoprogramm und die Watchlists aus usernames.txt.
// Aufruf: node scrape/run.mjs            (alles)
//         node scrape/run.mjs --only=yorck|indiekino|letterboxd
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  parseYorckList, parseYorckDetail, parseIndiekinoCinemaList, parseIndiekinoCinema,
  parseIndiekinoFilm, parseLetterboxdWatchlist, parseLetterboxdFilm, norm,
} from './parse.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const DATA = path.join(ROOT, 'docs', 'data');
const only = (process.argv.find((a) => a.startsWith('--only=')) || '').slice(7);
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Safari/537.36';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function get(url, tries = 3, withUrl = false) {
  for (let i = 1; i <= tries; i++) {
    try {
      const r = await fetch(url, { headers: { 'User-Agent': UA, 'Accept-Language': 'de,en;q=0.8' } });
      if (r.ok) return withUrl ? { text: await r.text(), url: r.url } : await r.text();
      if (r.status === 404) throw Object.assign(new Error(`404 ${url}`), { status: 404 });
      if (i === tries) throw Object.assign(new Error(`${r.status} ${url}`), { status: r.status });
    } catch (e) {
      if (e.status === 404 || i === tries) throw e;
    }
    await sleep(1500 * i);
  }
}

async function readJson(file, fallback) {
  try { return JSON.parse(await fs.readFile(file, 'utf8')); } catch { return fallback; }
}

// ---------- Yorck ----------
async function yorck(cache) {
  const films = parseYorckList(await get('https://www.yorck.de/de/filme'));
  const out = [];
  for (const f of films) {
    const key = 'yorck2:' + f.slug;
    if (!cache[key] || !Object.keys(cache[key]).length) {
      for (let i = 0; i < 2 && !cache[key]?.year; i++) {
        try { cache[key] = parseYorckDetail(await get('https://www.yorck.de/de/filme/' + f.slug)) || {}; }
        catch (e) { console.warn('Yorck-Detail fehlgeschlagen:', f.slug, e.message); cache[key] = {}; }
        await sleep(600);
      }
      if (!Object.keys(cache[key]).length) console.warn('Yorck-Detail leer:', f.slug);
    }
    const d = cache[key] || {};
    out.push({
      title: f.title, originalTitle: d.originalTitle, year: d.year, tmdb: d.tmdb, poster: d.poster,
      link: 'https://www.yorck.de/de/filme/' + f.slug,
      shows: f.sessions.map((s) => ({
        cinema: s.cinema, time: s.time.slice(0, 16), versions: s.versions,
        ticket: 'https://www.yorck.de/de/filme/' + f.slug,
      })),
    });
  }
  console.log(`Yorck: ${out.length} Filme`);
  return out;
}

// ---------- Indiekino (kleine Kinos; Yorck-Häuser werden übersprungen) ----------
async function indiekino(cache) {
  const base = 'https://www.indiekino.de';
  const slugs = parseIndiekinoCinemaList(await get(base + '/kinoprogramm/en/berlin/kinos/xenon'));
  const byFilm = new Map();
  let cinemas = 0;
  for (const slug of slugs) {
    let c;
    try { c = parseIndiekinoCinema(await get(`${base}/kinoprogramm/en/berlin/kinos/${slug}`)); }
    catch (e) { console.warn('Indiekino-Kino fehlgeschlagen:', slug, e.message); continue; }
    await sleep(300);
    if (!c.shows.length || /yorck\.de/.test(c.website || '')) continue;
    cinemas++;
    for (const s of c.shows) {
      if (!byFilm.has(s.filmPath)) byFilm.set(s.filmPath, { title: s.title, shows: [] });
      byFilm.get(s.filmPath).shows.push({ cinema: c.name, time: s.time, versions: s.versions, ticket: s.ticket });
    }
  }
  const out = [];
  for (const [filmPath, f] of byFilm) {
    const key = 'indiekino2:' + filmPath;
    if (!cache[key]) {
      try { cache[key] = parseIndiekinoFilm(await get(base + filmPath)); }
      catch (e) { cache[key] = {}; }
      await sleep(250);
    }
    const d = cache[key];
    out.push({ title: f.title, originalTitle: d.originalTitle, year: d.year, imdb: d.imdb, still: d.still, link: base + filmPath, shows: f.shows });
  }
  console.log(`Indiekino: ${cinemas} Kinos, ${out.length} Filme`);
  return out;
}

// Gleiche Filme aus verschiedenen Quellen zusammenführen
function merge(lists) {
  const map = new Map();
  for (const f of lists.flat()) {
    const k = norm(f.originalTitle || f.title) + '|' + (f.year || '');
    const prev = map.get(k);
    if (!prev) { map.set(k, { ...f }); continue; }
    prev.shows.push(...f.shows);
    for (const p of ['originalTitle', 'year', 'tmdb', 'imdb', 'link', 'poster', 'still']) prev[p] ??= f[p];
  }
  const films = [...map.values()];
  for (const f of films) f.shows.sort((a, b) => a.time.localeCompare(b.time));
  return films.sort((a, b) => a.title.localeCompare(b.title, 'de'));
}

// Letterboxd-Seite zu jedem Film finden (über TMDB- oder IMDb-Nummer): liefert Slug + Cover
async function letterboxdLinks(films, cache) {
  let found = 0;
  for (const f of films) {
    const id = f.tmdb ? 'tmdb/' + f.tmdb : f.imdb ? 'imdb/' + f.imdb : null;
    if (!id) continue;
    const key = 'lb:' + id;
    if (!cache[key]) {
      try {
        const r = await get(`https://letterboxd.com/${id}/`, 2, true);
        cache[key] = parseLetterboxdFilm(r.text, r.url);
      } catch (e) { if (e.status === 404) cache[key] = { slug: null }; }
      await sleep(900);
    }
    if (!cache[key]) continue;
    if (cache[key].slug) { f.lb = cache[key].slug; found++; }
    if (cache[key].poster) f.lbPoster = cache[key].poster;
  }
  console.log(`Letterboxd-Seiten gefunden: ${found} von ${films.length}`);
}

// ---------- Letterboxd-Watchlists ----------
async function watchlists() {
  const names = (await fs.readFile(path.join(ROOT, 'usernames.txt'), 'utf8').catch(() => ''))
    .split('\n').map((l) => l.replace(/#.*/, '').trim().toLowerCase()).filter(Boolean);
  await fs.mkdir(path.join(DATA, 'watchlists'), { recursive: true });
  for (const user of names) {
    const file = path.join(DATA, 'watchlists', user + '.json');
    try {
      const items = [];
      let page = 1, last = 1;
      do {
        const p = parseLetterboxdWatchlist(await get(`https://letterboxd.com/${user}/watchlist/page/${page}/`));
        items.push(...p.items);
        last = p.lastPage;
        await sleep(1200);
      } while (++page <= last && page <= 60);
      await fs.writeFile(file, JSON.stringify({ user, updated: new Date().toISOString(), items }));
      console.log(`Watchlist ${user}: ${items.length} Filme`);
    } catch (e) {
      console.warn(`Watchlist ${user} fehlgeschlagen: ${e.message}`);
      const old = await readJson(file, null);
      if (old) { old.error = e.message; await fs.writeFile(file, JSON.stringify(old)); }
      else await fs.writeFile(file, JSON.stringify({ user, updated: null, items: [], error: e.message }));
    }
  }
}

// ---------- Ablauf ----------
await fs.mkdir(DATA, { recursive: true });
const cacheFile = path.join(DATA, 'filmcache.json');
const cache = await readJson(cacheFile, {});
const old = await readJson(path.join(DATA, 'programm.json'), { films: [], sources: {} });

if (!only || only === 'yorck' || only === 'indiekino') {
  const sources = {};
  const lists = [];
  for (const [name, fn] of [['yorck', yorck], ['indiekino', indiekino]]) {
    if (only && only !== name) continue;
    try { lists.push(await fn(cache)); sources[name] = 'ok'; }
    catch (e) {
      console.error(`${name} fehlgeschlagen:`, e.message);
      sources[name] = 'fehler: ' + e.message;
      // alte Daten dieser Quelle behalten wäre schöner; fürs Erste: Fehler sichtbar machen
    }
  }
  if (lists.flat().length) {
    const films = merge(lists);
    await letterboxdLinks(films, cache);
    await fs.writeFile(path.join(DATA, 'programm.json'),
      JSON.stringify({ updated: new Date().toISOString(), sources, films }));
    console.log(`programm.json: ${films.length} Filme, ${films.reduce((n, f) => n + f.shows.length, 0)} Vorstellungen`);
  } else {
    console.error('Keine Programmdaten bekommen, alte programm.json bleibt.', old.updated);
    process.exitCode = 1;
  }
  await fs.writeFile(cacheFile, JSON.stringify(cache));
}
if (!only || only === 'letterboxd') await watchlists();
