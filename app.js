/* Precios al día: interfaz, guardado y diálogos. La lógica de cálculo está en logic.js */
'use strict';

/* ---------- Estado y utilidades ---------- */
var DEFAULTS = {
  stores: [
    { id: 'lider', name: 'Lider' }, { id: 'jumbo', name: 'Jumbo' }, { id: 'unimarc', name: 'Unimarc' },
    { id: 'santaisabel', name: 'Santa Isabel' }, { id: 'tottus', name: 'Tottus' }
  ],
  stations: [
    { id: 'copec', name: 'Copec' }, { id: 'shell', name: 'Shell' }, { id: 'aramco', name: 'Aramco' }, { id: 'enex', name: 'Enex' }
  ],
  useCard: true, staleDays: 30, small: false, kmL: 15, fuel: '95', maxStores: 2, visitCost: 0, remindTime: '08:00'
};
var FUELS = ['93', '95', '97', 'Diésel'];
var CATS = ['Despensa', 'Legumbres', 'Pastas', 'Carnes', 'Pescados y mariscos', 'Embutidos', 'Lácteos', 'Frutas y verduras', 'Panadería', 'Aceites y condimentos', 'Dulces y snacks', 'Bebidas', 'Congelados', 'Aseo', 'Perfumería', 'Limpieza del hogar', 'Mascotas', 'Otros'];
var MES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
var TABS = [['prod', 'Productos'], ['list', 'Lista'], ['pan', 'Despensa'], ['calc', 'Comparar'], ['more', 'Más']];
var MORE = ['ofer', 'fuel', 'set'];

var state = { items: {}, settings: clone(DEFAULTS), lists: [{ id: 'main', name: 'Principal', lines: [], budget: 0 }], activeList: 'main', pantry: { rows: {} } };
/* state.list = la lista activa (no se guarda aparte: vive dentro de state.lists) */
Object.defineProperty(state, 'list', { enumerable: false,
  get: function () { return state.lists.filter(function (l) { return l.id === state.activeList; })[0] || state.lists[0]; },
  set: function (v) { var l = state.list; l.lines = v && v.lines || []; l.budget = v && v.budget || 0; } });
function normLists(arr) { return clone(arr).filter(function (l) { return l && l.id; }).map(function (l) { return { id: l.id, name: l.name || 'Lista', lines: l.lines || [], budget: l.budget || 0 }; }); }
function setLists(arr, active) {
  var n = normLists(arr || []);
  if (!n.length) n = [{ id: 'main', name: 'Principal', lines: [], budget: 0 }];
  state.lists = n; state.activeList = n.some(function (l) { return l.id === active; }) ? active : n[0].id;
}
var ui = {
  tab: 'prod', q: '', pq: '', lq: '', pstore: '', pmiss: false, showDone: false, sort: 'name', cat: '', ofStore: '', fuelType: null, liters: 40, detA: '', detB: '', detKm: 4,
  waPend: true, calc: [newCalcRow('g'), newCalcRow('g')]
};
var mode = 'boot', db = null, downloads = null, mctx = null, lastOpt = null, deferredInstall = null;
/* Sin el entorno de Claude la app corre como web instalable: datos en este dispositivo */
var isPwa = !(window.claude && window.claude.use);

