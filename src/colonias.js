'use strict';
/*
 * Colonias felinas de Can Bonastre (gestión con el método CER: captura, esterilización y retorno).
 * Cada colonia: ubicación en el mapa, número de gatos machos y hembras, cuántos están esterilizados,
 * crías y punto de alimentación. Sirve para el seguimiento y para el informe al Ayuntamiento.
 */
const { db, get, all, run, now } = require('./db');

db.exec(`
CREATE TABLE IF NOT EXISTS colonies (
  id                 INTEGER PRIMARY KEY,
  name               TEXT NOT NULL,
  address            TEXT NOT NULL,
  lat                REAL,
  lng                REAL,
  males              INTEGER NOT NULL DEFAULT 0,
  females            INTEGER NOT NULL DEFAULT 0,
  kittens            INTEGER NOT NULL DEFAULT 0,
  sterilized_males   INTEGER NOT NULL DEFAULT 0,
  sterilized_females INTEGER NOT NULL DEFAULT 0,
  feeding_point      INTEGER NOT NULL DEFAULT 0,
  caretaker          TEXT,                -- persona o grupo que la cuida (nombre de pila o alias; sin datos sensibles)
  notes              TEXT,
  status             TEXT NOT NULL DEFAULT 'activa' CHECK (status IN ('activa','inactiva')),
  created_at         TEXT NOT NULL,
  updated_at         TEXT NOT NULL
);
`);

// Crías por sexo: macho, hembra y sin identificar (las que había antes pasan a «sin identificar»)
{
  const cols = new Set(db.prepare('PRAGMA table_info(colonies)').all().map((c) => c.name));
  if (!cols.has('kittens_m')) {
    for (const c of ['kittens_m', 'kittens_f', 'kittens_u']) db.exec(`ALTER TABLE colonies ADD COLUMN ${c} INTEGER NOT NULL DEFAULT 0`);
    db.exec('UPDATE colonies SET kittens_u = kittens');
  }
}

// Adultos de los que no se sabe el sexo (total de gatos = machos + hembras + sin identificar)
{
  const cols = new Set(db.prepare('PRAGMA table_info(colonies)').all().map((c) => c.name));
  if (!cols.has('adults_u')) db.exec('ALTER TABLE colonies ADD COLUMN adults_u INTEGER NOT NULL DEFAULT 0');
}

// Separa «Carrer de Dalí 37» en calle y número (para las colonias que ya existían)
function splitAddress(a) {
  const s = String(a || '').trim();
  const m = s.match(/^(.*?)[\s,]+(?:n[º°o.]?\s*)?(\d+\s*[a-zA-Z]?(?:\s*[-–]\s*\d+[a-zA-Z]?)?)\s*$/);
  return m && m[1].trim().length >= 2 ? { street: m[1].replace(/[,\s]+$/, '').trim(), number: m[2].replace(/\s+/g, '') } : { street: s, number: '' };
}
{
  const cols = new Set(db.prepare('PRAGMA table_info(colonies)').all().map((c) => c.name));
  if (!cols.has('street')) {
    db.exec('ALTER TABLE colonies ADD COLUMN street TEXT');
    db.exec('ALTER TABLE colonies ADD COLUMN street_no TEXT');
    const upd = db.prepare('UPDATE colonies SET street = ?, street_no = ? WHERE id = ?');
    for (const c of db.prepare('SELECT id, address FROM colonies').all()) { const p = splitAddress(c.address); upd.run(p.street, p.number || null, c.id); }
  }
}

