// Reine Parser-Funktionen: bekommen HTML-Text, geben Daten zurück.
// Keine Abhängigkeiten, damit sie überall laufen (Node und Browser).

const decode = (s = '') =>
  s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'")
   .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ')
   .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n)).trim();

const nextData = (html) => {
  const m = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
  return m ? JSON.parse(m[1]).props.pageProps : null;
};

// ---------- Yorck ----------
export function parseYorckList(html) {
  const p = nextData(html);
  if (!p?.films) throw new Error('Yorck: keine Filmliste gefunden');
  return p.films.map((f) => ({
    slug: f.fields.slug,
    title: f.fields.title,
    sessions: (f.fields.sessions || []).map((s) => ({
      time: s.fields.startTime,
      versions: s.fields.formats || [],
      cinema: (s.fields.cinema?.fields?.name || '').trim(),
    })),
  }));
}

export function parseYorckDetail(html) {
  const f = nextData(html)?.film?.fields;
  if (!f) return null; // Seite unvollständig ausgeliefert -> beim nächsten Lauf nochmal
  const img = f.poster?.fields?.file?.url;
  return {
    originalTitle: f.originalTitle || null, year: f.year || null, tmdb: f.tmdbId || null,
    poster: img ? 'https:' + img + '?w=342&fm=jpg&q=80' : null,
  };
}

// ---------- Indiekino ----------
export function parseIndiekinoCinemaList(html) {
  const slugs = [...html.matchAll(/kinoprogramm\/(?:en\/)?berlin\/kinos\/([a-z0-9_\-]+)/g)].map((m) => m[1]);
  return [...new Set(slugs)];
}

