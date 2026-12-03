// Watchlist im Kino – läuft komplett im Browser.
const $ = (s) => document.querySelector(s);
const store = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch {} },
};

// gleiche Normalisierung wie scrape/parse.mjs
function norm(s = '') {
  return s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/&/g, 'and')
    .replace(/^(the|a|an|der|die|das|le|la|les|el|il)\s+/, '')
    .replace(/[^a-z0-9Ѐ-ӿ぀-鿿]/g, '');
}

let programm = null;
let watchlist = null; // [{name, year}]

async function loadProgramm() {
  if (programm) return programm;
  const r = await fetch('data/programm.json', { cache: 'no-cache' });
  programm = await r.json();
  const d = new Date(programm.updated);
  $('#updated').textContent = 'Programm-Stand: ' + d.toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' });
  return programm;
}

function status(msg, err = false) {
  const el = $('#status');
  el.hidden = !msg;
  el.textContent = msg || '';
  el.classList.toggle('err', err);
}

// ---------- Watchlist laden ----------
async function loadUser(user) {
  user = user.trim().toLowerCase().replace(/^.*letterboxd\.com\//, '').replace(/\/.*$/, '');
  if (!user) return;
  $('#user').value = user;
  store.set('user', user);
  status('Lade Watchlist von ' + user + ' …');
  const r = await fetch(`data/watchlists/${encodeURIComponent(user)}.json`, { cache: 'no-cache' });
  if (!r.ok) {
    status(`Für „${user}“ ist noch keine Watchlist hinterlegt. Der Name muss einmal in die Datei usernames.txt eingetragen werden (frag Konrad), danach ist sie am nächsten Morgen da. Bis dahin geht der Datei-Upload unten.`, true);
    return;
  }
  const w = await r.json();
  if (!w.items.length && w.error) {
    status(`Die Watchlist von „${user}“ konnte nicht gelesen werden (${w.error}). Ist sie öffentlich?`, true);
    return;
  }
  watchlist = w.items;
  const when = w.updated ? new Date(w.updated).toLocaleDateString('de-DE') : '';
  status(`${w.items.length} Filme auf der Watchlist von ${user}${when ? ' (Stand ' + when + ')' : ''}.`);
  render();
}

function parseCsv(text) {
  const rows = [];
  let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const head = rows.shift().map((h) => h.trim().toLowerCase());
  const iName = head.indexOf('name'), iYear = head.indexOf('year');
  return rows.filter((r) => r[iName]).map((r) => ({ name: r[iName], year: +r[iYear] || null }));
}

async function loadFile(file) {
  status('Lese Datei …');
  let text;
  if (file.name.toLowerCase().endsWith('.zip')) {
    const zip = await JSZip.loadAsync(file);
    const entry = Object.values(zip.files).find((f) => /(^|\/)watchlist\.csv$/i.test(f.name));
    if (!entry) return status('In der ZIP-Datei wurde keine watchlist.csv gefunden.', true);
    text = await entry.async('string');
  } else text = await file.text();
  try {
    watchlist = parseCsv(text);
    store.set('csvWatchlist', JSON.stringify(watchlist));
    store.set('user', '');
    status(`${watchlist.length} Filme aus der Datei geladen.`);
    render();
  } catch (e) {
    status('Die Datei konnte nicht gelesen werden.', true);
  }
}

// ---------- Abgleich ----------
function matches(item, film) {
  const n = norm(item.name);
  if (!n) return false;
  const titleHit = n === norm(film.title) || (film.originalTitle && n === norm(film.originalTitle));
  if (!titleHit) return false;
  return !item.year || !film.year || Math.abs(item.year - film.year) <= 1;
}

async function render() {
  if (!watchlist) return;
  const p = await loadProgramm();
  const ovOnly = $('#ovOnly').checked;
  const days = +$('#when').value;
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const until = new Date(startOfToday.getTime() + days * 864e5);
  const nowLocal = toLocalIso(new Date(now.getTime() - 15 * 60e3));

  const hits = [];
  for (const film of p.films) {
    const item = watchlist.find((w) => matches(w, film));
    if (!item) continue;
    const shows = film.shows.filter((s) =>
      s.time >= nowLocal && new Date(s.time) < until &&
      (!ovOnly || s.versions.some((v) => /^(OV|OmU|OmeU|OmdU|OmenglU)$/i.test(v))));
    if (shows.length) hits.push({ film, item, shows });
  }
  // seltene Vorstellungen (Klassiker, Einzeltermine) zuerst, große Neustarts ans Ende
  hits.sort((a, b) => a.shows.length - b.shows.length || a.shows[0].time.localeCompare(b.shows[0].time));

  $('#filters').hidden = false;
  const res = $('#results');
  if (!hits.length) {
    res.innerHTML = `<p class="empty">Gerade läuft nichts von deiner Watchlist${ovOnly ? ' in OV/OmU' : ''}. 🎬</p>`;
    return;
  }
  res.innerHTML = `<p class="status">${hits.length} Filme von deiner Watchlist laufen:</p>` + hits.map(renderFilm).join('');
}

function toLocalIso(d) {
  const z = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}T${z(d.getHours())}:${z(d.getMinutes())}`;
}

const esc = (s = '') => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function renderShows(shows) {
  const byDay = {};
  for (const s of shows) (byDay[s.time.slice(0, 10)] ||= []).push(s);
  return Object.entries(byDay).map(([day, list]) => `
      <div class="day"><div class="day-name">${dayName(day)}</div>
      ${list.map((s) => `<div class="show">
          <span class="time">${s.time.slice(11, 16)}</span>
          <span class="cinema">${esc(s.cinema)}</span>
          ${s.versions.map((v) => `<span class="tag ${/^o/i.test(v) ? 'ov' : ''}">${esc(v)}</span>`).join('')}
          ${s.ticket ? `<a href="${esc(s.ticket)}" target="_blank" rel="noopener">Tickets</a>` : ''}
        </div>`).join('')}
      </div>`).join('');
}

const PREVIEW = 4;
function renderFilm({ film, shows }) {
  const orig = film.originalTitle && norm(film.originalTitle) !== norm(film.title) ? ` · ${esc(film.originalTitle)}` : '';
  const cinemas = new Set(shows.map((s) => s.cinema)).size;
  const rest = shows.slice(PREVIEW);
  return `<article class="film">
    <h2>${esc(film.title)}</h2>
    <div class="meta">${film.year || ''}${orig} · ${shows.length} Vorstellung${shows.length > 1 ? 'en' : ''} in ${cinemas} Kino${cinemas > 1 ? 's' : ''}</div>
    ${renderShows(shows.slice(0, PREVIEW))}
    ${rest.length ? `<details class="more"><summary>${rest.length} weitere Vorstellungen</summary>${renderShows(rest)}</details>` : ''}
  </article>`;
}

function dayName(iso) {
  const d = new Date(iso + 'T12:00');
  const today = new Date(); today.setHours(12, 0, 0, 0);
  const diff = Math.round((d - today) / 864e5);
  if (diff === 0) return 'Heute';
  if (diff === 1) return 'Morgen';
  return d.toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'numeric' });
}

// ---------- Start ----------
$('#userForm').addEventListener('submit', (e) => { e.preventDefault(); loadUser($('#user').value); });
$('#file').addEventListener('change', (e) => e.target.files[0] && loadFile(e.target.files[0]));
$('#ovOnly').addEventListener('change', () => { store.set('ovOnly', $('#ovOnly').checked ? '1' : ''); render(); });
$('#when').addEventListener('change', () => { store.set('when', $('#when').value); render(); });

$('#ovOnly').checked = store.get('ovOnly') === '1';
if (store.get('when')) $('#when').value = store.get('when');
loadProgramm().catch(() => status('Programm konnte nicht geladen werden.', true));

const params = new URLSearchParams(location.search);
const startUser = params.get('u') || store.get('user');
if (startUser) loadUser(startUser);
else if (store.get('csvWatchlist')) {
  try { watchlist = JSON.parse(store.get('csvWatchlist')); status(`${watchlist.length} Filme aus deiner hochgeladenen Datei.`); render(); } catch {}
}

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