// Posición que se enseña en los mapas de socios: un punto al azar de la misma calle (no el número real).
// Se calcula una vez y se guarda, para que no cambie en cada visita (si cambiara, se podría adivinar el sitio).
{
  const cols = new Set(db.prepare('PRAGMA table_info(colonies)').all().map((c) => c.name));
  for (const c of ['pub_lat', 'pub_lng']) if (!cols.has(c)) db.exec(`ALTER TABLE colonies ADD COLUMN ${c} REAL`);
  if (!cols.has('pub_key')) db.exec('ALTER TABLE colonies ADD COLUMN pub_key TEXT');
  if (!cols.has('pub_day')) db.exec('ALTER TABLE colonies ADD COLUMN pub_day TEXT');
  if (!cols.has('pub_line')) db.exec('ALTER TABLE colonies ADD COLUMN pub_line TEXT'); // trazado de la calle (se consulta una vez)
  if (!cols.has('pub_off')) db.exec('ALTER TABLE colonies ADD COLUMN pub_off REAL'); // desplazamiento fijo y oculto del centro (m por la calle)
}
const today = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' });
const pubKey = (c) => String(c.street || '').trim().toLowerCase() + '|3'; // |3: calle del callejero de Can Bonastre
async function refreshPublic(id) {
  const c = get('SELECT * FROM colonies WHERE id = ?', id);
  if (!c || c.lat == null) return false;
  if (c.pub_lat != null && c.pub_key === pubKey(c) && c.pub_day === today() && c.pub_line && c.pub_off != null) return true;
  if (c.pub_key !== pubKey(c)) c.pub_line = null; // calle nueva, trazado antiguo o incompleto: se vuelve a pedir
  const geo = require('./geo');
  let line = null;
  if (c.pub_line && c.pub_key === pubKey(c)) { try { line = JSON.parse(c.pub_line); } catch { line = null; } }
  if (!line) line = await geo.streetLine(c.street || c.address, c).catch(() => null);
  if (line) run('UPDATE colonies SET pub_line = ? WHERE id = ?', JSON.stringify(line), c.id);
  if (c.pub_off == null || c.pub_key !== pubKey(c)) run('UPDATE colonies SET pub_off = ? WHERE id = ?', (Math.random() < 0.5 ? -1 : 1) * (8 + Math.random() * 7), c.id);
  let p = line ? geo.randomOnStreet(line, c) : null;
  if (!p) { // sin trazado de la calle: un punto a 80-160 m en una dirección al azar
    const ang = Math.random() * 2 * Math.PI; const d = 80 + Math.random() * 80;
    p = { lat: +(c.lat + (d * Math.sin(ang)) / 110540).toFixed(6), lng: +(c.lng + (d * Math.cos(ang)) / (111320 * Math.cos(c.lat * Math.PI / 180))).toFixed(6) };
  }
  // Si el trazado conseguido pasa lejos de la colonia (calle incompleta), se usa de momento y se vuelve a intentar más tarde
  let good = !!line;
  if (line) { try { good = geo.alongStreet(line).project(c.lat, c.lng).d <= 60; } catch { good = false; } }
  run('UPDATE colonies SET pub_lat = ?, pub_lng = ?, pub_key = ?, pub_day = ? WHERE id = ?', p.lat, p.lng, good ? pubKey(c) : null, today(), c.id);
  return true;
}
/** Punto aproximado para mostrar ahora: uno al azar de toda la calle, distinto en cada visita.
 *  Se reparte por igual por la calle, así que ni recargando muchas veces se deduce el sitio real (la media da el centro de la calle). */
