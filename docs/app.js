// Watchlist im Kino – läuft komplett im Browser.
// Mini-Server (Cloudflare Worker), der Watchlists live von Letterboxd holt. Leer = nur vorbereitete Dateien.
const API = 'https://kino-watchlist.n466zkvv72.workers.dev';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const store = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch {} },
};
const esc = (s = '') => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// gleiche Normalisierung wie scrape/parse.mjs
function norm(s = '') {
  return s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/&/g, 'and')
    .replace(/^(the|a|an|der|die|das|le|la|les|el|il)\s+/, '')
    .replace(/[^a-z0-9Ѐ-ӿ぀-鿿]/g, '');
}

const OV = /^(OV|OmU|OmeU|OmdU|OmenglU|OF|OmE)$/i;
const DAYS = 35; // gut 1 Monat in der Tagesleiste

const state = {
  programm: null,
  user: store.get('user') || '',
  watch: null,          // { slugs:Set, titles:[{n,y}], count }
  day: 0,               // 0 = heute
  mode: store.get('mode') || 'film',
  scope: store.get('scope') || 'watch',
  ovOnly: store.get('ovOnly') === '1',
  view: 'calendar',
};

// ---------- Hilfen für Zeit ----------
const pad = (n) => String(n).padStart(2, '0');
const isoDay = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const nowIso = () => { const d = new Date(); return `${isoDay(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const dayDate = (offset) => { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() + offset); return d; };
const dayLabel = (offset) => offset === 0 ? 'Heute' : offset === 1 ? 'Morgen'
  : dayDate(offset).toLocaleDateString('de-DE', { weekday: 'long' });
const longDate = (d) => d.toLocaleDateString('de-DE', { day: 'numeric', month: 'long' });

// ---------- Daten ----------
async function loadProgramm() {
  const r = await fetch('data/programm.json', { cache: 'no-cache' });
  state.programm = await r.json();
  for (const f of state.programm.films) {
    f.key = f.lb || norm(f.title) + (f.year || '');
    f.img = f.lbPoster || f.poster || f.still || null;
  }
}

async function fetchWatchlist(user) {
  // 1. live über den Mini-Server, 2. vorbereitete Datei aus dem nächtlichen Lauf
  if (API) {
    try {
      const r = await fetch(`${API}/watchlist?u=${encodeURIComponent(user)}`);
      if (r.ok) return await r.json();
      if (r.status === 404) throw new Error('notfound');
    } catch (e) { if (e.message === 'notfound') throw e; }
  }
  const r = await fetch(`data/watchlists/${encodeURIComponent(user)}.json`, { cache: 'no-cache' });
  if (!r.ok) throw new Error(API ? 'offline' : 'unknown');
  const w = await r.json();
  if (!w.items.length && w.error) throw new Error('notfound');
  return w;
}

function setWatch(w) {
  state.watch = {
    slugs: new Set(w.items.map((i) => i.slug).filter(Boolean)),
    titles: w.items.map((i) => ({ n: norm(i.name), y: i.year })),
    count: w.items.length,
    updated: w.updated,
  };
}

function onWatchlist(f) {
  const w = state.watch;
  if (!w) return false;
  if (f.lb) return w.slugs.has(f.lb);
  const t = norm(f.title), o = f.originalTitle ? norm(f.originalTitle) : null;
  return w.titles.some((i) => (i.n === t || i.n === o) && (!i.y || !f.year || Math.abs(i.y - f.year) <= 1));
}

const cleanUser = (u) => u.trim().toLowerCase().replace(/^.*letterboxd\.com\//, '').replace(/^@/, '').replace(/\/.*$/, '');

async function login(user, msgEl, btn) {
  user = cleanUser(user);
  if (!user) return false;
  msgEl.className = 'form-msg';
  msgEl.textContent = 'Lade deine Watchlist …';
  if (btn) btn.disabled = true;
  try {
    const w = await fetchWatchlist(user);
    setWatch(w);
    state.user = user;
    store.set('user', user);
    store.set('watch:' + user, JSON.stringify(w));
    msgEl.textContent = '';
    return true;
  } catch (e) {
    msgEl.className = 'form-msg err';
    msgEl.textContent = e.message === 'notfound'
      ? `Unter „${user}“ gibt es keine öffentliche Watchlist. Stimmt der Name?`
      : e.message === 'unknown'
        ? `„${user}“ ist noch nicht freigeschaltet. Bitte Konrad, den Namen einzutragen.`
        : 'Gerade keine Verbindung zu Letterboxd. Versuch es gleich nochmal.';
    return false;
  } finally { if (btn) btn.disabled = false; }
}

// ---------- Filtern ----------
function filmsFor(dayOffset) {
  const day = isoDay(dayDate(dayOffset));
  const from = dayOffset === 0 ? nowIso() : '';
  const out = [];
  for (const f of state.programm.films) {
    if (state.scope === 'watch' && !f.onList) continue;
    const shows = f.shows.filter((s) => s.time.startsWith(day) && s.time >= from && (!state.ovOnly || s.versions.some((v) => OV.test(v))));
    if (shows.length) out.push({ f, shows });
  }
  return out;
}

function markWatchlist() {
  for (const f of state.programm.films) f.onList = onWatchlist(f);
}

// ---------- Darstellung ----------
function posterHtml(f, cls = '', showBadge = true) {
  const badge = showBadge && f.onList && state.scope === 'all' ? '<span class="wl" title="Auf deiner Watchlist">★</span>' : '';
  return `<div class="poster ${cls}">${f.img
    ? `<img src="${esc(f.img)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">`
    : ''}<div class="ph">${esc(f.title)}</div>${badge}</div>`;
}

// Farbmarken: eine Farbe pro Kette, alle Indie-Kinos zusammen
const CHAINS = {
  yorck: 'Yorck', indie: 'Indie-Kinos', cinestar: 'CineStar', uci: 'UCI',
  cinemaxx: 'CinemaxX', cineplex: 'Cineplex', other: 'Weitere',
};
const chainOf = (s) => CHAINS[s.chain] ? s.chain : 'indie';
const dot = (s) => `<i class="cd c-${chainOf(s)}" title="${CHAINS[chainOf(s)]}"></i>`;

function isOv(s) { return s.versions.some((v) => OV.test(v)); }
function versionTags(s) { return s.versions.map((v) => `<span class="tag ${OV.test(v) ? 'ov' : ''}">${esc(v)}</span>`).join(''); }

function renderDays() {
  const el = $('#days');
  let html = '';
  for (let i = 0; i < DAYS; i++) {
    const d = dayDate(i);
    const has = state.watch && filmsForWatchDot(i);
    html += `<button class="day ${i === state.day ? 'on' : ''} ${has ? 'has' : ''}" data-day="${i}">
      <div class="dn">${i === 0 ? 'Heute' : d.getDate() === 1 ? d.toLocaleDateString('de-DE', { month: 'short' }).replace('.', '') : d.toLocaleDateString('de-DE', { weekday: 'short' }).replace('.', '')}</div>
      <div class="dd">${d.getDate()}</div><div class="dot"></div></button>`;
  }
  el.innerHTML = html;
}

function filmsForWatchDot(i) {
  const day = isoDay(dayDate(i));
  const from = i === 0 ? nowIso() : '';
  return state.programm.films.some((f) => f.onList && f.shows.some((s) => s.time.startsWith(day) && s.time >= from));
}

function renderCalendar() {
  $('#dayTitle').textContent = dayLabel(state.day);
  $('#daySub').textContent = longDate(dayDate(state.day));
  $$('.seg button').forEach((b) => b.classList.toggle('on', b.dataset.mode === state.mode));
  $$('.scope [data-scope]').forEach((b) => b.classList.toggle('on', b.dataset.scope === state.scope));
  $('#ovChip').classList.toggle('on', state.ovOnly);
  $('.scope [data-scope="watch"]').hidden = !state.watch;
  renderDays();

  const list = filmsFor(state.day);
  const el = $('#calendarList');
  if (!list.length) {
    el.innerHTML = `<div class="empty"><b>${state.scope === 'watch' ? 'Nichts von deiner Watchlist' : 'Keine Vorstellungen'}</b>
      ${state.scope === 'watch' ? 'An diesem Tag läuft keiner deiner Filme. Schau dir einen anderen Tag an oder „Alles in Berlin“.' : 'Für diesen Tag gibt es (noch) kein Programm.'}</div>`;
    return;
  }
  el.innerHTML = nextUpHtml() + (state.mode === 'film' ? renderByFilm(list) : renderByTime(list));
}

// Große Karte oben: dein nächster Watchlist-Film mit Countdown
function nextUp() {
  if (!state.watch) return null;
  const from = nowIso();
  let best = null;
  for (const f of state.programm.films) {
    if (!f.onList) continue;
    const s = f.shows.find((x) => x.time >= from && (!state.ovOnly || isOv(x)));
    if (s && (!best || s.time < best.s.time)) best = { f, s };
  }
  return best;
}

function countdown(time) {
  const min = Math.round((new Date(time) - Date.now()) / 60e3);
  if (min < 1) return 'jetzt';
  if (min < 60) return `in ${min} Min.`;
  const h = Math.floor(min / 60), m = min % 60;
  if (h < 24) return `in ${h} Std.${m ? ` ${m} Min.` : ''}`;
  const d = Math.round((new Date(time.slice(0, 10) + 'T12:00') - new Date(isoDay(new Date()) + 'T12:00')) / 864e5);
  return d === 1 ? 'morgen' : `in ${d} Tagen`;
}

function nextUpHtml() {
  if (state.day !== 0) return '';
  const n = nextUp();
  if (!n) return '';
  const { f, s } = n;
  const d = Math.round((new Date(s.time.slice(0, 10) + 'T12:00') - new Date(isoDay(new Date()) + 'T12:00')) / 864e5);
  const label = d === 0 ? (s.time.slice(11) >= '17:00' ? 'Heute Abend' : 'Heute') : d === 1 ? 'Morgen'
    : new Date(s.time).toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long' });
  return `<div class="next-up" data-film="${esc(f.key)}" role="button" tabindex="0">
    <div class="nu-bg" style="background-image:url('${esc(f.still || f.img || '')}')"></div>
    ${posterHtml(f, '', false)}
    <div class="nu-info">
      <div class="nu-eyebrow">Dein nächster Film · ${esc(label)}</div>
      <div class="nu-title">${esc(f.title)}</div>
      <div class="nu-when"><b>${s.time.slice(11, 16)}</b> ${dot(s)}${esc(short(s.cinema))}${versionTags(s)}</div>
      <div class="nu-count" data-time="${s.time}">${countdown(s.time)}</div>
      ${s.ticket ? `<a class="ticket" href="${esc(s.ticket)}" target="_blank" rel="noopener">🎟 Tickets</a>` : ''}
    </div></div>`;
}
setInterval(() => $$('.nu-count').forEach((el) => (el.textContent = countdown(el.dataset.time))), 30e3);

// Tag wechseln: Liste gleitet seitlich, Tagesleiste scrollt mit
function setDay(n) {
  n = Math.max(0, Math.min(DAYS - 1, n));
  if (n === state.day) return;
  const dir = n > state.day ? 'from-right' : 'from-left';
  state.day = n;
  renderCalendar();
  const el = $('#calendarList');
  el.classList.remove('from-right', 'from-left');
  void el.offsetWidth;
  el.classList.add(dir);
  $('#days .day.on')?.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });
}

function renderByFilm(list) {
  list.sort((a, b) => (b.f.onList - a.f.onList) || a.shows[0].time.localeCompare(b.shows[0].time));
  return `<div class="section-head">${list.length} Film${list.length > 1 ? 'e' : ''}<span class="count">${list.reduce((n, x) => n + x.shows.length, 0)} Vorstellungen</span></div>` +
    list.map(({ f, shows }) => {
      const max = 6;
      const chips = shows.slice(0, max).map((s) => `<span class="time-chip ${isOv(s) ? 'ov' : ''}"><b>${s.time.slice(11, 16)}</b><span class="cc">${dot(s)}${esc(short(s.cinema))}</span></span>`).join('');
      const more = shows.length > max ? `<span class="time-chip more">+${shows.length - max}</span>` : '';
      return `<button class="film-card" data-film="${esc(f.key)}">
        ${posterHtml(f)}
        <div class="info"><h3>${esc(f.title)}</h3>
          <div class="meta">${[f.year, f.originalTitle && norm(f.originalTitle) !== norm(f.title) ? esc(f.originalTitle) : ''].filter(Boolean).join(' · ')}</div>
          <div class="times">${chips}${more}</div></div></button>`;
    }).join('');
}

const short = (c = '') => c.replace(/ Kino-Bar-Bistro| Filmtheater$|-Filmtheater| Kino$| im Silent Green Kulturquartier/i, '').trim();

function renderByTime(list) {
  const shows = list.flatMap(({ f, shows }) => shows.map((s) => ({ f, s }))).sort((a, b) => a.s.time.localeCompare(b.s.time));
  const groups = [
    ['soon', 'Gleich geht’s los', null, null],
    ['morning', 'Vormittag', '00:00', '11:59'],
    ['afternoon', 'Nachmittag', '12:00', '17:59'],
    ['evening', 'Abend', '18:00', '21:59'],
    ['night', 'Spät', '22:00', '23:59'],
  ];
  const soonLimit = (() => { const d = new Date(Date.now() + 90 * 60e3); return `${isoDay(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`; })();
  const isSoon = (x) => state.day === 0 && x.s.time <= soonLimit;
  let html = '';
  for (const [id, label, from, to] of groups) {
    const items = id === 'soon' ? shows.filter(isSoon)
      : shows.filter((x) => !isSoon(x) && x.s.time.slice(11, 16) >= from && x.s.time.slice(11, 16) <= to);
    if (!items.length) continue;
    html += `<div class="section-head ${id === 'soon' ? 'soon' : ''}">${label}${from ? `<span class="range">${from} – ${to}</span>` : ''}<span class="count">${items.length}</span></div>`;
    html += items.map(({ f, s }) => `<div class="show-card ${id === 'soon' ? 'soon' : ''}">
        <button data-film="${esc(f.key)}" aria-label="${esc(f.title)}">${posterHtml(f)}</button>
        <div><div class="t">${s.time.slice(11, 16)}</div>
          <div class="ft">${esc(f.title)}${versionTags(s)}</div>
          <div class="cn">${dot(s)}${esc(s.cinema)}</div>
          ${s.ticket ? `<a class="ticket" href="${esc(s.ticket)}" target="_blank" rel="noopener">🎟 Tickets</a>` : ''}</div>
        <button class="open" data-film="${esc(f.key)}" aria-label="Details">›</button></div>`).join('');
  }
  return html;
}

function renderFilms() {
  const today = isoDay(new Date());
  const from = nowIso();
  const films = state.programm.films
    .filter((f) => f.onList)
    .map((f) => ({ f, shows: f.shows.filter((s) => s.time >= from && (!state.ovOnly || isOv(s))) }))
    .filter((x) => x.shows.length)
    .sort((a, b) => a.shows[0].time.localeCompare(b.shows[0].time));
  $('#filmsSub').textContent = state.watch
    ? `${films.length} Film${films.length === 1 ? '' : 'e'} von deiner Watchlist im Programm`
    : 'Gib im Profil deinen Letterboxd-Namen ein';
  if (!films.length) {
    $('#filmGrid').innerHTML = `<div class="empty"><b>Gerade nichts</b>Keiner deiner Filme steht im Programm.</div>`;
    return;
  }
  // Zeitleiste: nach der nächsten Vorstellung gruppiert
  const offOf = (t) => Math.round((new Date(t.slice(0, 10) + 'T12:00') - new Date(today + 'T12:00')) / 864e5);
  const monthName = (t) => new Date(t.slice(0, 10) + 'T12:00').toLocaleDateString('de-DE', { month: 'long', year: 'numeric' });
  const groups = [];
  for (const x of films) {
    const t = x.shows[0].time, off = offOf(t);
    let label = off < 7 ? 'Diese Woche' : off < 14 ? 'Nächste Woche' : monthName(t);
    if (off >= 14 && t.slice(0, 7) === today.slice(0, 7)) label = 'Später im ' + monthName(t).split(' ')[0];
    if (!groups.length || groups[groups.length - 1].label !== label) groups.push({ label, items: [] });
    groups[groups.length - 1].items.push(x);
  }
  $('#filmGrid').innerHTML = groups.map((g) => `<div class="section-head">${esc(g.label)}<span class="count">${g.items.length}</span></div>
    <div class="poster-grid">${g.items.map(({ f, shows }) => {
      const next = shows[0];
      const off = offOf(next.time);
      const when = off === 0 ? 'heute' : off === 1 ? 'morgen' : new Date(next.time).toLocaleDateString('de-DE', { weekday: 'short', day: 'numeric', month: 'numeric' });
      const rare = shows.length <= 3 ? ' · selten!' : '';
      return `<button class="grid-item" data-film="${esc(f.key)}">${posterHtml(f, '', false)}
        <div class="gt">${esc(f.title)}</div><div class="gs">${off < 14 ? 'ab ' : ''}${when}${rare}</div></button>`;
    }).join('')}</div>`).join('');
}

function renderProfile() {
  $('#profileName').textContent = state.user || 'Gast';
  $('#profileSub').textContent = state.watch ? `${state.watch.count} Filme auf der Watchlist` : 'Noch keine Watchlist verbunden';
  $('#profileUser').value = state.user;
  $('#chainLegend').innerHTML = Object.entries(CHAINS).map(([k, n]) => `<span><i class="cd c-${k}"></i>${n}</span>`).join('');
  const p = state.programm;
  const cinemas = new Set(p.films.flatMap((f) => f.shows.map((s) => s.cinema))).size;
  $('#dataInfo').textContent = `Programm-Stand ${new Date(p.updated).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' })} · ${cinemas} Kinos · Quellen: yorck.de, indiekino.de, berlin.de · Angaben ohne Gewähr`;
}

// ---------- Film-Detail ----------
function openFilm(key, push = true) {
  const f = state.programm.films.find((x) => x.key === key);
  if (!f) return;
  const from = nowIso();
  const shows = f.shows.filter((s) => s.time >= from && (!state.ovOnly || isOv(s)));
  const byDay = {};
  for (const s of shows) ((byDay[s.time.slice(0, 10)] ||= {})[s.cinema] ||= []).push(s);
  const today = isoDay(new Date());
  const dayName = (d) => {
    const off = Math.round((new Date(d + 'T12:00') - new Date(today + 'T12:00')) / 864e5);
    const base = new Date(d + 'T12:00').toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long' });
    return off === 0 ? 'Heute, ' + base.split(', ')[1] : off === 1 ? 'Morgen, ' + base.split(', ')[1] : base;
  };
  const meta = [f.year, f.originalTitle && norm(f.originalTitle) !== norm(f.title) ? esc(f.originalTitle) : '', `${shows.length} Vorstellung${shows.length === 1 ? '' : 'en'}`].filter(Boolean).join(' · ');
  $('#sheetBody').innerHTML = `
    <div class="hero"><div class="bg" style="background-image:url('${esc(f.still || f.img || '')}')"></div></div>
    <div class="detail-head">${posterHtml(f)}<div><h2 id="sheetTitle">${esc(f.title)}</h2><div class="meta">${meta}</div></div></div>
    <div class="detail-links">
      ${f.onList ? '<a>★ Auf deiner Watchlist</a>' : ''}
      ${f.lb ? `<a href="https://letterboxd.com/film/${esc(f.lb)}/" target="_blank" rel="noopener">Letterboxd ↗</a>` : ''}
      ${f.link ? `<a href="${esc(f.link)}" target="_blank" rel="noopener">Infos zum Film ↗</a>` : ''}
    </div>
    <div class="detail-days">${Object.entries(byDay).map(([d, cins]) => `
      <div class="detail-day"><h4>${dayName(d)}</h4>
        ${Object.entries(cins).map(([c, list]) => `<div class="cinema-row"><div class="cn">${dot(list[0])}${esc(c)}</div>
          <div class="times">${list.map((s) => `<a class="time-chip ${isOv(s) ? 'ov' : ''}" href="${esc(s.ticket || '#')}" target="_blank" rel="noopener"><b>${s.time.slice(11, 16)}</b>${s.versions.filter((v) => !OV.test(v)).join(' ') || (isOv(s) ? s.versions.join(' ') : 'Tickets')}</a>`).join('')}</div></div>`).join('')}
      </div>`).join('') || '<p class="muted">Keine kommenden Vorstellungen.</p>'}</div>`;
  $('#sheet').hidden = false;
  $('.sheet-panel').scrollTop = 0;
  document.body.style.overflow = 'hidden';
  if (push) history.pushState({ film: key }, '', '#film=' + encodeURIComponent(key));
}

function closeFilm(fromPop = false) {
  if ($('#sheet').hidden) return;
  $('#sheet').hidden = true;
  document.body.style.overflow = '';
  if (!fromPop && location.hash.startsWith('#film=')) history.back();
}

// ---------- Navigation ----------
function show(view) {
  state.view = view;
  for (const v of ['calendar', 'films', 'profile']) $('#view-' + v).hidden = v !== view;
  $$('.tabbar button').forEach((b) => b.classList.toggle('on', b.dataset.view === view));
  render();
  window.scrollTo(0, 0);
}

function render() {
  if (state.view === 'calendar') renderCalendar();
  if (state.view === 'films') renderFilms();
  if (state.view === 'profile') renderProfile();
}

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toast.t); toast.t = setTimeout(() => (t.hidden = true), 2500);
}

function startApp() {
  $('#welcome').hidden = true;
  $('#app').hidden = false;
  if (!state.watch) state.scope = 'all';
  markWatchlist();
  show('calendar');
  const m = location.hash.match(/^#film=(.+)$/);
  if (m) openFilm(decodeURIComponent(m[1]), false);
}

// ---------- Ereignisse ----------
document.addEventListener('click', (e) => {
  const t = e.target.closest('[data-film],[data-day],[data-mode],[data-scope],[data-view],[data-close],#ovChip');
  if (!t) return;
  if (t.dataset.close !== undefined) return closeFilm();
  if (t.dataset.film) { if (e.target.closest('a.ticket')) return; return openFilm(t.dataset.film); }
  if (t.dataset.day) { setDay(+t.dataset.day); return; }
  if (t.dataset.mode) { state.mode = t.dataset.mode; store.set('mode', state.mode); renderCalendar(); return; }
  if (t.dataset.scope) { state.scope = t.dataset.scope; store.set('scope', state.scope); renderCalendar(); return; }
  if (t.dataset.view) return show(t.dataset.view);
  if (t.id === 'ovChip') { state.ovOnly = !state.ovOnly; store.set('ovOnly', state.ovOnly ? '1' : ''); render(); }
});
// Wischen im Kalender: nach links = nächster Tag, nach rechts = Tag davor
let touch = null;
$('#calendarList').addEventListener('touchstart', (e) => { const t = e.touches[0]; touch = { x: t.clientX, y: t.clientY }; }, { passive: true });
$('#calendarList').addEventListener('touchend', (e) => {
  if (!touch) return;
  const t = e.changedTouches[0], dx = t.clientX - touch.x, dy = t.clientY - touch.y;
  touch = null;
  if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) setDay(state.day + (dx < 0 ? 1 : -1));
}, { passive: true });

window.addEventListener('popstate', () => { if (!location.hash.startsWith('#film=')) closeFilm(true); });
// Großes Bild im Film-Detail wandert beim Scrollen mit und wird unscharf
$('.sheet-panel').addEventListener('scroll', (e) => {
  const bg = $('.hero .bg', e.target);
  if (!bg) return;
  const y = e.target.scrollTop;
  bg.style.transform = `translateY(${y * 0.45}px) scale(${1.05 + y / 1500})`;
  bg.style.filter = `blur(${Math.min(y / 10, 18)}px) brightness(${Math.max(0.8 - y / 600, 0.4)})`;
}, { passive: true });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeFilm(); });