// today: Date-Objekt "heute" (Berlin). Indiekino mischt ' und " in Attributen, daher ['"].
export function parseIndiekinoCinema(html, today = new Date()) {
  const start = html.search(/id=['"]ausgabe_programm['"]/);
  if (start < 0) return { name: null, website: null, shows: [] };
  const body = html.slice(start);
  const name = decode((body.match(/<h2 class=['"]{2}>\s*<a[^>]*>([^<]+)<\/a>/) || [])[1]);
  const website = (body.match(/<\/h2><p>[\s\S]*?<a href=['"](https?:\/\/[^'"]+)['"]/) || [])[1] || null;

  const shows = [];
  const blocks = body.split(/<h3 class=['"]datum['"]>/).slice(1);
  for (const block of blocks) {
    const head = block.slice(0, block.indexOf('</h3>'));
    const date = indiekinoDate(head, today);
    if (!date) continue;
    for (const t of block.split(/<div class=['"]termin/).slice(1)) {
      const time = (t.match(/class=['"]zi[^'"]*['"]>\s*(\d{1,2}:\d{2})/) || [])[1];
      const film = t.match(/class=['"]titel['"]><a href=['"]([^'"]+)['"]>([^<]+)<\/a>/);
      if (!time || !film) continue;
      const res = (t.match(/class=['"]res_box['"][^>]*>([\s\S]*?)<\/span>/) || [])[1] || '';
      const ticket = (res.match(/href=['"](https?:\/\/[^'"]+)['"]/) || [])[1] || website;
      const versions = [...t.matchAll(/class=['"]fassung['"]>([^<]+)</g)].map((m) => decode(m[1]));
      shows.push({
        time: `${date}T${time.padStart(5, '0')}`,
        versions,
        filmPath: film[1],
        title: decode(film[2]),
        ticket,
      });
    }
  }
  return { name, website, shows };
}

function indiekinoDate(head, today) {
  const iso = (d) => d.toISOString().slice(0, 10);
  const base = new Date(Date.UTC(today.getFullYear(), today.getMonth(), today.getDate()));
  if (/TODAY|HEUTE/i.test(head)) return iso(base);
  if (/TOMORROW|MORGEN/i.test(head)) return iso(new Date(base.getTime() + 864e5));
  const m = head.match(/(\d{1,2})\.(\d{1,2})\./);
  if (!m) return null;
  let year = today.getFullYear();
  if (+m[2] < today.getMonth() + 1 - 6) year++; // Jahreswechsel
  return `${year}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
}

export function parseIndiekinoFilm(html) {
  const box = (html.match(/<p class=['"]filmangaben['"]>([\s\S]*?)<\/p>/) || [])[1] || '';
  const originalTitle = decode((box.match(/Original title: <\/span>([^<]+)</) || box.match(/Originaltitel: <\/span>([^<]+)</) || [])[1] || '') || null;
  const year = +((box.match(/\s(\d{4}),\s*\d+\s*min/) || box.match(/\s(\d{4})<br/) || [])[1]) || null;
  const imdb = (box.match(/imdb\.com\/(?:de\/)?title\/(tt\d+)/) || [])[1] || null;
  const img = (html.match(/\/material\/filme\/[^'" )]+_webdetail900\.jpg/) || [])[0];
  return { originalTitle, year, imdb, still: img ? 'https://www.indiekino.de' + img : null };
}

// ---------- Letterboxd ----------
export function parseLetterboxdWatchlist(html) {
  const items = [...html.matchAll(/data-item-name="([^"]+)"[\s\S]*?data-item-slug="([^"]+)"/g)].map((m) => {
    const full = decode(m[1]);
    const ym = full.match(/^(.*)\s\((\d{4})\)$/);
    return { name: ym ? ym[1] : full, year: ym ? +ym[2] : null, slug: m[2] };
  });
  const pages = [...html.matchAll(/\/watchlist\/page\/(\d+)\//g)].map((m) => +m[1]);
  return { items, lastPage: pages.length ? Math.max(...pages) : 1 };
}

// Letterboxd-Filmseite (nach Weiterleitung von /tmdb/ID/ oder /imdb/ID/)
export function parseLetterboxdFilm(html, url = '') {
  const slug = (url.match(/\/film\/([^/]+)\//) || html.match(/og:url" content="https:\/\/letterboxd\.com\/film\/([^/]+)\//) || [])[1] || null;
  let poster = (html.match(/"image":"(https:\/\/a\.ltrbxd\.com\/resized\/[^"]+)"/) || [])[1] || null;
  if (poster) poster = poster.replace('-0-600-0-900-', '-0-230-0-345-');
  return { slug, poster };
}

// ---------- Abgleich ----------
export function norm(s = '') {
  return s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/&/g, 'and')
    .replace(/^(the|a|an|der|die|das|le|la|les|el|il)\s+/, '')
    .replace(/[^a-z0-9Ѐ-ӿ぀-鿿]/g, '');
}

// ---------- berlin.de/kino (für die großen Ketten: CineStar, UCI, CinemaxX, Cineplex, Zoo Palast …) ----------
const versionOf = (s = '') => {
  const m = s.match(/\((OmU|OmeU|OmdU|OmenglU|OV|OF|OmE)\)/i);
  return m ? [m[1]] : [];
};
// "Wie verhext 3D (OmU)" -> "Wie verhext"
export const cleanBerlinTitle = (t) => decode(t)
  .replace(/\s*\((OmU|OmeU|OmdU|OmenglU|OV|OF|OmE)\)/gi, '')
  .replace(/\s+(2D|3D|IMAX|ATMOS|4DX|D-BOX)\b/gi, '')
  .replace(/\s*[-–]\s*(Preview|Vorpremiere|Sneak)$/i, '')
  .trim();

// Kinoseite /kino/_bin/kinodetail.php/<id>: alle Filme mit Tagen und Zeiten
export function parseBerlinCinema(html) {
  const shows = [];
  const parts = html.split(/<span class="js-accordion__trigger">/).slice(1);
  for (const part of parts) {
    const rawTitle = part.slice(0, part.indexOf('</span>'));
    const id = (part.match(/filmdetail\.php\/(\d+)/) || [])[1];
    if (!id) continue;
    const end = part.indexOf('</table>');
    const table = end > 0 ? part.slice(0, end) : part;
    for (const row of table.matchAll(/<td>\s*\w{2}, (\d{2})\.(\d{2})\.(\d{2})\s*<\/td>\s*<td>([^<]*)<\/td>/g)) {
      const day = `20${row[3]}-${row[2]}-${row[1]}`;
      for (const t of row[4].split(',')) {
        const hm = t.match(/(\d{1,2}):(\d{2})/);
        if (!hm) continue;
        shows.push({
          id, title: cleanBerlinTitle(rawTitle),
          time: `${day}T${hm[1].padStart(2, '0')}:${hm[2]}`,
          versions: [...new Set([...versionOf(rawTitle), ...versionOf(t)])],
        });
      }
    }
  }
  return shows;
}

// Filmseite /kino/_bin/filmdetail.php/<id>: Jahr und Bild
export function parseBerlinFilm(html) {
  const year = (html.match(/Jahr:\s*<\/[^>]+>\s*<[^>]+>\s*(\d{4})/) || html.match(/Jahr:[\s\S]{0,200}?(\d{4})/) || [])[1];
  const img = (html.match(/src="(\/kino\/_img\/filmbilder\/[^"]+)"/) || [])[1];
  return { year: year ? +year : null, still: img ? 'https://www.berlin.de' + img : null };
}