// Entre 0 y 70 m del sitio real, siempre sobre su misma calle (por la calle y en línea recta)
const APPROX = { min: 0, max: 70, jitter: 50, radius: 80 };
function approxPoint(c) {
  const r6 = (p) => ({ lat: +p.lat.toFixed(6), lng: +p.lng.toFixed(6), r: APPROX.radius });
  // Desplazamiento fijo y oculto del centro (8-15 m): la media de muchas visitas no da el sitio real
  const o = c.pub_off != null ? c.pub_off : 12;
  const off = Math.sign(o || 1) * Math.min(15, Math.max(8, Math.abs(o) > 15 ? 8 + ((Math.abs(o) - 20) / 25) * 7 : Math.abs(o)));
  // Cualquier trazado guardado de esta misma calle sirve (también mientras se pide uno mejor)
  const sameStreet = c.pub_key == null || String(c.pub_key).split('|')[0] === String(c.street || '').trim().toLowerCase();
  if (c.pub_line && sameStreet) {
    try {
      const L = require('./geo').alongStreet(JSON.parse(c.pub_line));
      if (L && L.project(c.lat, c.lng).d <= APPROX.max - 5) { // si el trazado no llega hasta la colonia, mejor alrededor del sitio real
        const pr = L.project(c.lat, c.lng); const s0 = pr.s; // el sitio de la colonia sobre su calle
        const k2 = 111320 * Math.cos(c.lat * Math.PI / 180);
        const near = (p) => Math.hypot((p.lng - c.lng) * k2, (p.lat - c.lat) * 110540) <= APPROX.max; // tampoco a más de 30 m en línea recta
        // Siempre sobre la calle, a 30-100 m de la colonia contados por la calle; si por un lado se acaba, por el otro
        for (const sign of [1, -1]) {
          const center = s0 + sign * off;
          for (let i = 0; i < 25; i++) {
            const sAt = center + (Math.random() * 2 - 1) * APPROX.jitter;
            const away = Math.abs(sAt - s0);
            if (sAt >= 0 && sAt <= L.total && away >= APPROX.min && away <= APPROX.max) { const p = L.at(sAt); if (near(p)) return r6(p); }
          }
        }
        // Calle muy corta: el punto de la calle más alejado posible dentro del margen
        const sAt = s0 + (L.total - s0 > s0 ? 1 : -1) * Math.min(APPROX.max, Math.max(L.total - s0, s0)) * (0.5 + Math.random() * 0.5);
        return r6(L.at(Math.max(0, Math.min(L.total, sAt))));
      }
    } catch { /* sin trazado válido */ }
  }
  // Solo si no se ha podido obtener el trazado de la calle: alrededor de un centro desplazado fijo, a 30-100 m
  const k = 111320 * Math.cos(c.lat * Math.PI / 180);
  const ang0 = Math.abs(off * 7.31) % (2 * Math.PI);
  const cx = c.lng + (Math.abs(off) * Math.cos(ang0)) / k; const cy = c.lat + (Math.abs(off) * Math.sin(ang0)) / 110540;
  for (let i = 0; i < 40; i++) {
    const ang = Math.random() * 2 * Math.PI; const d = Math.random() * APPROX.jitter * 1.4;
    const p = { lat: cy + (d * Math.sin(ang)) / 110540, lng: cx + (d * Math.cos(ang)) / k };
    const dd = Math.hypot((p.lng - c.lng) * k, (p.lat - c.lat) * 110540);
    if (dd >= APPROX.min && dd <= APPROX.max) return r6(p);
  }
  return r6({ lat: cy, lng: cx });
}
/** Calcula las posiciones públicas que falten (al arrancar y tras guardar) */
async function fillPublic() {
  for (const c of all("SELECT id FROM colonies WHERE lat IS NOT NULL AND (pub_lat IS NULL OR pub_key IS NULL OR pub_key <> lower(trim(coalesce(street, ''))) || '|3' OR pub_day IS NULL OR pub_day <> ? OR pub_line IS NULL OR pub_off IS NULL)", today())) {
    await refreshPublic(c.id).catch(() => {});
  }
}
setTimeout(() => fillPublic().catch(() => {}), 4000).unref();
setInterval(() => fillPublic().catch(() => {}), 30 * 60_000).unref(); // al cambiar el día, otro punto de la calle

const int0 = (v, max = 500) => Math.min(max, Math.max(0, parseInt(v, 10) || 0));

