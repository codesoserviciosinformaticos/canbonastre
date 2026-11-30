'use strict';
/*
 * Geolocalización de viviendas (solo para el mapa interno de la junta).
 *
 * Fuentes, por orden, ambas de la Administración española:
 *   1. Catastro (Sede Electrónica, servicio OVC): si el vecino dio su referencia catastral.
 *   2. CartoCiudad (IGN): a partir de la dirección (calle y número) dentro de Can Bonastre, Piera.
 * Solo se envía la dirección o la referencia catastral, NUNCA el nombre ni otros datos del vecino.
 * La junta puede corregir el punto a mano en la ficha del vecino (geo_source = 'manual').
 */
const { db, get, all, run, now } = require('./db');
// Callejero de Can Bonastre (OpenStreetMap): nombre de la calle → trazado. Se descarga de vez en cuando y se guarda.
db.exec(`CREATE TABLE IF NOT EXISTS street_cache (name TEXT PRIMARY KEY, parts TEXT NOT NULL, updated_at TEXT NOT NULL)`);

// Centro de la urbanización (según el contorno de CartoCiudad) y radio aceptable
const CENTER = { lat: 41.5047, lng: 1.7743 };
const MAX_KM = 2.5;
const UA = 'PortalVecinalCanBonastre/1.0 (geolocalizacion interna de la asociacion)';

function km(a, b) {
  const R = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}

async function fetchText(url, timeoutMs = 10_000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(url, { headers: { 'User-Agent': UA }, signal: ctrl.signal });
    if (!r.ok) return null;
    return await r.text();
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}

async function byCadastral(rc) {
  if (!/^[0-9A-Z]{14}/.test(rc || '')) return null;
  const url = 'https://ovc.catastro.meh.es/ovcservweb/ovcswlocalizacionrc/ovccoordenadas.asmx/Consulta_CPMRC?' +
    new URLSearchParams({ Provincia: '', Municipio: '', SRS: 'EPSG:4326', RC: rc.slice(0, 14) });
  const xml = await fetchText(url);
  if (!xml) return null;
  const x = xml.match(/<xcen>([-\d.]+)<\/xcen>/);
  const y = xml.match(/<ycen>([-\d.]+)<\/ycen>/);
  return x && y ? { lat: parseFloat(y[1]), lng: parseFloat(x[1]), source: 'catastro' } : null;
}

async function byAddress(address) {
  if (!address || address.length < 4) return null;
  // CartoCiudad encuentra mejor "calle número, Piera"; luego nos quedamos con el resultado de Can Bonastre
  const q = `${address.replace(/,?s*(urb.?s*)?(can bonastre|piera|08784|barcelona).*$/i, '').trim()}, Piera`;
  const url = 'https://www.cartociudad.es/geocoder/api/geocoder/candidates?' + new URLSearchParams({ q, limit: '8' });
  const txt = await fetchText(url);
  if (!txt) return null;
  let list;
  try { list = JSON.parse(txt); } catch { return null; }
  const valid = list.filter((c) => c.lat && c.lng);
  const near = (c) => km(CENTER, c) <= MAX_KM;
  const hit = valid.find((c) => c.type === 'portal' && /bonastre/i.test(c.address || '') && near(c))
    || valid.find((c) => c.type === 'portal' && near(c))
    || valid.find(near)
    || valid[0];
  return hit ? { lat: hit.lat, lng: hit.lng, source: 'cartociudad', label: hit.address } : null;
}

// Geolocaliza un vecino y guarda el resultado. No pisa las posiciones puestas a mano.
async function geocodeUser(userId, { force = false } = {}) {
  const u = get('SELECT id, address, cadastral_ref, geo_source FROM users WHERE id = ?', userId);
  if (!u || (u.geo_source === 'manual' && !force)) return null;
  const hit = (await byCadastral(u.cadastral_ref)) || (await byAddress(u.address));
  let status = 'no_encontrado';
  if (hit) status = km(CENTER, hit) <= MAX_KM ? 'ok' : 'fuera';
  run('UPDATE users SET lat = ?, lng = ?, geo_source = ?, geo_status = ?, geo_at = ? WHERE id = ?',
    status === 'ok' ? hit.lat : null, status === 'ok' ? hit.lng : null, hit ? hit.source : null, status, now(), u.id);
  return { status, ...(hit || {}) };
}