$('#welcomeForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const ok = await login($('#welcomeUser').value, $('#welcomeMsg'), $('#welcomeForm button'));
  if (ok) { state.scope = 'watch'; store.set('scope', 'watch'); startApp(); }
});
$('#skipWelcome').addEventListener('click', () => { store.set('skipped', '1'); startApp(); });
$('#profileForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const ok = await login($('#profileUser').value, $('#profileMsg'), $('#profileForm button'));
  if (ok) { state.scope = 'watch'; markWatchlist(); toast('Watchlist geladen'); renderProfile(); }
});
$('#shareBtn').addEventListener('click', async () => {
  const url = location.origin + location.pathname;
  try {
    if (navigator.share) await navigator.share({ title: 'Watchlist im Kino', text: 'Schau, was von deiner Letterboxd-Watchlist in Berlin läuft:', url });
    else { await navigator.clipboard.writeText(url); toast('Link kopiert'); }
  } catch {}
});

// ---------- Start ----------
(async function init() {
  try { await loadProgramm(); } catch {
    document.body.innerHTML = '<p class="empty">Das Programm konnte nicht geladen werden. Bitte später nochmal versuchen.</p>';
    return;
  }
  const splash = $('#splash');
  if (splash) { splash.classList.add('gone'); setTimeout(() => (splash.hidden = true), 600); }
  const urlUser = new URLSearchParams(location.search).get('u');
  if (urlUser && cleanUser(urlUser) !== state.user) {
    $('#welcome').hidden = false;
    $('#welcomeUser').value = cleanUser(urlUser);
    if (await login(urlUser, $('#welcomeMsg'))) return startApp();
    return;
  }
  if (state.user) {
    const cached = store.get('watch:' + state.user);
    if (cached) { try { setWatch(JSON.parse(cached)); } catch {} }
    startApp();
    // im Hintergrund auffrischen
    fetchWatchlist(state.user).then((w) => {
      setWatch(w); store.set('watch:' + state.user, JSON.stringify(w)); markWatchlist(); render();
    }).catch(() => {});
    return;
  }
  if (store.get('skipped')) return startApp();
  $('#welcome').hidden = false;
})();

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
