/* Kifékoi — page publique de consultation d'un agenda partagé. */

const CFG = (typeof window !== 'undefined' && window.AGENDA_CONFIG) || {};
const BASE = String(CFG.supabaseUrl || '').replace(/\/+$/, '');
const KEY = String(CFG.supabaseAnonKey || '');

const root = document.getElementById('shareRoot');
const params = new URLSearchParams(location.search);
const token = params.get('t') || '';

const state = {
  data: null,
  month: new Date(new Date().getFullYear(), new Date().getMonth(), 1),
  selected: toISO(new Date()),
  byId: new Map(),
};

/* ---------------------------- Utils ---------------------------- */

function pad2(n) {
  return String(n).padStart(2, '0');
}

function toISO(d) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function parseLocal(str) {
  if (!str) return null;
  const [datePart, timePart] = String(str).split('T');
  const [y, m, d] = datePart.split('-').map(Number);
  const [h, mi] = (timePart || '00:00').split(':').map(Number);
  return new Date(y, (m || 1) - 1, d || 1, h || 0, mi || 0);
}

function addDays(d, n) {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  x.setDate(x.getDate() + n);
  return x;
}

function addInterval(date, every, unit) {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  if (unit === 'day') d.setDate(d.getDate() + every);
  else if (unit === 'week') d.setDate(d.getDate() + every * 7);
  else if (unit === 'year') d.setFullYear(d.getFullYear() + every);
  else d.setMonth(d.getMonth() + every);
  return d;
}

function isoWeekNumber(date) {
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  return Math.ceil(((d - yearStart) / 86400000 + 1) / 7);
}

function epochDay(iso) {
  const d = parseLocal(iso);
  return Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000);
}

function mondayOf(iso) {
  const d = parseLocal(iso);
  const wd = (d.getDay() + 6) % 7;
  return toISO(addDays(d, -wd));
}

const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
const MONTHS_SHORT = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
const DAYS = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/* --------------------------- Garde --------------------------- */

function custodyParts(cfg, iso) {
  if (!cfg || !cfg.enabled || !cfg.evenId || !cfg.oddId) return null;

  if (cfg.mode === 'weeks' && Array.isArray(cfg.weekA) && Array.isArray(cfg.weekB) && cfg.anchor) {
    const start = mondayOf(cfg.anchor);
    const days = epochDay(iso) - epochDay(start);
    const even = Math.floor(days / 7) % 2 === 0;
    const wd = (parseLocal(iso).getDay() + 6) % 7;
    const entry = (even ? cfg.weekA : cfg.weekB)[wd];
    const owner = typeof entry === 'string' ? entry : (entry && typeof entry === 'object' ? entry.am : null);
    return { am: owner, pm: owner, sleep: owner };
  }

  if (cfg.mode === 'cycle' && cfg.anchor && Number(cfg.aDays) > 0 && Number(cfg.bDays) > 0) {
    const PART = { am: 0, pm: 1, sleep: 2 };
    const anchorPart = PART[cfg.anchorPart] != null ? PART[cfg.anchorPart] : 0;
    const anchorPos = epochDay(cfg.anchor) * 3 + anchorPart;
    const cycle = (Number(cfg.aDays) + Number(cfg.bDays)) * 3;
    const out = {};
    for (const part of ['am', 'pm', 'sleep']) {
      const pos = epochDay(iso) * 3 + PART[part] - anchorPos;
      const p = ((pos % cycle) + cycle) % cycle;
      out[part] = p < Number(cfg.aDays) * 3 ? cfg.evenId : cfg.oddId;
    }
    return out;
  }

  const week = isoWeekNumber(parseLocal(iso));
  const owner = week % 2 === 0 ? cfg.evenId : cfg.oddId;
  return { am: owner, pm: owner, sleep: owner };
}

/* ------------------------ Occurrences ------------------------ */

function eventDates(ev, fromISO, endISO) {
  const out = [];
  const base = ev.date;
  if (!base) return out;
  const rep = ev.repeat;
  if (!rep || !rep.every) {
    if (base >= fromISO && base <= endISO) out.push(base);
    return out;
  }
  let d = parseLocal(base);
  let i = 0;
  while (i < 400) {
    const iso = toISO(d);
    if (iso > endISO) break;
    if (iso >= fromISO) out.push(iso);
    if (rep.count && i + 1 >= Number(rep.count)) break;
    d = addInterval(d, Number(rep.every) || 1, rep.unit || 'month');
    if (rep.until && toISO(d) > rep.until) break;
    i += 1;
  }
  return out;
}

/* --------------------------- Rendu --------------------------- */

function monthMatrix(year, month) {
  const first = new Date(year, month, 1);
  const start = addDays(first, -((first.getDay() + 6) % 7));
  return Array.from({ length: 42 }, (_, i) => addDays(start, i));
}

