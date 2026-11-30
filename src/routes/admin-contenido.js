'use strict';
// Panel → Agenda (eventos), Biblioteca de medios e Importación desde la web antigua. Permiso: «Web y secciones».
const fs = require('fs');
const path = require('path');
const express = require('express');
const config = require('../config');
const { get, all, run, now, audit } = require('../db');
const { str, int, fromLocalInput } = require('../util');
const { sanitize } = require('../html');

const agenda = express.Router();
const medios = express.Router();
const importar = express.Router();
for (const r of [agenda, medios]) r.param('id', (req, res, next, id) => (/^\d{1,9}$/.test(id) ? next() : next('route')));

// Enlace de Google Maps (enlace corto de «Compartir» o URL completa)
const MAPS_RE = /^https:\/\/((www\.)?google\.[a-z.]{2,6}\/maps|maps\.google\.[a-z.]{2,6}|maps\.app\.goo\.gl|goo\.gl\/maps)[^\s"'<>]*$/i;
const validMap = (u) => { const v = str(u, 600); return !v || MAPS_RE.test(v) ? v : null; };
const validImage = (u) => { const v = str(u, 400); return !v || /^(\/static\/img\/[\w./-]+|\/media\/[\w.-]+|https:\/\/[^\s"'<>]+)$/i.test(v) && !v.includes('..') ? v : null; };

// =====================================================================
// Agenda
// =====================================================================
agenda.get('/', (req, res) => {
  const t = new Date().toISOString();
  const upcoming = all('SELECT * FROM events WHERE COALESCE(ends_at, starts_at) >= ? ORDER BY starts_at', t);
  const past = all('SELECT * FROM events WHERE COALESCE(ends_at, starts_at) < ? ORDER BY starts_at DESC', t);
  res.render('admin/agenda', { title: 'Agenda', upcoming, past });
});
agenda.get('/nuevo', (req, res) => { require('../mailer'); res.render('admin/event-form', { title: 'Nuevo evento', ev: { published: 1, all_day: 0 }, mails: [] }); });
agenda.get('/:id', (req, res) => {
  const ev = get('SELECT * FROM events WHERE id = ?', int(req.params.id));
  if (!ev) return res.redirect('/admin/agenda');
  const mails = all('SELECT * FROM mail_campaigns WHERE event_id = ? ORDER BY id DESC', ev.id);
  res.render('admin/event-form', { title: ev.title, ev, mails });
});
// Precio en euros → céntimos. Vacío = no se indica (NULL); 0 = gratis; -1 = no válido
const price = (x) => { const t = String(x == null ? '' : x).trim(); if (!t) return null; const n = parseFloat(t.replace(',', '.')); return Number.isFinite(n) && n >= 0 && n <= 10000 ? Math.round(n * 100) : -1; };
// Aviso por correo opcional al guardar el evento
function queueEventMail(req, evId, v) {
  const b = req.body;
  if (!['socios', 'vecinos'].includes(b.mail_audience)) return '';
  const subject = str(b.mail_subject, 200);
  const html = sanitize(String(b.mail_body || '').slice(0, 50_000));
  if (subject.length < 3 || !html) return ' No se ha enviado el aviso: falta el asunto o el texto del correo.';
  const mailer = require('../mailer');
  if (!mailer.configured()) return ' No se ha enviado el aviso: configura antes el correo en Ajustes.';
  const r = mailer.queueCampaign({ subject, html, audience: b.mail_audience, eventId: evId, createdBy: req.user.id });
  audit(req.user, 'aviso_evento', `${v.title} → ${b.mail_audience} (${r.total})`);
  return ` Aviso por correo en marcha para ${r.total} ${b.mail_audience === 'socios' ? 'socios' : 'vecinos'}.`;
}
function readEvent(b) {
  const errors = [];
  const allDay = b.all_day ? 1 : 0;
  const v = {
    title: str(b.title, 200), location: str(b.location, 200), all_day: allDay, published: b.published ? 1 : 0,
    starts_at: fromLocalInput(allDay && b.start_date ? b.start_date + 'T00:00' : b.starts_at),
    ends_at: fromLocalInput(allDay && b.end_date ? b.end_date + 'T23:59' : b.ends_at),
    description: sanitize(String(b.description || '').slice(0, 100_000)),
    image: validImage(b.image),
    map_url: validMap(b.map_url),
    title_ca: str(b.title_ca, 200) || null, location_ca: str(b.location_ca, 200) || null,
    price_member_cents: price(b.price_member), price_neighbor_cents: price(b.price_neighbor),
    description_ca: (sanitize(String(b.description_ca || '').slice(0, 100_000)) || '').replace(/^<p><br><\/p>$/, '') || null,
  };
  if (v.title.length < 2) errors.push('El título es obligatorio.');
  if (!v.starts_at) errors.push('Indica la fecha de inicio.');
  if (v.ends_at && v.starts_at && v.ends_at < v.starts_at) errors.push('La fecha de fin es anterior a la de inicio.');
  if (v.image === null) errors.push('La imagen no es válida.');
  if (v.price_member_cents === -1 || v.price_neighbor_cents === -1) errors.push('El precio no es válido (deja 0 si es gratis o vacío si no quieres indicarlo).');
  if (v.map_url === null) errors.push('El enlace de ubicación debe ser de Google Maps (pulsa «Compartir» en Google Maps y copia el enlace).');
  return { v, errors };
}
agenda.post('/', (req, res) => {
  const { v, errors } = readEvent(req.body);
  if (errors.length) return res.status(422).render('admin/event-form', { title: 'Nuevo evento', ev: v, errors });
  const r = run(`INSERT INTO events (title, description, starts_at, ends_at, all_day, location, map_url, image, published, created_at, updated_at, title_ca, location_ca, description_ca, price_member_cents, price_neighbor_cents)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, v.title, v.description, v.starts_at, v.ends_at, v.all_day, v.location, v.map_url || null, v.image || null, v.published, now(), now(),
  v.title_ca, v.location_ca, v.description_ca, v.price_member_cents, v.price_neighbor_cents);
  audit(req.user, 'evento_nuevo', v.title);
  res.flash('ok', 'Evento creado.' + queueEventMail(req, Number(r.lastInsertRowid), v));
  res.redirect('/admin/agenda/' + r.lastInsertRowid);
});
agenda.post('/:id', (req, res) => {
  const ev = get('SELECT * FROM events WHERE id = ?', int(req.params.id));
  if (!ev) return res.redirect('/admin/agenda');
  const { v, errors } = readEvent(req.body);
  if (errors.length) return res.status(422).render('admin/event-form', { title: ev.title, ev: { ...ev, ...v }, errors });
  run(`UPDATE events SET title = ?, description = ?, starts_at = ?, ends_at = ?, all_day = ?, location = ?, map_url = ?, image = ?, published = ?, updated_at = ?,
    title_ca = ?, location_ca = ?, description_ca = ?, price_member_cents = ?, price_neighbor_cents = ? WHERE id = ?`,
    v.title, v.description, v.starts_at, v.ends_at, v.all_day, v.location, v.map_url || null, v.image || null, v.published, now(), v.title_ca, v.location_ca, v.description_ca,
    v.price_member_cents, v.price_neighbor_cents, ev.id);
  audit(req.user, 'evento_editado', v.title);
  res.flash('ok', 'Cambios guardados.' + queueEventMail(req, ev.id, v));
  res.redirect('/admin/agenda/' + ev.id);
});
agenda.post('/:id/eliminar', (req, res) => {
  const ev = get('SELECT * FROM events WHERE id = ?', int(req.params.id));
  if (ev) { run('DELETE FROM events WHERE id = ?', ev.id); audit(req.user, 'evento_borrado', ev.title); res.flash('ok', `Evento «${ev.title}» eliminado.`); }
  res.redirect('/admin/agenda');
});

// =====================================================================
// Biblioteca de medios
// =====================================================================
const usedIn = (url) => {
  const like = '%' + url + '%';
  const n = get('SELECT (SELECT COUNT(*) FROM pages WHERE content LIKE ? OR blocks LIKE ? OR hero_image = ?) + (SELECT COUNT(*) FROM events WHERE image = ? OR description LIKE ?) + (SELECT COUNT(*) FROM settings WHERE value LIKE ?) AS n',
    like, like, url, url, like, like).n;
  return n;
};
medios.get('/', (req, res) => {
  const items = all('SELECT * FROM media ORDER BY created_at DESC, id DESC');
  res.render('admin/medios', { title: 'Biblioteca de medios', items, query: req.query });
});
// Para el selector de imágenes de los editores
medios.get('/lista.json', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json(all('SELECT id, url, title FROM media ORDER BY created_at DESC, id DESC LIMIT 1000'));
});
medios.post('/:id', (req, res) => {
  const m = get('SELECT * FROM media WHERE id = ?', int(req.params.id));
  if (m) run('UPDATE media SET title = ? WHERE id = ?', str(req.body.title, 200), m.id);
  res.redirect('/admin/medios#m' + (m ? m.id : ''));
});
medios.post('/:id/eliminar', (req, res) => {
  const m = get('SELECT * FROM media WHERE id = ?', int(req.params.id));
  if (!m) return res.redirect('/admin/medios');
  const uses = usedIn(m.url);
  if (uses && !req.body.forzar) {
    res.flash('error', `Esta imagen se usa en ${uses} sitio(s) de la web. Si la borras, desaparecerá de ahí. Pulsa «Borrar igualmente» para confirmarlo.`);
    return res.redirect('/admin/medios?confirmar=' + m.id + '#m' + m.id);
  }
  run('DELETE FROM media WHERE id = ?', m.id);
  if (m.url.startsWith('/media/')) { try { fs.unlinkSync(path.join(config.dataDir, 'uploads', path.basename(m.url))); } catch { /* ya no estaba */ } }
  audit(req.user, 'medio_borrado', m.url);
  res.flash('ok', 'Imagen eliminada.');
  res.redirect('/admin/medios');
});

// =====================================================================
// Importar desde canbonastre.org
// =====================================================================
let running = null;
importar.get('/', (req, res) => {
  res.render('admin/importar', {
    title: 'Importar desde canbonastre.org', running: !!running,
    counts: {
      pages: get('SELECT COUNT(*) AS n FROM pages').n,
      events: get('SELECT COUNT(*) AS n FROM events').n,
      media: get('SELECT COUNT(*) AS n FROM media').n,
    },
    last: get("SELECT * FROM audit WHERE action = 'importar_web' ORDER BY id DESC LIMIT 1"),
  });
});
importar.post('/', async (req, res) => {
  if (running) { res.flash('error', 'Ya hay una importación en marcha. Espera a que termine.'); return res.redirect('/admin/web/importar'); }
  const imp = require('../importer');
  const what = ['eventos', 'medios', 'colaboradores', 'catalan'].filter((k) => req.body[k]);
  if (!what.length) { res.flash('error', 'Marca qué quieres importar.'); return res.redirect('/admin/web/importar'); }
  const out = [];
  running = true;
  try {
    imp.registerBundled();
    if (what.includes('medios')) { const r = await imp.importMedia(); out.push(`imágenes: ${r.added} nuevas de ${r.total}`); }
    if (what.includes('eventos')) { const r = await imp.importEvents(); out.push(`eventos: ${r.added} nuevos (${r.skipped} ya estaban o eran reservas privadas)`); }
    if (what.includes('colaboradores')) { const r = await imp.importSponsors(); out.push(`colaboradores: ${r.added} logotipos nuevos`); }
    if (what.includes('catalan')) {
      const r = await require('../importer-ca').importCatalan({ overwrite: !!req.body.catalan_overwrite });
      out.push(`catalán: ${r.contenidos} secciones, ${r.titulos} títulos y ${r.enlaces} enlaces` + (r.errores.length ? ` (errores: ${r.errores.join(', ')})` : ''));
    }
    audit(req.user, 'importar_web', out.join('; '));
    res.flash('ok', 'Importación terminada — ' + out.join(' · ') + '.');
  } catch (e) {
    console.error('Importación', e);
    res.flash('error', 'La importación se ha interrumpido: ' + e.message + (out.length ? ' (hecho hasta ahora: ' + out.join(', ') + ')' : ''));
  } finally { running = null; }
  res.redirect('/admin/web/importar');
});

module.exports = { agenda, medios, importar };