// Cola sencilla: una petición cada 400 ms para no saturar los servicios públicos
const queue = [];
let busy = false;
function enqueue(userId) {
  if (!queue.includes(userId)) queue.push(userId);
  if (!busy) drain();
}
async function drain() {
  busy = true;
  while (queue.length) {
    const id = queue.shift();
    try { await geocodeUser(id); } catch (e) { console.error('Geolocalización', id, e.message); }
    await new Promise((r) => setTimeout(r, 400));
  }
  busy = false;
}

// Al cambiar la dirección o la referencia catastral se borra la posición y se vuelve a calcular
function onAddressChange(userId) {
  run("UPDATE users SET lat = NULL, lng = NULL, geo_source = NULL, geo_status = NULL, geo_at = NULL WHERE id = ?", userId);
  enqueue(userId);
}

function setManual(userId, lat, lng) {
  run("UPDATE users SET lat = ?, lng = ?, geo_source = 'manual', geo_status = 'ok', geo_at = ? WHERE id = ?", lat, lng, now(), userId);
}

// Vecinos con dirección pero sin intentar ubicar todavía
function pendingIds(limit = 100) {
  return all("SELECT id FROM users WHERE address IS NOT NULL AND address != '' AND geo_status IS NULL ORDER BY id LIMIT ?", limit).map((r) => r.id);
}

// ---------- ¿Está la dirección dentro de Can Bonastre? (perímetro de public/data/can-bonastre.geojson) ----------
let AREA = null;
function area() {
  if (AREA) return AREA;
  const gj = JSON.parse(require('fs').readFileSync(require('path').join(__dirname, '..', 'public', 'data', 'can-bonastre.geojson'), 'utf8'));
  const feats = gj.type === 'FeatureCollection' ? gj.features : [gj];
  AREA = [];
  for (const f of feats) {
    const g = f.geometry || f;
    const polys = g.type === 'MultiPolygon' ? g.coordinates : g.type === 'Polygon' ? [g.coordinates] : [];
    for (const p of polys) AREA.push(p[0]); // anillo exterior [[lng, lat], …]
  }
  return AREA;
}
function inRing(lng, lat, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]; const [xj, yj] = ring[j];
    if ((yi > lat) !== (yj > lat) && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
// Distancia aproximada (m) de un punto al borde del perímetro: las casas de las calles del límite caen a veces fuera por pocos metros
function metersToEdge(lng, lat, ring) {
  const kx = 111320 * Math.cos((lat * Math.PI) / 180); const ky = 110540;
  let best = Infinity;
  for (let i = 0; i < ring.length - 1; i++) {
    const ax = (ring[i][0] - lng) * kx, ay = (ring[i][1] - lat) * ky, bx = (ring[i + 1][0] - lng) * kx, by = (ring[i + 1][1] - lat) * ky;
    const dx = bx - ax, dy = by - ay; const len = dx * dx + dy * dy;
    const t = len ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len)) : 0;
    best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
  }
  return best;
}
/** true: dentro de Can Bonastre · false: fuera · null: no se ha podido comprobar (servicio caído o calle desconocida) */
function insideArea(lat, lng, marginM = 80) {
  return area().some((r) => inRing(lng, lat, r) || metersToEdge(lng, lat, r) <= marginM);
}
async function inCanBonastre(address) {
  const hit = await byAddress(address).catch(() => null);
  if (!hit) return { ok: null };
  return { ok: insideArea(hit.lat, hit.lng), label: hit.label, lat: hit.lat, lng: hit.lng };
}