function clone(x) { return JSON.parse(JSON.stringify(x)); }
function $(s) { return document.querySelector(s); }
function S() { return state.settings; }
function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
function uid() { return Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-4); }
function fdate(s) {
  var d = parseISO(s);
  return d.getDate() + ' ' + MES[d.getMonth()] + (d.getFullYear() !== new Date().getFullYear() ? ' ' + d.getFullYear() : '');
}
function fdt(iso) {
  var d = new Date(iso);
  if (isNaN(d)) return '';
  var h = d.getHours(), m = d.getMinutes();
  return fdate(isoOf(d)) + ', ' + (h < 10 ? '0' : '') + h + ':' + (m < 10 ? '0' : '') + m;
}
function ago(s) {
  var n = daysBetween(s, todayISO());
  return n <= 0 ? 'hoy' : n === 1 ? 'ayer' : 'hace ' + n + ' días';
}
function storeName(kind, id) {
  var arr = kind === 'fuel' ? S().stations : S().stores;
  for (var i = 0; i < arr.length; i++) if (arr[i].id === id) return arr[i].name;
  return '(eliminada)';
}
function pnum(v) { var n = parseFloat(String(v).replace(',', '.')); return isFinite(n) ? n : 0; }
function toast(msg) {
  var t = $('#toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toast.t); toast.t = setTimeout(function () { t.hidden = true; }, 2800);
}
function superItems() { return Object.keys(state.items).map(function (k) { return state.items[k]; }).filter(function (i) { return i.kind === 'super'; }); }

/* ---------- Guardado (nube o este navegador) ---------- */
var dirty = new Map(), flushing = false, flushTimer = null, LS_KEY = 'precios-al-dia-v1';
/* ---------- Sincronización con GitHub (solo en la versión web) ---------- */
var GH_KEY = 'precios-gh-v1', TS_KEY = 'precios-al-dia-ts';
var gh = null, ghState = '', ghMsg = '', ghTimer = null, ghBusy = false, ghLastRun = 0;
function loadGh() { try { var c = JSON.parse(localStorage.getItem(GH_KEY) || 'null'); return c && c.repo && c.token ? c : null; } catch (e) { return null; } }
function saveGh() { try { if (gh) localStorage.setItem(GH_KEY, JSON.stringify(gh)); else localStorage.removeItem(GH_KEY); } catch (e) { /* sin almacenamiento */ } }
function ghOn() { return isPwa && !!gh && !gh.pending; }
function ghUrl() { return 'https://api.github.com/repos/' + gh.repo + '/contents/' + (gh.path || 'datos.json'); }
function ghHeaders() { return { 'Authorization': 'Bearer ' + gh.token, 'Accept': 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' }; }
function b64enc(t) { return btoa(unescape(encodeURIComponent(t))); }
function b64dec(t) { return decodeURIComponent(escape(atob(String(t).replace(/\s/g, '')))); }
function httpErr(r) { var e = new Error('http' + r.status); e.status = r.status; return e; }
function ghExplain(e) {
  if (e && (e.status === 401 || e.status === 403)) return 'GitHub rechazó el token (venció o no tiene permiso). Crea uno nuevo y vuelve a conectar.';
  if (e && e.status === 404) return 'No se encuentra el repositorio o el token no tiene acceso a él.';
  return 'Sin conexión con GitHub. Se reintentará solo.';
}
async function ghGet() {
  var r = await fetch(ghUrl(), { headers: ghHeaders(), cache: 'no-store' });
  if (r.status === 404) return null;
  if (!r.ok) throw httpErr(r);
  var j = await r.json();
  return { sha: j.sha, data: JSON.parse(b64dec(j.content)) };
}
function ghPayload() {
  return JSON.stringify({ v: 1, savedAt: localStorage.getItem(TS_KEY) || new Date().toISOString(), items: state.items, settings: state.settings, lists: state.lists, activeList: state.activeList, pantry: state.pantry }, null, 1);
}
async function ghPush() {
  var body = { message: 'Precios al día ' + new Date().toISOString().slice(0, 16).replace('T', ' '), content: b64enc(ghPayload()) };
  if (gh.sha) body.sha = gh.sha;
  var r = await fetch(ghUrl(), { method: 'PUT', headers: Object.assign({ 'Content-Type': 'application/json' }, ghHeaders()), body: JSON.stringify(body) });
  if (r.status === 409 || r.status === 422) return false;      /* sha desactualizado: se vuelve a comparar */
  if (!r.ok) throw httpErr(r);
  var j = await r.json(); gh.sha = j.content.sha; gh.syncedAt = new Date().toISOString(); saveGh();
  return true;
}
function applyRemote(data, ts) {
  state.items = {}; state.settings = clone(DEFAULTS); setLists([], 'main'); state.pantry = { rows: {} };
  mergeLoaded(data);
  try { localStorage.setItem(LS_KEY, JSON.stringify(state)); localStorage.setItem(TS_KEY, ts || new Date().toISOString()); } catch (e) { /* sin almacenamiento */ }
}
function ghSchedule(ms) { if (!ghOn()) return; clearTimeout(ghTimer); ghTimer = setTimeout(function () { ghSync(); }, ms); }
/* Compara fechas: gana lo más reciente. Si lo local es más nuevo (o no hay nada en GitHub) sube; si no, baja. */
async function ghSync(manual) {
  if (!ghOn() || ghBusy) return;
  if (dirty.size || flushing) { ghSchedule(2500); return; }
  if (!navigator.onLine) { ghState = 'pending'; ghMsg = ''; idleStatus(); return; }
  ghBusy = true; ghLastRun = Date.now();
  try {
    for (var tries = 0; tries < 2; tries++) {
      var rem = await ghGet(), lts = localStorage.getItem(TS_KEY) || '';
      if (dirty.size) { ghSchedule(2500); return; }
      if (rem) gh.sha = rem.sha; else gh.sha = null;
      var rts = rem && rem.data && rem.data.savedAt || '';
      if (rem && rts > lts) {
        applyRemote(rem.data, rts); gh.syncedAt = new Date().toISOString(); saveGh();
        ghState = 'ok'; ghMsg = ''; if (manual || ui.tab) { toast('Datos actualizados desde GitHub'); render(); } break;
      }
      if (rem && rts === lts && ghState !== 'pending') { gh.syncedAt = new Date().toISOString(); saveGh(); ghState = 'ok'; ghMsg = ''; break; }
      if (await ghPush()) { ghState = 'ok'; ghMsg = ''; if (manual) toast('Subido a GitHub'); break; }
    }
    if (ghState !== 'ok') { ghState = 'pending'; ghSchedule(8000); }
  } catch (e) {
    ghState = 'err'; ghMsg = ghExplain(e);
    if (!e || !e.status) ghSchedule(30000);
  } finally { ghBusy = false; idleStatus(); if (ui.tab === 'set' && !mctx) render(); }
}
async function ghConnect() {
  var repo = ($('#gh-repo').value || '').trim().replace(/^https?:\/\/github\.com\//, '').replace(/\.git$/, '').replace(/\/$/, ''), token = ($('#gh-token').value || '').trim();
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) { toast('El repositorio va como usuario/nombre'); return; }
  if (!token) { toast('Falta pegar el token'); return; }
  var prev = gh; gh = { repo: repo, token: token, path: 'datos.json', pending: true };
  toast('Probando conexión…');
  try {
    var r = await fetch('https://api.github.com/repos/' + repo, { headers: ghHeaders(), cache: 'no-store' });
    if (!r.ok) throw httpErr(r);
    var info = await r.json();
    if (info.permissions && info.permissions.push === false) { gh = prev; toast('Ese token solo puede leer: necesita permiso de escritura (Contents)'); return; }
    var rem = await ghGet(), warn = info.private === false;
    var go = function () {
      if (rem) {
        openModal('Ya hay datos en GitHub', '<p style="margin:0">En ese repositorio ya hay un archivo de datos' + (rem.data && rem.data.savedAt ? ' (guardado el ' + esc(fdt(rem.data.savedAt)) + ')' : '') + '. ¿Cuáles quieres conservar?</p>',
          '<button class="btn" data-act="gh-local">Subir los de este teléfono</button><button class="btn primary" data-act="gh-remote">Cargar los de GitHub</button>');
        mctx = { type: 'gh', rem: rem };
      } else { gh.sha = null; finishConnect(false, null); }
    };
    if (warn) { openModal('El repositorio es público', '<p style="margin:0">Cualquiera podría ver tus precios y tu lista. Lo recomendable es un repositorio privado. ¿Continuar igual?</p>', '<button class="btn" data-act="gh-cancel">Cancelar</button><button class="btn danger" data-act="gh-go">Continuar</button>'); mctx = { type: 'ghwarn', go: go }; }
    else go();
  } catch (e) { gh = prev; toast(ghExplain(e)); }
}
function finishConnect(useRemote, rem) {
  delete gh.pending;
  if (useRemote && rem) { gh.sha = rem.sha; applyRemote(rem.data, rem.data.savedAt); gh.syncedAt = new Date().toISOString(); saveGh(); ghState = 'ok'; }
  else { if (rem) gh.sha = rem.sha; try { localStorage.setItem(TS_KEY, new Date().toISOString()); } catch (e) { /* ok */ } saveGh(); ghState = 'pending'; }
  closeModal(); toast('GitHub conectado'); idleStatus(); render();
  if (!useRemote) ghSync(true);
}
function ghCard() {
  if (ghOn()) {
    var st = ghState === 'ok' ? 'Todo está al día' + (gh.syncedAt ? ' (' + esc(fdt(gh.syncedAt)) + ').' : '.') : ghState === 'err' ? esc(ghMsg) : 'Hay cambios por subir.';
    return '<section class="card"><h3>Copia en GitHub</h3><p class="hint" style="margin:0">Conectado a <b>' + esc(gh.repo) + '</b>. ' + st + ' Cada cambio se sube solo.</p><div class="row"><button class="btn" data-act="gh-now">Sincronizar ahora</button><button class="btn" data-act="gh-off">Desconectar</button></div></section>';
  }
  return '<section class="card"><h3>Copia en GitHub</h3><p class="hint" style="margin:0">Sube tus datos solos a un repositorio <b>privado</b>, así no se pierden si cambias de teléfono. Necesitas un token con permiso de escritura (Contents) solo para ese repositorio.</p>' +
    '<label>Repositorio<input id="gh-repo" type="text" placeholder="usuario/precios-datos" autocomplete="off" autocapitalize="off" spellcheck="false"></label>' +
    '<label>Token<input id="gh-token" type="password" placeholder="github_pat_…" autocomplete="off" autocapitalize="off" spellcheck="false"></label>' +
    '<div><button class="btn primary" data-act="gh-connect">Conectar</button></div></section>';
}
function setStatus(txt, err) { var s = $('#status'); s.textContent = txt; s.classList.toggle('err', !!err); }
function idleStatus() {
  var t = mode === 'db' ? 'Guardado en la nube' : isPwa ? 'Guardado en este dispositivo' : 'Solo en este navegador';
  if (ghOn()) t += ghState === 'ok' ? ' · GitHub ✓' : ghState === 'err' ? ' · GitHub: error' : ' · GitHub pendiente';
  setStatus(t, ghOn() && ghState === 'err');
}
function mark(path, op) {
  dirty.set(path, op || 'set');
  setStatus('Guardando…');
  clearTimeout(flushTimer); flushTimer = setTimeout(flush, 500);
}
function markItem(it) { mark('items/' + it.id); }
function markSettings() { mark('meta/settings'); }
function markList() { mark('meta/lists'); }
function markPantry() { mark('meta/pantry'); }
function docData(path) {
  if (path === 'meta/settings') return state.settings;
  if (path === 'meta/lists') return { active: state.activeList, lists: state.lists };
  if (path === 'meta/pantry') return state.pantry;
  return state.items[path.slice(6)];
}
async function flush() {
  if (flushing) return;
  flushing = true;
  var failed = false;
  try {
    if (mode === 'db') {
      while (dirty.size) {
        var first = dirty.entries().next().value, path = first[0], op = first[1];
        dirty.delete(path);
        try {
          if (op === 'delete') await db.doc(path).delete();
          else { var d = docData(path); if (d) await db.doc(path).set(clone(d)); }
        } catch (e) {
          var code = e && e.code;
          if (code === 'quota_exceeded' || code === 'invalid_argument') { setStatus('No se pudo guardar: ' + (e.message || code), true); toast('No se pudo guardar un cambio (' + code + ')'); }
          else { dirty.set(path, op); failed = true; setStatus('Sin conexión, reintentando…', true); }
          break;
        }
      }
    } else {
      dirty.clear();
      try { localStorage.setItem(LS_KEY, JSON.stringify(state)); localStorage.setItem(TS_KEY, new Date().toISOString()); if (ghOn()) { ghState = 'pending'; ghSchedule(4000); } } catch (e) { setStatus('No se pudo guardar en este navegador', true); failed = true; }
    }
  } finally { flushing = false; }
  if (failed) { clearTimeout(flushTimer); flushTimer = setTimeout(flush, 6000); }
  else if (dirty.size) { clearTimeout(flushTimer); flushTimer = setTimeout(flush, 300); }
  else idleStatus();
}
function mergeLoaded(data) {
  if (!data) return;
  if (data.items) Object.keys(data.items).forEach(function (k) { if (data.items[k] && data.items[k].id) state.items[k] = data.items[k]; });
  if (data.settings) state.settings = Object.assign(clone(DEFAULTS), data.settings);
  if (data.lists && data.lists.length) setLists(data.lists, data.activeList);
  else if (data.list) setLists([{ id: 'main', name: 'Principal', lines: data.list.lines || [], budget: data.list.budget || 0 }], 'main');
  if (data.pantry && data.pantry.rows) state.pantry = { rows: clone(data.pantry.rows), last: data.pantry.last ? clone(data.pantry.last) : undefined };
}
function loadLocal() {
  try { var raw = localStorage.getItem(LS_KEY); if (raw) { mergeLoaded(JSON.parse(raw)); return true; } } catch (e) { /* sin datos */ }
  return false;
}
function markAll() {
  Object.keys(state.items).forEach(function (k) { mark('items/' + k); });
  markSettings(); markList(); markPantry();
}
function canDownload() { return !!downloads || isPwa; }
function anchorDownload(name, data) {
  var blob = new Blob([data], { type: /\.ics$/.test(name) ? 'text/calendar' : 'application/json' });
  var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
}
function noteBackup() { S().lastBackup = new Date().toISOString(); markSettings(); }
function backupBanner() {
  if (!isPwa || !Object.keys(state.items).length) return '';
  if (ghOn() && ghState === 'ok') return '';
  var lb = S().lastBackup, n = lb ? daysBetween(isoOf(new Date(lb)), todayISO()) : 999;
  if (n < 14) return '';
  return '<div class="banner"><span>' + (lb ? 'Hace ' + n + ' días que no haces un respaldo.' : 'Aún no haces un respaldo.') + ' Tus datos viven en este teléfono.</span><button class="btn sm" data-act="export">Respaldar ahora</button></div>';
}
async function loadDb() {
  var r = await Promise.all([db.collection('items').get(), db.doc('meta/settings').get(), db.doc('meta/list').get(), db.doc('meta/pantry').get(), db.doc('meta/lists').get()]);
  r[0].docs.forEach(function (d) { var x = d.data(); if (x && x.id) state.items[x.id] = clone(x); });
  if (r[1].exists) state.settings = Object.assign(clone(DEFAULTS), clone(r[1].data()));
  if (r[4].exists) { var ld = clone(r[4].data()); setLists(ld.lists, ld.active); }
  else if (r[2].exists) { var l = clone(r[2].data()); setLists([{ id: 'main', name: 'Principal', lines: l.lines || [], budget: l.budget || 0 }], 'main'); markList(); }
  if (r[3].exists) { var pn = clone(r[3].data()); state.pantry = { rows: pn.rows || {}, last: pn.last }; }
}

/* ---------- Estructura general ---------- */
function renderNav() {
  var pend = state.list.lines.filter(function (l) { return !l.done && state.items[l.itemId]; }).length;
  $('#tabs').innerHTML = TABS.map(function (t) {
    var on = ui.tab === t[0] || (t[0] === 'more' && MORE.indexOf(ui.tab) >= 0);
    return '<button data-act="tab" data-t="' + t[0] + '"' + (on ? ' aria-current="page"' : '') + '>' + t[1] + (t[0] === 'list' && pend ? ' (' + pend + ')' : '') + '</button>';
  }).join('');
}
function render() {
  renderNav();
  var v = ui.tab === 'prod' ? viewProd() : ui.tab === 'list' ? viewList() : ui.tab === 'pan' ? viewPantry() : ui.tab === 'calc' ? viewCalc() : ui.tab === 'more' ? viewMore() : ui.tab === 'ofer' ? viewOfer() : ui.tab === 'fuel' ? viewFuel() : viewSet();
  var back = MORE.indexOf(ui.tab) >= 0 ? '<div style="margin-top:8px"><button class="btn sm link" data-act="tab" data-t="more">← Volver a Más</button></div>' : '';
  $('#main').innerHTML = thuBanner() + backupBanner() + back + v;
  if (ui.tab === 'prod') renderPlist();
  else if (ui.tab === 'list') renderLbody();
  else if (ui.tab === 'pan') renderPbody();
  else if (ui.tab === 'calc') renderCalcOut();
  else if (ui.tab === 'fuel') renderFuelOut();
  refreshDatalists();
}
function refreshDatalists() {
  var items = superItems(), names = {}, cats = {};
  CATS.forEach(function (c) { cats[c] = 1; });
  items.forEach(function (i) { names[i.name] = 1; if (i.category) cats[i.category] = 1; });
  $('#dl-names').innerHTML = Object.keys(names).sort().map(function (n) { return '<option value="' + esc(n) + '">'; }).join('');
  $('#dl-cats').innerHTML = Object.keys(cats).sort().map(function (n) { return '<option value="' + esc(n) + '">'; }).join('');
}
function go(tab) { ui.tab = tab; render(); window.scrollTo(0, 0); }

function thuBanner() {
  var today = todayISO();
  if (daysToThursday(today) !== 0 || ui.tab === 'fuel') return '';
  var done = Object.keys(state.items).some(function (k) {
    var it = state.items[k];
    return it.kind === 'fuel' && it.prices.some(function (e) { return e.date === today; });
  });
  if (done) return '';
  return '<div class="banner"><span><b>Hoy es jueves.</b> Se ajustan los precios de los combustibles.</span>' +
    '<button class="btn sm" data-act="tab" data-t="fuel">Actualizar bencina</button></div>';
}

/* ---------- Bloques de presentación ---------- */
function pill(t, c) { return '<span class="pill ' + (c || '') + '">' + esc(t) + '</span>'; }
function promoPills(e, today, uc) {
  var p = e.promo;
  if (!p || p.type === 'none') return '';
  var out = '', lab = promoLabel(p);
  if (promoActive(p, today, uc)) {
    out += pill(lab + (p.card ? ' con tarjeta' : ''), 'promo');
    if (p.to) out += pill('hasta ' + fdate(p.to), 'plain');
  } else if (p.to && today > p.to) out += pill(lab + ' venció el ' + fdate(p.to), 'plain');
  else if (p.from && today < p.from) out += pill(lab + ' desde el ' + fdate(p.from), 'plain');
  else if (p.card && !uc) out += pill(lab + ' requiere tarjeta', 'plain');
  if (p.cond) out += pill(p.cond, 'plain');
  return out;
}
function entryRow(it, e, best, fuel) {
  var today = todayISO(), uc = S().useCard, eff = effPrice(e, today, uc), disc = eff < e.price - 1e-9;
  var ud = unitDisplay(it.unit, S().small);
  var stale = isStale(e, today, S().staleDays, fuel);
  var unitTxt = fuel ? '' : money(unitPrice(eff, it, S().small)) + '/' + ud.label;
  return '<div class="prow' + (best ? ' best' : '') + '"><span class="store">' + esc(storeName(fuel ? 'fuel' : 'super', e.store)) + (best ? ' ' + pill('más barato') : '') + '</span>' +
    '<span class="price num">' + (disc ? '<s>' + money(e.price) + '</s>' : '') + money(eff) + (fuel ? '/L' : '') + '</span>' +
    '<span class="unit num">' + unitTxt + '</span>' +
    '<span class="when">' + fdate(e.date) + ' · ' + ago(e.date) + ' ' +
    (stale ? pill(fuel ? 'anterior al último jueves' : 'desactualizado', 'bad') : '') + promoPills(e, today, uc) + '</span></div>';
}
function cheapestStore(it) {
  var today = todayISO(), uc = S().useCard, cur = latest(it), b = null;
  Object.keys(cur).forEach(function (sid) { var p = effPrice(cur[sid], today, uc); if (!b || p < b.p) b = { sid: sid, p: p }; });
  return b;
}

/* ---------- Productos ---------- */
function viewProd() {
  var cats = {}; superItems().forEach(function (i) { if (i.category) cats[i.category] = 1; });
  return '<div class="view"><div class="stack">' +
    '<input id="q" type="search" data-in="q" placeholder="Buscar producto, marca o categoría" value="' + esc(ui.q) + '" aria-label="Buscar producto" autocomplete="off">' +
    '<div class="g2"><select data-ch="sort" aria-label="Orden">' +
    [['name', 'Orden: nombre'], ['recent', 'Añadidos recientemente'], ['oldest', 'Precio más antiguo primero']].map(function (o) { return '<option value="' + o[0] + '"' + (ui.sort === o[0] ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') +
    '</select><select data-ch="cat" aria-label="Categoría"><option value="">Todas las categorías</option>' +
    Object.keys(cats).sort().map(function (c) { return '<option' + (ui.cat === c ? ' selected' : '') + '>' + esc(c) + '</option>'; }).join('') + '</select></div>' +
    '<div class="g2"><select data-ch="pstore" aria-label="Filtrar por tienda"><option value="">Todas las tiendas</option>' + S().stores.map(function (x) { return '<option value="' + x.id + '"' + (ui.pstore === x.id ? ' selected' : '') + '>Solo ' + esc(x.name) + '</option>'; }).join('') + '</select>' +
    (ui.pstore ? '<label class="chk"><input type="checkbox" data-ch="pmiss"' + (ui.pmiss ? ' checked' : '') + '> Los que no tienen precio ahí</label>' : '<span></span>') + '</div>' +
    '<div class="row"><button class="btn primary" data-act="new-prod">+ Producto</button><button class="btn" data-act="batch">Ingreso rápido</button><button class="btn" data-act="receipt">Importar boleta</button></div>' +
    '</div><div id="plist" class="stack"></div></div>';
}
function renderPlist() {
  var el = $('#plist'); if (!el) return;
  var toks = norm(ui.q).split(' ').filter(Boolean);
  var items = superItems().filter(function (it) {
    if (ui.cat && it.category !== ui.cat) return false;
    if (ui.pstore) { var has = (it.prices || []).some(function (e) { return e.store === ui.pstore; }); if (ui.pmiss ? has : !has) return false; }
    var hay = norm(fullName(it) + ' ' + (it.category || ''));
    return toks.every(function (t) { return hay.indexOf(t) >= 0; });
  });
  function oldest(it) { var d = '9999'; (it.prices || []).forEach(function (e) { if (e.date < d) d = e.date; }); var cur = latest(it), m = '9999'; Object.keys(cur).forEach(function (k) { if (cur[k].date < m) m = cur[k].date; }); return m; }
  items.sort(function (a, b) {
    if (ui.sort === 'recent') return (b.createdAt || '').localeCompare(a.createdAt || '');
    if (ui.sort === 'oldest') return oldest(a).localeCompare(oldest(b));
    return norm(fullName(a)).localeCompare(norm(fullName(b)));
  });
  if (!superItems().length) { el.innerHTML = '<div class="empty">Aún no hay productos.<br>Añade el primero con <b>+ Producto</b> o pega varios a la vez con <b>Ingreso rápido</b>.</div>'; return; }
  if (!items.length) { el.innerHTML = '<div class="empty">Nada coincide con la búsqueda.</div>'; return; }
  var head = ui.pstore ? '<div class="small muted">' + items.length + ' producto' + (items.length !== 1 ? 's' : '') + (ui.pmiss ? ' sin precio en ' : ' con precio en ') + esc(storeName('super', ui.pstore)) + '</div>' : '';
  el.innerHTML = head + items.map(prodCard).join('');
}
function prodCard(it) {
  var cur = latest(it), today = todayISO(), uc = S().useCard;
  var rows = Object.keys(cur).map(function (sid) { return { e: cur[sid], u: unitPrice(effPrice(cur[sid], today, uc), it, S().small) }; }).sort(function (a, b) { return a.u - b.u; });
  var bestStore = rows.length > 1 ? rows[0].e.store : null;
  if (ui.pstore && !ui.pmiss) rows.sort(function (a, b) { return (b.e.store === ui.pstore) - (a.e.store === ui.pstore); });
  var ud = unitDisplay(it.unit, S().small);
  var inList = state.list.lines.some(function (l) { return l.itemId === it.id; });
  return '<article class="card"><div class="row spread"><div><h3>' + esc(it.name) + '</h3><div class="meta">' +
    esc([it.brand, it.qty + ' ' + it.unit, it.category].filter(Boolean).join(' · ')) + '</div></div></div>' +
    (rows.length ? rows.map(function (r) { return entryRow(it, r.e, r.e.store === bestStore, false); }).join('') : '<div class="hint">Sin precios todavía.</div>') +
    '<div class="meta">Producto añadido el ' + esc(fdt(it.createdAt)) + '</div>' +
    '<div class="row"><button class="btn sm primary" data-act="price-add" data-id="' + it.id + '">+ Precio</button>' +
    '<button class="btn sm" data-act="hist" data-id="' + it.id + '">Historial</button>' +
    '<button class="btn sm" data-act="to-list" data-id="' + it.id + '">' + (inList ? 'Otra más a la lista' : 'A la lista') + '</button>' +
    '<button class="btn sm" data-act="compare-from" data-id="' + it.id + '">Comparar</button>' +
    '<button class="btn sm link" data-act="edit-prod" data-id="' + it.id + '">Editar</button></div></article>';
}

/* ---------- Lista de compra ---------- */
function listCount(l) { return l.lines.filter(function (x) { return !x.done && state.items[x.itemId]; }).length; }
function listBar() {
  var chips = state.lists.map(function (l) { return '<button class="chip" data-act="lst-switch" data-id="' + l.id + '" aria-pressed="' + (l.id === state.activeList) + '">' + esc(l.name) + (listCount(l) ? ' (' + listCount(l) + ')' : '') + '</button>'; }).join('') + '<button class="chip" data-act="lst-new">+ Nueva lista</button>';
  return '<div class="chips" role="group" aria-label="Mis listas">' + chips + '</div>' +
    '<div class="row"><button class="btn sm link" data-act="lst-rename">Renombrar «' + esc(state.list.name) + '»</button>' + (state.lists.length > 1 ? '<button class="btn sm link danger" data-act="lst-del">Eliminar esta lista</button>' : '') + '</div>';
}
function listLabel() { return state.lists.length > 1 ? ' «' + state.list.name + '»' : ''; }
function viewList() {
  return '<div class="view">' + listBar() + '<div class="stack"><input id="ladd" type="search" data-in="ladd" placeholder="Añadir a la lista: escribe un producto" aria-label="Añadir producto a la lista" autocomplete="off"><div id="lsug" class="sugg"></div></div><input id="lq" type="search" data-in="lq" placeholder="Buscar en la lista" aria-label="Buscar en la lista" autocomplete="off" value="' + esc(ui.lq) + '"><div id="lbody" class="stack"></div></div>';
}
function renderLsug() {
  var el = $('#lsug'), q = $('#ladd') ? $('#ladd').value : ''; if (!el) return;
  var toks = norm(q).split(' ').filter(Boolean);
  if (!toks.length) { el.innerHTML = ''; return; }
  var m = superItems().filter(function (it) { var h = norm(fullName(it)); return toks.every(function (t) { return h.indexOf(t) >= 0; }); }).slice(0, 6);
  el.innerHTML = m.map(function (it) { return '<button data-act="ladd-pick" data-id="' + it.id + '">' + esc(fullName(it)) + ' <span class="muted">· ' + it.qty + ' ' + it.unit + '</span></button>'; }).join('') +
    '<button data-act="ladd-new">Crear producto «' + esc(q.trim()) + '»</button>';
}
function resolveLine(l, it) {
  var today = todayISO(), uc = S().useCard, cur = latest(it);
  if (l.store && l.store !== 'auto') {
    var e = cur[l.store];
    return e ? { sid: l.store, e: e, total: lineTotal(e, l.q, today, uc) } : { missing: true, sid: l.store };
  }
  var b = null;
  Object.keys(cur).forEach(function (sid) { var t = lineTotal(cur[sid], l.q, today, uc); if (!b || t < b.total) b = { sid: sid, e: cur[sid], total: t }; });
  return b || { missing: true };
}
function renderLbody() {
  var el = $('#lbody'); if (!el) return;
  var today = todayISO(), uc = S().useCard;
  var lines = state.list.lines.filter(function (l) { return state.items[l.itemId]; });
  if (!lines.length) { el.innerHTML = '<div class="empty">La lista está vacía.<br>Busca un producto arriba o usa <b>A la lista</b> en la pestaña Productos.</div>'; return; }
  var sel = 0, selPend = 0, selDone = 0, miss = 0;
  var entries = lines.map(function (l) {
    var it = state.items[l.itemId], r = resolveLine(l, it);
    if (r.missing) miss++; else { sel += r.total; if (l.done) selDone += r.total; else selPend += r.total; }
    return { l: l, it: it, r: r, cur: latest(it), key: r.missing ? '·' : r.sid };
  });
  function rowHtml(e) {
    var l = e.l, it = e.it, r = e.r, cur = e.cur;
    var opts = '<option value="auto"' + (!l.store || l.store === 'auto' ? ' selected' : '') + '>Más barata</option>' + S().stores.map(function (s) {
      var x = cur[s.id];
      return '<option value="' + s.id + '"' + (l.store === s.id ? ' selected' : '') + (x ? '' : ' disabled') + '>' + esc(s.name) + (x ? ' · ' + money(lineTotal(x, l.q, today, uc)) : ' · sin precio') + '</option>';
    }).join('');
    var lbl = r.missing ? '<span class="pill bad">sin precio' + (r.sid ? ' en ' + esc(storeName('super', r.sid)) : '') + '</span>'
      : '<span class="price num"><b>' + money(r.total) + '</b></span>' + (promoActive(r.e.promo, today, uc) ? ' <span class="muted small">' + promoLabel(r.e.promo) + '</span>' : '');
    return '<div class="line' + (l.done ? ' done' : '') + '"><input type="checkbox" data-ch="lchk" data-id="' + l.id + '"' + (l.done ? ' checked' : '') + ' aria-label="Tachar ' + esc(it.name) + '">' +
      '<div class="lname"><b>' + esc(fullName(it)) + '</b> <span class="muted small">' + it.qty + ' ' + it.unit + (it.category ? ' · ' + esc(it.category) : '') + '</span><br>' + lbl + '</div>' +
      '<div class="lctl"><span class="qty"><button data-act="qminus" data-id="' + l.id + '" aria-label="Menos">−</button><span>' + l.q + '</span><button data-act="qplus" data-id="' + l.id + '" aria-label="Más">+</button></span>' +
      '<select data-ch="lstore" data-id="' + l.id + '" aria-label="Tienda para ' + esc(it.name) + '">' + opts + '</select>' +
      '<button class="btn sm link danger" data-act="ldel" data-id="' + l.id + '">Quitar</button></div></div>';
  }
  var cmpName = function (a, b) { return norm(fullName(a.it)).localeCompare(norm(fullName(b.it)), 'es'); };
  function grouped(arr) {
    var g = {}; arr.forEach(function (e) { (g[e.key] = g[e.key] || []).push(e); });
    var keys = Object.keys(g).sort(function (a, b) { if (a === '·') return 1; if (b === '·') return -1; return norm(storeName('super', a)).localeCompare(norm(storeName('super', b)), 'es'); });
    return keys.map(function (k) {
      var items = g[k].sort(cmpName), tot = items.reduce(function (a, e) { return a + (e.r.missing ? 0 : e.r.total); }, 0);
      return '<section class="stack"><h3 class="lgh">' + (k === '·' ? 'Sin precio' : esc(storeName('super', k))) + ' <span class="muted small">· ' + items.length + ' producto' + (items.length > 1 ? 's' : '') + (k === '·' ? '' : ' · ' + money(tot)) + '</span></h3>' + items.map(rowHtml).join('') + '</section>';
    }).join('');
  }
  var toks = norm(ui.lq || '').split(' ').filter(Boolean);
  var shown = toks.length ? entries.filter(function (e) { var h = norm(fullName(e.it)); return toks.every(function (t) { return h.indexOf(t) >= 0; }); }) : entries;
  var pendE = shown.filter(function (e) { return !e.l.done; }), doneE = shown.filter(function (e) { return e.l.done; });
  var rows = '';
  if (toks.length && !shown.length) rows = '<div class="empty">No hay nada así en esta lista.</div>';
  else {
    rows = pendE.length ? '<h2 class="lsec">Por comprar (' + pendE.length + ')</h2>' + grouped(pendE) : '<div class="empty">No tienes nada por comprar: todo está tachado.</div>';
    if (doneE.length) {
      var open = ui.showDone || toks.length > 0;
      rows += (toks.length ? '' : '<button class="btn" data-act="ldone-toggle">' + (open ? 'Ocultar' : 'Mostrar') + ' tachados (' + doneE.length + ')</button>') +
        (open ? '<h2 class="lsec">Tachados (' + doneE.length + ') <span class="muted small">no los compras esta vez</span></h2>' + grouped(doneE) : '');
    }
  }

  var budget = +state.list.budget || 0;
  var budgetHtml = '<label>Presupuesto (opcional)<input type="number" inputmode="numeric" min="0" step="1000" data-ch="budget" value="' + (budget || '') + '" placeholder="Ej. 60000"></label>';
  if (budget > 0) budgetHtml += '<div class="bar' + (sel > budget ? ' over' : '') + '"><i style="width:' + Math.min(100, sel / budget * 100) + '%"></i></div><div class="small ' + (sel > budget ? 'up' : 'muted') + '">' + (sel > budget ? 'Te pasas por ' + money(sel - budget) : 'Te quedan ' + money(budget - sel)) + '</div>';

  var sum = '<section class="card"><div class="muted small">Total estimado con tu selección</div><div class="big num">' + money(sel) + '</div>' +
    '<div class="small muted num">Por comprar ' + money(selPend) + ' · Tachado ' + money(selDone) + '</div>' +
    '<div class="hint">Tachado = esta vez no lo compras.</div>' + (miss ? '<div class="hint warn">Faltan precios para ' + miss + ' producto' + (miss > 1 ? 's' : '') + ': el total está incompleto.</div>' : '') + budgetHtml + '</section>';

  var per = S().stores.map(function (s) {
    var t = 0, m = 0;
    lines.forEach(function (l) { var e = latest(state.items[l.itemId])[s.id]; if (e) t += lineTotal(e, l.q, today, uc); else m++; });
    return { s: s, t: t, m: m };
  }).filter(function (x) { return x.m < lines.length; }).sort(function (a, b) { return a.m - b.m || a.t - b.t; });
  var perHtml = per.length ? '<section class="card"><h3>Total por tienda</h3><table class="tbl"><thead><tr><th>Tienda</th><th class="r">Total</th><th class="r">Sin precio</th></tr></thead><tbody>' +
    per.map(function (x, i) { return '<tr' + (i === 0 ? ' class="best"' : '') + '><td>' + esc(x.s.name) + '</td><td class="r num">' + money(x.t) + '</td><td class="r">' + (x.m || '—') + '</td></tr>'; }).join('') +
    '</tbody></table><div class="hint">Comprando todo en una sola tienda. Una tienda con productos sin precio sale más barata solo en apariencia.</div></section>' : '';

  var opt = optimize(lines.map(function (l) { return { id: l.id, it: state.items[l.itemId], q: l.q }; }), S().stores.map(function (s) { return s.id; }), +S().maxStores || 2, +S().visitCost || 0, today, uc);
  lastOpt = opt.best;
  var optHtml = '';
  if (opt.best && opt.best.miss < lines.length) {
    var b = opt.best, sg = opt.single, saving = sg ? sg.total - b.total : 0;
    optHtml = '<section class="card"><h3>Mejor combinación</h3><div class="row"><span class="small muted">Hasta</span><select data-ch="maxstores" style="width:auto" aria-label="Máximo de tiendas">' +
      [1, 2, 3].map(function (n) { return '<option value="' + n + '"' + (+S().maxStores === n ? ' selected' : '') + '>' + n + ' tienda' + (n > 1 ? 's' : '') + '</option>'; }).join('') + '</select></div>' +
      '<div><b>' + b.ids.filter(function (id) { return Object.keys(b.asg).some(function (k) { return b.asg[k] === id; }); }).map(function (id) { return esc(storeName('super', id)); }).join(' + ') + '</b> · <span class="num"><b>' + money(b.total) + '</b></span></div>' +
      (sg && b.used > 1 && saving > 0.5 ? '<div class="small muted">Ahorras ' + money(saving) + ' frente a comprar todo en ' + esc(storeName('super', sg.ids[0])) + ' (' + money(sg.total) + ').</div>' : '<div class="small muted">Con esta cantidad de tiendas no hay una opción mejor que una sola.</div>') +
      (b.miss ? '<div class="hint warn">Sin precio en estas tiendas: ' + b.miss + ' producto' + (b.miss > 1 ? 's' : '') + '.</div>' : '') +
      '<div><button class="btn" data-act="apply-opt">Aplicar a mi lista</button></div></section>';
  }

  var groups = {}, total = 0;
  lines.forEach(function (l) {
    if (ui.waPend && l.done) return;
    var it = state.items[l.itemId], r = resolveLine(l, it), key = r.missing ? '·' : r.sid;
    (groups[key] = groups[key] || { store: r.missing ? 'Sin precio' : storeName('super', r.sid), total: 0, lines: [] });
    groups[key].lines.push({ q: l.q, name: fullName(it) + ' ' + it.qty + it.unit, total: r.missing ? null : r.total });
    if (!r.missing) { groups[key].total += r.total; total += r.total; }
  });
  var gl = Object.keys(groups).map(function (k) { var g = groups[k]; if (k === '·') g.total = null; return g; });
  var text = whatsText(gl, total, miss ? '(faltan precios de algunos productos)' : '', state.lists.length > 1 ? state.list.name : '');
  var share = '<section class="card"><h3>Compartir</h3><label class="chk"><input type="checkbox" data-ch="wapend"' + (ui.waPend ? ' checked' : '') + '> Solo lo que falta por comprar</label>' +
    '<div class="row"><a class="btn primary" href="https://wa.me/?text=' + encodeURIComponent(text) + '" target="_blank" rel="noopener">Enviar por WhatsApp</a><button class="btn" data-act="wa-copy">Copiar texto</button></div>' +
    '<details><summary class="small muted">Ver mensaje</summary><pre class="small" style="white-space:pre-wrap;margin:6px 0 0">' + esc(text) + '</pre></details></section>';
  renderLbody.text = text;

  el.innerHTML = '<div class="stack">' + rows + '</div>' + sum + perHtml + optHtml + share +
    '<div class="row">' + (boughtLines().length ? '<button class="btn sm primary" data-act="lbought">Ya compré (' + boughtLines().length + '): pasar a la despensa</button>' : '') + '<button class="btn sm" data-act="lclear-done">Quitar tachados</button><button class="btn sm danger" data-act="lclear-all">Vaciar lista</button></div>';
}
function addToList(itemId) {
  var ex = state.list.lines.filter(function (l) { return l.itemId === itemId; })[0];
  if (ex) { ex.q += 1; ex.done = false; } else state.list.lines.push({ id: uid(), itemId: itemId, q: 1, done: false, store: 'auto' });
  markList();
}

/* ---------- Despensa ---------- */
function pRows() { return state.pantry.rows; }
function r2(n) { return Math.round(n * 100) / 100; }
function pantryAdd(itemId, n) {
  var r = pRows()[itemId] || (pRows()[itemId] = { qty: 0 });
  r.qty = Math.max(0, r2((+r.qty || 0) + n)); r.upd = new Date().toISOString();
  if (n > 0) r.bought = r.upd;
}
/* Tachado = esta vez no lo compro. Lo que NO está tachado se compró: pasa a la despensa y sale de la lista. */
function boughtLines() { return state.list.lines.filter(function (l) { return !l.done && state.items[l.itemId]; }); }
function moveBoughtToPantry() {
  var buy = boughtLines(), added = [];
  buy.forEach(function (l) { added.push({ id: l.itemId, n: l.q, existed: !!pRows()[l.itemId] }); pantryAdd(l.itemId, l.q); });
  var ids = {}; buy.forEach(function (l) { ids[l.id] = 1; });
  state.pantry.last = { at: new Date().toISOString(), added: added, lines: clone(buy), listId: state.activeList };
  state.list.lines = state.list.lines.filter(function (l) { return !ids[l.id]; });
  markPantry(); markList();
  return buy.length;
}
function undoPurchase() {
  var last = state.pantry.last; if (!last) return 0;
  last.added.forEach(function (a) {
    var r = pRows()[a.id]; if (!r) return;
    r.qty = Math.max(0, r2((+r.qty || 0) - a.n));
    if (r.qty <= 0 && !a.existed) delete pRows()[a.id];
  });
  var tl = state.lists.filter(function (x) { return x.id === last.listId; })[0] || state.list;
  last.lines.forEach(function (l) { if (!tl.lines.some(function (x) { return x.id === l.id; })) tl.lines.push(l); });
  delete state.pantry.last; markPantry(); markList();
  return last.added.length;
}
function onList(itemId) { return state.list.lines.some(function (l) { return l.itemId === itemId && !l.done; }); }
function viewPantry() {
  return '<div class="view"><div class="stack"><input id="padd" type="search" data-in="padd" placeholder="Añadir a la despensa: escribe un producto" aria-label="Añadir producto a la despensa" autocomplete="off"><div id="psug" class="sugg"></div></div>' +
    '<input id="pq" type="search" data-in="pq" placeholder="Buscar en mi despensa" aria-label="Buscar en la despensa" autocomplete="off" value="' + esc(ui.pq) + '"><div id="pbody" class="stack"></div></div>';
}
function renderPsug() {
  var el = $('#psug'), q = $('#padd') ? $('#padd').value : ''; if (!el) return;
  var toks = norm(q).split(' ').filter(Boolean);
  if (!toks.length) { el.innerHTML = ''; return; }
  var m = superItems().filter(function (it) { var h = norm(fullName(it)); return toks.every(function (t) { return h.indexOf(t) >= 0; }); }).slice(0, 6);
  el.innerHTML = m.length ? m.map(function (it) { return '<button data-act="padd-pick" data-id="' + it.id + '">' + esc(fullName(it)) + ' <span class="muted">· ' + it.qty + ' ' + it.unit + '</span></button>'; }).join('') : '<div class="muted small">No existe ese producto. Créalo primero en la pestaña Productos.</div>';
}
function prowHtml(x) {
  var out = !(+x.r.qty > 0), id = x.it.id, b = x.r.bought ? fdate(isoOf(new Date(x.r.bought))) : '';
  return '<div class="pan-row' + (out ? ' out' : '') + '"><div class="lname"><b>' + esc(fullName(x.it)) + '</b> <span class="muted small">' + x.it.qty + ' ' + x.it.unit + '</span><br>' +
    (out ? '<span class="pill bad">Agotado</span> ' : '') + (onList(id) ? '<span class="pill plain">en la lista</span> ' : '') + (b ? '<span class="muted small">comprado el ' + esc(b) + '</span>' : '') + '</div>' +
    '<div class="lctl"><span class="qty"><button data-act="puse" data-id="' + id + '" aria-label="Usé uno"' + (out ? ' disabled' : '') + '>−</button><button class="qn" data-act="pedit" data-id="' + id + '" aria-label="Cambiar cantidad">' + x.r.qty + '</button><button data-act="pplus" data-id="' + id + '" aria-label="Sumar uno">+</button></span>' +
    (onList(id) ? '' : '<button class="btn sm' + (out ? ' primary' : '') + '" data-act="ptolist" data-id="' + id + '">A la lista</button>') +
    '<button class="btn sm link danger" data-act="pdel" data-id="' + id + '">Quitar</button></div></div>';
}
function renderPbody() {
  var el = $('#pbody'); if (!el) return;
  var rows = Object.keys(pRows()).map(function (id) { return { it: state.items[id], r: pRows()[id] }; }).filter(function (x) { return x.it; });
  var toks = norm(ui.pq || '').split(' ').filter(Boolean);
  if (toks.length) rows = rows.filter(function (x) { var h = norm(fullName(x.it)); return toks.every(function (t) { return h.indexOf(t) >= 0; }); });
  if (!rows.length) { el.innerHTML = '<div class="empty">' + (toks.length ? 'No hay nada así en tu despensa.' : 'Tu despensa está vacía.<br>En la <b>Lista</b>, deja sin tachar lo que compraste y toca <b>Ya compré</b>: pasa aquí solo.') + '</div>'; return; }
  var all = Object.keys(pRows()).filter(function (id) { return state.items[id]; });
  var have = all.filter(function (id) { return +pRows()[id].qty > 0; }), units = have.reduce(function (a, id) { return a + (+pRows()[id].qty); }, 0);
  var cmp = function (a, b) { return norm(fullName(a.it)).localeCompare(norm(fullName(b.it))); };
  var out = rows.filter(function (x) { return !(+x.r.qty > 0); }).sort(cmp), inn = rows.filter(function (x) { return +x.r.qty > 0; });
  var html = '<section class="card"><div class="muted small">En tu despensa</div><div class="big num">' + have.length + ' <span class="muted small">productos · ' + String(r2(units)).replace('.', ',') + ' unidades</span></div>' +
    '<div class="small ' + (all.length - have.length ? 'up' : 'muted') + '">' + (all.length - have.length ? (all.length - have.length) + ' agotado' + (all.length - have.length > 1 ? 's' : '') : 'Nada agotado') + '</div></section>';
  if (out.length) html += '<section class="stack"><div class="row" style="justify-content:space-between"><h3 style="margin:0">Agotados (' + out.length + ')</h3>' + (out.some(function (x) { return !onList(x.it.id); }) ? '<button class="btn sm" data-act="pout-tolist">Pasar todos a la lista</button>' : '') + '</div>' + out.map(prowHtml).join('') + '</section>';
  var cats = {}; inn.forEach(function (x) { var c = x.it.category || 'Sin categoría'; (cats[c] = cats[c] || []).push(x); });
  Object.keys(cats).sort(function (a, b) { var ia = CATS.indexOf(a), ib = CATS.indexOf(b); return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.localeCompare(b); }).forEach(function (c) {
    html += '<section class="stack"><h3 style="margin:0">' + esc(c) + '</h3>' + cats[c].sort(cmp).map(prowHtml).join('') + '</section>';
  });
  html += '<div class="row">' + (state.pantry.last ? '<button class="btn sm" data-act="pundo">Deshacer última compra</button>' : '') + '<button class="btn sm danger" data-act="pclear">Vaciar despensa</button></div>';
  el.innerHTML = html;
}

/* ---------- Comparador (calculadora) ---------- */
function newCalcRow(unit) { return { name: '', price: '', packs: 1, qty: '', unit: unit || 'g', pt: 'none', pv: '', pn: 2, pm: 1 }; }
function unitOpts(sel) { return Object.keys(UNITS).map(function (u) { return '<option' + (u === sel ? ' selected' : '') + '>' + u + '</option>'; }).join(''); }
function viewCalc() {
  var items = superItems().sort(function (a, b) { return norm(fullName(a)).localeCompare(norm(fullName(b))); });
  return '<div class="view"><p class="hint" style="margin:0">Pon el precio y el tamaño de cada opción. Se compara por precio unitario, con packs y descuentos incluidos.</p>' +
    '<div class="row"><select data-ch="calcload" aria-label="Cargar un producto guardado" class="grow"><option value="">Cargar un producto guardado…</option>' +
    items.map(function (it) { return '<option value="' + it.id + '">' + esc(fullName(it)) + ' · ' + it.qty + ' ' + it.unit + '</option>'; }).join('') + '</select></div>' +
    '<div id="crows" class="stack">' + ui.calc.map(calcRowHtml).join('') + '</div>' +
    '<div class="row"><button class="btn" data-act="calc-add">+ Opción</button><button class="btn link" data-act="calc-reset">Limpiar</button></div>' +
    '<div id="cout" class="stack"></div></div>';
}
function calcRowHtml(r, i) {
  return '<div class="crow" id="cr' + i + '"><div class="row spread"><b>Opción ' + (i + 1) + '</b>' + (ui.calc.length > 2 ? '<button class="btn sm link danger" data-act="calc-del" data-i="' + i + '">Quitar</button>' : '') + '</div>' +
    '<label>Nombre (opcional)<input data-in="cf" data-i="' + i + '" data-f="name" value="' + esc(r.name) + '" autocomplete="off"></label>' +
    '<div class="g3"><label>Precio $<input type="number" inputmode="decimal" min="0" step="any" data-in="cf" data-i="' + i + '" data-f="price" value="' + esc(r.price) + '"></label>' +
    '<label>Tamaño<input type="number" inputmode="decimal" min="0" step="any" data-in="cf" data-i="' + i + '" data-f="qty" value="' + esc(r.qty) + '"></label>' +
    '<label>Unidad<select data-ch="cf" data-i="' + i + '" data-f="unit">' + unitOpts(r.unit) + '</select></label></div>' +
    '<div class="g3"><label>Envases<input type="number" inputmode="numeric" min="1" step="1" data-in="cf" data-i="' + i + '" data-f="packs" value="' + esc(r.packs) + '"></label>' +
    '<label>Descuento<select data-ch="cf" data-i="' + i + '" data-f="pt"><option value="none"' + (r.pt === 'none' ? ' selected' : '') + '>Ninguno</option><option value="pct"' + (r.pt === 'pct' ? ' selected' : '') + '>% de descuento</option><option value="fixed"' + (r.pt === 'fixed' ? ' selected' : '') + '>Precio oferta</option><option value="nxm"' + (r.pt === 'nxm' ? ' selected' : '') + '>Llevando varios</option></select></label>' +
    (r.pt === 'pct' || r.pt === 'fixed' ? '<label>' + (r.pt === 'pct' ? '% desc.' : 'Oferta $') + '<input type="number" inputmode="decimal" min="0" step="any" data-in="cf" data-i="' + i + '" data-f="pv" value="' + esc(r.pv) + '"></label>' : '') +
    (r.pt === 'nxm' ? '<label>Lleva / paga<span class="row" style="flex-wrap:nowrap"><input type="number" min="2" step="1" data-in="cf" data-i="' + i + '" data-f="pn" value="' + esc(r.pn) + '" aria-label="Lleva"><input type="number" min="1" step="1" data-in="cf" data-i="' + i + '" data-f="pm" value="' + esc(r.pm) + '" aria-label="Paga"></span></label>' : '') +
    '</div><div id="cres' + i + '"></div></div>';
}
function calcRes(r) {
  var price = pnum(r.price), packs = Math.max(1, Math.floor(pnum(r.packs) || 1)), qty = pnum(r.qty);
  if (!(price > 0 && qty > 0)) return null;
  var total = price * packs;
  if (r.pt === 'pct' && pnum(r.pv) > 0) total = total * (1 - Math.min(100, pnum(r.pv)) / 100);
  else if (r.pt === 'fixed' && pnum(r.pv) > 0) total = Math.min(price, pnum(r.pv)) * packs;
  else if (r.pt === 'nxm' && pnum(r.pn) > 1 && pnum(r.pm) >= 1 && pnum(r.pm) < pnum(r.pn)) { var n = pnum(r.pn), m = pnum(r.pm), g = Math.floor(packs / n); total = (g * m + packs - g * n) * price; }
  var base = packs * qty * UNITS[r.unit].k, d = unitDisplay(r.unit, S().small);
  return { total: total, packs: packs, unit: total / base * d.mult, label: d.label, fam: UNITS[r.unit].f };
}
function renderCalcOut() {
  var res = ui.calc.map(calcRes), ref = null, best = Infinity;
  res.forEach(function (x) { if (x && !ref) ref = x.fam; });
  res.forEach(function (x) { if (x && x.fam === ref && x.unit < best) best = x.unit; });
  var valid = res.filter(function (x) { return x && x.fam === ref; }).length;
  ui.calc.forEach(function (r, i) {
    var el = $('#cres' + i), box = $('#cr' + i); if (!el) return;
    var x = res[i], h = '', win = false;
    if (!x) h = '<div class="hint">Completa precio y tamaño.</div>';
    else if (x.fam !== ref) h = '<div class="hint warn">Esta unidad no se puede comparar con la de la primera opción.</div>';
    else {
      win = valid > 1 && Math.abs(x.unit - best) < 1e-9;
      h = '<div class="cout"><span class="big num">' + money(x.unit) + '</span><span class="muted">por ' + x.label + '</span>' + (win ? pill('conviene más') : (valid > 1 ? pill('+' + Math.round((x.unit / best - 1) * 100) + '% más caro', 'bad') : '')) + '</div>' +
        '<div class="small muted num">Pagas ' + money(x.total) + (x.packs > 1 ? ' por ' + x.packs + ' envases' : '') + '</div>' +
        '<div><button class="btn sm" data-act="calc-save" data-i="' + i + '">Guardar en mis productos</button></div>';
    }
    box.classList.toggle('win', win);
    el.innerHTML = h;
  });
}

/* ---------- Ofertas ---------- */
function viewMore() {
  var rows = [['ofer', 'Ofertas', 'Descuentos vigentes en cada tienda'], ['fuel', 'Bencina', 'Precios por estación y si conviene el desvío'], ['set', 'Ajustes', 'Tiendas, respaldo, GitHub, instalar la app']];
  return '<div class="view">' + rows.map(function (r) { return '<button class="bigbtn" data-act="tab" data-t="' + r[0] + '"><b>' + r[1] + '</b><span class="muted small">' + r[2] + '</span></button>'; }).join('') + '</div>';
}
function viewOfer() {
  var today = todayISO(), uc = S().useCard, list = [];
  superItems().forEach(function (it) {
    var cur = latest(it);
    Object.keys(cur).forEach(function (sid) { var e = cur[sid]; if (promoActive(e.promo, today, uc)) list.push({ it: it, e: e, sid: sid }); });
  });
  var shown = list.filter(function (x) { return !ui.ofStore || x.sid === ui.ofStore; });
  shown.sort(function (a, b) { return (a.e.promo.to || '9999').localeCompare(b.e.promo.to || '9999'); });
  var chips = '<div class="chips"><button class="chip" data-act="ofstore" data-s="" aria-pressed="' + (!ui.ofStore) + '">Todas</button>' +
    S().stores.map(function (s) { return '<button class="chip" data-act="ofstore" data-s="' + s.id + '" aria-pressed="' + (ui.ofStore === s.id) + '">' + esc(s.name) + '</button>'; }).join('') + '</div>';
  var body = shown.length ? shown.map(function (x) {
    var eff = effPrice(x.e, today, uc), soon = x.e.promo.to && daysBetween(today, x.e.promo.to) <= 2;
    return '<article class="card"><div class="row spread"><b>' + esc(fullName(x.it)) + '</b><span class="meta">' + esc(storeName('super', x.sid)) + '</span></div>' +
      '<div class="row"><span class="num"><s class="muted">' + money(x.e.price) + '</s> <b>' + money(eff) + '</b></span><span class="muted small num">' + money(unitPrice(eff, x.it, S().small)) + '/' + unitDisplay(x.it.unit, S().small).label + '</span></div>' +
      '<div class="row">' + promoPills(x.e, today, uc) + (soon ? pill(daysBetween(today, x.e.promo.to) === 0 ? 'termina hoy' : 'termina pronto', 'bad') : '') + '</div>' +
      '<div class="row"><button class="btn sm" data-act="to-list" data-id="' + x.it.id + '">A la lista</button></div></article>';
  }).join('') : '<div class="empty">No hay ofertas vigentes' + (ui.ofStore ? ' en esta tienda' : '') + '.<br>Agrégalas al registrar un precio, en el bloque «Descuento».</div>';
  return '<div class="view">' + chips + (S().useCard ? '' : '<div class="hint">Las ofertas con tarjeta están ocultas (Ajustes).</div>') + body + '</div>';
}

/* ---------- Bencina ---------- */
function fuelType() { return ui.fuelType || S().fuel || '95'; }
function viewFuel() {
  var today = todayISO(), n = daysToThursday(today);
  var stale = 0;
  Object.keys(state.items).forEach(function (k) { var it = state.items[k]; if (it.kind !== 'fuel') return; var cur = latest(it); Object.keys(cur).forEach(function (s) { if (isStale(cur[s], today, 0, true)) stale++; }); });
  var next = n === 0 ? 'Hoy se ajustan los precios.' : 'Próximo ajuste: jueves (en ' + n + ' día' + (n > 1 ? 's' : '') + ').';
  var stSel = function (id, v) { return '<select id="' + id + '" data-ch="' + id + '"><option value="">Elegir…</option>' + S().stations.map(function (s) { return '<option value="' + s.id + '"' + (v === s.id ? ' selected' : '') + '>' + esc(s.name) + '</option>'; }).join('') + '</select>'; };
  return '<div class="view"><div class="banner info"><span>' + next + (stale ? ' ' + stale + ' precio' + (stale > 1 ? 's' : '') + ' anterior' + (stale > 1 ? 'es' : '') + ' al último ajuste.' : '') + '</span></div>' +
    '<div class="row spread"><div class="seg" role="group" aria-label="Combustible">' + FUELS.map(function (f) { return '<button data-act="fueltype" data-f="' + f + '" aria-pressed="' + (fuelType() === f) + '">' + f + '</button>'; }).join('') + '</div>' +
    '<button class="btn primary" data-act="fuel-add">+ Registrar precio</button></div>' +
    '<label>Litros a cargar<input id="liters" type="number" inputmode="decimal" min="0" step="any" data-in="liters" value="' + esc(ui.liters) + '"></label>' +
    '<div id="fuelout" class="stack"></div>' +
    '<section class="card"><h3>¿Vale la pena desviarse?</h3><p class="hint" style="margin:0">Compara tu estación de siempre con otra más barata, descontando la bencina del desvío.</p>' +
    '<div class="g2"><label>Estación de siempre' + stSel('detA', ui.detA) + '</label><label>Otra estación' + stSel('detB', ui.detB) + '</label></div>' +
    '<label>Kilómetros extra (ida y vuelta)<input id="detKm" type="number" inputmode="decimal" min="0" step="any" data-in="detKm" value="' + esc(ui.detKm) + '"></label><div id="detout"></div></section></div>';
}
function renderFuelOut() {
  var el = $('#fuelout'); if (!el) return;
  var today = todayISO(), uc = S().useCard, type = fuelType(), it = state.items['fuel-' + type], L = pnum(ui.liters), kmL = pnum(S().kmL);
  var rows = S().stations.map(function (st) {
    var e = it ? latest(it)[st.id] : null;
    return { st: st, e: e, p: e ? effPrice(e, today, uc) : Infinity };
  }).sort(function (a, b) { return a.p < b.p ? -1 : a.p > b.p ? 1 : 0; });
  var any = rows.some(function (r) { return r.e; });
  if (!any) el.innerHTML = '<div class="empty">Aún no hay precios de ' + (type === 'Diésel' ? 'diésel' : 'bencina ' + type) + '.<br>Usa <b>+ Registrar precio</b>.</div>';
  else el.innerHTML = '<section class="card"><h3>Bencina ' + (type === 'Diésel' ? 'diésel' : type) + '</h3><table class="tbl"><thead><tr><th>Estación</th><th class="r">$/L</th><th class="r">Cargar ' + (L || 0) + ' L</th>' + (kmL > 0 ? '<th class="r">$/km</th>' : '') + '</tr></thead><tbody>' +
    rows.map(function (r, i) {
      if (!r.e) return '<tr><td>' + esc(r.st.name) + '</td><td class="r muted" colspan="' + (kmL > 0 ? 3 : 2) + '">sin precio</td></tr>';
      var disc = r.p < r.e.price - 1e-9;
      return '<tr' + (i === 0 ? ' class="best"' : '') + '><td>' + esc(r.st.name) + '<div class="small muted">' + fdate(r.e.date) + ' · ' + ago(r.e.date) + '</div>' +
        '<div class="row">' + (isStale(r.e, today, 0, true) ? pill('anterior al último jueves', 'bad') : '') + promoPills(r.e, today, uc) + '</div></td>' +
        '<td class="r num">' + (disc ? '<s class="muted">' + money(r.e.price) + '</s><br>' : '') + money(r.p) + '</td><td class="r num">' + money(r.p * L) + '</td>' + (kmL > 0 ? '<td class="r num">' + money(r.p / kmL) + '</td>' : '') + '</tr>';
    }).join('') + '</tbody></table><div class="row"><button class="btn sm" data-act="fuel-hist">Historial de precios</button></div>' +
    (kmL > 0 ? '<div class="hint">Costo por km con ' + kmL + ' km/L (se cambia en Ajustes).</div>' : '') + '</section>';
  renderDet();
}
function renderDet() {
  var el = $('#detout'); if (!el) return;
  var it = state.items['fuel-' + fuelType()], today = todayISO(), uc = S().useCard;
  if (!ui.detA || !ui.detB || ui.detA === ui.detB) { el.innerHTML = '<div class="hint">Elige dos estaciones distintas.</div>'; return; }
  var ea = it && latest(it)[ui.detA], eb = it && latest(it)[ui.detB];
  if (!ea || !eb) { el.innerHTML = '<div class="hint warn">Falta el precio de ' + (fuelType() === 'Diésel' ? 'diésel' : 'la ' + fuelType()) + ' en una de las dos.</div>'; return; }
  var d = detour(effPrice(ea, today, uc), effPrice(eb, today, uc), pnum(ui.liters), pnum(ui.detKm), pnum(S().kmL));
  el.innerHTML = '<div class="stack"><div class="small num">Ahorro en ' + pnum(ui.liters) + ' L: <b>' + money(d.saving) + '</b> · Bencina del desvío: <b>' + money(d.cost) + '</b></div>' +
    '<div class="' + (d.net > 0 ? 'down' : 'up') + ' big num">' + (d.net > 0 ? 'Ganas ' + money(d.net) : d.net < 0 ? 'Pierdes ' + money(-d.net) : 'Da lo mismo') + '</div>' +
    '<div class="hint">' + (d.net > 0 ? 'Conviene ir a ' + esc(storeName('fuel', ui.detB)) + '.' : 'Conviene quedarte en ' + esc(storeName('fuel', ui.detA)) + '.') + ' No incluye el tiempo del desvío.</div></div>';
}

/* ---------- Ajustes ---------- */
function viewSet() {
  function storeList(kind) {
    var arr = kind === 'fuel' ? S().stations : S().stores;
    return arr.map(function (s) {
      return '<div class="row"><input class="grow" data-ch="st-name" data-k="' + kind + '" data-id="' + s.id + '" value="' + esc(s.name) + '" aria-label="Nombre"><button class="btn sm danger" data-act="st-del" data-k="' + kind + '" data-id="' + s.id + '">Quitar</button></div>';
    }).join('') + '<div class="row"><input class="grow" id="new-' + kind + '" placeholder="' + (kind === 'fuel' ? 'Nueva estación' : 'Nueva tienda') + '" autocomplete="off"><button class="btn sm" data-act="st-add" data-k="' + kind + '">Añadir</button></div>';
  }
  return '<div class="view">' +
    '<section class="card"><h3>Tiendas</h3>' + storeList('super') + '</section>' +
    '<section class="card"><h3>Estaciones de servicio</h3>' + storeList('fuel') + '</section>' +
    '<section class="card"><h3>Cálculos</h3><div class="stack">' +
    '<label class="chk"><input type="checkbox" data-ch="usecard"' + (S().useCard ? ' checked' : '') + '> Contar descuentos que piden tarjeta o club</label>' +
    '<label class="chk"><input type="checkbox" data-ch="small"' + (S().small ? ' checked' : '') + '> Mostrar precio por 100 g / 100 ml en vez de kg / L</label>' +
    '<div class="g2"><label>Precio desactualizado después de (días)<input type="number" min="1" step="1" data-ch="stale" value="' + S().staleDays + '"></label>' +
    '<label>Costo por tienda extra ($)<input type="number" min="0" step="100" data-ch="visit" value="' + S().visitCost + '"></label></div>' +
    '<div class="g2"><label>Rendimiento del auto (km/L)<input type="number" min="0" step="any" data-ch="kmL" value="' + S().kmL + '"></label>' +
    '<label>Combustible habitual<select data-ch="fuelpref">' + FUELS.map(function (f) { return '<option' + (S().fuel === f ? ' selected' : '') + '>' + f + '</option>'; }).join('') + '</select></label></div>' +
    '</div></section>' +
    '<section class="card"><h3>Recordatorio de los jueves</h3><p class="hint" style="margin:0">Los precios de los combustibles se ajustan los jueves. La app avisa al abrirla; para que te avise con ella cerrada, descarga un evento semanal para tu calendario.</p>' +
    '<div class="row"><label style="max-width:150px">Hora<input type="time" data-ch="rtime" value="' + esc(S().remindTime) + '"></label>' +
    (canDownload() ? '<button class="btn" data-act="ics">Descargar recordatorio (.ics)</button>' : '<span class="hint">La descarga no está disponible aquí: pídele a Claude que cree el evento en tu calendario.</span>') + '</div></section>' +
    '<section class="card"><h3>Respaldo</h3><p class="hint" style="margin:0">' + (mode === 'db' ? 'Tus datos están guardados en la nube de este artefacto.' : isPwa ? 'Tus datos se guardan en este teléfono. Si cambias de teléfono o borras los datos del navegador, se pierden: por eso conviene respaldar cada tanto. Último respaldo: ' + (S().lastBackup ? fdate(isoOf(new Date(S().lastBackup))) : 'ninguno') + '.' : 'Tus datos están solo en este navegador. Haz respaldos seguido.') + '</p>' +
    '<div class="row"><button class="btn" data-act="export">Exportar</button><button class="btn" data-act="import">Importar</button></div></section>' +
    (isPwa ? '<section class="card"><h3>Instalar en el teléfono</h3><p class="hint" style="margin:0">Instalada, la app abre como cualquier otra, sin barra del navegador, y funciona sin conexión. En Chrome: menú ⋮ → «Instalar app» o «Agregar a la pantalla principal». En iPhone (Safari): Compartir → «Agregar a inicio».</p>' +
      (deferredInstall ? '<div><button class="btn primary" data-act="install">Instalar ahora</button></div>' : '') + '</section>' + ghCard() : '') + '</div>';
}

/* ---------- Diálogos ---------- */
function openModal(title, body, foot) {
  $('#mtitle').textContent = title; $('#mbody').innerHTML = body; $('#mfoot').innerHTML = foot || '';
  $('#modal').hidden = false; document.body.classList.add('noscroll');
  var f = $('#mbody input:not([type=checkbox]), #mbody select, #mbody textarea'); if (f && !/Android|iPhone|iPad/i.test(navigator.userAgent)) f.focus();
}
function closeModal() { $('#modal').hidden = true; document.body.classList.remove('noscroll'); mctx = null; }
function confirmBox(msg, label, yes) {
  var prev = mctx;
  openModal('Confirmar', '<p style="margin:0">' + esc(msg) + '</p>', '<button class="btn" data-act="m-close">Cancelar</button><button class="btn danger" data-act="m-yes">' + esc(label) + '</button>');
  mctx = { type: 'confirm', yes: yes, prev: prev };
}
function storeOpts(kind, sel) {
  var arr = kind === 'fuel' ? S().stations : S().stores;
  return arr.map(function (s) { return '<option value="' + s.id + '"' + (sel === s.id ? ' selected' : '') + '>' + esc(s.name) + '</option>'; }).join('');
}
function promoBlock(p) {
  p = p || { type: 'none' };
  return '<fieldset><legend>Descuento (opcional)</legend><label>Tipo<select id="p-ptype" data-ch="ptype">' +
    [['none', 'Sin descuento'], ['pct', '% de descuento'], ['fixed', 'Precio de oferta'], ['nxm', 'Llevando varios (2×1, 3×2)']].map(function (o) { return '<option value="' + o[0] + '"' + (p.type === o[0] ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select></label>' +
    '<div id="p-gval"><label><span id="p-vlab">Descuento (%)</span><input id="p-pval" type="number" inputmode="decimal" min="0" step="any" value="' + esc(p.value || '') + '"></label></div>' +
    '<div id="p-gnxm" class="g2"><label>Lleva<input id="p-pn" type="number" min="2" step="1" value="' + esc(p.n || 2) + '"></label><label>Paga<input id="p-pm" type="number" min="1" step="1" value="' + esc(p.m || 1) + '"></label></div>' +
    '<div id="p-grest" class="stack"><div class="g2"><label>Desde<input id="p-pfrom" type="date" value="' + esc(p.from || '') + '"></label><label>Hasta<input id="p-pto" type="date" value="' + esc(p.to || '') + '"></label></div>' +
    '<label>Condición (opcional)<input id="p-pcond" placeholder="Ej. mínimo 3 unidades" value="' + esc(p.cond || '') + '"></label>' +
    '<label class="chk"><input id="p-pcard" type="checkbox"' + (p.card ? ' checked' : '') + '> Solo con tarjeta, club o cuenta</label></div></fieldset>';
}
function syncPromo() {
  var t = $('#p-ptype'); if (!t) return; var v = t.value;
  $('#p-gval').hidden = !(v === 'pct' || v === 'fixed'); $('#p-gnxm').hidden = v !== 'nxm'; $('#p-grest').hidden = v === 'none';
  $('#p-vlab').textContent = v === 'fixed' ? 'Precio de oferta ($)' : 'Descuento (%)';
}
function readPromo() {
  var t = $('#p-ptype').value; if (t === 'none') return { promo: null };
  var p = { type: t, from: $('#p-pfrom').value || '', to: $('#p-pto').value || '', cond: $('#p-pcond').value.trim(), card: $('#p-pcard').checked };
  if (p.from && p.to && p.to < p.from) return { err: 'La fecha «hasta» es anterior a «desde».' };
  if (t === 'pct') { p.value = pnum($('#p-pval').value); if (!(p.value > 0 && p.value <= 100)) return { err: 'El porcentaje debe estar entre 1 y 100.' }; }
  else if (t === 'fixed') { p.value = pnum($('#p-pval').value); if (!(p.value > 0)) return { err: 'Escribe el precio de oferta.' }; }
  else { p.n = Math.floor(pnum($('#p-pn').value)); p.m = Math.floor(pnum($('#p-pm').value)); if (!(p.n >= 2 && p.m >= 1 && p.m < p.n)) return { err: 'En «lleva / paga», paga debe ser menor que lleva (por ejemplo 2 y 1).' }; }
  return { promo: p };
}
function priceBlock(kind, e, title) {
  return '<fieldset><legend>' + title + '</legend><div class="g2"><label>' + (kind === 'fuel' ? 'Estación' : 'Tienda') + '<select id="p-store">' + storeOpts(kind, e && e.store) + '</select></label>' +
    '<label>Precio $' + (kind === 'fuel' ? ' por litro' : '') + '<input id="p-price" type="number" inputmode="decimal" min="0" step="any" value="' + esc(e ? e.price : '') + '"></label></div>' +
    '<label>Fecha del precio<input id="p-date" type="date" value="' + esc(e ? e.date : todayISO()) + '"></label></fieldset>' + promoBlock(e && e.promo);
}
function readPrice(kind, required) {
  var price = pnum($('#p-price').value), store = $('#p-store').value, date = $('#p-date').value || todayISO();
  if (!price && !required) return { none: true };
  if (!(price > 0)) return { err: 'Escribe un precio mayor que cero.' };
  if (!store) return { err: 'Elige ' + (kind === 'fuel' ? 'la estación' : 'la tienda') + '. Se agregan en Ajustes.' };
  var pr = readPromo(); if (pr.err) return pr;
  var e = { id: uid(), store: store, price: price, date: date, addedAt: new Date().toISOString() };
  if (pr.promo) e.promo = pr.promo;
  return { entry: e };
}
function showErr(msg) {
  var el = $('#merr'); if (!el) { var d = document.createElement('div'); d.id = 'merr'; d.className = 'hint warn'; $('#mbody').appendChild(d); el = d; }
  el.textContent = msg; el.scrollIntoView({ block: 'nearest' });
}
function openProd(id, pre) {
  var it = id ? state.items[id] : null, p = pre || {};
  mctx = { type: 'prod', id: id, pre: p };
  var v = function (k, d) { return esc(it ? (it[k] == null ? '' : it[k]) : (p[k] != null ? p[k] : d)); };
  var unit = it ? it.unit : (p.unit || 'g');
  openModal(it ? 'Editar producto' : 'Nuevo producto',
    '<label>Nombre<input id="f-name" list="dl-names" data-in="pf" value="' + v('name', '') + '" autocomplete="off" placeholder="Ej. Arroz grado 1"></label>' +
    '<div class="g2"><label>Marca<input id="f-brand" data-in="pf" value="' + v('brand', '') + '" autocomplete="off"></label><label>Categoría<select id="f-cat" data-ch="catsel">' + catOpts(it ? it.category : (p.category || '')) + '</select></label></div>' +
    '<input id="f-cat-new" placeholder="Nombre de la nueva categoría" autocomplete="off" hidden>' +
    '<div class="g2"><label>Cantidad por envase<input id="f-qty" type="number" inputmode="decimal" min="0" step="any" data-in="pf" value="' + v('qty', '') + '"></label><label>Unidad<select id="f-unit" data-ch="pf">' + unitOpts(unit) + '</select></label></div>' +
    '<div id="f-hint" class="hint"></div>' + (it ? '' : priceBlock('super', p.entry, 'Precio inicial (opcional)')),
    (it ? '<button class="btn danger" data-act="m-del-prod">Eliminar</button>' : '') + '<button class="btn" data-act="m-close">Cancelar</button><button class="btn primary" data-act="m-save-prod">Guardar</button>');
  syncPromo(); checkDup();
}
function catOpts(sel) {
  sel = (sel || '').trim();
  var all = CATS.slice();
  Object.keys(state.items).forEach(function (k) { var c = (state.items[k].category || '').trim(); if (c && all.indexOf(c) < 0) all.push(c); });
  if (sel && all.indexOf(sel) < 0) all.push(sel);
  return '<option value=""' + (sel ? '' : ' selected') + '>Elegir categoría…</option>' + all.map(function (c) { return '<option' + (c === sel ? ' selected' : '') + '>' + esc(c) + '</option>'; }).join('') + '<option value="__new">Otra (escribir)…</option>';
}
function readCat() { var v = $('#f-cat').value; return (v === '__new' ? $('#f-cat-new').value : v).trim(); }
function checkDup() {
  var h = $('#f-hint'); if (!h || !mctx || mctx.type !== 'prod') return;
  var name = $('#f-name').value.trim(), qty = pnum($('#f-qty').value);
  if (!name || !(qty > 0)) { h.textContent = ''; h.classList.remove('warn'); return; }
  var key = itemKey({ name: name, brand: $('#f-brand').value.trim(), qty: qty, unit: $('#f-unit').value });
  var dup = superItems().filter(function (x) { return itemKey(x) === key && x.id !== mctx.id; })[0];
  mctx.dup = dup ? dup.id : null;
  h.textContent = dup ? 'Ya existe «' + fullName(dup) + '» con ese tamaño: al guardar se añadirá el precio a ese producto.' : '';
  h.classList.toggle('warn', !!dup);
}
function saveProd() {
  var name = $('#f-name').value.trim(), qty = pnum($('#f-qty').value);
  if (!name) return showErr('Escribe el nombre del producto.');
  if (!(qty > 0)) return showErr('Escribe la cantidad por envase (por ejemplo 1 y kg).');
  var data = { name: name, brand: $('#f-brand').value.trim(), category: readCat(), qty: qty, unit: $('#f-unit').value };
  var it = mctx.id ? state.items[mctx.id] : null, entry = null;
  if (!it) {
    var pr = readPrice('super', false); if (pr.err) return showErr(pr.err);
    entry = pr.entry || null;
    var dup = mctx.dup && state.items[mctx.dup];
    if (dup) { if (entry) { dup.prices.push(entry); markItem(dup); } it = dup; toast('Ya existía: añadí el precio a ese producto'); }
    else { it = Object.assign({ id: uid(), kind: 'super', createdAt: new Date().toISOString(), prices: entry ? [entry] : [] }, data); state.items[it.id] = it; markItem(it); toast('Producto guardado'); }
    if (mctx.pre && mctx.pre.addToList) { addToList(it.id); }
  } else { Object.assign(it, data); markItem(it); toast('Cambios guardados'); }
  closeModal(); render();
}
function openPrice(itemId, entryId) {
  var it = state.items[itemId], fuel = it.kind === 'fuel', e = entryId ? it.prices.filter(function (x) { return x.id === entryId; })[0] : null;
  mctx = { type: 'price', id: itemId, eid: entryId };
  openModal((e ? 'Editar precio · ' : 'Nuevo precio · ') + fullName(it), priceBlock(fuel ? 'fuel' : 'super', e, e ? 'Precio' : 'Precio de hoy'),
    '<button class="btn" data-act="m-close">Cancelar</button><button class="btn primary" data-act="m-save-price">Guardar</button>');
  syncPromo();
}
function savePrice() {
  var it = state.items[mctx.id], fuel = it.kind === 'fuel', pr = readPrice(fuel ? 'fuel' : 'super', true);
  if (pr.err) return showErr(pr.err);
  if (mctx.eid) {
    var i = it.prices.findIndex(function (x) { return x.id === mctx.eid; });
    if (i >= 0) { pr.entry.id = mctx.eid; pr.entry.addedAt = it.prices[i].addedAt || pr.entry.addedAt; it.prices[i] = pr.entry; }
  } else it.prices.push(pr.entry);
  markItem(it); toast('Precio guardado'); var back = mctx.back; closeModal(); render(); if (back) openHist(it.id);
}
function openHist(itemId, onlyStore) {
  var it = state.items[itemId], fuel = it.kind === 'fuel', today = todayISO(), uc = S().useCard;
  mctx = { type: 'hist', id: itemId };
  var by = {};
  it.prices.forEach(function (e) { (by[e.store] = by[e.store] || []).push(e); });
  var body = '<div class="meta">' + (fuel ? '' : 'Producto añadido el ' + esc(fdt(it.createdAt)) + '. ') + 'Cada cambio de precio queda registrado con su fecha.</div>';
  var keys = Object.keys(by);
  if (!keys.length) body += '<div class="empty">Sin precios todavía.</div>';
  keys.forEach(function (sid) {
    var arr = by[sid].slice().sort(function (a, b) { return b.date.localeCompare(a.date) || (b.addedAt || '').localeCompare(a.addedAt || ''); });
    body += '<h3>' + esc(storeName(fuel ? 'fuel' : 'super', sid)) + '</h3><div class="hist">' + arr.map(function (e, i) {
      var prev = arr[i + 1], d = prev ? e.price - prev.price : 0;
      var delta = prev ? (d > 0 ? '<span class="up">▲ ' + money(d) + '</span>' : d < 0 ? '<span class="down">▼ ' + money(-d) + '</span>' : '<span class="muted">sin cambio</span>') : '';
      return '<div class="h"><div><b class="num">' + money(e.price) + (fuel ? '/L' : '') + '</b> ' + delta + '<div class="small muted">' + fdate(e.date) + (e.addedAt ? ' · registrado ' + esc(fdt(e.addedAt)) : '') + '</div><div class="row">' + promoPills(e, today, uc) + '</div></div>' +
        '<div class="row"><button class="btn sm" data-act="price-edit" data-id="' + it.id + '" data-e="' + e.id + '">Editar</button><button class="btn sm danger" data-act="price-del" data-id="' + it.id + '" data-e="' + e.id + '">Quitar</button></div></div>';
    }).join('') + '</div>';
  });
  openModal('Historial · ' + fullName(it), body, '<button class="btn" data-act="price-add" data-id="' + it.id + '">+ Precio</button><button class="btn primary" data-act="m-close">Listo</button>');
}
function openFuelAdd() {
  var type = fuelType();
  mctx = { type: 'fuel' };
  openModal('Registrar precio de bencina',
    '<label>Combustible<select id="fa-type">' + FUELS.map(function (f) { return '<option' + (f === type ? ' selected' : '') + '>' + f + '</option>'; }).join('') + '</select></label>' + priceBlock('fuel', null, 'Precio por litro'),
    '<button class="btn" data-act="m-close">Cancelar</button><button class="btn primary" data-act="m-save-fuel">Guardar</button>');
  syncPromo();
}
function saveFuel() {
  var pr = readPrice('fuel', true); if (pr.err) return showErr(pr.err);
  var type = $('#fa-type').value, id = 'fuel-' + type, it = state.items[id];
  if (!it) { it = { id: id, kind: 'fuel', name: type, brand: '', category: 'Combustible', qty: 1, unit: 'L', createdAt: new Date().toISOString(), prices: [] }; state.items[id] = it; }
  it.prices.push(pr.entry); markItem(it); ui.fuelType = type; toast('Precio guardado'); closeModal(); render();
}
function openBatch() {
  mctx = { type: 'batch', rows: null };
  openModal('Ingreso rápido',
    '<p class="hint" style="margin:0">Una línea por producto: nombre, tamaño y precio al final. Ejemplos: <i>Arroz Tucapel 1kg 1.290</i> · <i>Leche Colun 1L 990</i> · <i>Huevos 12un 3490</i></p>' +
    '<div class="g2"><label>Tienda<select id="b-store">' + storeOpts('super') + '</select></label><label>Fecha<input id="b-date" type="date" value="' + todayISO() + '"></label></div>' +
    '<textarea id="b-text" placeholder="Arroz Tucapel 1kg 1290&#10;Fideos Lucchetti 400g 890"></textarea><div id="b-prev" class="stack"></div>',
    '<button class="btn" data-act="m-close">Cancelar</button><button class="btn primary" data-act="b-prev">Vista previa</button>');
}
function batchPreview() {
  var lines = $('#b-text').value.split('\n').map(parseLine).filter(Boolean), ok = lines.filter(function (l) { return !l.error; });
  mctx.rows = ok;
  var items = superItems();
  $('#b-prev').innerHTML = lines.map(function (l) {
    if (l.error) return '<div class="hint warn">«' + esc(l.raw) + '»: ' + esc(l.error) + '</div>';
    var key = itemKey({ name: l.name, brand: '', qty: l.qty, unit: l.unit }), ex = items.filter(function (x) { return itemKey(x) === key; })[0];
    l.exists = ex ? ex.id : null;
    return '<div class="hist"><div class="h"><div><b>' + esc(l.name) + '</b> <span class="muted small">' + l.qty + ' ' + l.unit + '</span></div><div class="row"><span class="num"><b>' + money(l.price) + '</b></span>' + pill(ex ? 'se añade a uno existente' : 'producto nuevo', ex ? '' : 'plain') + '</div></div></div>';
  }).join('') || '<div class="hint">Escribe al menos una línea.</div>';
  $('#mfoot').innerHTML = '<button class="btn" data-act="m-close">Cancelar</button><button class="btn primary" data-act="b-save"' + (ok.length ? '' : ' disabled') + '>Guardar ' + ok.length + '</button>';
}
function batchSave() {
  var store = $('#b-store').value, date = $('#b-date').value || todayISO(); if (!store) return showErr('Elige la tienda. Se agregan en Ajustes.');
  var n = 0, items = superItems();
  mctx.rows.forEach(function (r) {
    var key = itemKey({ name: r.name, brand: '', qty: r.qty, unit: r.unit }), it = items.filter(function (x) { return itemKey(x) === key; })[0];
    if (!it) { it = { id: uid(), kind: 'super', name: r.name, brand: '', category: '', qty: r.qty, unit: r.unit, createdAt: new Date().toISOString(), prices: [] }; state.items[it.id] = it; items.push(it); }
    it.prices.push({ id: uid(), store: store, price: r.price, date: date, addedAt: new Date().toISOString() });
    markItem(it); n++;
  });
  toast(n + ' precio' + (n > 1 ? 's' : '') + ' guardado' + (n > 1 ? 's' : '')); closeModal(); render();
}
/* ---------- Importar boleta (texto que devuelve una IA) ---------- */
function receiptPrompt() {
  var stores = S().stores.map(function (x) { return x.name; }).join(', ');
  return 'Te paso la foto de una boleta de supermercado de Chile. Devuélveme SOLO texto plano (sin explicaciones, sin tablas, sin comillas) en este formato exacto:\n\n' +
    'Tienda: <una de: ' + stores + '>\nFecha: AAAA-MM-DD\nnombre del producto con tamaño | precio por unidad | cantidad | categoría | texto original de la boleta\n\n' +
    'Reglas:\n- Una línea por producto. Nada más.\n- Escribe el nombre legible y completo (expande las abreviaciones: «ACEITE VEG CHEF» pasa a «Aceite vegetal Chef»), con la marca si aparece y el tamaño al final (900 g, 1 L, 12 un).\n' +
    '- El precio es lo que realmente se pagó por UNA unidad, en pesos chilenos, sin puntos ni símbolo $, con el descuento ya aplicado.\n- Si compré varias unidades iguales, pon el precio de una y en cantidad cuántas fueron.\n' +
    '- Productos por peso (frutas, verduras, carne): precio por kg, el nombre con «1 kg» y en cantidad los kilos comprados (ej. 0,85).\n- Categoría: una de: ' + CATS.join(', ') + '.\n- Texto original: copia exacta de la descripción como sale impresa en la boleta (ej. GDN PROTE CHIR140G), sin cambiarla.\n- Si no entiendes con seguridad una abreviatura, NO adivines: antes de darme el resultado, pregúntame lo que necesites (todo junto, en una lista corta) y espera mi respuesta.\n- Ignora bolsas, subtotales, propinas, puntos y medios de pago.';
}
function openReceipt(text) {
  mctx = { type: 'receipt', text: text || '' };
  openModal('Importar boleta',
    '<p class="hint" style="margin:0">1) Copia las instrucciones y pégalas en una IA (Claude, ChatGPT, Gemini) junto con la foto de la boleta. 2) Pega aquí lo que te devuelva.</p>' +
    '<div><button class="btn" data-act="rc-prompt">Copiar instrucciones para la IA</button></div>' +
    '<textarea id="rc-text" placeholder="Tienda: Alvi&#10;Fecha: 2026-12-17&#10;Aceite vegetal 900 g | 1430 | 1 | Despensa">' + esc(text || '') + '</textarea>' +
    '<div class="g2"><label>Tienda<select id="rc-store">' + storeOpts('super') + '</select></label><label>Fecha<input id="rc-date" type="date" value="' + todayISO() + '"></label></div>' +
    '<p class="hint" style="margin:0">Si la IA puso la tienda y la fecha, se usan esas.</p>',
    '<button class="btn" data-act="m-close">Cancelar</button><button class="btn primary" data-act="rc-review">Revisar</button>');
}
function receiptReview() {
  var text = $('#rc-text').value, parsed = parseReceipt(text);
  if (!parsed.rows.length) return showErr('No encontré productos. Pega el texto que devolvió la IA, una línea por producto.');
  var storeSel = $('#rc-store').value, store = storeSel, st = norm(parsed.store);
  if (st) { var hit = S().stores.filter(function (x) { var n = norm(x.name); return n === st || st.indexOf(n) >= 0 || n.indexOf(st) >= 0; })[0]; if (hit) store = hit.id; }
  if (!store) return showErr('Elige la tienda. Se agregan en Ajustes.');
  var date = parsed.date || $('#rc-date').value || todayISO(), items = superItems(), choice = [], opts = [];
  var rows = parsed.rows.map(function (r, i) {
    var m = matchItems(r.name, items, 6, { store: store, orig: r.orig }); opts.push(m);
    choice.push(m.length && m[0].score >= 0.75 ? m[0].it.id : '__new');
    return r;
  });
  mctx = { type: 'receipt2', text: text, parsed: parsed, store: store, date: date, choice: choice, pantry: false };
  var nNew = choice.filter(function (c) { return c === '__new'; }).length;
  var html = '<div class="small muted">' + esc(storeName('super', store)) + ' · ' + esc(fdate(date)) + ' · ' + rows.length + ' línea' + (rows.length > 1 ? 's' : '') + ': ' + (rows.length - nNew) + ' coinciden con tus productos, ' + nNew + ' son nuevos. Revisa lo que dice «Crear nuevo».</div>' +
    parsed.errors.map(function (e) { return '<div class="hint warn">«' + esc(e.raw) + '»: ' + esc(e.error) + '</div>'; }).join('') +
    rows.map(function (r, i) {
      var o = opts[i].map(function (x) { return '<option value="' + x.it.id + '"' + (choice[i] === x.it.id ? ' selected' : '') + '>' + (x.alias ? '✓ ' : '') + esc(fullName(x.it)) + ' · ' + x.it.qty + ' ' + x.it.unit + '</option>'; }).join('');
      o += '<option value="__new"' + (choice[i] === '__new' ? ' selected' : '') + '>➕ Crear producto nuevo</option><option value="__skip">🚫 No importar</option>';
      return '<div class="rrow"><div><b>' + esc(r.name) + '</b> <span class="num"><b>' + money(r.price) + '</b></span>' + (r.qty !== 1 ? ' <span class="muted small">× ' + r.qty + '</span>' : '') + (r.cat ? ' <span class="muted small">· ' + esc(r.cat) + '</span>' : '') + (opts[i].length && opts[i][0].alias ? ' <span class="pill">la recordé</span>' : '') + '</div>' +
        '<select data-ch="rsel" data-i="' + i + '" aria-label="Producto para ' + esc(r.name) + '">' + o + '</select></div>';
    }).join('') +
    '<label class="chk"><input type="checkbox" data-ch="rpantry"> También sumar lo comprado a la despensa</label><div class="hint">No lo actives si usas «Ya compré» en la lista: se sumaría dos veces. Lo que elijas aquí se recuerda: la próxima vez que salga el mismo texto en la boleta, se empareja solo.</div>';
  $('#mbody').innerHTML = html;
  $('#mfoot').innerHTML = '<button class="btn" data-act="rc-back">Volver</button><button class="btn primary" data-act="rc-apply">Guardar ' + rows.length + ' precios</button>';
}
function receiptApply() {
  var c = mctx, now = new Date().toISOString(), n = 0, created = 0, pn = 0;
  c.parsed.rows.forEach(function (r, i) {
    var ch = c.choice[i]; if (ch === '__skip') return;
    var it;
    if (ch === '__new') {
      var p = parseLine(r.name + ' ' + r.price), nm = p && !p.error ? p : { name: r.name, qty: 1, unit: 'un' };
      it = { id: uid(), kind: 'super', name: nm.name, brand: '', category: r.cat || '', qty: nm.qty, unit: nm.unit, createdAt: now, prices: [] };
      state.items[it.id] = it; created++;
    } else it = state.items[ch];
    if (!it) return;
    var ak = aliasKey(r.orig || '');
    if (ak) { it.aliases = it.aliases || []; if (!it.aliases.some(function (a) { return a.s === c.store && a.t === ak; })) it.aliases.push({ s: c.store, t: ak }); }
    var ex = it.prices.filter(function (e) { return e.store === c.store && e.date === c.date; })[0];
    if (ex) { ex.price = r.price; ex.addedAt = now; delete ex.promo; } else it.prices.push({ id: uid(), store: c.store, price: r.price, date: c.date, addedAt: now });
    markItem(it); n++;
    if (c.pantry) { pantryAdd(it.id, r.qty); pn++; }
  });
  if (pn) markPantry();
  toast(n + ' precio' + (n !== 1 ? 's' : '') + ' guardado' + (n !== 1 ? 's' : '') + (created ? ' (' + created + ' producto' + (created > 1 ? 's' : '') + ' nuevo' + (created > 1 ? 's' : '') + ')' : '') + (pn ? ' · sumado a la despensa' : ''));
  closeModal(); render();
}
function exportData() { return JSON.stringify({ v: 1, exportedAt: new Date().toISOString(), settings: state.settings, items: Object.keys(state.items).map(function (k) { return state.items[k]; }), lists: state.lists, activeList: state.activeList, pantry: state.pantry }, null, 1); }
async function saveFile(name, data) {
  if (!downloads && isPwa) { anchorDownload(name, data); toast('Archivo descargado'); return true; }
  if (!downloads) return false;
  try { await downloads.save({ filename: name, data: data }); toast('Archivo guardado'); return true; }
  catch (e) { if (!e || e.code !== 'declined') toast('No se pudo descargar: copia el texto en su lugar'); return false; }
}
async function copyText(t, ta) {
  try { await navigator.clipboard.writeText(t); toast('Copiado'); return true; }
  catch (e) { if (ta) { ta.focus(); ta.select(); } toast('Selecciona el texto y cópialo a mano'); return false; }
}
function openExport() {
  mctx = { type: 'export', text: exportData() };
  openModal('Exportar respaldo', '<p class="hint" style="margin:0">Guarda este texto en un lugar seguro. Para restaurar, usa Importar.</p><textarea id="x-text" readonly>' + esc(mctx.text) + '</textarea>',
    '<button class="btn" data-act="x-copy">Copiar</button>' + (canDownload() ? '<button class="btn" data-act="x-file">Descargar .json</button>' : '') + '<button class="btn primary" data-act="m-close">Listo</button>');
}
function openImport() {
  mctx = { type: 'import' };
  openModal('Importar respaldo', '<p class="hint warn" style="margin:0">Reemplaza todo lo que tienes ahora por el contenido del respaldo.</p><label>Archivo .json<input id="i-file" type="file" accept=".json,application/json"></label><label>O pega el texto<textarea id="i-text"></textarea></label>',
    '<button class="btn" data-act="m-close">Cancelar</button><button class="btn primary" data-act="i-go">Reemplazar mis datos</button>');
}
function importData(text) {
  var d; try { d = JSON.parse(text); } catch (e) { return showErr('El texto no es un respaldo válido.'); }
  if (!d || !Array.isArray(d.items) || !d.settings) return showErr('El respaldo no tiene el formato esperado.');
  Object.keys(state.items).forEach(function (k) { mark('items/' + k, 'delete'); });
  state.items = {}; d.items.forEach(function (it) { if (it && it.id && it.prices) { state.items[it.id] = it; markItem(it); } });
  state.settings = Object.assign(clone(DEFAULTS), d.settings); markSettings();
  if (d.lists && d.lists.length) setLists(d.lists, d.activeList); else setLists(d.list && d.list.lines ? [{ id: 'main', name: 'Principal', lines: d.list.lines, budget: d.list.budget || 0 }] : [], 'main'); markList();
  state.pantry = d.pantry && d.pantry.rows ? { rows: d.pantry.rows, last: d.pantry.last } : { rows: {} }; markPantry();
  toast('Respaldo importado'); closeModal(); render();
}

/* ---------- Acciones ---------- */
function lineById(id) { return state.list.lines.filter(function (l) { return l.id === id; })[0]; }
function act(a, b) {
  var id = b.dataset.id;
  switch (a) {
    case 'tab': go(b.dataset.t); break;
    case 'new-prod': openProd(null); break;
    case 'edit-prod': openProd(id); break;
    case 'price-add': openPrice(id); break;
    case 'price-edit': mctx = null; openPrice(id, b.dataset.e); mctx.back = true; break;
    case 'price-del': confirmBox('¿Quitar este precio del historial?', 'Quitar', function () {
      var it = state.items[id]; it.prices = it.prices.filter(function (x) { return x.id !== b.dataset.e; }); markItem(it); render(); openHist(id);
    }); break;
    case 'hist': openHist(id); break;
    case 'to-list': addToList(id); toast('Añadido a la lista' + listLabel()); render(); break;
    case 'compare-from': loadCalc(id); break;
    case 'batch': openBatch(); break;
    case 'receipt': openReceipt(); break;
    case 'rc-prompt': copyText(receiptPrompt()); break;
    case 'rc-review': receiptReview(); break;
    case 'rc-back': { var tx = mctx && mctx.text; openReceipt(tx); break; }
    case 'rc-apply': receiptApply(); break;
    case 'b-prev': batchPreview(); break;
    case 'b-save': batchSave(); break;
    case 'm-close': if (mctx && mctx.type === 'confirm' && mctx.prev) { var pv = mctx.prev; closeModal(); if (pv.type === 'hist') openHist(pv.id); } else closeModal(); break;
    case 'm-yes': { var y = mctx.yes; closeModal(); y(); break; }
    case 'm-save-prod': saveProd(); break;
    case 'm-save-price': savePrice(); break;
    case 'm-save-fuel': saveFuel(); break;
    case 'm-del-prod': { var pid = mctx.id; confirmBox('¿Eliminar este producto y todo su historial de precios?', 'Eliminar', function () {
      delete state.items[pid]; mark('items/' + pid, 'delete'); state.list.lines = state.list.lines.filter(function (l) { return l.itemId !== pid; }); markList(); render();
    }); break; }
    case 'ldone-toggle': ui.showDone = !ui.showDone; renderLbody(); break;
    case 'lst-switch': state.activeList = id; markList(); render(); break;
    case 'lst-new': {
      openModal('Nueva lista', '<label>Nombre<input id="ln-name" placeholder="Ej. Feria, Cumpleaños, Ferretería" autocomplete="off"></label><label>Empezar con<select id="ln-from"><option value="">Lista vacía</option><option value="tachada">Copia de «' + esc(state.list.name) + '» con todo tachado</option><option value="libre">Copia de «' + esc(state.list.name) + '» sin tachar</option></select></label><p class="hint" style="margin:0">Tachado = esta vez no lo compras. Con todo tachado, solo destachas lo que sí necesitas.</p>',
        '<button class="btn" data-act="m-close">Cancelar</button><button class="btn primary" data-act="lst-new-go">Crear</button>'); mctx = { type: 'lstnew' }; break; }
    case 'lst-new-go': {
      var nm0 = ($('#ln-name').value || '').trim(), from = $('#ln-from').value;
      if (!nm0) { toast('Ponle un nombre a la lista'); break; }
      var nl = { id: uid(), name: nm0, lines: [], budget: 0 };
      if (from) nl.lines = clone(state.list.lines).filter(function (l) { return state.items[l.itemId]; }).map(function (l) { l.id = uid(); l.done = from === 'tachada'; return l; });
      state.lists.push(nl); state.activeList = nl.id; markList(); closeModal(); toast('Lista «' + nm0 + '» creada'); render(); break; }
    case 'lst-rename': openModal('Renombrar lista', '<label>Nombre<input id="ln-name" value="' + esc(state.list.name) + '" autocomplete="off"></label>', '<button class="btn" data-act="m-close">Cancelar</button><button class="btn primary" data-act="lst-rename-go">Guardar</button>'); mctx = { type: 'lstren' }; break;
    case 'lst-rename-go': { var rn = ($('#ln-name').value || '').trim(); if (!rn) { toast('El nombre no puede quedar vacío'); break; } state.list.name = rn; markList(); closeModal(); render(); break; }
    case 'lst-del': { if (state.lists.length < 2) { toast('Tiene que quedar al menos una lista'); break; }
      confirmBox('¿Eliminar la lista «' + state.list.name + '» con sus ' + state.list.lines.length + ' productos? Los productos siguen en Productos.', 'Eliminar', function () {
        var gone = state.activeList; state.lists = state.lists.filter(function (l) { return l.id !== gone; }); state.activeList = state.lists[0].id; markList(); render(); }); break; }
    case 'lbought': { var nb = boughtLines().length;
      openModal('Ya compré', '<p style="margin:0">' + (nb > 1 ? 'Los ' + nb + ' productos sin tachar se suman' : 'El producto sin tachar se suma') + ' a tu despensa (con la cantidad de la lista) y salen de la lista. Lo que tachaste (no lo compras esta vez) se queda donde está.</p>',
        '<button class="btn" data-act="m-close">Cancelar</button><button class="btn primary" data-act="lbought-go">Pasar a la despensa</button>'); mctx = { type: 'bought' }; break; }
    case 'lbought-go': { var mv = moveBoughtToPantry(); closeModal(); toast(mv + ' producto' + (mv > 1 ? 's' : '') + ' en la despensa'); render(); break; }
    case 'padd-pick': pantryAdd(id, 1); markPantry(); $('#padd').value = ''; renderPsug(); renderPbody(); toast('Sumado a la despensa'); break;
    case 'puse': { var ur = pRows()[id]; if (ur && ur.qty > 0) { pantryAdd(id, -1); markPantry(); renderPbody(); } break; }
    case 'pplus': pantryAdd(id, 1); markPantry(); renderPbody(); break;
    case 'pedit': { var er = pRows()[id], eit = state.items[id];
      openModal('Cantidad en despensa', '<p style="margin:0"><b>' + esc(fullName(eit)) + '</b></p><label>Cuántos tienes<input id="p-qty" type="number" inputmode="decimal" min="0" step="any" value="' + esc(er ? er.qty : 0) + '"></label>',
        '<button class="btn" data-act="m-close">Cancelar</button><button class="btn primary" data-act="pedit-save">Guardar</button>'); mctx = { type: 'pedit', id: id }; break; }
    case 'pedit-save': { var pc = mctx; var nv = parseFloat(String($('#p-qty').value).replace(',', '.')); if (!pc || isNaN(nv) || nv < 0) { toast('Pon un número válido'); break; }
      var rr = pRows()[pc.id] || (pRows()[pc.id] = { qty: 0 }); rr.qty = r2(nv); rr.upd = new Date().toISOString(); markPantry(); closeModal(); renderPbody(); break; }
    case 'ptolist': addToList(id); renderPbody(); renderNav(); toast('Agregado a la lista' + listLabel()); break;
    case 'pout-tolist': { var cnt = 0; Object.keys(pRows()).forEach(function (pid) { if (state.items[pid] && !(+pRows()[pid].qty > 0) && !onList(pid)) { addToList(pid); cnt++; } }); renderPbody(); renderNav(); toast(cnt + ' a la lista'); break; }
    case 'pundo': confirmBox('¿Deshacer la última compra? Se restan de la despensa esos productos y vuelven a la lista.', 'Deshacer', function () { var n = undoPurchase(); toast('Compra deshecha (' + n + ')'); render(); }); break;
    case 'pclear': confirmBox('¿Vaciar toda la despensa? Los productos siguen en Productos.', 'Vaciar', function () { state.pantry = { rows: {} }; markPantry(); renderPbody(); }); break;
    case 'pdel': confirmBox('¿Quitar este producto de la despensa? Sigue existiendo en Productos.', 'Quitar', function () { delete pRows()[id]; markPantry(); renderPbody(); }); break;
    case 'ladd-pick': addToList(id); $('#ladd').value = ''; renderLsug(); renderLbody(); renderNav(); break;
    case 'ladd-new': { var nm = $('#ladd').value.trim(); openProd(null, { name: nm, addToList: true }); break; }
    case 'qplus': { var l1 = lineById(id); l1.q += 1; markList(); renderLbody(); break; }
    case 'qminus': { var l2 = lineById(id); l2.q = Math.max(1, l2.q - 1); markList(); renderLbody(); break; }
    case 'ldel': state.list.lines = state.list.lines.filter(function (l) { return l.id !== id; }); markList(); renderLbody(); renderNav(); break;
    case 'lclear-done': state.list.lines = state.list.lines.filter(function (l) { return !l.done; }); markList(); renderLbody(); renderNav(); break;
    case 'lclear-all': confirmBox('¿Vaciar toda la lista de compra?', 'Vaciar', function () { state.list.lines = []; markList(); render(); }); break;
    case 'apply-opt': if (lastOpt) { state.list.lines.forEach(function (l) { if (lastOpt.asg[l.id]) l.store = lastOpt.asg[l.id]; }); markList(); renderLbody(); toast('Aplicado a tu lista'); } break;
    case 'wa-copy': copyText(renderLbody.text); break;
    case 'calc-add': if (ui.calc.length < 6) { ui.calc.push(newCalcRow(ui.calc[0].unit)); render(); } break;
    case 'calc-del': ui.calc.splice(+b.dataset.i, 1); render(); break;
    case 'calc-reset': ui.calc = [newCalcRow('g'), newCalcRow('g')]; render(); break;
    case 'calc-save': saveFromCalc(+b.dataset.i); break;
    case 'ofstore': ui.ofStore = b.dataset.s; render(); break;
    case 'fueltype': ui.fuelType = b.dataset.f; render(); break;
    case 'fuel-add': openFuelAdd(); break;
    case 'fuel-hist': { var fi = state.items['fuel-' + fuelType()]; if (fi) openHist(fi.id); break; }
    case 'st-add': {
      var k = b.dataset.k, inp = $('#new-' + k), nm2 = inp.value.trim(); if (!nm2) break;
      (k === 'fuel' ? S().stations : S().stores).push({ id: uid(), name: nm2 }); markSettings(); render(); break; }
    case 'st-del': {
      var kind = b.dataset.k, used = Object.keys(state.items).some(function (key) { var it = state.items[key]; return (it.kind === 'fuel') === (kind === 'fuel') && it.prices.some(function (e) { return e.store === id; }); });
      if (used) { toast('Tiene precios registrados: no se puede quitar'); break; }
      if (kind === 'fuel') S().stations = S().stations.filter(function (s) { return s.id !== id; }); else S().stores = S().stores.filter(function (s) { return s.id !== id; });
      markSettings(); render(); break; }
    case 'export': openExport(); break;
    case 'x-copy': copyText(mctx.text, $('#x-text')).then(function (ok) { if (ok) noteBackup(); }); break;
    case 'x-file': saveFile('precios-respaldo-' + todayISO() + '.json', mctx.text).then(function (ok) { if (ok) { noteBackup(); render(); } }); break;
    case 'import': openImport(); break;
    case 'i-go': { var t = $('#i-text').value.trim(); var f = $('#i-file').files && $('#i-file').files[0];
      if (f) { f.text().then(function (x) { importData(x); }); } else if (t) importData(t); else showErr('Elige un archivo o pega el texto.'); break; }
    case 'gh-connect': ghConnect(); break;
    case 'gh-now': ghState = 'pending'; ghSync(true); break;
    case 'gh-off': confirmBox('¿Desconectar GitHub? Tus datos siguen en este teléfono y en el repositorio, pero dejan de sincronizarse.', 'Desconectar', function () { gh = null; ghState = ''; saveGh(); closeModal(); idleStatus(); render(); }); break;
    case 'gh-remote': { var c = mctx; if (c && c.rem) finishConnect(true, c.rem); break; }
    case 'gh-local': { var c2 = mctx; if (c2 && c2.rem) finishConnect(false, c2.rem); break; }
    case 'gh-cancel': gh = loadGh(); closeModal(); render(); break;
    case 'gh-go': { var c3 = mctx; closeModal(); if (c3 && c3.go) c3.go(); break; }
    case 'install': if (deferredInstall) { deferredInstall.prompt(); deferredInstall = null; render(); } break;
    case 'ics': saveFile('recordatorio-bencina-jueves.ics', icsThursday(todayISO(), S().remindTime, 'America/Santiago')); break;
  }
}
function loadCalc(itemId) {
  var it = state.items[itemId], b = cheapestStore(it), e = b && latest(it)[b.sid];
  ui.calc[0] = Object.assign(newCalcRow(it.unit), { name: fullName(it), price: e ? e.price : '', qty: it.qty, unit: it.unit });
  if (ui.calc.length < 2) ui.calc.push(newCalcRow(it.unit));
  if (e && e.promo && e.promo.type !== 'none') { var p = e.promo; ui.calc[0].pt = p.type; ui.calc[0].pv = p.value || ''; ui.calc[0].pn = p.n || 2; ui.calc[0].pm = p.m || 1; }
  ui.calc[1].unit = it.unit; go('calc');
}
function saveFromCalc(i) {
  var r = ui.calc[i], pre = { name: r.name, qty: pnum(r.qty) || '', unit: r.unit };
  var e = { store: S().stores[0] && S().stores[0].id, price: pnum(r.price) || '', date: todayISO() };
  if (r.pt !== 'none') { var p = { type: r.pt }; if (r.pt === 'nxm') { p.n = +r.pn; p.m = +r.pm; } else p.value = pnum(r.pv); e.promo = p; }
  pre.entry = e; openProd(null, pre);
}

/* ---------- Eventos ---------- */
document.addEventListener('click', function (ev) {
  var b = ev.target.closest('[data-act]'); if (b) { act(b.dataset.act, b); return; }
  if (ev.target.id === 'modal') closeModal();
});
document.addEventListener('keydown', function (ev) {
  if (ev.key === 'Escape' && !$('#modal').hidden) closeModal();
  if (ev.key === 'Enter' && ev.target.id === 'ladd') { var f = $('#lsug button'); if (f) f.click(); }
});
document.addEventListener('input', function (ev) {
  var t = ev.target, k = t.dataset.in; if (!k) return;
  if (k === 'q') { ui.q = t.value; renderPlist(); }
  else if (k === 'ladd') renderLsug();
  else if (k === 'padd') renderPsug();
  else if (k === 'lq') { ui.lq = t.value; renderLbody(); }
  else if (k === 'pq') { ui.pq = t.value; renderPbody(); }
  else if (k === 'cf') { ui.calc[+t.dataset.i][t.dataset.f] = t.value; renderCalcOut(); }
  else if (k === 'liters') { ui.liters = t.value; renderFuelOut(); }
  else if (k === 'detKm') { ui.detKm = t.value; renderDet(); }
  else if (k === 'pf') checkDup();
});
document.addEventListener('change', function (ev) {
  var t = ev.target, k = t.dataset.ch; if (!k) return;
  var id = t.dataset.id;
  switch (k) {
    case 'sort': ui.sort = t.value; renderPlist(); break;
    case 'cat': ui.cat = t.value; renderPlist(); break;
    case 'pstore': ui.pstore = t.value; ui.pmiss = false; render(); break;
    case 'pmiss': ui.pmiss = t.checked; renderPlist(); break;
    case 'ptype': syncPromo(); break;
    case 'rsel': if (mctx && mctx.choice) mctx.choice[+t.dataset.i] = t.value; break;
    case 'rpantry': if (mctx) mctx.pantry = t.checked; break;
    case 'catsel': { var nw = $('#f-cat-new'); nw.hidden = t.value !== '__new'; if (!nw.hidden) nw.focus(); break; }
    case 'pf': checkDup(); break;
    case 'lchk': lineById(id).done = t.checked; markList(); renderLbody(); renderNav(); break;
    case 'lstore': lineById(id).store = t.value; markList(); renderLbody(); break;
    case 'budget': state.list.budget = pnum(t.value); markList(); renderLbody(); break;
    case 'maxstores': S().maxStores = +t.value; markSettings(); renderLbody(); break;
    case 'wapend': ui.waPend = t.checked; renderLbody(); break;
    case 'cf': ui.calc[+t.dataset.i][t.dataset.f] = t.value; render(); break;
    case 'calcload': if (t.value) loadCalc(t.value); break;
    case 'detA': ui.detA = t.value; renderDet(); break;
    case 'detB': ui.detB = t.value; renderDet(); break;
    case 'usecard': S().useCard = t.checked; markSettings(); break;
    case 'small': S().small = t.checked; markSettings(); break;
    case 'stale': S().staleDays = Math.max(1, Math.floor(pnum(t.value)) || 30); markSettings(); break;
    case 'visit': S().visitCost = Math.max(0, pnum(t.value)); markSettings(); break;
    case 'kmL': S().kmL = Math.max(0, pnum(t.value)); markSettings(); break;
    case 'fuelpref': S().fuel = t.value; markSettings(); break;
    case 'rtime': S().remindTime = t.value || '08:00'; markSettings(); break;
    case 'st-name': {
      var arr = t.dataset.k === 'fuel' ? S().stations : S().stores, s = arr.filter(function (x) { return x.id === id; })[0], v = t.value.trim();
      if (s && v) { s.name = v; markSettings(); } else if (s) t.value = s.name; break; }
  }
});

window.addEventListener('beforeinstallprompt', function (e) { e.preventDefault(); deferredInstall = e; if (ui.tab === 'set') render(); });
/* ---------- Arranque ---------- */
async function boot() {
  render();
  var overlay = $('#boot'), slow = setTimeout(function () { $('#bootmsg').textContent = 'Está tardando más de lo normal.'; $('#bootlocal').hidden = false; }, 10000);
  var forced = new Promise(function (res) { $('#bootlocal').addEventListener('click', function () { res('local'); }); });
  var cl = window.claude, dbP = cl && cl.use ? cl.use('db').catch(function () { return null; }) : Promise.resolve(null);
  var got = await Promise.race([dbP, forced]);
  clearTimeout(slow);
  if (got && got !== 'local') {
    db = got; mode = 'db';
    try { await loadDb(); } catch (e) { mode = 'local'; db = null; loadLocal(); setStatus('No se pudo leer la nube: trabajando en este navegador', true); }
  } else {
    mode = 'local'; var had = loadLocal();
    if (isPwa && !had) {
      try { var r = await fetch('seed.json'); if (r.ok) { mergeLoaded(await r.json()); S().lastBackup = new Date().toISOString(); markAll(); } } catch (e) { /* sin datos iniciales */ }
    }
    if (isPwa) gh = loadGh();
    if (isPwa) {
      try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (e) { /* opcional */ }
      try { if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js'); } catch (e) { /* opcional */ }
    }
  }
  if (mode === 'db') idleStatus(); else if ($('#status').textContent === 'Cargando…') idleStatus();
  if (cl && cl.use) cl.use('downloads').then(function (d) { downloads = d; if (ui.tab === 'set') render(); }).catch(function () { });
  overlay.hidden = true; render();
  if (ghOn()) { ghState = 'pending'; idleStatus(); ghSync(); }
}
window.addEventListener('online', function () { if (ghOn()) ghSync(); });
/* Si cierran o cambian de app antes de que corra el guardado diferido, se guarda en el acto */
function flushNow() { if (dirty.size && mode === 'local') { clearTimeout(flushTimer); flush(); } }
window.addEventListener('pagehide', flushNow);
document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'hidden') flushNow(); });
document.addEventListener('visibilitychange', function () { if (ghOn() && document.visibilityState === 'visible' && Date.now() - ghLastRun > 20000) ghSync(); });
function start(d) {
  if (d) { if (d.tab) ui.tab = d.tab; if (d.calc) ui.calc = d.calc; if (d.liters != null) ui.liters = d.liters; if (d.detKm != null) ui.detKm = d.detKm; if (d.fuelType) ui.fuelType = d.fuelType; if (d.detA) ui.detA = d.detA; if (d.detB) ui.detB = d.detB; }
  boot();
}
(function () {
  var hot = window.claude && window.claude.hot;
  if (hot && hot.snapshot) hot.snapshot(function () { return { tab: ui.tab, calc: ui.calc, liters: ui.liters, detKm: ui.detKm, fuelType: ui.fuelType, detA: ui.detA, detB: ui.detB }; });
  if (hot && hot.ready) hot.ready(start); else start((hot && hot.data) || {});
})();
