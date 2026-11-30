'use strict';
/*
 * Importación del contenido de la web antigua (WordPress de canbonastre.org) desde el panel:
 *  - Agenda: eventos del calendario (plugin My Calendar), agrupando las repeticiones de cada evento.
 *  - Biblioteca de medios: todas las imágenes subidas a la web antigua.
 *  - Colaboradores: logotipos de la galería «Banners publicidad».
 * No duplica: cada elemento guarda su origen (source_ref / source_url) y se salta si ya existe.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const config = require('./config');
const { get, run, now, getSetting, setSetting } = require('./db');
const { sanitize, decode } = require('./html');

const SITE = 'https://canbonastre.org';
const UA = 'PortalVecinalCanBonastre/1.0 (importacion de contenidos)';
const UPLOADS = path.join(config.dataDir, 'uploads');

async function fetchJson(url) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 30_000);
  try {
    const r = await fetch(url, { headers: { 'User-Agent': UA }, signal: ctrl.signal });
    if (!r.ok) throw new Error(`HTTP ${r.status} en ${url}`);
    return { data: await r.json(), total: parseInt(r.headers.get('x-wp-totalpages') || '1', 10) };
  } finally { clearTimeout(t); }
}

// La web antigua sirve las imágenes a través de un CDN de optimización; se baja el original
const originalUrl = (u) => {
  const m = String(u || '').match(/https:\/\/canbonastre\.org\/wp-content\/uploads\/[^\s"'?]+/);
  return m ? m[0] : null;
};

/** Descarga una imagen a la biblioteca de medios (si no estaba ya). Devuelve su URL pública /media/… */
async function importImage(srcUrl, title) {
  const orig = originalUrl(srcUrl);
  if (!orig) return null;
  const have = get('SELECT url FROM media WHERE source_url = ?', orig);
  if (have) return have.url;
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 60_000);
  let buf;
  try {
    const r = await fetch(orig, { headers: { 'User-Agent': UA }, signal: ctrl.signal });
    if (!r.ok) return null;
    buf = Buffer.from(await r.arrayBuffer());
  } catch { return null; } finally { clearTimeout(t); }
  if (buf.length > 12 * 1024 * 1024) return null;
  const kind = buf[0] === 0xff && buf[1] === 0xd8 ? 'jpg' : buf.readUInt32BE(0) === 0x89504e47 ? 'png'
    : buf.subarray(0, 4).toString('latin1') === 'RIFF' ? 'webp' : /^GIF8/.test(buf.subarray(0, 4).toString('latin1')) ? 'gif' : null;
  if (!kind) return null;
  fs.mkdirSync(UPLOADS, { recursive: true });
  const name = `wp-${crypto.createHash('sha1').update(orig).digest('hex').slice(0, 10)}-${path.basename(orig).toLowerCase().replace(/\.[a-z0-9]+$/, '').replace(/[^a-z0-9-]+/g, '-').slice(0, 50)}.${kind}`;
  fs.writeFileSync(path.join(UPLOADS, name), buf);
  const url = '/media/' + name;
  run('INSERT OR IGNORE INTO media (url, title, mime, size, source_url, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    url, String(title || path.basename(orig)).slice(0, 200), 'image/' + (kind === 'jpg' ? 'jpeg' : kind), buf.length, orig, now());
  return url;
}