function read(b) {
  const s = (x, n) => String(x == null ? '' : x).trim().slice(0, n);
  const v = {
    name: s(b.name, 120), street: s(b.street, 160), street_no: s(b.street_no, 20),
    lat: Number.isFinite(parseFloat(b.lat)) ? parseFloat(b.lat) : null, lng: Number.isFinite(parseFloat(b.lng)) ? parseFloat(b.lng) : null,
    males: int0(b.males), females: int0(b.females), adults_u: int0(b.adults_u),
    kittens_m: int0(b.kittens_m), kittens_f: int0(b.kittens_f), kittens_u: int0(b.kittens_u),
    sterilized_males: int0(b.sterilized_males), sterilized_females: int0(b.sterilized_females),
    feeding_point: b.feeding_point ? 1 : 0, caretaker: s(b.caretaker, 120), notes: s(b.notes, 2000),
    status: b.status === 'inactiva' ? 'inactiva' : 'activa',
  };
  // Calle y número; si llega solo la dirección completa (formulario anterior), se separa
  if (!v.street && b.address) { const p = splitAddress(s(b.address, 200)); v.street = p.street; v.street_no = p.number; }
  v.address = (v.street + (v.street_no ? ' ' + v.street_no : '')).slice(0, 200);
  // Si llega un formulario sin el desglose (versión anterior), el total se guarda como «sin identificar»
  if (b.kittens_m == null && b.kittens_f == null && b.kittens_u == null) v.kittens_u = int0(b.kittens);
  v.kittens = Math.min(1500, v.kittens_m + v.kittens_f + v.kittens_u);
  const errors = [];
  // Total de gatos adultos: los que no son machos ni hembras conocidos quedan «sin identificar»
  if (b.adults_total != null && String(b.adults_total).trim() !== '') {
    const tot = int0(b.adults_total, 1500);
    if (v.males + v.females > tot) errors.push(`Machos y hembras (${v.males + v.females}) no pueden ser más que el total de gatos adultos (${tot}).`);
    v.adults_u = Math.max(0, tot - v.males - v.females);
  }
  if (v.name.length < 2) errors.push('Pon un nombre a la colonia (p. ej. «Colonia del parque»).');
  if (v.street.length < 3) errors.push('Indica la calle o el lugar.');
  if (v.sterilized_males > v.males) errors.push('No puede haber más machos esterilizados que machos.');
  if (v.sterilized_females > v.females) errors.push('No puede haber más hembras esterilizadas que hembras.');
  if (v.lat !== null && (Math.abs(v.lat - 41.5) > 0.2 || Math.abs(v.lng - 1.77) > 0.2)) errors.push('La ubicación queda lejos de Can Bonastre: revísala en el mapa.');
  return { v, errors };
}