function render() {
  const data = state.data;
  if (!data) return;

  const profiles = data.profiles || [];
  state.byId = new Map(profiles.map((p) => [p.id, p]));

  const y = state.month.getFullYear();
  const m = state.month.getMonth();
  const days = monthMatrix(y, m);
  const from = toISO(days[0]);
  const to = toISO(days[41]);

  const byDate = new Map();
  for (const ev of data.events || []) {
    for (const iso of eventDates(ev, from, to)) {
      if (!byDate.has(iso)) byDate.set(iso, []);
      byDate.get(iso).push(ev);
    }
  }
  for (const list of byDate.values()) {
    list.sort((a, b) => String(a.time || '').localeCompare(String(b.time || '')));
  }

  const custodyProfiles = profiles.filter((p) => p.custody && p.custody.enabled && p.custody.evenId && p.custody.oddId);
  const todayISO = toISO(new Date());

  const cells = days.map((d) => {
    const iso = toISO(d);
    const list = byDate.get(iso) || [];
    const dots = list.slice(0, 3).map((ev) => {
      const p = state.byId.get(ev.profileId);
      return `<i style="--c:${p ? p.color : '#94a3b8'}"></i>`;
    }).join('');

    const bars = custodyProfiles.map((p) => {
      const parts = custodyParts(p.custody, iso);
      if (!parts) return '';
      const am = state.byId.get(parts.am);
      const pm = state.byId.get(parts.pm);
      return `<span class="custody-bar"><i class="custody-seg" style="--c:${am ? am.color : 'transparent'}"></i><i class="custody-seg" style="--c:${pm ? pm.color : 'transparent'}"></i></span>`;
    }).join('');

    return `<button class="cal-day ${d.getMonth() !== m ? 'out' : ''} ${iso === todayISO ? 'today' : ''} ${iso === state.selected ? 'sel' : ''} ${list.length ? 'has-events' : ''}"
              data-date="${iso}">
      ${bars ? `<span class="custody-bars ${custodyProfiles.length > 1 ? 'multi' : ''}">${bars}</span>` : ''}
      <span class="cal-spacer"></span>
      <span class="dots">${dots}</span>
      <span class="cal-num">${d.getDate()}</span>
    </button>`;
  }).join('');

  const selList = byDate.get(state.selected) || [];
  const selDate = parseLocal(state.selected);
  const selLabel = selDate ? `${DAYS[(selDate.getDay() + 6) % 7]} ${selDate.getDate()} ${MONTHS[selDate.getMonth()]}` : '';

  const eventsHTML = selList.length
    ? selList.map((ev) => {
      const p = state.byId.get(ev.profileId);
      return `<div class="share-event">
        <span class="share-time">${ev.allDay ? 'Jour' : esc(ev.time || '')}</span>
        <span class="share-title">${esc(ev.title || 'Événement')}</span>
        <span class="share-who">${p ? `${p.emoji || ''} ${esc(p.name)}` : ''}</span>
      </div>`;
    }).join('')
    : '<p class="share-empty">Aucun événement ce jour-là.</p>';

  const legend = profiles.length
    ? `<div class="share-legend">${profiles.map((p) => `<span><i style="--c:${p.color || '#94a3b8'}"></i>${p.emoji || ''} ${esc(p.name)}</span>`).join('')}</div>`
    : '';

  root.innerHTML = `
    <div class="share-head">
      <div>
        <span>Kifékoi</span>
        <h1>Agenda partagé</h1>
      </div>
      <span class="share-badge">Lecture seule</span>
    </div>

    <div class="calendar card share-cal">
      <div class="cal-head">
        <button class="icon-btn" data-nav="-1" aria-label="Mois précédent">‹</button>
        <div class="cal-title"><h2>${MONTHS[m]} ${y}</h2></div>
        <button class="icon-btn" data-nav="1" aria-label="Mois suivant">›</button>
      </div>
      <div class="cal-grid cal-weekdays">
        ${['L', 'M', 'M', 'J', 'V', 'S', 'D'].map((d) => `<span>${d}</span>`).join('')}
      </div>
      <div class="cal-grid">${cells}</div>
      ${legend}
    </div>

    <div class="share-day">
      <section class="block">
        <div class="block-head"><h2>${esc(selLabel)}</h2></div>
        <div class="card" style="padding:0">${eventsHTML}</div>
      </section>
    </div>

    <p class="share-foot">
      Consultation uniquement — aucune modification possible.<br>
      ${data.expires_at ? `Lien valable jusqu'au ${new Date(data.expires_at).toLocaleDateString('fr-FR')}.` : 'Lien permanent (révocable par le propriétaire).'}
    </p>`;
}

/* -------------------------- Événements -------------------------- */

root.addEventListener('click', (e) => {
  const nav = e.target.closest('[data-nav]');
  if (nav) {
    const step = Number(nav.dataset.nav) || 0;
    state.month = new Date(state.month.getFullYear(), state.month.getMonth() + step, 1);
    render();
    return;
  }
  const day = e.target.closest('[data-date]');
  if (day) {
    state.selected = day.dataset.date;
    render();
  }
});

/* --------------------------- Chargement --------------------------- */

async function load() {
  if (!token) {
    showError("Lien incomplet", "Ce lien de consultation n'est pas valide.");
    return;
  }
  try {
    const res = await fetch(`${BASE}/rest/v1/rpc/get_share`, {
      method: 'POST',
      headers: { apikey: KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_token: token }),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`HTTP ${res.status} ${body.slice(0, 160)}`);
    }
    const data = await res.json();
    if (!data) {
      showError('Lien expiré ou révoqué', "Demandez un nouveau lien au propriétaire de l'agenda.");
      return;
    }
    state.data = data;
    render();
  } catch (err) {
    showError('Impossible de charger', `Détail : ${err && err.message ? err.message : err}`);
  }
}

function showError(title, text) {
  root.innerHTML = `<div class="share-err">
    <h1>${esc(title)}</h1>
    <p>${esc(text)}</p>
  </div>`;
}

load();
