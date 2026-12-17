/* Lógica pura de Precios al día: sin DOM, para poder probarla aparte. */
var UNITS = {
  g:  { f: 'm', k: 1 },
  kg: { f: 'm', k: 1000 },
  ml: { f: 'v', k: 1 },
  L:  { f: 'v', k: 1000 },
  un: { f: 'c', k: 1 },
  m:  { f: 'l', k: 1 }
};

function norm(s) {
  return String(s == null ? '' : s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();
}
function fullName(it) { return (it.name + ' ' + (it.brand || '')).trim(); }
function baseQty(it) { return it.qty * UNITS[it.unit].k; }
function itemKey(it) { return norm(fullName(it)) + '|' + baseQty(it) + '|' + UNITS[it.unit].f; }

function unitDisplay(unit, small) {
  var f = UNITS[unit].f;
  if (f === 'm') return small ? { mult: 100, label: '100 g' } : { mult: 1000, label: 'kg' };
  if (f === 'v') return small ? { mult: 100, label: '100 ml' } : { mult: 1000, label: 'L' };
  if (f === 'c') return { mult: 1, label: 'un' };
  return { mult: 1, label: 'm' };
}
function unitPrice(total, it, small) {
  return total / baseQty(it) * unitDisplay(it.unit, small).mult;
}

/* Fechas ISO (yyyy-mm-dd) sin zona horaria */
function isoOf(d) {
  var m = d.getMonth() + 1, day = d.getDate();
  return d.getFullYear() + '-' + (m < 10 ? '0' : '') + m + '-' + (day < 10 ? '0' : '') + day;
}
function todayISO() { return isoOf(new Date()); }
function parseISO(s) { var p = s.split('-'); return new Date(+p[0], +p[1] - 1, +p[2]); }
function daysBetween(a, b) { return Math.round((parseISO(b) - parseISO(a)) / 86400000); }
function addDaysISO(s, n) { var d = parseISO(s); d.setDate(d.getDate() + n); return isoOf(d); }
function lastThursdayISO(today) {
  var d = parseISO(today);
  return addDaysISO(today, -((d.getDay() - 4 + 7) % 7));
}
function daysToThursday(today) { return (4 - parseISO(today).getDay() + 7) % 7; }

/* Promociones */
function promoActive(p, today, useCard) {
  if (!p || !p.type || p.type === 'none') return false;
  if (p.from && today < p.from) return false;
  if (p.to && today > p.to) return false;
  if (p.card && !useCard) return false;
  return true;
}
function effPrice(e, today, useCard) {
  var p = e.promo;
  if (!promoActive(p, today, useCard)) return e.price;
  if (p.type === 'pct') return Math.max(0, e.price * (1 - p.value / 100));
  if (p.type === 'fixed') return Math.min(e.price, p.value);
  if (p.type === 'nxm') return e.price * p.m / p.n;
  return e.price;
}
function lineTotal(e, q, today, useCard) {
  var p = e.promo;
  if (promoActive(p, today, useCard) && p.type === 'nxm') {
    var g = Math.floor(q / p.n);
    return (g * p.m + (q - g * p.n)) * e.price;
  }
  return effPrice(e, today, useCard) * q;
}
function promoLabel(p) {
  if (!p) return '';
  var t = '';
  if (p.type === 'pct') t = '-' + p.value + '%';
  else if (p.type === 'fixed') t = 'Oferta';
  else if (p.type === 'nxm') t = p.n + '×' + p.m;
  return t;
}

/* Último precio por tienda */
function latest(it) {
  var m = {};
  (it.prices || []).forEach(function (e) {
    var c = m[e.store];
    if (!c || e.date > c.date || (e.date === c.date && (e.addedAt || '') > (c.addedAt || ''))) m[e.store] = e;
  });
  return m;
}
function isStale(e, today, days, fuel) {
  if (fuel) return e.date < lastThursdayISO(today);
  return daysBetween(e.date, today) > days;
}

/* Mejor combinación de tiendas */
function combos(arr, k) {
  var out = [];
  (function rec(start, cur) {
    if (cur.length === k) { out.push(cur.slice()); return; }
    for (var i = start; i < arr.length; i++) { cur.push(arr[i]); rec(i + 1, cur); cur.pop(); }
  })(0, []);
  return out;
}
function better(a, b) { return a.miss < b.miss || (a.miss === b.miss && a.score < b.score - 1e-9); }
function optimize(items, storeIds, maxK, visit, today, useCard) {
  var best = null, single = null;
  for (var k = 1; k <= Math.min(maxK, storeIds.length); k++) {
    combos(storeIds, k).forEach(function (sub) {
      var total = 0, miss = 0, asg = {};
      items.forEach(function (x) {
        var bt = Infinity, bs = null, cur = latest(x.it);
        sub.forEach(function (sid) {
          var e = cur[sid];
          if (!e) return;
          var t = lineTotal(e, x.q, today, useCard);
          if (t < bt) { bt = t; bs = sid; }
        });
        if (bs === null) miss++; else { total += bt; asg[x.id] = bs; }
      });
      var used = {}; Object.keys(asg).forEach(function (i) { used[asg[i]] = 1; });
      var n = Object.keys(used).length;
      var cand = { ids: sub, total: total, miss: miss, used: n, score: total + visit * Math.max(0, n - 1), asg: asg };
      if (k === 1 && (!single || better(cand, single))) single = cand;
      if (!best || better(cand, best)) best = cand;
    });
  }
  return { best: best, single: single };
}

/* Ingreso rápido: "Arroz Tucapel 1kg 1290" */
function parsePrice(s) {
  s = String(s).replace(/\$/g, '');
  if (/^\d{1,3}(\.\d{3})+$/.test(s)) return +s.replace(/\./g, '');
  return +s.replace(',', '.');
}
function normUnit(u) {
  u = u.toLowerCase();
  if (u === 'gr') return 'g';
  if (u === 'l' || u === 'lt' || u === 'lts') return 'L';
  if (u === 'u') return 'un';
  return u;
}
function parseLine(line) {
  var t = String(line).trim().replace(/\s+/g, ' ');
  if (!t) return null;
  var parts = t.split(' ');
  if (parts.length < 2) return { error: 'Falta el precio', raw: line };
  var price = parsePrice(parts.pop());
  if (!isFinite(price) || price <= 0) return { error: 'Precio no válido', raw: line };
  var rest = parts.join(' ');
  var re = /(\d+(?:[.,]\d+)?)\s*(kg|gr|g|ml|lts|lt|l|un|u|m)(?![a-záéíóúñ])/gi;
  var m, last = null;
  while ((m = re.exec(rest)) !== null) last = m;
  var qty = 1, unit = 'un', name = rest;
  if (last) {
    qty = +last[1].replace(',', '.');
    unit = normUnit(last[2]);
    name = (rest.slice(0, last.index) + ' ' + rest.slice(last.index + last[0].length)).replace(/\s+/g, ' ').trim();
  }
  if (!name) return { error: 'Falta el nombre', raw: line };
  if (!(qty > 0)) return { error: 'Cantidad no válida', raw: line };
  return { name: name, qty: qty, unit: unit, price: price, raw: line };
}

/* Texto para WhatsApp */
function money(n) {
  var neg = n < 0; n = Math.abs(n);
  var s = n >= 100 ? Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.')
                   : (Math.round(n * 10) / 10).toString().replace('.', ',');
  return (neg ? '-$' : '$') + s;
}
function whatsText(groups, total, note, title) {
  var out = '🛒 ' + (title || 'Lista de compra') + '\n';
  groups.forEach(function (g) {
    out += '\n*' + g.store + '*' + (g.total != null ? ' (' + money(g.total) + ')' : '') + '\n';
    g.lines.forEach(function (l) {
      out += '• ' + l.q + ' × ' + l.name + (l.total != null ? ' · ' + money(l.total) : '') + '\n';
    });
  });
  out += '\nTotal estimado: ' + money(total);
  if (note) out += '\n' + note;
  return out;
}

/* Bencina */
function detour(priceHome, priceAlt, liters, extraKm, kmL) {
  var saving = (priceHome - priceAlt) * liters;
  var cost = kmL > 0 ? extraKm / kmL * priceAlt : 0;
  return { saving: saving, cost: cost, net: saving - cost };
}

/* Recordatorio semanal .ics */
function icsThursday(today, hhmm, tz) {
  var start = addDaysISO(today, daysToThursday(today)).replace(/-/g, '');
  var hm = (hhmm || '08:00').replace(':', '') + '00';
  var stamp = today.replace(/-/g, '') + 'T000000Z';
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Precios al dia//ES', 'CALSCALE:GREGORIAN',
    'BEGIN:VEVENT', 'UID:precios-jueves@precios-al-dia', 'DTSTAMP:' + stamp,
    'DTSTART;TZID=' + tz + ':' + start + 'T' + hm, 'DURATION:PT15M', 'RRULE:FREQ=WEEKLY;BYDAY=TH',
    'SUMMARY:Actualizar precios de bencina', 'DESCRIPTION:Los precios de los combustibles se ajustan los jueves.',
    'BEGIN:VALARM', 'TRIGGER:PT0M', 'ACTION:DISPLAY', 'DESCRIPTION:Actualizar precios de bencina', 'END:VALARM',
    'END:VEVENT', 'END:VCALENDAR'].join('\r\n') + '\r\n';
}