/** Biblioteca: todas las imágenes de la web antigua */
async function importMedia() {
  let page = 1; let pages = 1; let added = 0; let total = 0;
  do {
    const { data, total: tp } = await fetchJson(`${SITE}/wp-json/wp/v2/media?per_page=50&page=${page}&_fields=id,source_url,title,mime_type`);
    pages = tp;
    for (const m of data) {
      if (!/^image\//.test(m.mime_type || '')) continue;
      total++;
      const before = get('SELECT id FROM media WHERE source_url = ?', originalUrl(m.source_url));
      const url = await importImage(m.source_url, decode((m.title && m.title.rendered) || ''));
      if (url && !before) added++;
    }
    page++;
  } while (page <= pages);
  return { total, added };
}

/** Agenda: eventos del calendario de la web antigua */
async function importEvents() {
  const { data } = await fetchJson(`${SITE}/wp-json/my-calendar/v1/events?from=2015-01-01&to=2035-12-31`);
  const groups = new Map();
  // Se agrupan las repeticiones y los eventos partidos en tramos (mismo título y misma descripción)
  for (const occ of Object.values(data || {}).flat()) {
    if (!occ || !occ.event_id) continue;
    const key = (String(occ.event_title || '') + '|' + String(occ.event_desc || '')).toLowerCase().replace(/\s+/g, ' ').trim();
    const g = groups.get(key) || { ev: occ, ids: new Set(), begins: [], ends: [] };
    g.ids.add(occ.event_id); g.begins.push(occ.occur_begin); g.ends.push(occ.occur_end);
    groups.set(key, g);
  }
  // Títulos repetidos (p. ej. cada día de las fiestas): se completan con su descripción corta
  const titleCount = {};
  for (const g of groups.values()) { const t = String(g.ev.event_title || '').trim().toLowerCase(); titleCount[t] = (titleCount[t] || 0) + 1; }
  let added = 0; let skipped = 0;
  for (const g of groups.values()) {
    const id = [...g.ids].sort((a, b) => a - b).join('+');
    const e = g.ev;
    let title = decode(String(e.event_title || '')).replace(/\\'/g, "'").trim();
    const shortDesc = decode(String(e.event_desc || '').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
    if (titleCount[String(e.event_title || '').trim().toLowerCase()] > 1 && shortDesc && shortDesc.length <= 60) {
      title += ': ' + shortDesc.charAt(0).toUpperCase() + shortDesc.slice(1).toLowerCase();
    }
    // Reservas privadas del local (con nombres de personas) no se publican en la agenda
    if (!title || /^local reservado/i.test(title)) { skipped++; continue; }
    const ref = 'mycal:' + id;
    if (get('SELECT id FROM events WHERE source_ref = ?', ref)) { skipped++; continue; }
    const toIso = (s) => (s ? new Date(String(s).replace(' ', 'T')).toISOString() : null);
    const begins = g.begins.map(toIso).filter(Boolean).sort();
    const ends = g.ends.map(toIso).filter(Boolean).sort();
    const allDay = /00:00:00$/.test(e.occur_begin) && /23:59:5\d$/.test(e.occur_end);
    // Las etiquetas <img> de la descripción se quitan: la imagen del evento ya se descarga aparte
    let desc = String(e.event_desc || '').replace(/\\'/g, "'").replace(/\\"/g, '"').replace(/<img\b[^>]*>/gi, '');
    if (!/<p|<br|<ul/i.test(desc)) desc = desc.split(/\r?\n\s*\r?\n|\r?\n/).filter((x) => x.trim()).map((x) => `<p>${x.trim().replace(/</g, '&lt;')}</p>`).join('');
    if (begins.length > 1) desc += `<p><strong>Fechas:</strong> ${[...new Set(begins.map((b) => b.slice(0, 10)))].map((d) => d.split('-').reverse().join('/')).join(', ')}.</p>`;
    const image = e.event_image ? await importImage(e.event_image, title) : null;
    const loc = [e.event_label, e.event_street, e.event_city].filter(Boolean).map((x) => decode(String(x))).join(', ');
    run(`INSERT INTO events (title, description, starts_at, ends_at, all_day, location, image, published, source_ref, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`, title.slice(0, 200), sanitize(desc), begins[0], ends[ends.length - 1] || null, allDay ? 1 : 0,
    loc || 'Local social de la AAVV Can Bonastre', image, ref, now(), now());
    added++;
  }
  return { total: groups.size, added, skipped };
}

/** Colaboradores: logotipos de la galería «Banners publicidad» que aún no estén en la franja */
async function importSponsors() {
  const { data } = await fetchJson(`${SITE}/wp-json/wp/v2/envira-gallery?per_page=20`);
  let home = {};
  try { home = JSON.parse(getSetting('web_home') || '{}') || {}; } catch { home = {}; }
  home.sponsors = home.sponsors || [];
  let added = 0;
  for (const g of data || []) {
    const imgs = ((g.gallery_data && g.gallery_data.gallery) ? Object.values(g.gallery_data.gallery) : []).map((x) => x.src || x.link).filter(Boolean);
    for (const src of imgs) {
      const url = await importImage(src, 'Colaborador');
      const norm = (x) => path.basename(String(x || '')).toLowerCase().replace(/\.[a-z]+$/, '').replace(/^(wp-[0-9a-f]+-|[0-9a-f]{6}-)/, '').replace(/[^a-z0-9]+/g, '');
      const base = norm(originalUrl(src));
      const already = home.sponsors.some((s) => s === url || (base && norm(s) === base));
      if (url && !already) { home.sponsors.push(url); added++; }
    }
  }
  if (added) setSetting('web_home', JSON.stringify(home));
  return { added };
}

/** Las imágenes que ya venían con la web (public/img/web) también aparecen en la biblioteca */
function registerBundled() {
  const dir = path.join(__dirname, '..', 'public', 'img', 'web');
  let n = 0;
  try {
    for (const f of fs.readdirSync(dir)) {
      if (!/\.(jpe?g|png|webp|gif)$/i.test(f)) continue;
      const r = run('INSERT OR IGNORE INTO media (url, title, mime, size, created_at) VALUES (?, ?, ?, ?, ?)',
        '/static/img/web/' + f, f.replace(/^[0-9a-f]{6}-/, '').replace(/\.[a-z]+$/i, ''), 'image/' + (/png$/i.test(f) ? 'png' : 'jpeg'), fs.statSync(path.join(dir, f)).size, now());
      n += Number(r.changes || 0);
    }
  } catch { /* sin carpeta */ }
  return n;
}

module.exports = { importMedia, importEvents, importSponsors, registerBundled, importImage };