function save(v, id) {
  if (id) {
    run(`UPDATE colonies SET name = ?, address = ?, street = ?, street_no = ?, lat = ?, lng = ?, males = ?, females = ?, adults_u = ?, kittens = ?, kittens_m = ?, kittens_f = ?, kittens_u = ?, sterilized_males = ?, sterilized_females = ?,
      feeding_point = ?, caretaker = ?, notes = ?, status = ?, updated_at = ? WHERE id = ?`, v.name, v.address, v.street, v.street_no || null, v.lat, v.lng, v.males, v.females, v.adults_u, v.kittens, v.kittens_m, v.kittens_f, v.kittens_u,
    v.sterilized_males, v.sterilized_females, v.feeding_point, v.caretaker || null, v.notes || null, v.status, now(), id);
    return id;
  }
  const r = run(`INSERT INTO colonies (name, address, street, street_no, lat, lng, males, females, adults_u, kittens, kittens_m, kittens_f, kittens_u, sterilized_males, sterilized_females, feeding_point, caretaker, notes, status, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, v.name, v.address, v.street, v.street_no || null, v.lat, v.lng, v.males, v.females, v.adults_u || 0, v.kittens, v.kittens_m, v.kittens_f, v.kittens_u, v.sterilized_males, v.sterilized_females,
  v.feeding_point, v.caretaker || null, v.notes || null, v.status, now(), now());
  return Number(r.lastInsertRowid);
}

function totals(list) {
  const t = { colonias: list.length, machos: 0, hembras: 0, sinId: 0, crias: 0, criasM: 0, criasF: 0, criasU: 0, estMachos: 0, estHembras: 0, puntos: 0 };
  for (const c of list) {
    t.machos += c.males; t.hembras += c.females; t.sinId += c.adults_u || 0; t.crias += c.kittens;
    t.criasM += c.kittens_m || 0; t.criasF += c.kittens_f || 0; t.criasU += c.kittens_u != null ? c.kittens_u : c.kittens;
    t.estMachos += c.sterilized_males; t.estHembras += c.sterilized_females; t.puntos += c.feeding_point;
  }
  t.adultos = t.machos + t.hembras + t.sinId;
  t.total = t.adultos + t.crias;
  t.esterilizados = t.estMachos + t.estHembras;
  t.pendientes = t.adultos - t.esterilizados;
  t.pct = t.adultos ? Math.round((t.esterilizados * 100) / t.adultos) : 0;
  t.pctMachos = t.machos ? Math.round((t.estMachos * 100) / t.machos) : 0;
  t.pctHembras = t.hembras ? Math.round((t.estHembras * 100) / t.hembras) : 0;
  t.pendMachos = Math.max(0, t.machos - t.estMachos);
  t.pendHembras = Math.max(0, t.hembras - t.estHembras);
  return t;
}

/**
 * Mínimos del censo según las fichas de gatos: por colonia, gatos vivos de cada sexo y cuántos están esterilizados.
 * { [colonyId]: { m, f, sm, sf } }
 */
function floors() {
  const out = {};
  for (const r of all(`SELECT colony_id AS id, sex, COUNT(*) AS n, SUM(neutered) AS ne FROM cats
      WHERE colony_id IS NOT NULL AND deceased = 0 AND sex IN ('m','f') GROUP BY colony_id, sex`)) {
    const o = out[r.id] || (out[r.id] = { m: 0, f: 0, sm: 0, sf: 0 });
    if (r.sex === 'm') { o.m = r.n; o.sm = r.ne || 0; } else { o.f = r.n; o.sf = r.ne || 0; }
  }
  return out;
}
const FLOOR_COLS = [['males', 'm', 'machos adultos'], ['females', 'f', 'hembras adultas'], ['sterilized_males', 'sm', 'machos esterilizados'], ['sterilized_females', 'sf', 'hembras esterilizadas']];
/** Sube los números de la colonia hasta el mínimo; devuelve lo que ha cambiado (texto) */
function applyFloor(v, fl) {
  const changed = [];
  if (!fl) return changed;
  for (const [col, k, label] of FLOOR_COLS) {
    if ((v[col] || 0) >= fl[k]) continue;
    const up = fl[k] - (v[col] || 0);
    changed.push(`${label}: ${v[col] || 0} → ${fl[k]}`); v[col] = fl[k];
    if ((col === 'males' || col === 'females') && v.adults_u) v.adults_u = Math.max(0, v.adults_u - up);
  }
  return changed;
}
/** Pone al día en la base de datos las colonias que estén por debajo; devuelve [{ id, name, changed[] }] */
function syncFloors() {
  const fl = floors(); const out = [];
  for (const id of Object.keys(fl)) {
    const c = get('SELECT * FROM colonies WHERE id = ?', +id);
    if (!c) continue;
    const changed = applyFloor(c, fl[id]);
    if (!changed.length) continue;
    run('UPDATE colonies SET males = ?, females = ?, adults_u = ?, sterilized_males = ?, sterilized_females = ?, updated_at = ? WHERE id = ?', c.males, c.females, c.adults_u || 0, c.sterilized_males, c.sterilized_females, now(), c.id);
    out.push({ id: c.id, name: c.name, changed });
  }
  return out;
}

const list = (onlyActive) => all(`SELECT * FROM colonies ${onlyActive ? "WHERE status = 'activa'" : ''} ORDER BY status = 'activa' DESC, name`);
const byId = (id) => get('SELECT * FROM colonies WHERE id = ?', id);

/** Solo el nombre de la calle (para documentos que salen fuera, como el informe al Ayuntamiento) */
const streetOf = (c) => (c.street || splitAddress(c.address).street || '').trim();
module.exports = { floors, applyFloor, syncFloors, read, save, totals, list, byId, splitAddress, streetOf, refreshPublic, fillPublic, approxPoint };