/* ---------- Boleta: texto devuelto por una IA -> filas ---------- */
function pad2(n) { n = String(n); return n.length < 2 ? '0' + n : n; }
function parseDateAny(s) {
  s = String(s || '').trim(); var m;
  if ((m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s))) return m[1] + '-' + pad2(m[2]) + '-' + pad2(m[3]);
  if ((m = /^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{2,4})/.exec(s))) return (m[3].length === 2 ? '20' + m[3] : m[3]) + '-' + pad2(m[2]) + '-' + pad2(m[1]);
  return '';
}
function parseReceipt(text) {
  var out = { store: '', date: '', rows: [], errors: [] };
  String(text).split(/\r?\n/).forEach(function (raw) {
    var line = raw.trim();
    if (!line || /^```/.test(line) || /^[-|:\s]+$/.test(line)) return;
    var h;
    if ((h = /^(?:tienda|supermercado|local|comercio)\s*:\s*(.+)$/i.exec(line))) { out.store = h[1].trim(); return; }
    if ((h = /^fecha\s*:\s*(.+)$/i.exec(line))) { out.date = parseDateAny(h[1]); return; }
    line = line.replace(/^\s*(?:[-•*]|\d+[.)])\s+/, '');
    if (line.charAt(0) === '|') line = line.replace(/^\||\|$/g, '');
    var f = line.indexOf('|') >= 0 ? line.split('|') : line.indexOf('\t') >= 0 ? line.split('\t') : null;
    if (f) {
      f = f.map(function (x) { return x.trim(); });
      var price = parsePrice(String(f[1] || '').replace(/\s/g, ''));
      if (!f[0]) return;
      if (!isFinite(price) || price <= 0) { if (/\d/.test(f[1] || '') || out.rows.length) out.errors.push({ raw: raw.trim(), error: 'Precio no válido' }); return; }
      var qty = f[2] ? parseFloat(String(f[2]).replace(',', '.').replace(/[^\d.]/g, '')) : 1;
      if (!(qty > 0)) qty = 1;
      out.rows.push({ raw: raw.trim(), name: f[0], price: price, qty: qty, cat: f[3] || '', orig: f[4] || '' });
      return;
    }
    var parts = line.split(/\s+/);
    if (parts.length >= 2) {
      var p2 = parsePrice(parts[parts.length - 1]);
      if (isFinite(p2) && p2 > 0) { out.rows.push({ raw: raw.trim(), name: parts.slice(0, -1).join(' '), price: p2, qty: 1, cat: '', orig: '' }); return; }
    }
    if (/\d/.test(line)) out.errors.push({ raw: raw.trim(), error: 'No entendí esta línea' });
  });
  return out;
}
function sizeOfName(name) {
  var re = /(\d+(?:[.,]\d+)?)\s*(kg|gr|g|ml|lts|lt|l|un|u|m)(?![a-záéíóúñ])/gi, m, last = null;
  while ((m = re.exec(name)) !== null) last = m;
  if (!last) return null;
  var u = normUnit(last[2]);
  return { base: +last[1].replace(',', '.') * UNITS[u].k, f: UNITS[u].f, idx: last.index, len: last[0].length };
}
function nameTokens(name) {
  var sz = sizeOfName(name), t = sz ? name.slice(0, sz.idx) + ' ' + name.slice(sz.idx + sz.len) : name;
  return norm(t).replace(/[^a-z0-9ñ ]/g, ' ').split(' ').filter(function (w) { return w.length > 1; });
}
function tokSim(a, b) {
  if (a === b) return 1;
  if (Math.min(a.length, b.length) >= 3 && (a.indexOf(b) === 0 || b.indexOf(a) === 0)) return 0.8;
  return 0;
}
function nameScore(A, B) {
  if (!A.length || !B.length) return 0;
  var s1 = 0, s2 = 0;
  A.forEach(function (a) { var b = 0; B.forEach(function (x) { b = Math.max(b, tokSim(a, x)); }); s1 += b; });
  B.forEach(function (x) { var b = 0; A.forEach(function (a) { b = Math.max(b, tokSim(a, x)); }); s2 += b; });
  return (s1 + s2) / (A.length + B.length);
}
function aliasKey(s) { return norm(s).replace(/[^a-z0-9ñ]/g, ''); }
/* opt.store + opt.orig: texto tal como sale impreso en la boleta; si ya se asoció antes a un producto, coincide al 100% */
function matchItems(name, items, n, opt) {
  var A = nameTokens(name), sz = sizeOfName(name), ak = opt && opt.orig ? aliasKey(opt.orig) : '';
  return items.map(function (it) {
    if (ak && (it.aliases || []).some(function (a) { return a.s === opt.store && a.t === ak; })) return { it: it, score: 1, alias: true };
    var sc = nameScore(A, nameTokens(fullName(it)));
    if (sz && sc > 0) {
      var f = UNITS[it.unit].f;
      if (sz.f === f && Math.abs(sz.base - baseQty(it)) < 1e-6) sc = Math.min(1, sc + 0.2);
      else if (sz.f === f) sc -= 0.3;
    }
    return { it: it, score: sc };
  }).filter(function (x) { return x.score > 0.15; }).sort(function (a, b) { return b.score - a.score; }).slice(0, n || 6);
}