// Nombre de la calle sin el tipo de vía («Carrer de Dalí» → «Dalí») y como expresión que acepta acentos
const streetCore = (s) => String(s || '').trim().replace(/^(carrer|calle|c\/|avinguda|avenida|av\.?|passeig|paseo|plaça|plaza|camí|camino|ronda|travessera|passatge|pasaje)\s+(de\s+(la\s+|les\s+|l'|el\s+|los\s+|las\s+)?|del\s+|dels\s+|d')?/i, '').trim();
const accentRx = (s) => s.replace(/[.*+?^${}()|[\]\\"]/g, '\\$&').replace(/[aàá]/gi, '[aàá]').replace(/[eèé]/gi, '[eèé]').replace(/[iíï]/gi, '[iíï]').replace(/[oòó]/gi, '[oòó]').replace(/[uúü]/gi, '[uúü]');
async function osmStreet(street) {
  const core = streetCore(street);
  if (core.length < 2) return null;
  const q = `[out:json][timeout:20];way["highway"]["name"~"${accentRx(core)}",i](41.493,1.760,41.514,1.790);out geom;`;
  // Varios servidores públicos de OpenStreetMap: si uno está saturado, se prueba el siguiente
  for (const base of ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://overpass-api.de/api/interpreter']) {
    const txt = await fetchText(base + '?data=' + encodeURIComponent(q), 25_000);
    let j; try { j = JSON.parse(txt || ''); } catch { j = null; }
    if (j && Array.isArray(j.elements)) {
      const parts = j.elements.filter((e) => Array.isArray(e.geometry)).map((e) => e.geometry.map((g) => [g.lon, g.lat])).filter((p) => p.length >= 2);
      return parts.length ? parts : null;
    }
  }
  return null;
}
// Nombre comparable: sin tipo de vía, sin acentos, sin «l'», «d'», «de», espacios ni signos
const normName = (s) => streetCore(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\b(l'|d'|de|del|dels|la|les|el|los|las)\b/g, '').replace(/[^a-z0-9]/g, '');
function lev(a, b) {
  const m = a.length, n = b.length; if (!m) return n; if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) { const cur = [i]; for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = cur; }
  return prev[n];
}
const similar = (a, b) => { const x = normName(a), y = normName(b); if (!x || !y) return 0; return 1 - lev(x, y) / Math.max(x.length, y.length); };
/** Descarga (si hace falta) todas las calles con nombre de Can Bonastre. Devuelve el número de calles guardadas. */
async function refreshStreetCache(force = false) {
  const last = get('SELECT MAX(updated_at) AS t FROM street_cache');
  if (!force && last && last.t && Date.now() - Date.parse(last.t) < 30 * 86400_000) return all('SELECT name FROM street_cache').length;
  const save = (by) => {
    const t = new Date().toISOString();
    db.exec('BEGIN'); try { run('DELETE FROM street_cache'); for (const [name, parts] of by) run('INSERT INTO street_cache (name, parts, updated_at) VALUES (?, ?, ?)', name, JSON.stringify(parts), t); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; }
    return by.size;
  };
  // 1) API oficial de OpenStreetMap: todo lo que hay en el recuadro de Can Bonastre (rápida y estable)
  const xml = await fetchText('https://api.openstreetmap.org/api/0.6/map?bbox=1.760,41.493,1.790,41.514', 60_000);
  if (xml && xml.includes('<osm')) {
    const nodes = new Map();
    for (const m of xml.matchAll(/<node\b([^>]*)>/g)) {
      const at = m[1]; const id = (at.match(/\bid="(\d+)"/) || [])[1]; const la = (at.match(/\blat="([-\d.]+)"/) || [])[1]; const lo = (at.match(/\blon="([-\d.]+)"/) || [])[1];
      if (id && la && lo) nodes.set(id, [parseFloat(lo), parseFloat(la)]);
    }
    const by = new Map();
    for (const w of xml.matchAll(/<way\b[^>]*>([\s\S]*?)<\/way>/g)) {
      const body = w[1];
      if (!/<tag k="highway"/.test(body)) continue;
      const nm = (body.match(/<tag k="name" v="([^"]*)"/) || [])[1];
      if (!nm) continue;
      const name = nm.replace(/&apos;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
      const p = [...body.matchAll(/<nd ref="(\d+)"/g)].map((r) => nodes.get(r[1])).filter(Boolean);
      if (p.length >= 2) (by.get(name) || by.set(name, []).get(name)).push(p);
    }
    if (by.size) return save(by);
  }
  // 2) Si no responde, Overpass (varios servidores)
  const q = '[out:json][timeout:60];way["highway"]["name"](41.493,1.760,41.514,1.790);out geom;';
  for (const base of ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter', 'https://overpass.private.coffee/api/interpreter']) {
    const txt = await fetchText(base + '?data=' + encodeURIComponent(q), 70_000);
    let j; try { j = JSON.parse(txt || ''); } catch { j = null; }
    if (!j || !Array.isArray(j.elements) || !j.elements.length) continue;
    const by = new Map();
    j.elements.forEach((e) => { if (!e.tags || !e.tags.name || !Array.isArray(e.geometry)) return; const p = e.geometry.map((g) => [g.lon, g.lat]); if (p.length >= 2) (by.get(e.tags.name) || by.set(e.tags.name, []).get(e.tags.name)).push(p); });
    if (!by.size) continue;
    return save(by);
  }
  return all('SELECT name FROM street_cache').length;
}
/** Calle del callejero que mejor encaja con el nombre escrito (admite faltas: «Atmetller» → «Carrer de l'Ametller»); a igualdad, la más cercana */
function matchStreet(street, near) {
  const rows = all('SELECT name, parts FROM street_cache');
  let best = null;
  for (const r of rows) {
    const sim = similar(street, r.name);
    if (sim < 0.75) continue;
    const parts = JSON.parse(r.parts);
    const d = near ? (alongStreet(parts) || { project: () => ({ d: Infinity }) }).project(near.lat, near.lng).d : 0;
    const score = sim * 1000 - Math.min(d, 999) * 0.5; // primero el nombre, después la cercanía
    if (!best || score > best.score) best = { name: r.name, parts, sim, d, score };
  }
  return best;
}

/** Trazado de una calle de Can Bonastre: lista de tramos [[lng, lat], …]. Solo se envía el nombre de la calle.
 *  Con near = { lat, lng }, de OpenStreetMap y CartoCiudad se queda el que pasa más cerca de ese punto. */
async function streetLine(street, near) {
  // 1) Callejero guardado de OpenStreetMap, por nombre parecido
  await refreshStreetCache().catch(() => 0);
  const m = matchStreet(street, near);
  if (m) return m.parts;
  // 2) Si no está en el callejero: búsqueda directa por nombre
  const [osm, carto] = await Promise.all([osmStreet(street).catch(() => null), cartoStreet(street).catch(() => null)]);
  const cands = [osm, carto].filter(Boolean);
  if (!cands.length) return null;
  if (!near || cands.length === 1) return cands[0];
  const score = (parts) => { const L = alongStreet(parts); return L ? L.project(near.lat, near.lng).d : Infinity; };
  return cands.sort((a, b) => score(a) - score(b))[0];
}
async function cartoStreet(street) {
  const name = String(street || '').trim();
  if (name.length < 2) return null;
  const txt = await fetchText('https://www.cartociudad.es/geocoder/api/geocoder/candidates?' + new URLSearchParams({ q: name + ', Piera', limit: '10' }));
  let list; try { list = JSON.parse(txt || '[]'); } catch { return null; }
  const streets = list.filter((c) => c.type === 'callejero' && c.id);
  const pick = streets.find((c) => /bonastre/i.test(c.address || '')) || streets.find((c) => c.lat && km(CENTER, c) <= MAX_KM);
  if (!pick) return null;
  const f = await fetchText('https://www.cartociudad.es/geocoder/api/geocoder/find?' + new URLSearchParams({ id: pick.id, type: 'callejero' }));
  let g; try { g = JSON.parse(f || '{}'); } catch { return null; }
  const wkt = String(g.geom || '');
  const parts = wkt.split(/\)\s*,\s*\(/).map((p) => [...p.matchAll(/(-?\d+\.\d+)\s+(-?\d+\.\d+)/g)].map((m) => [parseFloat(m[1]), parseFloat(m[2])])).filter((p) => p.length >= 2);
  return parts.length ? parts : null;
}
const meters = (a, b) => { const k = Math.cos(((a[1] + b[1]) / 2) * Math.PI / 180); return Math.hypot((b[0] - a[0]) * k * 111320, (b[1] - a[1]) * 110540); };
/** Punto al azar sobre la calle, dentro de Can Bonastre y, si se puede, lejos del sitio real (avoid = { lat, lng }) */
function randomOnStreet(parts, avoid) {
  const segs = []; let total = 0;
  parts.forEach((p) => { for (let i = 1; i < p.length; i++) { const d = meters(p[i - 1], p[i]); if (d > 0) { segs.push({ a: p[i - 1], b: p[i], d, at: total }); total += d; } } });
  if (!segs.length) return null;
  const at = (dist) => { const s = segs.find((x) => dist <= x.at + x.d) || segs[segs.length - 1]; const t = Math.min(1, Math.max(0, (dist - s.at) / s.d)); return [s.a[0] + (s.b[0] - s.a[0]) * t, s.a[1] + (s.b[1] - s.a[1]) * t]; };
  const minAway = Math.min(120, total * 0.3);
  let best = null; let bestD = -1;
  for (let i = 0; i < 40; i++) {
    const p = at(Math.random() * total);
    if (!insideArea(p[1], p[0], 20)) continue;
    const d = avoid && avoid.lat != null ? meters([avoid.lng, avoid.lat], p) : Infinity;
    if (d >= minAway) return { lat: +p[1].toFixed(6), lng: +p[0].toFixed(6) };
    if (d > bestD) { bestD = d; best = p; }
  }
  return best ? { lat: +best[1].toFixed(6), lng: +best[0].toFixed(6) } : null;
}

/** Calle como recorrido: longitud total, punto a una distancia dada y distancia (sobre la calle) del punto más cercano a uno dado */
function alongStreet(parts) {
  const segs = []; let total = 0;
  parts.forEach((p) => { for (let i = 1; i < p.length; i++) { const d = meters(p[i - 1], p[i]); if (d > 0) { segs.push({ a: p[i - 1], b: p[i], d, at: total }); total += d; } } });
  if (!segs.length) return null;
  const at = (dist) => { const x = Math.max(0, Math.min(total, dist)); const s = segs.find((g) => x <= g.at + g.d) || segs[segs.length - 1]; const t = Math.min(1, Math.max(0, (x - s.at) / s.d));
    return { lng: s.a[0] + (s.b[0] - s.a[0]) * t, lat: s.a[1] + (s.b[1] - s.a[1]) * t }; };
  const project = (lat, lng) => {
    let best = { d: Infinity, s: 0 };
    segs.forEach((g) => {
      const k = Math.cos(lat * Math.PI / 180);
      const ax = g.a[0] * k * 111320, ay = g.a[1] * 110540, bx = g.b[0] * k * 111320, by = g.b[1] * 110540, px = lng * k * 111320, py = lat * 110540;
      const vx = bx - ax, vy = by - ay; const t = Math.max(0, Math.min(1, ((px - ax) * vx + (py - ay) * vy) / (vx * vx + vy * vy || 1)));
      const d = Math.hypot(ax + vx * t - px, ay + vy * t - py);
      if (d < best.d) best = { d, s: g.at + g.d * t };
    });
    return best;
  };
  return { total, at, project };
}

module.exports = { refreshStreetCache, matchStreet, normName, alongStreet, streetLine, randomOnStreet, inCanBonastre, insideArea, byAddress, CENTER, MAX_KM, km, geocodeUser, enqueue, onAddressChange, setManual, pendingIds, queueLength: () => queue.length };
