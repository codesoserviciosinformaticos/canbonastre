'use strict';
const express = require('express');
const config = require('../config');
const { get, all, run, tx, now, allSettings, setSetting, audit, PERMS } = require('../db');
const payments = require('../payments');
const membersLib = require('../members');
const geo = require('../geo');
const households = require('../households');
const papelera = require('../papelera');
const { requireStaff, requireAdmin, hashPassword, can } = require('../auth');
const {
  TYPES, HAS_ITEMS, MEMBER_STATUS, fmtMoney, SUGGESTION_STATUS, ITEM_STATE_LABEL, str, int, isEmail, normalizeDni, isValidDni, validateSlug,
  parseConfig, itemState, fromLocalInput, sendCsv, fmtDate, randomPassword,
} = require('../util');

const router = express.Router();
router.use(requireStaff);
// Apartados del menú lateral ↔ tipo de espacio
const SECTIONS = {
  votos: { type: 'votacion', label: 'Votaciones', one: 'votación' },
  sugerencias: { type: 'sugerencias', label: 'Sugerencias', one: 'buzón' },
  firmas: { type: 'peticion', label: 'Firmas', one: 'petición' },
};
const SECTION_OF = { votacion: 'votos', sugerencias: 'sugerencias', peticion: 'firmas' };
// Permiso necesario para gestionar cada tipo de espacio
const PERM_OF_TYPE = { votacion: 'votos', sugerencias: 'sugerencias', peticion: 'firmas', registro: 'vecinos', socios: 'socios' };

// ---------- Control de acceso por apartado (roles) ----------
router.use((req, res, next) => {
  const u = req.user;
  const seg = req.path.split('/')[1] || '';
  const deny = () => res.status(403).render('error', { title: 'Acceso restringido', message: 'Tu rol no tiene acceso a este apartado. Pide acceso a un administrador.' });
  if (['votos', 'firmas', 'sugerencias', 'vecinos', 'socios', 'ajustes', 'actividad', 'web'].includes(seg)) {
    if (!can(u, seg)) return deny();
  } else if (seg === 'felino') {
    if (!can(u, 'felino')) return deny();
  } else if (seg === 'contabilidad') {
    if (!can(u, 'contabilidad')) return deny();
  } else if (seg === 'reservas') {
    if (!can(u, 'reservas') && !can(u, 'web')) return deny();
  } else if (seg === 'agenda' || seg === 'medios' || seg === 'colaboradores') {
    if (!can(u, 'web')) return deny();
  } else if (seg === 'mapa') {
    if (!can(u, 'socios') && !can(u, 'vecinos')) return deny();
  } else if (seg === 'roles') {
    if (u.role !== 'admin') return deny();
  } else if (seg === 'items') {
    const r = get('SELECT s.type FROM items i JOIN spaces s ON s.id = i.space_id WHERE i.id = ?', int(req.path.split('/')[2]));
    if (r && !can(u, PERM_OF_TYPE[r.type])) return deny();
  } else if (seg === 'espacios') {
    const m = req.path.match(/^\/espacios\/(\d+)(\/items(\/.*)?)?\/?$/);
    const sp = m ? get('SELECT type FROM spaces WHERE id = ?', int(m[1])) : null;
    if (m && m[2]) { // crear elementos dentro de un espacio: permiso del tipo
      if (sp && !can(u, PERM_OF_TYPE[sp.type])) return deny();
    } else if (m && req.method === 'GET' && !/editar/.test(req.path)) { // ver un espacio: permiso de espacios o del tipo
      if (sp && !can(u, 'espacios') && !can(u, PERM_OF_TYPE[sp.type])) return deny();
    } else if (!can(u, 'espacios')) {
      return deny();
    }
  }
  next();
});

router.use((req, res, next) => {
  res.locals.adminSection = req.path.split('/')[1] || 'inicio';
  res.locals.mailReady = require('../mailer').configured();
  res.locals.SECTIONS = SECTIONS;
  res.locals.SECTION_OF = SECTION_OF;
  const openOf = (type) => all(`SELECT i.status, i.opens_at, i.closes_at, s.status AS space_status FROM items i
      JOIN spaces s ON s.id = i.space_id WHERE s.type = ? AND i.status = 'abierto'`, type)
    .filter((i) => itemState(i, { status: i.space_status }) === 'abierto').length;
  res.locals.navCounts = {
    pendientes: get("SELECT COUNT(*) AS n FROM users WHERE status = 'pendiente'").n,
    sugerenciasNuevas: get("SELECT COUNT(*) AS n FROM suggestions WHERE status = 'nueva'").n,
    votosAbiertas: openOf('votacion'),
    firmasAbiertas: openOf('peticion'),
    sociosPendientes: get("SELECT COUNT(*) AS n FROM members WHERE status IN ('pendiente_pago', 'impagado')").n,
    reservasPendientes: get("SELECT COUNT(*) AS n FROM reservations WHERE status = 'pendiente'").n,
    colabNuevas: (() => { try { return require('../colaboradores').newCount(); } catch { return 0; } })(),
    felinoImpagados: (() => { try { return get("SELECT COUNT(*) AS n FROM donors WHERE status = 'impagado'").n; } catch { return 0; } })(),
  };
  // Actualizaciones de datos pendientes tras subir una versión nueva (solo las ve un administrador)
  res.locals.dbPending = req.user.role === 'admin' ? require('../actualizaciones').pendingCount() : 0;
  next();
});

// ---------- Actualizaciones de la base de datos ----------
// ---------- Notas de versión (cualquier miembro del panel) ----------
router.get('/version', (req, res) => {
  const V = require('../version');
  res.render('admin/version', { title: 'Notas de versión', notas: V.notas(), version: V.VERSION, corta: V.corta });
});

// ---------- Papelera (deshacer borrados) ----------
router.get('/papelera', requireAdmin, (req, res) => {
  res.render('admin/papelera', { title: 'Papelera', items: papelera.lista(), dias: papelera.DIAS });
});
router.post('/papelera/:id/restaurar', requireAdmin, (req, res) => {
  const back = /^\/admin\/(vecinos|socios|papelera|felino)(\/\d+)?(\?[\w=&%.+-]*)?$/.test(String(req.body.back || '')) ? req.body.back : '/admin/papelera';
  try {
    const p = papelera.restaurar(int(req.params.id), req.user);
    if (p.tipo === 'pago') { const row = JSON.parse(p.datos).rows.find((r) => r.table === 'payments'); if (row) membersLib.recomputePeriod(row.row.member_id); }
    if (p.tipo === 'felino-pago') { const row = JSON.parse(p.datos).rows.find((r) => r.table === 'donation_payments'); if (row) require('../donations').recomputePeriod(row.row.donor_id); }
    audit(req.user, 'restaurar_papelera', p.titulo);
    res.flash('ok', `Restaurado: ${p.titulo}.` + (p.tipo !== 'pago' && /socio\/a/.test(p.titulo) ? ' Si tenía la renovación automática de la cuota, habrá que volver a activarla.' : ''));
  } catch (e) { res.flash('error', e.message); }
  res.redirect(back);
});

router.get('/actualizaciones', requireAdmin, (req, res) => {
  const U = require('../actualizaciones');
  res.render('admin/actualizaciones', { title: 'Actualizaciones de la base de datos', pending: U.pending(), history: U.history() });
});
router.post('/actualizaciones/aplicar', requireAdmin, (req, res) => {
  const U = require('../actualizaciones');
  try {
    const r = U.apply(str(req.body.id, 120), req.user);
    res.flash('ok', `Actualización aplicada. ${r.result} Copia previa: data/copias/${r.backup}`);
  } catch (e) { res.flash('error', e.message); }
  res.redirect('/admin/actualizaciones');
});

// Web de la asociación: secciones del menú, portada e imágenes
router.use('/web', require('./admin-web'));
router.use('/agenda', require('./admin-contenido').agenda);
router.use('/felino', require('./admin-felino'));
router.use('/contabilidad', require('./admin-contabilidad'));

// Solicitudes de colaboración de negocios
const homeRaw = () => { try { return JSON.parse(allSettings().web_home || '{}') || {}; } catch { return {}; } };
const setSponsor = (url, on) => {
  const h = homeRaw();
  const list = (h.sponsors || []).filter((s) => s !== url);
  if (on) list.push(url);
  setSetting('web_home', JSON.stringify({ ...h, sponsors: list.slice(0, 40) }));
};
router.get('/colaboradores', (req, res) => {
  const C = require('../colaboradores');
  const estado = C.STATUS[req.query.estado] ? req.query.estado : '';
  const sponsors = homeRaw().sponsors || [];
  const rows = all(`SELECT * FROM collab_requests ${estado ? 'WHERE status = ?' : ''} ORDER BY status = 'nueva' DESC, created_at DESC LIMIT 300`, ...(estado ? [estado] : []))
    .map((r) => ({ ...r, in_web: !!(r.logo && sponsors.includes(r.logo)) }));
  res.render('admin/colaboradores', { title: 'Colaboradores', rows, estado, STATUS: C.STATUS });
});
router.post('/colaboradores/:id', (req, res) => {
  const C = require('../colaboradores');
  const r = get('SELECT * FROM collab_requests WHERE id = ?', int(req.params.id));
  const status = C.STATUS[req.body.status] ? req.body.status : null;
  if (!r || !status) return res.redirect('/admin/colaboradores');
  run('UPDATE collab_requests SET status = ?, admin_note = ?, decided_by = ?, updated_at = ? WHERE id = ?', status, str(req.body.admin_note, 300) || null, req.user.id, now(), r.id);
  if (r.logo) setSponsor(r.logo, !!req.body.in_web && status !== 'descartada');
  audit(req.user, 'colaboracion_' + status, `#${r.id} ${r.business}`);
  res.flash('ok', `«${r.business}»: ${C.STATUS[status].toLowerCase()}${r.logo && req.body.in_web && status !== 'descartada' ? ', con su logo en la web' : ''}.`);
  res.redirect('/admin/colaboradores#c' + r.id);
});
router.post('/colaboradores/:id/eliminar', (req, res) => {
  const C = require('../colaboradores');
  const r = get('SELECT * FROM collab_requests WHERE id = ?', int(req.params.id));
  if (r) {
    if (r.logo) { setSponsor(r.logo, false); C.removeLogo(r.logo); }
    run('DELETE FROM collab_requests WHERE id = ?', r.id);
    audit(req.user, 'colaboracion_borrada', `#${r.id} ${r.business}`);
    res.flash('ok', 'Solicitud borrada.');
  }
  res.redirect('/admin/colaboradores');
});

// Reservas del local social
router.get('/reservas', (req, res) => {
  const R = require('../reservas');
  const estado = R.STATUS[req.query.estado] ? req.query.estado : '';
  const rows = all(`SELECT r.*, m.member_number FROM reservations r LEFT JOIN members m ON m.user_id = r.user_id AND m.status = 'activo'
    ${estado ? 'WHERE r.status = ?' : ''} ORDER BY r.status = 'pendiente' DESC, r.date DESC LIMIT 300`, ...(estado ? [estado] : []))
    .map((r) => ({ ...r, clash: r.status !== 'aprobada' && all("SELECT start_time, end_time FROM reservations WHERE date = ? AND status = 'aprobada' AND id != ?", r.date, r.id)
      .some((b) => R.overlaps(r.start_time, r.end_time, b.start_time, b.end_time)) }));
  res.render('admin/reservas', { title: 'Reservas del local', rows, estado, counts: { pendiente: R.pendingCount() }, STATUS: R.STATUS });
});
router.post('/reservas/:id', (req, res) => {
  const R = require('../reservas');
  const r = get('SELECT * FROM reservations WHERE id = ?', int(req.params.id));
  const status = R.STATUS[req.body.status] ? req.body.status : null;
  if (!r || !status) return res.redirect('/admin/reservas');
  if (status === 'aprobada' && all("SELECT start_time, end_time FROM reservations WHERE date = ? AND status = 'aprobada' AND id != ?", r.date, r.id)
    .some((b) => R.overlaps(r.start_time, r.end_time, b.start_time, b.end_time))) {
    res.flash('error', 'Ya hay otra reserva aceptada en ese horario.');
    return res.redirect('/admin/reservas#r' + r.id);
  }
  run('UPDATE reservations SET status = ?, admin_note = ?, decided_by = ?, decided_at = ?, updated_at = ? WHERE id = ?',
    status, str(req.body.admin_note, 300) || null, req.user.id, now(), now(), r.id);
  audit(req.user, 'reserva_' + status, `#${r.id} ${r.date}`);
  res.flash('ok', `Reserva del ${r.date.split('-').reverse().join('/')}: ${R.STATUS[status].toLowerCase()}. Avisa a ${r.name} (${r.phone}).`);
  res.redirect('/admin/reservas#r' + r.id);
});
router.use('/medios', require('./admin-contenido').medios);

const notFound = (res) => res.status(404).render('error', { title: 'No encontrado', message: 'El elemento no existe.' });
const COLOR_RE = /^#[0-9a-f]{6}$/i;

// En las fichas de un elemento, marcar en el menú su apartado (Votaciones/Sugerencias/Firmas)
router.use('/items/:id', (req, res, next) => {
  const r = get('SELECT s.type FROM items i JOIN spaces s ON s.id = i.space_id WHERE i.id = ?', int(req.params.id));
  if (r) res.locals.adminSection = SECTION_OF[r.type];
  next();
});

// =====================================================================
// Escritorio
// =====================================================================
router.get('/', (req, res) => {
  const stats = {
    vecinos: get("SELECT COUNT(*) AS n FROM users WHERE status = 'activo'").n,
    pendientes: get("SELECT COUNT(*) AS n FROM users WHERE status = 'pendiente'").n,
    espacios: get("SELECT COUNT(*) AS n FROM spaces WHERE status = 'activo'").n,
    firmas: get('SELECT COUNT(*) AS n FROM signatures WHERE confirmed_at IS NOT NULL').n,
    votos: get('SELECT COUNT(*) AS n FROM ballots').n,
    sugerencias: get("SELECT COUNT(*) AS n FROM suggestions WHERE status = 'nueva'").n,
  };
  const pending = all("SELECT * FROM users WHERE status = 'pendiente' ORDER BY created_at DESC LIMIT 10");
  const spaces = all(`SELECT s.*, (SELECT COUNT(*) FROM items WHERE space_id = s.id) AS n_items
    FROM spaces s WHERE s.status != 'archivado' ORDER BY s.updated_at DESC LIMIT 8`);
  stats.socios = get("SELECT COUNT(*) AS n FROM members WHERE status = 'activo' AND current_period_end > ?", now()).n;
  const latestSuggestions = all(`SELECT sg.*, i.title AS item_title, s.title AS space_title FROM suggestions sg
    JOIN items i ON i.id = sg.item_id JOIN spaces s ON s.id = i.space_id
    WHERE sg.status = 'nueva' ORDER BY sg.created_at DESC LIMIT 6`);
  res.render('admin/dashboard', { title: 'Escritorio', stats, pending, spaces, latestSuggestions });
});

// =====================================================================
// Apartados: Votaciones, Sugerencias y Firmas (todos los espacios juntos)
// =====================================================================
const ITEM_FILTERS = ['abierto', 'proximo', 'cerrado', 'borrador'];

function itemsOfType(type, estado) {
  return all(`SELECT i.*, s.slug, s.title AS space_title, s.color, s.status AS space_status,
      (SELECT COUNT(*) FROM ballots WHERE item_id = i.id) AS n_ballots,
      (SELECT COUNT(*) FROM signatures WHERE item_id = i.id AND confirmed_at IS NOT NULL) AS n_signatures,
      (SELECT COUNT(*) FROM suggestions WHERE item_id = i.id) AS n_suggestions,
      (SELECT COUNT(*) FROM suggestions WHERE item_id = i.id AND status = 'nueva') AS n_new
    FROM items i JOIN spaces s ON s.id = i.space_id WHERE s.type = ?
    ORDER BY i.created_at DESC`, type)
    .map((i) => ({ ...i, cfg: parseConfig(i, type), state: itemState(i, { status: i.space_status }) }))
    .filter((i) => !estado || i.state === estado);
}

const pct = (n, d) => (d ? Math.round((n * 1000) / d) / 10 : 0);
const defaultElectorate = () => (allSettings().vote_electorate_default === 'vecinos' ? 'vecinos' : 'socios');
// Personas con derecho a voto: socios al corriente o vecinos validados
function censusCounts() {
  return {
    socios: get("SELECT COUNT(*) AS n FROM members m JOIN users u ON u.id = m.user_id WHERE m.status = 'activo' AND m.current_period_end > ? AND u.status != 'bloqueado'", now()).n,
    vecinos: get("SELECT COUNT(*) AS n FROM users WHERE status = 'activo'").n,
  };
}

router.get('/votos', (req, res) => {
  const estado = ITEM_FILTERS.includes(req.query.estado) ? req.query.estado : '';
  const items = itemsOfType('votacion', estado);
  const options = all(`SELECT o.* FROM options o JOIN items i ON i.id = o.item_id JOIN spaces s ON s.id = i.space_id
    WHERE s.type = 'votacion' ORDER BY o.item_id, o.votes DESC, o.sort`);
  for (const i of items) i.options = options.filter((o) => o.item_id === i.id);
  const census = censusCounts();
  for (const i of items) i.census = census[i.cfg.electorate || defaultElectorate()];
  const spaces = all("SELECT * FROM spaces WHERE type = 'votacion' ORDER BY title");
  res.render('admin/section-votos', { title: 'Votaciones', items, census, estado, spaces, ballotsTotal: items.reduce((a, i) => a + i.n_ballots, 0) });
});

router.get('/votos/csv', (req, res) => {
  const estado = ITEM_FILTERS.includes(req.query.estado) ? req.query.estado : '';
  const items = itemsOfType('votacion', estado);
  const censusAll = censusCounts();
  const rows = [];
  for (const i of items) {
    const opts = all('SELECT * FROM options WHERE item_id = ? ORDER BY votes DESC, sort', i.id);
    const sum = opts.reduce((a, o) => a + o.votes, 0);
    for (const o of opts) {
      rows.push([i.title, i.space_title, ITEM_STATE_LABEL[i.state], fmtDate(i.closes_at), o.label, o.votes, String(pct(o.votes, sum)).replace('.', ','),
        i.n_ballots, String(pct(i.n_ballots, censusAll[i.cfg.electorate || defaultElectorate()])).replace('.', ',')]);
    }
  }
  audit(req.user, 'exportar_csv', `resultados de ${items.length} votaciones`);
  sendCsv(res, `resultados-votaciones-${new Date().toISOString().slice(0, 10)}.csv`,
    ['Votación', 'Espacio', 'Estado', 'Cierre', 'Opción', 'Votos', '% sobre votos', 'Votantes', '% participación'], rows);
});

router.get('/firmas', (req, res) => {
  const estado = ITEM_FILTERS.includes(req.query.estado) ? req.query.estado : '';
  const items = itemsOfType('peticion', estado);
  const spaces = all("SELECT * FROM spaces WHERE type = 'peticion' ORDER BY title");
  const latest = all(`SELECT sg.*, i.title AS item_title FROM signatures sg JOIN items i ON i.id = sg.item_id
    ORDER BY sg.created_at DESC LIMIT 15`);
  res.render('admin/section-firmas', { title: 'Firmas', items, estado, spaces, latest, signaturesTotal: items.reduce((a, i) => a + i.n_signatures, 0) });
});

router.get('/firmas/csv', (req, res) => {
  const rows = all(`SELECT sg.*, i.title AS item_title, s.title AS space_title FROM signatures sg
    JOIN items i ON i.id = sg.item_id JOIN spaces s ON s.id = i.space_id ORDER BY i.id, sg.created_at`);
  audit(req.user, 'exportar_csv', `todas las firmas (${rows.length})`);
  sendCsv(res, `firmas-${new Date().toISOString().slice(0, 10)}.csv`,
    ['Petición', 'Espacio', 'Fecha', 'Nombre', 'Email', 'DNI/NIE', 'Dirección', 'Comentario', 'Cuenta vecino'],
    rows.map((r) => [r.item_title, r.space_title, fmtDate(r.created_at), r.name, r.email, r.dni, r.address, r.comment, r.user_id ? 'Sí' : 'No']));
});

router.get('/sugerencias', (req, res) => {
  const estado = SUGGESTION_STATUS[req.query.estado] ? req.query.estado : '';
  const buzon = int(req.query.buzon, 0);
  const items = itemsOfType('sugerencias');
  const where = [];
  const params = [];
  if (estado) { where.push('sg.status = ?'); params.push(estado); }
  if (buzon) { where.push('sg.item_id = ?'); params.push(buzon); }
  const rows = all(`SELECT sg.*, i.title AS item_title, s.title AS space_title FROM suggestions sg
    JOIN items i ON i.id = sg.item_id JOIN spaces s ON s.id = i.space_id
    ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY sg.created_at DESC LIMIT 500`, ...params);
  const counts = Object.fromEntries(all('SELECT status, COUNT(*) AS n FROM suggestions GROUP BY status').map((r) => [r.status, r.n]));
  const spaces = all("SELECT * FROM spaces WHERE type = 'sugerencias' ORDER BY title");
  res.render('admin/section-sugerencias', { title: 'Sugerencias', items, rows, estado, buzon, counts, spaces });
});

router.get('/sugerencias/csv', (req, res) => {
  const estado = SUGGESTION_STATUS[req.query.estado] ? req.query.estado : '';
  const rows = all(`SELECT sg.*, i.title AS item_title, s.title AS space_title FROM suggestions sg
    JOIN items i ON i.id = sg.item_id JOIN spaces s ON s.id = i.space_id
    ${estado ? 'WHERE sg.status = ?' : ''} ORDER BY sg.created_at`, ...(estado ? [estado] : []));
  audit(req.user, 'exportar_csv', `sugerencias (${rows.length})`);
  sendCsv(res, `sugerencias-${new Date().toISOString().slice(0, 10)}.csv`,
    ['Fecha', 'Buzón', 'Espacio', 'Nombre', 'Email', 'Asunto', 'Mensaje', 'Estado', 'Respuesta', 'Fecha respuesta'],
    rows.map((r) => [fmtDate(r.created_at), r.item_title, r.space_title, r.name, r.email, r.subject, r.message, SUGGESTION_STATUS[r.status], r.reply, fmtDate(r.replied_at)]));
});

// "+ Nueva votación / petición / buzón": elegir en qué espacio (subdominio) crearla
for (const [sec, info] of Object.entries(SECTIONS)) {
  router.get(`/${sec}/nuevo`, (req, res) => {
    const spaces = all('SELECT * FROM spaces WHERE type = ? ORDER BY status = \'archivado\', title', info.type);
    if (!spaces.length) {
      res.flash('ok', `Primero crea un espacio (subdominio) de tipo «${TYPES[info.type].label}», por ejemplo «${sec}».`);
      return res.redirect(`/admin/espacios/nuevo?tipo=${info.type}&slug=${sec}`);
    }
    if (spaces.length === 1) return res.redirect(`/admin/espacios/${spaces[0].id}/items/nuevo`);
    res.render('admin/section-choose', { title: `Nueva ${info.one}`, sec, info, spaces });
  });
}

// =====================================================================
// Espacios (subdominios)
// =====================================================================
router.get('/espacios', (req, res) => {
  const spaces = all(`SELECT s.*,
      (SELECT COUNT(*) FROM items WHERE space_id = s.id) AS n_items,
      (SELECT COUNT(*) FROM signatures sg JOIN items i ON i.id = sg.item_id WHERE i.space_id = s.id AND sg.confirmed_at IS NOT NULL) AS n_signatures,
      (SELECT COUNT(*) FROM ballots b JOIN items i ON i.id = b.item_id WHERE i.space_id = s.id) AS n_ballots,
      (SELECT COUNT(*) FROM suggestions sg JOIN items i ON i.id = sg.item_id WHERE i.space_id = s.id) AS n_suggestions
    FROM spaces s ORDER BY s.status = 'archivado', s.title`);
  res.render('admin/spaces', { title: 'Espacios', spaces });
});

function readSpaceForm(body) {
  return {
    slug: str(body.slug, 60).toLowerCase(),
    type: str(body.type, 20),
    title: str(body.title, 150),
    description: str(body.description, 3000),
    color: COLOR_RE.test(str(body.color, 7)) ? str(body.color, 7) : '#1f6f5c',
    status: ['borrador', 'activo', 'archivado'].includes(body.status) ? body.status : 'borrador',
    access: body.access === 'vecinos' ? 'vecinos' : 'publico',
    title_ca: str(body.title_ca, 150) || null,
    description_ca: str(body.description_ca, 3000) || null,
  };
}

router.get('/espacios/nuevo', (req, res) => {
  res.render('admin/space-form', {
    title: 'Nuevo espacio', s: { color: '#1f6f5c', status: 'borrador', access: 'publico', type: str(req.query.tipo, 20) || 'peticion', slug: str(req.query.slug, 40) }, isNew: true,
  });
});

router.post('/espacios', (req, res) => {
  const s = readSpaceForm(req.body);
  const errors = [];
  const slugErr = validateSlug(s.slug);
  if (slugErr) errors.push(slugErr);
  else if (get('SELECT id FROM spaces WHERE slug = ?', s.slug)) errors.push('Ya existe un espacio con ese subdominio.');
  if (!TYPES[s.type]) errors.push('Elige un tipo de espacio.');
  if (s.title.length < 3) errors.push('El título es obligatorio.');
  if (errors.length) return res.status(400).render('admin/space-form', { title: 'Nuevo espacio', s, isNew: true, errors });

  const id = tx(() => {
    const r = run(`INSERT INTO spaces (slug, type, title, description, color, status, access, created_at, updated_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, s.slug, s.type, s.title, s.description, s.color, s.status, s.access, now(), now());
    const spaceId = Number(r.lastInsertRowid);
    if (s.type === 'sugerencias') {
      run(`INSERT INTO items (space_id, title, summary, status, config, created_at, updated_at)
           VALUES (?, 'Buzón de sugerencias', 'Envía tus propuestas, quejas o ideas a la junta.', 'abierto', ?, ?, ?)`,
      spaceId, JSON.stringify(TYPES.sugerencias.defaults), now(), now());
    }
    return spaceId;
  });
  audit(req.user, 'crear_espacio', `${s.slug} (${s.type})`);
  res.flash('ok', `Espacio creado: ${config.spaceUrl(s.slug).replace(/\/$/, '')}`);
  res.redirect(`/admin/espacios/${id}`);
});

router.get('/espacios/:id', (req, res) => {
  const s = get('SELECT * FROM spaces WHERE id = ?', int(req.params.id));
  if (!s) return notFound(res);
  const items = all(`SELECT i.*,
      (SELECT COUNT(*) FROM signatures WHERE item_id = i.id AND confirmed_at IS NOT NULL) AS n_signatures,
      (SELECT COUNT(*) FROM ballots WHERE item_id = i.id) AS n_ballots,
      (SELECT COUNT(*) FROM suggestions WHERE item_id = i.id) AS n_suggestions,
      (SELECT COUNT(*) FROM suggestions WHERE item_id = i.id AND status = 'nueva') AS n_new
    FROM items i WHERE i.space_id = ? ORDER BY i.sort, i.created_at DESC`, s.id)
    .map((i) => ({ ...i, state: itemState(i, s) }));
  res.render('admin/space', { title: s.title, s, items });
});

router.get('/espacios/:id/editar', (req, res) => {
  const s = get('SELECT * FROM spaces WHERE id = ?', int(req.params.id));
  if (!s) return notFound(res);
  res.render('admin/space-form', { title: `Editar: ${s.title}`, s, isNew: false });
});

router.post('/espacios/:id', (req, res) => {
  const old = get('SELECT * FROM spaces WHERE id = ?', int(req.params.id));
  if (!old) return notFound(res);
  const s = { ...readSpaceForm(req.body), id: old.id, type: old.type };
  const errors = [];
  if (s.slug !== old.slug) {
    const slugErr = validateSlug(s.slug);
    if (slugErr) errors.push(slugErr);
    else if (get('SELECT id FROM spaces WHERE slug = ? AND id != ?', s.slug, old.id)) errors.push('Ya existe un espacio con ese subdominio.');
  }
  if (s.title.length < 3) errors.push('El título es obligatorio.');
  if (errors.length) return res.status(400).render('admin/space-form', { title: `Editar: ${old.title}`, s, isNew: false, errors });

  run(`UPDATE spaces SET slug = ?, title = ?, description = ?, color = ?, status = ?, access = ?, updated_at = ?, title_ca = ?, description_ca = ? WHERE id = ?`,
    s.slug, s.title, s.description, s.color, s.status, s.access, now(), s.title_ca, s.description_ca, old.id);
  audit(req.user, 'editar_espacio', old.slug === s.slug ? s.slug : `${old.slug} → ${s.slug}`);
  res.flash('ok', 'Espacio guardado.');
  res.redirect(`/admin/espacios/${old.id}`);
});

router.post('/espacios/:id/eliminar', requireAdmin, (req, res) => {
  const s = get('SELECT * FROM spaces WHERE id = ?', int(req.params.id));
  if (!s) return notFound(res);
  if (str(req.body.confirm, 60).toLowerCase() !== s.slug) {
    res.flash('error', 'Para borrar el espacio escribe exactamente su subdominio.');
    return res.redirect(`/admin/espacios/${s.id}/editar`);
  }
  run('DELETE FROM spaces WHERE id = ?', s.id);
  audit(req.user, 'borrar_espacio', s.slug);
  res.flash('ok', `Espacio «${s.title}» borrado con todos sus datos.`);
  res.redirect('/admin/espacios');
});

// =====================================================================
// Elementos (peticiones, votaciones, buzones)
// =====================================================================
function loadItem(id) {
  const item = get(`SELECT i.*, s.type, s.slug, s.title AS space_title, s.status AS space_status, s.color
    FROM items i JOIN spaces s ON s.id = i.space_id WHERE i.id = ?`, id);
  if (!item) return null;
  item.cfg = parseConfig(item, item.type);
  item.state = itemState(item, { status: item.space_status });
  return item;
}

function readItemForm(body, type) {
  const it = {
    title: str(body.title, 200),
    summary: str(body.summary, 400),
    body: str(body.body, 20000),
    status: ['borrador', 'abierto', 'cerrado'].includes(body.status) ? body.status : 'borrador',
    opens_at: fromLocalInput(body.opens_at),
    closes_at: fromLocalInput(body.closes_at),
    sort: int(body.sort, 0),
    title_ca: str(body.title_ca, 200) || null,
    summary_ca: str(body.summary_ca, 400) || null,
    body_ca: str(body.body_ca, 20000) || null,
  };
  let cfg = {};
  if (type === 'peticion') {
    cfg = {
      goal: Math.max(0, int(body.goal, 0)),
      require_login: !!body.require_login,
      require_dni: !!body.require_dni,
      require_address: !!body.require_address,
      show_signers: !!body.show_signers,
      modalidad: require('../petitions').isModalidad(body.modalidad) ? body.modalidad : 'apoyo',
      destinatario: str(body.destinatario, 150) || 'Ayuntamiento de Piera',
      retain_days: Math.min(1825, Math.max(30, int(body.retain_days, 365))),
      min_age: int(body.min_age, 18) === 16 ? 16 : 18,
      drawn: !!body.drawn,
      confirm_email: !!body.confirm_email,
    };
  } else if (type === 'votacion') {
    cfg = {
      electorate: body.electorate === 'vecinos' ? 'vecinos' : 'socios',
      max_choices: Math.max(1, int(body.max_choices, 1)),
      results: ['siempre', 'al_cerrar', 'nunca'].includes(body.results) ? body.results : 'al_cerrar',
    };
  } else {
    cfg = { allow_anonymous: !!body.allow_anonymous };
  }
  // Foto de la tarjeta (todas las modalidades) y su crédito/licencia
  const img = str(body.image, 400);
  cfg.image = /^(\/static\/img\/[\w./-]+|\/media\/[\w.-]+|https:\/\/[^\s"'<>]+)$/i.test(img) && !img.includes('..') ? img : '';
  cfg.image_credit = str(body.image_credit, 200);
  const options = str(body.options, 5000).split(/\r?\n/).map((o) => o.trim()).filter(Boolean).slice(0, 50);
  // Opciones en catalán: una por línea, en el mismo orden
  const optionsCa = str(body.options_ca, 5000).split(/\r?\n/).map((o) => o.trim()).slice(0, 50);
  return { it, cfg, options, optionsCa };
}

router.get('/espacios/:id/items/nuevo', (req, res) => {
  const s = get('SELECT * FROM spaces WHERE id = ?', int(req.params.id));
  if (!s || !HAS_ITEMS(s.type)) return notFound(res);
  const item = { status: 'borrador', cfg: { ...TYPES[s.type].defaults }, type: s.type, space_id: s.id };
  res.render('admin/item-form', { title: `Nuevo: ${TYPES[s.type].item}`, s, item, options: [], locked: false, isNew: true, mailReady: require('../mailer').configured() });
});

router.post('/espacios/:id/items', (req, res) => {
  const s = get('SELECT * FROM spaces WHERE id = ?', int(req.params.id));
  if (!s || !HAS_ITEMS(s.type)) return notFound(res);
  const { it, cfg, options, optionsCa } = readItemForm(req.body, s.type);
  const errors = [];
  if (it.title.length < 3) errors.push('El título es obligatorio.');
  if (s.type === 'votacion' && options.length < 2) errors.push('Una votación necesita al menos dos opciones (una por línea).');
  if (it.opens_at && it.closes_at && it.opens_at >= it.closes_at) errors.push('La fecha de cierre debe ser posterior a la de apertura.');
  if (errors.length) {
    return res.status(400).render('admin/item-form', {
      title: `Nuevo: ${TYPES[s.type].item}`, s, item: { ...it, cfg, type: s.type }, options: options.map((label, i) => ({ label, label_ca: optionsCa[i] })), locked: false, isNew: true, errors,
    });
  }
  const id = tx(() => {
    const r = run(`INSERT INTO items (space_id, title, summary, body, status, opens_at, closes_at, config, sort, created_at, updated_at, title_ca, summary_ca, body_ca)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    s.id, it.title, it.summary, it.body, it.status, it.opens_at, it.closes_at, JSON.stringify(cfg), it.sort, now(), now(), it.title_ca, it.summary_ca, it.body_ca);
    const itemId = Number(r.lastInsertRowid);
    options.forEach((label, i) => run('INSERT INTO options (item_id, label, sort, label_ca) VALUES (?, ?, ?, ?)', itemId, label, i, optionsCa[i] || null));
    return itemId;
  });
  run('UPDATE spaces SET updated_at = ? WHERE id = ?', now(), s.id);
  audit(req.user, 'crear_elemento', `${s.slug}: ${it.title}`);
  res.flash('ok', `${TYPES[s.type].item} creada.`);
  res.redirect(`/admin/items/${id}`);
});

router.get('/items/:id', (req, res) => {
  const item = loadItem(int(req.params.id));
  if (!item) return notFound(res);
  const s = get('SELECT * FROM spaces WHERE id = ?', item.space_id);
  const options = all('SELECT * FROM options WHERE item_id = ? ORDER BY sort, id', item.id);
  const locked = item.type === 'votacion' && get('SELECT COUNT(*) AS n FROM ballots WHERE item_id = ?', item.id).n > 0;
  res.render('admin/item-form', { title: item.title, s, item, options, locked, isNew: false, mailReady: require('../mailer').configured() });
});

router.post('/items/:id', (req, res) => {
  const item = loadItem(int(req.params.id));
  if (!item) return notFound(res);
  const s = get('SELECT * FROM spaces WHERE id = ?', item.space_id);
  const { it, cfg, options, optionsCa } = readItemForm(req.body, item.type);
  const locked = item.type === 'votacion' && get('SELECT COUNT(*) AS n FROM ballots WHERE item_id = ?', item.id).n > 0;
  const errors = [];
  if (it.title.length < 3) errors.push('El título es obligatorio.');
  if (item.type === 'votacion' && !locked && options.length < 2) errors.push('Una votación necesita al menos dos opciones.');
  if (it.opens_at && it.closes_at && it.opens_at >= it.closes_at) errors.push('La fecha de cierre debe ser posterior a la de apertura.');
  if (errors.length) {
    return res.status(400).render('admin/item-form', {
      title: item.title, s, item: { ...item, ...it, cfg }, options: options.map((label, i) => ({ label, label_ca: optionsCa[i] })), locked, isNew: false, errors,
    });
  }
  tx(() => {
    run(`UPDATE items SET title = ?, summary = ?, body = ?, status = ?, opens_at = ?, closes_at = ?, config = ?, sort = ?, updated_at = ?,
      title_ca = ?, summary_ca = ?, body_ca = ? WHERE id = ?`,
      it.title, it.summary, it.body, it.status, it.opens_at, it.closes_at, JSON.stringify(cfg), it.sort, now(), it.title_ca, it.summary_ca, it.body_ca, item.id);
    // Las opciones solo se pueden cambiar mientras nadie haya votado (su traducción, siempre)
    if (item.type === 'votacion' && !locked) {
      run('DELETE FROM options WHERE item_id = ?', item.id);
      options.forEach((label, i) => run('INSERT INTO options (item_id, label, sort, label_ca) VALUES (?, ?, ?, ?)', item.id, label, i, optionsCa[i] || null));
    } else if (item.type === 'votacion') {
      all('SELECT id FROM options WHERE item_id = ? ORDER BY sort, id', item.id).forEach((o, i) => run('UPDATE options SET label_ca = ? WHERE id = ?', optionsCa[i] || null, o.id));
    }
  });
  audit(req.user, 'editar_elemento', `${item.slug}: ${it.title}`);
  res.flash('ok', 'Guardado.');
  res.redirect(`/admin/items/${item.id}`);
});

router.post('/items/:id/eliminar', requireAdmin, (req, res) => {
  const item = loadItem(int(req.params.id));
  if (!item) return notFound(res);
  run('DELETE FROM items WHERE id = ?', item.id);
  audit(req.user, 'borrar_elemento', `${item.slug}: ${item.title}`);
  res.flash('ok', `«${item.title}» borrado con todos sus datos.`);
  res.redirect(`/admin/espacios/${item.space_id}`);
});

// ---------- Datos introducidos por los vecinos ----------
router.get('/items/:id/datos', (req, res) => {
  const item = loadItem(int(req.params.id));
  if (!item) return notFound(res);
  const data = { item };
  if (item.type === 'peticion') {
    data.rows = all('SELECT sg.*, u.status AS user_status FROM signatures sg LEFT JOIN users u ON u.id = sg.user_id WHERE sg.item_id = ? ORDER BY sg.created_at DESC', item.id);
    const petitions = require('../petitions');
    data.reqs = petitions.requirements(item.cfg);
    data.MODALIDADES = petitions.MODALIDADES;
    data.retainUntil = petitions.retentionDate(item, item.cfg);
  } else if (item.type === 'votacion') {
    data.options = all('SELECT * FROM options WHERE item_id = ? ORDER BY votes DESC, sort', item.id);
    data.rows = all('SELECT * FROM ballots WHERE item_id = ? ORDER BY created_at DESC', item.id);
    data.census = censusCounts()[item.cfg.electorate || defaultElectorate()];
  } else {
    const filter = SUGGESTION_STATUS[req.query.estado] ? req.query.estado : '';
    data.filter = filter;
    data.rows = all(`SELECT * FROM suggestions WHERE item_id = ? ${filter ? 'AND status = ?' : ''} ORDER BY created_at DESC`,
      ...(filter ? [item.id, filter] : [item.id]));
  }
  res.render('admin/item-data', { title: `Datos: ${item.title}`, ...data });
});

router.get('/items/:id/csv', (req, res) => {
  const item = loadItem(int(req.params.id));
  if (!item) return notFound(res);
  const fname = `${item.slug}-${item.id}-${new Date().toISOString().slice(0, 10)}.csv`;
  audit(req.user, 'exportar_csv', `${item.slug}: ${item.title}`);
  if (item.type === 'peticion') {
    const rows = all('SELECT * FROM signatures WHERE item_id = ? ORDER BY created_at', item.id);
    return sendCsv(res, fname, ['Nº', 'Fecha', 'Nombre y apellidos', 'Email', 'Confirmada por correo', 'DNI/NIE', 'Nacionalidad', 'Fecha de nacimiento', 'Domicilio', 'Declaración responsable', 'Firma en pliego', 'Comentario', 'Nombre público', 'Cuenta vecino'],
      rows.map((r, i) => [i + 1, fmtDate(r.created_at), r.name, r.email, r.confirmed_at ? fmtDate(r.confirmed_at) : 'PENDIENTE (no cuenta)', r.dni, r.nationality, r.birth_date, r.address, r.declared_at ? 'Sí' : '',
        r.paper_signed_at ? fmtDate(r.paper_signed_at) : '', r.comment, r.public_name ? 'Sí' : 'No', r.user_id ? 'Sí' : 'No']));
  }
  if (item.type === 'votacion') {
    const opts = all('SELECT * FROM options WHERE item_id = ? ORDER BY sort', item.id);
    const ballots = all('SELECT * FROM ballots WHERE item_id = ? ORDER BY created_at', item.id);
    const rows = [
      ['RESULTADOS', '', ''], ...opts.map((o) => ['Opción', o.label, o.votes]),
      ['Total votantes', '', ballots.length], ['', '', ''],
      ['PARTICIPACIÓN (voto secreto: no se registra qué votó cada vecino)', '', ''],
      ...ballots.map((b) => [fmtDate(b.created_at), b.user_name, b.user_email]),
    ];
    return sendCsv(res, fname, ['Concepto', 'Detalle', 'Valor'], rows);
  }
  const rows = all('SELECT * FROM suggestions WHERE item_id = ? ORDER BY created_at', item.id);
  return sendCsv(res, fname, ['Fecha', 'Nombre', 'Email', 'Asunto', 'Mensaje', 'Estado', 'Respuesta', 'Fecha respuesta'],
    rows.map((r) => [fmtDate(r.created_at), r.name, r.email, r.subject, r.message, SUGGESTION_STATUS[r.status], r.reply, fmtDate(r.replied_at)]));
});

// Reenviar el correo de confirmación de una firma pendiente
router.post('/firmas/:id/reenviar', async (req, res) => {
  const sg = get('SELECT * FROM signatures WHERE id = ?', int(req.params.id));
  if (!sg) return notFound(res);
  const item = loadItem(sg.item_id);
  if (sg.confirmed_at) { res.flash('ok', 'Esa firma ya está confirmada.'); return res.redirect(`/admin/items/${sg.item_id}/datos#f${sg.id}`); }
  const space = get('SELECT * FROM spaces WHERE id = ?', item.space_id);
  const base = config.spaceUrl(space.slug).replace(/\/$/, '') + `/i/${item.id}/confirmar`;
  const err = await require('../sigconfirm').sendMail(sg, item, base);
  audit(req.user, 'firma_reenviar_confirmacion', `${sg.name} en elemento ${sg.item_id}`);
  res.flash(err ? 'error' : 'ok', err || `Correo de confirmación reenviado a ${sg.email}.`);
  res.redirect(`/admin/items/${sg.item_id}/datos#f${sg.id}`);
});

// La junta registra que la persona ha firmado a mano el pliego (o lo desmarca)
router.post('/firmas/:id/papel', (req, res) => {
  const sg = get('SELECT * FROM signatures WHERE id = ?', int(req.params.id));
  if (!sg) return notFound(res);
  const on = !sg.paper_signed_at;
  run('UPDATE signatures SET paper_signed_at = ?, paper_signed_by = ? WHERE id = ?', on ? now() : null, on ? req.user.id : null, sg.id);
  audit(req.user, on ? 'firma_pliego_recibida' : 'firma_pliego_anulada', `${sg.name} en elemento ${sg.item_id}`);
  res.redirect(`/admin/items/${sg.item_id}/datos#f${sg.id}`);
});

// Pliegos de firma para imprimir (con las pre-adhesiones del portal y filas en blanco) y certificado de la recogida
function printable(req, res, kind) {
  const item = loadItem(int(req.params.id));
  if (!item || item.type !== 'peticion') return notFound(res);
  const petitions = require('../petitions');
  const reqs = petitions.requirements(item.cfg);
  const rows = all('SELECT * FROM signatures WHERE item_id = ? AND anonymized_at IS NULL AND confirmed_at IS NOT NULL ORDER BY created_at', item.id);
  const blank = kind === 'pliegos' ? Math.max(0, int(req.query.vacias, 20)) : 0;
  const crypto = require('crypto');
  const hash = crypto.createHash('sha256').update(JSON.stringify(rows.map((r) => [r.id, r.name, r.dni, r.address, r.birth_date, r.nationality, r.created_at, r.paper_signed_at, r.confirmed_at]))).digest('hex');
  audit(req.user, kind === 'pliegos' ? 'imprimir_pliegos' : 'certificado_firmas', `${item.title} (${rows.length})`);
  res.setHeader('Cache-Control', 'no-store');
  res.render('admin/firmas-print', { title: item.title, item, reqs, rows, blank, kind, hash, MODALIDADES: petitions.MODALIDADES, generated: new Date().toISOString() });
}
router.get('/items/:id/pliegos', (req, res) => printable(req, res, 'pliegos'));
router.get('/items/:id/certificado', (req, res) => printable(req, res, 'certificado'));

router.post('/firmas/:id/eliminar', (req, res) => {
  const sg = get('SELECT * FROM signatures WHERE id = ?', int(req.params.id));
  if (!sg) return notFound(res);
  run('DELETE FROM signatures WHERE id = ?', sg.id);
  audit(req.user, 'anular_firma', `${sg.name} <${sg.email}> en elemento ${sg.item_id}`);
  res.flash('ok', 'Firma anulada.');
  res.redirect(`/admin/items/${sg.item_id}/datos`);
});

router.post('/sugerencias/:id', (req, res) => {
  const sg = get('SELECT * FROM suggestions WHERE id = ?', int(req.params.id));
  if (!sg) return notFound(res);
  const status = SUGGESTION_STATUS[req.body.status] ? req.body.status : sg.status;
  const reply = str(req.body.reply, 5000);
  const repliedAt = reply && reply !== sg.reply ? now() : sg.replied_at;
  run('UPDATE suggestions SET status = ?, reply = ?, replied_at = ? WHERE id = ?',
    reply && status === 'nueva' ? 'respondida' : status, reply || null, reply ? repliedAt : null, sg.id);
  audit(req.user, 'gestionar_sugerencia', `#${sg.id}`);
  res.flash('ok', 'Sugerencia actualizada.');
  res.redirect(`/admin/items/${sg.item_id}/datos${req.body.estado ? '?estado=' + encodeURIComponent(req.body.estado) : ''}#s${sg.id}`);
});

// =====================================================================
// Vecinos
// =====================================================================
function userFilter(q) {
  const where = [];
  const params = [];
  if (q.q) {
    where.push('(name LIKE ? OR email LIKE ? OR address LIKE ? OR dni LIKE ?)');
    const like = `%${q.q}%`;
    params.push(like, like, like, like);
  }
  if (['pendiente', 'activo', 'bloqueado'].includes(q.estado)) { where.push('status = ?'); params.push(q.estado); }
  if (['admin', 'gestor', 'vecino'].includes(q.rol)) { where.push('role = ?'); params.push(q.rol); }
  return { sql: where.length ? 'WHERE ' + where.join(' AND ') : '', params };
}

router.get('/vecinos', (req, res) => {
  const q = { q: str(req.query.q, 100), estado: str(req.query.estado, 20), rol: str(req.query.rol, 20), felino: str(req.query.felino, 5) };
  const f = userFilter(q);
  const fm = require('../donations').byUsers();
  const roleNames = Object.fromEntries(all('SELECT id, name FROM roles').map((r) => [r.id, r.name]));
  const users = all(`SELECT * FROM users ${f.sql} ORDER BY status = 'pendiente' DESC, name LIMIT 500`, ...f.params)
    .map((u) => ({ ...u, role_name: roleNames[u.role_id], felino: fm.get(u) }))
    .filter((u) => (q.felino === 'si' ? u.felino && u.felino.status === 'activo' : q.felino === 'no' ? !u.felino : true));
  const counts = Object.fromEntries(all('SELECT status, COUNT(*) AS n FROM users GROUP BY status').map((r) => [r.status, r.n]));
  // Viviendas: las personas se cuentan una vez por casa aunque se registren varias personas de ella
  const hh = households.all("WHERE address IS NOT NULL AND address != '' AND status != 'bloqueado'");
  const sameHome = (u) => {
    const g = hh.byUser.get(u.id);
    return g && g.shared ? { size: g.size, discrepancy: g.discrepancy, others: g.members.filter((m) => m.id !== u.id) } : null;
  };
  res.render('admin/users', { title: 'Vecinos', users: users.map((u) => ({ ...u, home: sameHome(u) })), q, counts, hhTotals: hh.totals, isAdmin: req.user.role === 'admin' });
});

router.get('/vecinos/csv', (req, res) => {
  const q = { q: str(req.query.q, 100), estado: str(req.query.estado, 20), rol: str(req.query.rol, 20) };
  const f = userFilter(q);
  const users = all(`SELECT * FROM users ${f.sql} ORDER BY name`, ...f.params);
  const hh = households.all("WHERE address IS NOT NULL AND address != ''");
  audit(req.user, 'exportar_vecinos', `${users.length} registros`);
  sendCsv(res, `vecinos-${new Date().toISOString().slice(0, 10)}.csv`,
    ['Nombre', 'Email', 'Teléfono', 'Dirección', 'Vivienda nº', 'Personas indicadas', 'Personas de la vivienda (sin duplicar)', 'Referencia catastral', 'DNI/NIE', 'Acceso', 'Estado', 'Alta', 'Último acceso', 'Notas'],
    users.map((u) => {
      const g = hh.byUser.get(u.id);
      return [u.name, u.email, u.phone, u.address, g ? g.id : '', u.household_size, g ? g.size : '', u.cadastral_ref, u.dni, u.role, u.status, fmtDate(u.created_at), fmtDate(u.last_login_at), u.notes];
    }));
});

router.get('/vecinos/nuevo', (req, res) => {
  res.render('admin/user-form', { title: 'Nuevo vecino', u: { role: 'vecino', status: 'activo' }, isNew: true, roles: allRoles() });
});

const allRoles = () => all('SELECT * FROM roles ORDER BY name').map((r) => ({ ...r, permList: JSON.parse(r.perms || '[]') }));

// Acceso: 'vecino' | 'admin' | 'role:<id>' → { role, role_id }
function parseAccess(v) {
  const a = str(v, 30);
  if (a === 'admin') return { role: 'admin', role_id: null };
  const m = a.match(/^role:(\d+)$/);
  if (m && get('SELECT id FROM roles WHERE id = ?', int(m[1]))) return { role: 'gestor', role_id: int(m[1]) };
  return { role: 'vecino', role_id: null };
}

function readUserForm(body, canSetRole) {
  const access = canSetRole ? parseAccess(body.access) : {};
  return {
    name: str(body.name, 120),
    email: str(body.email, 200).toLowerCase(),
    phone: str(body.phone, 30),
    address: str(body.address, 200),
    dni: normalizeDni(body.dni),
    cadastral_ref: str(body.cadastral_ref, 30).toUpperCase().replace(/[\s.-]/g, ''),
    household_size: int(body.household_size, 0) || null,
    notes: str(body.notes, 2000),
    status: ['pendiente', 'activo', 'bloqueado'].includes(body.status) ? body.status : 'activo',
    role: access.role,
    role_id: access.role_id,
  };
}

function validateUser(u, excludeId) {
  const errors = [];
  if (u.name.length < 3) errors.push('El nombre es obligatorio.');
  if (!isEmail(u.email)) errors.push('El email no es válido.');
  else if (get('SELECT id FROM users WHERE email = ? AND id != ?', u.email, excludeId || 0)) errors.push('Ya hay otro vecino con ese email.');
  if (u.dni && !isValidDni(u.dni)) errors.push('El DNI/NIE no es válido.');
  else if (u.dni && get('SELECT id FROM users WHERE dni = ? AND id != ?', u.dni, excludeId || 0)) errors.push('Ya hay otra cuenta con ese DNI/NIE.');
  if (u.cadastral_ref && !/^[0-9A-Z]{20}$/.test(u.cadastral_ref)) errors.push('La referencia catastral debe tener 20 caracteres.');
  if (u.household_size !== null && (u.household_size < 1 || u.household_size > 30)) errors.push('Personas en la vivienda: de 1 a 30.');
  return errors;
}

const adminCount = () => get("SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND status = 'activo'").n;

router.post('/vecinos', (req, res) => {
  const isAdmin = req.user.role === 'admin';
  const u = readUserForm(req.body, isAdmin);
  if (!u.role) { u.role = 'vecino'; u.role_id = null; }
  const errors = validateUser(u);
  if (errors.length) return res.status(400).render('admin/user-form', { title: 'Nuevo vecino', u, isNew: true, errors, roles: allRoles() });
  const temp = randomPassword();
  const r = run(`INSERT INTO users (email, name, password_hash, phone, address, dni, cadastral_ref, household_size, role, role_id, status, notes, created_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  u.email, u.name, hashPassword(temp), u.phone || null, u.address || null, u.dni || null, u.cadastral_ref || null, u.household_size,
  u.role, u.role_id, u.status, u.notes || null, now());
  audit(req.user, 'crear_vecino', `${u.email} [${u.role}]`);
  res.render('admin/temp-password', { title: 'Vecino creado', u: { ...u, id: Number(r.lastInsertRowid) }, temp });
});

router.get('/vecinos/:id', (req, res) => {
  const u = get('SELECT u.*, r.name AS role_name FROM users u LEFT JOIN roles r ON r.id = u.role_id WHERE u.id = ?', int(req.params.id));
  if (!u) return notFound(res);
  const activity = {
    signatures: all('SELECT sg.created_at, i.title, i.id FROM signatures sg JOIN items i ON i.id = sg.item_id WHERE sg.user_id = ? ORDER BY sg.created_at DESC', u.id),
    ballots: all('SELECT b.created_at, i.title, i.id FROM ballots b JOIN items i ON i.id = b.item_id WHERE b.user_id = ? ORDER BY b.created_at DESC', u.id),
    suggestions: all('SELECT sg.created_at, sg.subject, sg.status, i.id FROM suggestions sg JOIN items i ON i.id = sg.item_id WHERE sg.user_id = ? ORDER BY sg.created_at DESC', u.id),
  };
  const member = get('SELECT * FROM members WHERE user_id = ?', u.id);
  const g = households.all("WHERE address IS NOT NULL AND address != ''").byUser.get(u.id);
  const home = g && g.shared ? { size: g.size, discrepancy: g.discrepancy, others: g.members.filter((m) => m.id !== u.id) } : null;
  res.render('admin/user-form', { title: u.name, u, isNew: false, activity, member, roles: allRoles(), geoCenter: geo.CENTER, home });
});

router.post('/vecinos/:id', (req, res) => {
  const old = get('SELECT * FROM users WHERE id = ?', int(req.params.id));
  if (!old) return notFound(res);
  const isAdmin = req.user.role === 'admin';
  // Solo un administrador puede editar cuentas con acceso al panel
  if (!isAdmin && old.role !== 'vecino') { res.flash('error', 'Solo un administrador puede editar cuentas de la junta.'); return res.redirect(`/admin/vecinos/${old.id}`); }
  const u = readUserForm(req.body, isAdmin);
  if (!u.role) { u.role = old.role; u.role_id = old.role_id; }
  if (old.role === 'admin' && (u.role !== 'admin' || u.status !== 'activo')) {
    if (old.id === req.user.id) { res.flash('error', 'No puedes quitarte a ti mismo el rol de administrador ni bloquearte.'); return res.redirect(`/admin/vecinos/${old.id}`); }
    if (adminCount() <= 1) { res.flash('error', 'Debe quedar al menos un administrador activo.'); return res.redirect(`/admin/vecinos/${old.id}`); }
  }
  const errors = validateUser(u, old.id);
  if (errors.length) return res.status(400).render('admin/user-form', { title: old.name, u: { ...old, ...u }, isNew: false, errors, activity: null, roles: allRoles() });
  run(`UPDATE users SET name = ?, email = ?, phone = ?, address = ?, dni = ?, cadastral_ref = ?, household_size = ?, notes = ?, status = ?, role = ?, role_id = ?
       WHERE id = ?`, u.name, u.email, u.phone || null, u.address || null, u.dni || null, u.cadastral_ref || null, u.household_size,
  u.notes || null, u.status, u.role, u.role_id, old.id);
  if ((old.address || '') !== (u.address || '') || (old.cadastral_ref || '') !== (u.cadastral_ref || '')) geo.onAddressChange(old.id);
  // Si cambia el acceso o se bloquea, se cierran sus sesiones para que el cambio sea inmediato
  if (u.status === 'bloqueado' || u.role !== old.role || u.role_id !== old.role_id) run('DELETE FROM sessions WHERE user_id = ?', old.id);
  audit(req.user, 'editar_vecino', `${u.email}${old.status !== u.status ? ` (${old.status} → ${u.status})` : ''}${old.role !== u.role || old.role_id !== u.role_id ? ` [acceso: ${old.role} → ${u.role}${u.role_id ? '#' + u.role_id : ''}]` : ''}`);
  res.flash('ok', 'Vecino guardado.');
  res.redirect(`/admin/vecinos/${old.id}`);
});

router.post('/vecinos/:id/aprobar', (req, res) => {
  const u = get('SELECT * FROM users WHERE id = ?', int(req.params.id));
  if (!u) return notFound(res);
  run("UPDATE users SET status = 'activo' WHERE id = ? AND status = 'pendiente'", u.id);
  audit(req.user, 'validar_vecino', u.email);
  res.flash('ok', `${u.name} validado/a.`);
  const back = str(req.body.back, 200);
  res.redirect(/^\/admin(\/[\w/?=&-]*)?$/.test(back) ? back : '/admin/vecinos');
});

// Foto de perfil del vecino/a (es también su foto de socio/a)
router.post('/vecinos/:id/foto', (req, res) => {
  const u = get('SELECT id, name FROM users WHERE id = ?', int(req.params.id));
  if (!u) return notFound(res);
  const err = require('../photos').save(u.id, req.body && req.body.photo_data);
  if (!err) audit(req.user, 'foto', u.name);
  res.flash(err ? 'error' : 'ok', err || 'Foto guardada.');
  res.redirect(require('../util').safeNext(req.body && req.body.back, `/admin/vecinos/${u.id}`));
});
router.post('/vecinos/:id/foto/borrar', (req, res) => {
  const u = get('SELECT id, name FROM users WHERE id = ?', int(req.params.id));
  if (!u) return notFound(res);
  require('../photos').remove(u.id);
  audit(req.user, 'foto_quitada', u.name);
  res.flash('ok', 'Foto quitada.');
  res.redirect(require('../util').safeNext(req.body && req.body.back, `/admin/vecinos/${u.id}`));
});

router.post('/vecinos/:id/password', (req, res) => {
  const u = get('SELECT * FROM users WHERE id = ?', int(req.params.id));
  if (!u) return notFound(res);
  if (req.user.role !== 'admin' && u.role !== 'vecino') { res.flash('error', 'Solo un administrador puede hacerlo.'); return res.redirect(`/admin/vecinos/${u.id}`); }
  const temp = randomPassword();
  run('UPDATE users SET password_hash = ? WHERE id = ?', hashPassword(temp), u.id);
  run('DELETE FROM sessions WHERE user_id = ?', u.id);
  audit(req.user, 'restablecer_password', u.email);
  res.render('admin/temp-password', { title: 'Contraseña restablecida', u, temp });
});

router.post('/vecinos/:id/eliminar', requireAdmin, (req, res) => {
  const u = get('SELECT * FROM users WHERE id = ?', int(req.params.id));
  if (!u) return notFound(res);
  const back = /^\/admin\/vecinos(\?[\w=&%.+-]*)?$/.test(String(req.body.back || '')) ? req.body.back : '/admin/vecinos';
  if (u.id === req.user.id) { res.flash('error', 'No puedes borrar tu propia cuenta desde aquí.'); return res.redirect(back); }
  if (u.role === 'admin' && adminCount() <= 1) { res.flash('error', 'Debe quedar al menos un administrador.'); return res.redirect(back); }
  const m = get('SELECT * FROM members WHERE user_id = ?', u.id);
  if (m && m.auto_renew) { try { payments.get(m.provider).cancel(m); } catch (e) { console.error(e); } }
  const pid = tx(() => {
    const id = papelera.guardar('vecino', `Cuenta de ${u.name}${m ? ' (con su ficha de socio/a)' : ''}`, 'users', u.id, req.user);
    run('DELETE FROM users WHERE id = ?', u.id);
    return id;
  });
  audit(req.user, 'borrar_vecino', u.email);
  res.flash('ok', `Cuenta de ${u.name} eliminada.`, { undo: pid, back });
  res.redirect(back);
});

// ---------- Ubicación de la vivienda ----------
router.post('/vecinos/:id/ubicacion', (req, res) => {
  const u = get('SELECT * FROM users WHERE id = ?', int(req.params.id));
  if (!u) return notFound(res);
  const lat = parseFloat(req.body.lat);
  const lng = parseFloat(req.body.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || geo.km(geo.CENTER, { lat, lng }) > geo.MAX_KM * 2) {
    res.flash('error', 'Posición no válida: debe estar en Can Bonastre.');
    return res.redirect(`/admin/vecinos/${u.id}#mapa`);
  }
  geo.setManual(u.id, Math.round(lat * 1e6) / 1e6, Math.round(lng * 1e6) / 1e6);
  audit(req.user, 'ubicacion_manual', u.email);
  res.flash('ok', 'Ubicación guardada.');
  res.redirect(`/admin/vecinos/${u.id}#mapa`);
});

router.post('/vecinos/:id/geolocalizar', async (req, res, next) => {
  try {
    const u = get('SELECT * FROM users WHERE id = ?', int(req.params.id));
    if (!u) return notFound(res);
    const r = await geo.geocodeUser(u.id, { force: true });
    const msg = !r ? 'No se pudo consultar el servicio.' : r.status === 'ok'
      ? `Ubicada por ${r.source === 'catastro' ? 'referencia catastral (Catastro)' : 'dirección (CartoCiudad)'}.`
      : r.status === 'fuera' ? 'La dirección encontrada queda fuera de Can Bonastre: colócala a mano en el mapa.'
        : 'No se ha encontrado la dirección: colócala a mano arrastrando el punto en el mapa.';
    res.flash(r && r.status === 'ok' ? 'ok' : 'error', msg);
    res.redirect(`/admin/vecinos/${u.id}#mapa`);
  } catch (e) { next(e); }
});

// =====================================================================
// Mapa de la urbanización
// =====================================================================
router.get('/mapa', (req, res) => {
  const rows = all(`SELECT u.id, u.name, u.photo, u.address, u.household_size, u.status AS user_status, u.lat, u.lng, u.geo_status, u.geo_source,
      m.id AS member_id, m.member_number, m.status AS member_status, m.current_period_end
    FROM users u LEFT JOIN members m ON m.user_id = u.id
    WHERE u.address IS NOT NULL AND u.address != ''`);
  const nowIso = now();
  const points = [];
  const unlocated = [];
  for (const r of rows) {
    const cat = r.member_id
      ? (r.member_status === 'activo' && r.current_period_end > nowIso ? 'socio' : (r.member_status === 'baja' ? 'baja' : 'pendiente'))
      : 'vecino';
    if (r.lat && r.lng) {
      points.push({ id: r.id, n: r.name, a: r.address, p: r.household_size, s: r.member_number, c: cat, lat: r.lat, lng: r.lng, m: r.member_id, src: r.geo_source, e: r.member_id ? r.current_period_end : null, v: r.user_status, photo: require('../photos').url(r) });
    } else unlocated.push({ ...r, cat });
  }
  const counts = points.reduce((o, p) => ({ ...o, [p.c]: (o[p.c] || 0) + 1 }), {});
  // Personas en viviendas de socios: cada vivienda cuenta una vez aunque haya varias cuentas en ella
  const hh = households.all("WHERE address IS NOT NULL AND address != ''");
  const socioHomes = new Set(points.filter((p) => p.c === 'socio').map((p) => hh.byUser.get(p.id)).filter(Boolean));
  const people = [...socioHomes].reduce((a, g) => a + g.size, 0);
  res.render('admin/mapa', {
    title: 'Mapa de la urbanización', points, unlocated, counts, people,
    pointsJson: JSON.stringify(points).replace(/</g, '\\u003c'), // se escapa < para no poder cerrar <script>
    canSocios: can(req.user, 'socios'), canVecinos: can(req.user, 'vecinos'), queued: geo.queueLength(),
  });
});

// Vista previa de una vivienda del mapa (se carga al abrirla): datos de contacto, vivienda, socio y participación
router.get('/mapa/ficha/:id', (req, res) => {
  const u = get('SELECT * FROM users WHERE id = ?', int(req.params.id, 0));
  if (!u) return res.status(404).json({ error: 'No encontrado' });
  const canV = can(req.user, 'vecinos'); const canS = can(req.user, 'socios');
  const m = get('SELECT * FROM members WHERE user_id = ?', u.id);
  const hh = households.all("WHERE address IS NOT NULL AND address != ''").byUser.get(u.id);
  const mates = hh ? hh.members.filter((x) => x.id !== u.id).map((x) => {
    const xm = get('SELECT member_number, status, current_period_end FROM members WHERE user_id = ?', x.id);
    return { id: x.id, name: x.name, member: xm ? { number: xm.member_number, current: xm.status === 'activo' && xm.current_period_end > now() } : null };
  }) : [];
  const count = (sql) => { try { return get(sql, u.id).n; } catch { return 0; } };
  let pays = null;
  if (m && canS) {
    const last = get("SELECT amount_cents, kind, provider, created_at, period_end FROM payments WHERE member_id = ? AND status = 'pagado' ORDER BY created_at DESC LIMIT 1", m.id)
      || get('SELECT amount_cents, kind, provider, created_at, period_end, status FROM payments WHERE member_id = ? ORDER BY created_at DESC LIMIT 1', m.id);
    const tot = get("SELECT COUNT(*) AS n, COALESCE(SUM(amount_cents), 0) AS c FROM payments WHERE member_id = ? AND status = 'pagado'", m.id);
    pays = { last, count: tot.n, total_cents: tot.c };
  }
  res.json({
    id: u.id, name: u.name, photo: require('../photos').url(u), address: u.address, status: u.status, household_size: u.household_size, nationality: u.nationality,
    created_at: u.created_at, last_login_at: u.last_login_at, cadastral_ref: u.cadastral_ref, geo_source: u.geo_source, lat: u.lat, lng: u.lng,
    contact: canV ? { email: u.email, phone: u.phone, mail_optout: !!u.mail_optout } : null,
    member: m ? { id: m.id, number: m.member_number, status: m.status, since: m.created_at, period_start: m.current_period_start, period_end: m.current_period_end,
      current: m.status === 'activo' && m.current_period_end > now(), auto_renew: !!m.auto_renew, provider: m.provider, fee_cents: m.fee_cents, cancelled_at: m.cancelled_at } : null,
    payments: pays,
    household: { size: hh ? hh.size : u.household_size, shared: mates.length > 0, mates },
    participation: {
      votes: count('SELECT COUNT(*) AS n FROM ballots WHERE user_id = ?'),
      signatures: count('SELECT COUNT(*) AS n FROM signatures WHERE user_id = ?'),
      suggestions: count('SELECT COUNT(*) AS n FROM suggestions WHERE user_id = ?'),
      reservations: count('SELECT COUNT(*) AS n FROM reservations WHERE user_id = ?'),
    },
    links: { vecino: canV ? `/admin/vecinos/${u.id}` : null, socio: m && canS ? `/admin/socios/${m.id}` : null },
  });
});

router.post('/mapa/geolocalizar', (req, res) => {
  const ids = geo.pendingIds(200);
  ids.forEach((id) => geo.enqueue(id));
  audit(req.user, 'geolocalizar_pendientes', `${ids.length} vecinos`);
  res.flash('ok', ids.length ? `Buscando la ubicación de ${ids.length} vivienda(s). Recarga la página en unos segundos.` : 'No hay viviendas pendientes de ubicar.');
  res.redirect('/admin/mapa');
});

// =====================================================================
// Socios y cuotas
// =====================================================================
const MEMBER_FILTERS = ['pendiente_pago', 'activo', 'impagado', 'baja'];

function membersQuery(estado, q) {
  const where = [];
  const params = [];
  if (MEMBER_FILTERS.includes(estado)) { where.push('m.status = ?'); params.push(estado); }
  if (q) { where.push('(u.name LIKE ? OR u.email LIKE ? OR u.dni LIKE ? OR CAST(m.member_number AS TEXT) = ?)'); params.push(`%${q}%`, `%${q}%`, `%${q}%`, q); }
  return all(`SELECT m.*, u.name, u.email, u.dni, u.address, u.phone, u.household_size,
      (SELECT COALESCE(SUM(amount_cents), 0) FROM payments WHERE member_id = m.id AND status = 'pagado') AS paid_total
    FROM members m JOIN users u ON u.id = m.user_id ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
    ORDER BY m.member_number IS NULL, m.member_number`, ...params);
}

router.get('/socios', (req, res) => {
  const estado = MEMBER_FILTERS.includes(req.query.estado) ? req.query.estado : '';
  const q = str(req.query.q, 100);
  const rows = membersQuery(estado, q);
  const counts = Object.fromEntries(all('SELECT status, COUNT(*) AS n FROM members GROUP BY status').map((r) => [r.status, r.n]));
  const year = new Date().getFullYear();
  const income = get("SELECT COALESCE(SUM(amount_cents), 0) AS c FROM payments WHERE status = 'pagado' AND created_at >= ?", `${year}-01-01`).c;
  const renewSoon = get("SELECT COUNT(*) AS n FROM members WHERE status = 'activo' AND auto_renew = 1 AND current_period_end <= ?",
    new Date(Date.now() + 30 * 86400_000).toISOString()).n;
  res.render('admin/section-socios', {
    title: 'Socios', rows, counts, estado, q, income, year, renewSoon, isAdmin: req.user.role === 'admin',
    provider: payments.current(), fee: membersLib.feeCents(), spaces: all("SELECT * FROM spaces WHERE type = 'socios' ORDER BY title"),
  });
});

router.get('/socios/csv', (req, res) => {
  const rows = membersQuery(MEMBER_FILTERS.includes(req.query.estado) ? req.query.estado : '', str(req.query.q, 100));
  audit(req.user, 'exportar_csv', `socios (${rows.length})`);
  sendCsv(res, `socios-${new Date().toISOString().slice(0, 10)}.csv`,
    ['Nº socio', 'Nombre', 'Email', 'DNI/NIE', 'Dirección', 'Teléfono', 'Personas vivienda', 'Estado', 'Cuota', 'Pagado hasta', 'Renovación automática', 'Pasarela', 'Tarjeta', 'Total pagado', 'Alta', 'Consentimiento cobro'],
    rows.map((m) => [m.member_number, m.name, m.email, m.dni, m.address, m.phone, m.household_size, MEMBER_STATUS[m.status], fmtMoney(m.fee_cents),
      fmtDate(m.current_period_end), m.auto_renew ? 'Sí' : 'No', m.provider, m.card_last4 ? `${(m.card_brand || '').toUpperCase()} ****${m.card_last4}` : '',
      fmtMoney(m.paid_total), fmtDate(m.created_at), fmtDate(m.consent_at)]));
});

router.get('/socios/pagos.csv', (req, res) => {
  const rows = all('SELECT p.*, m.member_number, u.name, u.dni FROM payments p JOIN members m ON m.id = p.member_id JOIN users u ON u.id = m.user_id ORDER BY p.created_at');
  audit(req.user, 'exportar_csv', `pagos de cuotas (${rows.length})`);
  sendCsv(res, `pagos-cuotas-${new Date().toISOString().slice(0, 10)}.csv`,
    ['Fecha', 'Nº socio', 'Nombre', 'DNI/NIE', 'Concepto', 'Importe', 'Estado', 'Pasarela', 'Referencia', 'Periodo desde', 'Periodo hasta', 'Nota'],
    rows.map((p) => [fmtDate(p.created_at), p.member_number, p.name, p.dni, p.kind, fmtMoney(p.amount_cents), p.status, p.provider, p.provider_ref,
      fmtDate(p.period_start), fmtDate(p.period_end), p.note]));
});

// ---------- Alta de socio desde el panel: un vecino ya registrado o una persona nueva ----------
// Solo vecinos que no son socios (ni con solicitud en curso); los antiguos socios dados de baja sí salen.
const memberCandidates = () => all(`SELECT u.id, u.name, u.email, u.dni, u.address, m.status AS m_status FROM users u
  LEFT JOIN members m ON m.user_id = u.id WHERE u.status != 'bloqueado' AND (m.id IS NULL OR m.status = 'baja')
  ORDER BY u.name LIMIT 2000`);
const newMemberView = (res, v, errors, status = 200) => res.status(status).render('admin/member-new', {
  title: 'Nuevo socio/a', v, errors, candidates: memberCandidates(), fee: membersLib.feeCents(), next: membersLib.nextNumber(),
  preselect: v.user_id || null,
});
router.get('/socios/nuevo', (req, res) => newMemberView(res, { mode: 'existente', user_id: int(req.query.vecino, 0) || null, pay: '1', amount: (membersLib.feeCents() / 100).toFixed(2).replace('.', ','), method: 'Transferencia' }));
router.post('/socios/nuevo', (req, res) => {
  const b = req.body;
  const v = { ...b, mode: b.mode === 'nuevo' ? 'nuevo' : 'existente', user_id: int(b.user_id, 0) || null };
  const errors = [];
  let user = null;
  if (v.mode === 'existente') {
    user = v.user_id ? get('SELECT * FROM users WHERE id = ?', v.user_id) : null;
    if (!user) errors.push('Elige el vecino o vecina que se hace socio/a.');
    else if (membersLib.isCurrent(membersLib.getMember(user.id))) errors.push(`${user.name} ya es socio/a al corriente.`);
  }
  let nu = null;
  if (v.mode === 'nuevo') {
    nu = readUserForm(b, false);
    nu.role = 'vecino'; nu.role_id = null; nu.status = 'activo';
    nu.nationality = require('../petitions').NATIONALITIES.includes(b.nationality) ? b.nationality : null;
    errors.push(...validateUser(nu));
    if (!nu.address || nu.address.length < 5) errors.push('Indica la dirección en Can Bonastre.');
  }
  const wantNumber = String(b.member_number || '').trim();
  if (wantNumber && !/^\d{1,6}$/.test(wantNumber)) errors.push('El número de socio debe ser un número.');
  const pay = !!b.pay;
  const cents = Math.round(parseFloat(String(b.amount || '').replace(',', '.')) * 100);
  if (pay && (!Number.isFinite(cents) || cents <= 0 || cents > 100000)) errors.push('Indica el importe de la cuota pagada.');
  if (errors.length) return newMemberView(res, v, errors, 422);

  let temp = null;
  if (nu) {
    temp = randomPassword();
    const r = run(`INSERT INTO users (email, name, password_hash, phone, address, dni, cadastral_ref, household_size, role, status, notes, nationality, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'vecino', 'activo', ?, ?, ?)`, nu.email, nu.name, hashPassword(temp), nu.phone || null, nu.address, nu.dni || null,
    nu.cadastral_ref || null, nu.household_size, nu.notes || null, nu.nationality, now());
    user = get('SELECT * FROM users WHERE id = ?', Number(r.lastInsertRowid));
    audit(req.user, 'crear_vecino', `${nu.email} [socio desde el panel]`);
    try { require('../geo').enqueue(user.id); } catch { /* sin geolocalización */ }
  }
  const m = membersLib.createByBoard(user.id, { createdBy: req.user.id, note: str(b.method, 40) });
  run("UPDATE users SET status = 'activo' WHERE id = ? AND status = 'pendiente'", user.id);
  let msg = `${user.name} dado/a de alta como socio/a`;
  if (pay) {
    const r = membersLib.applyPayment(m.id, { amountCents: cents, provider: 'manual', kind: 'manual', createdBy: req.user.id, note: [str(b.method, 40), 'Alta desde el panel'].filter(Boolean).join(' · ') });
    msg += `, con la cuota pagada hasta el ${fmtDate(r.end)}`;
  }
  if (wantNumber) {
    const r = membersLib.setNumber(m.id, wantNumber);
    msg += `. Número de socio/a: ${r.number}` + (r.bumped ? ` (${r.bumped.name} pasa del nº ${r.bumped.from} al nº ${r.bumped.to})` : '');
  } else {
    const mm = membersLib.getMemberById(m.id);
    if (mm.member_number) msg += `. Número de socio/a: ${mm.member_number}`;
  }
  audit(req.user, 'socio_alta_panel', `${user.email}${pay ? ' (pagado)' : ''}`);
  if (temp) return res.render('admin/temp-password', { title: 'Socio/a creado/a', u: user, temp, memberId: m.id, note: msg + '.' });
  res.flash('ok', msg + '.');
  res.redirect('/admin/socios/' + m.id);
});

// Cambiar el número de socio (si lo tiene otro, ese otro pasa al número libre más bajo)
router.post('/socios/:id/numero', (req, res) => {
  const m = membersLib.getMemberById(int(req.params.id));
  if (!m) return notFound(res);
  try {
    const r = membersLib.setNumber(m.id, req.body.member_number);
    audit(req.user, 'socio_numero', `socio #${m.id}: ${m.member_number || '—'} → ${r.number}${r.bumped ? ` (y ${r.bumped.name}: ${r.bumped.from} → ${r.bumped.to})` : ''}`);
    res.flash('ok', `Número de socio/a cambiado a ${r.number}.` + (r.bumped ? ` ${r.bumped.name} tenía ese número y ahora tiene el nº ${r.bumped.to}.` : ''));
  } catch (e) { res.flash('error', e.message); }
  res.redirect('/admin/socios/' + m.id);
});

router.get('/socios/:id', (req, res) => {
  const m = get('SELECT m.*, u.name, u.email, u.dni, u.address, u.phone, u.household_size, u.photo, u.id AS uid FROM members m JOIN users u ON u.id = m.user_id WHERE m.id = ?', int(req.params.id));
  if (!m) return notFound(res);
  const history = all('SELECT * FROM payments WHERE member_id = ? ORDER BY created_at DESC', m.id);
  res.render('admin/member', { title: `Socio/a ${m.member_number || ''} · ${m.name}`, m, history, isCurrent: membersLib.isCurrent(m), fee: membersLib.feeCents(), isAdmin: req.user.role === 'admin' });
});

// Eliminar la ficha de socio/a (la cuenta de vecino/a se conserva). Borra también su historial de pagos;
// lo apuntado en Contabilidad no se toca.
router.post('/socios/:id/eliminar', requireAdmin, (req, res) => {
  const m = get('SELECT m.*, u.name FROM members m JOIN users u ON u.id = m.user_id WHERE m.id = ?', int(req.params.id));
  if (!m) return notFound(res);
  if (m.auto_renew) { try { payments.get(m.provider).cancel(m); } catch (e) { console.error(e); } }
  const n = get('SELECT COUNT(*) AS n FROM payments WHERE member_id = ?', m.id).n;
  const pid = tx(() => {
    const id = papelera.guardar('socio', `Ficha de socio/a ${m.member_number || ''} de ${m.name} (${n} pago(s))`, 'members', m.id, req.user);
    run('DELETE FROM members WHERE id = ?', m.id);
    return id;
  });
  audit(req.user, 'borrar_socio', `socio ${m.member_number || '—'} · ${m.name} · ${n} pago(s)`);
  const back = /^\/admin\/socios(\?[\w=&%.+-]*)?$/.test(String(req.body.back || '')) ? req.body.back : '/admin/socios';
  res.flash('ok', `Ficha de socio/a de ${m.name} eliminada. Su cuenta de vecino/a sigue activa.`, { undo: pid, back });
  res.redirect(back);
});

// Registrar un pago recibido en mano o por transferencia
router.post('/socios/:id/pagos/:pid/eliminar', requireAdmin, (req, res) => {
  const m = get('SELECT m.*, u.name FROM members m JOIN users u ON u.id = m.user_id WHERE m.id = ?', int(req.params.id));
  if (!m) return notFound(res);
  const p = get('SELECT * FROM payments WHERE id = ? AND member_id = ?', int(req.params.pid), m.id);
  if (!p) return res.redirect(`/admin/socios/${m.id}`);
  if (p.status === 'pagado' && !require('../reembolsos').isManual(p)) { res.flash('error', 'Los pagos con tarjeta no se eliminan: usa «Reembolsar».'); return res.redirect(`/admin/socios/${m.id}`); }
  const closed = p.status === 'pagado' && require('../accounting').closedOn(p.created_at);
  if (closed) { res.flash('error', `No se puede eliminar: el pago es del periodo de Contabilidad «${closed.label}», que está cerrado.`); return res.redirect(`/admin/socios/${m.id}`); }
  const desc = `Pago de ${fmtMoney(p.amount_cents)} del ${fmtDate(p.created_at)} · socio/a ${m.member_number || ''} ${m.name}`;
  const pid = tx(() => {
    const id = papelera.guardar('pago', desc, 'payments', p.id, req.user);
    run('DELETE FROM payments WHERE id = ?', p.id);
    membersLib.recomputePeriod(m.id);
    return id;
  });
  audit(req.user, 'borrar_pago_socio', desc);
  res.flash('ok', `Pago eliminado. ${MEMBER_ESTADO(membersLib.getMemberById(m.id))}`, { undo: pid, back: `/admin/socios/${m.id}` });
  res.redirect(`/admin/socios/${m.id}`);
});
router.post('/socios/:id/pagos/:pid/reembolsar', requireAdmin, async (req, res) => {
  const m = get('SELECT m.*, u.name FROM members m JOIN users u ON u.id = m.user_id WHERE m.id = ?', int(req.params.id));
  if (!m) return notFound(res);
  const p = get('SELECT * FROM payments WHERE id = ? AND member_id = ?', int(req.params.pid), m.id);
  if (!p) return res.redirect(`/admin/socios/${m.id}`);
  try {
    await require('../reembolsos').refund('socio', p.id, req.user);
    audit(req.user, 'reembolso_cuota', `${fmtMoney(p.amount_cents)} · socio/a ${m.member_number || ''} ${m.name} · ${p.provider_ref || ''}`);
    res.flash('ok', `Reembolsados ${fmtMoney(p.amount_cents)} en la tarjeta. Queda en el historial como «reembolsado». ${MEMBER_ESTADO(membersLib.getMemberById(m.id))}`);
  } catch (e) { res.flash('error', e.message); }
  res.redirect(`/admin/socios/${m.id}`);
});
const MEMBER_ESTADO = (x) => x.exempt ? '' : x.status === 'activo' ? `Sigue al corriente hasta el ${fmtDate(x.current_period_end)}.`
  : x.status === 'pendiente_pago' ? 'Ya no le queda ningún pago: queda pendiente de pago.' : x.status === 'impagado' ? 'Su cuota queda vencida.' : '';

router.post('/socios/:id/pago', (req, res) => {
  const m = membersLib.getMemberById(int(req.params.id));
  if (!m) return notFound(res);
  const euros = parseFloat(String(req.body.amount || '').replace(',', '.'));
  const cents = Math.round(euros * 100);
  if (!Number.isFinite(cents) || cents <= 0 || cents > 100000) { res.flash('error', 'Importe no válido.'); return res.redirect(`/admin/socios/${m.id}`); }
  const r = membersLib.applyPayment(m.id, {
    amountCents: cents, provider: 'manual', kind: 'manual', createdBy: req.user.id,
    note: [str(req.body.method, 40), str(req.body.note, 300)].filter(Boolean).join(' · '),
  });
  audit(req.user, 'socio_pago_manual', `socio ${r.number}: ${fmtMoney(cents)}`);
  res.flash('ok', `Pago registrado. Socio/a nº ${r.number} al corriente hasta el ${fmtDate(r.end)}.`);
  res.redirect(`/admin/socios/${m.id}`);
});

router.post('/socios/:id/estado', (req, res) => {
  const m = membersLib.getMemberById(int(req.params.id));
  if (!m) return notFound(res);
  const accion = str(req.body.accion, 30);
  const provider = payments.get(m.provider);
  if (accion === 'cancelar_renovacion') {
    provider.cancel(m);
    membersLib.setAutoRenew(m.id, false);
  } else if (accion === 'reactivar_renovacion' && provider.resume) {
    provider.resume(m);
    membersLib.setAutoRenew(m.id, true);
  } else if (accion === 'baja') {
    if (m.auto_renew) provider.cancel(m);
    membersLib.setAutoRenew(m.id, false);
    if (m.exempt) membersLib.setExempt(m.id, false);
    membersLib.setStatus(m.id, 'baja');
  } else if (accion === 'exento') {
    if (m.auto_renew) { try { provider.cancel(m); } catch (e) { console.error(e); } }
    membersLib.setExempt(m.id, true);
    audit(req.user, 'socio_exento', `socio ${m.member_number || '—'}`);
    res.flash('ok', 'Marcado/a como «No paga cuota»: cuenta como socio/a al corriente sin fecha de fin.');
    return res.redirect(`/admin/socios/${m.id}`);
  } else if (accion === 'quitar_exento') {
    membersLib.setExempt(m.id, false);
    audit(req.user, 'socio_quitar_exento', `socio ${m.member_number || '—'}`);
    res.flash('ok', 'Vuelve a pagar cuota. Su estado se calcula con sus pagos.');
    return res.redirect(`/admin/socios/${m.id}`);
  } else if (accion === 'impagado') {
    if (m.exempt) membersLib.setExempt(m.id, false);
    membersLib.setStatus(m.id, 'impagado');
  } else {
    return res.redirect(`/admin/socios/${m.id}`);
  }
  audit(req.user, 'socio_' + accion, `socio ${m.member_number}`);
  res.flash('ok', 'Socio/a actualizado/a.');
  res.redirect(`/admin/socios/${m.id}`);
});

// =====================================================================
// Ajustes, roles y registro de actividad
// =====================================================================
// Pasarelas de pago (Stripe, Redsys/TPV del banco…) con credenciales cifradas
router.use('/ajustes/pasarelas', require('./admin-pagos').router);

// Ajustes: un apartado por página, con su submenú en el lateral
const setSettingAll = setSetting;
const AJUSTES = ['portal', 'legales', 'cuota', 'pasarelas', 'marca', 'correo', 'servidor'];
const AJ_FIELDS = {
  portal: ['site_name', 'site_tagline', 'main_site_url', 'contact_email', 'auto_approve', 'local_town', 'local_postcode', 'notify_email'],
  legales: ['legal_name', 'legal_nif', 'legal_address', 'legal_registry', 'statutes_url', 'privacy_text'],
  cuota: ['fee_cents', 'membership_grace_days', 'vote_electorate_default', 'payment_provider', 'payment_manual_instructions'],
};
router.use('/ajustes', (req, res, next) => { const seg = req.path.split('/')[1]; res.locals.navSub = AJUSTES.includes(seg) ? seg : 'portal'; next(); });
router.get('/ajustes', (req, res) => res.redirect('/admin/ajustes/portal'));
router.get('/ajustes/:apartado', (req, res, next) => {
  if (!AJUSTES.includes(req.params.apartado)) return next();
  const gateways = all('SELECT * FROM gateways ORDER BY id').map((g) => ({
    ...g, provider: payments.fromRow(g),
    members: get("SELECT COUNT(*) AS n FROM members WHERE provider = ? AND status IN ('activo','pendiente_pago')", 'gw:' + g.id).n,
  }));
  res.render('admin/settings', { apartado: req.params.apartado, brandPresets: require('../brand').PRESETS, title: 'Ajustes', s: allSettings(), cfg: config, providers: payments.list(), gateways, KINDS: payments.KINDS });
});

const httpUrl = (v) => { const u = str(v, 300); return /^https?:\/\/[^\s"'<>]+$/i.test(u) ? u : ''; };

// Colores y marca
router.post('/ajustes/marca', (req, res) => {
  const r = require('../brand').save(req.body);
  if (!r.saved) { res.flash('error', 'No se ha guardado: ' + r.warnings.join(' ') + ' Marca «Guardar igualmente» si quieres esos colores.'); return res.redirect('/admin/ajustes/marca'); }
  audit(req.user, 'ajustes_marca', `${req.body.preset || 'custom'} ${require('../brand').current().primary}`);
  res.flash('ok', 'Colores y marca guardados.' + (r.warnings.length ? ' Aviso: ' + r.warnings.join(' ') : ''));
  res.redirect('/admin/ajustes/marca');
});

// Correo: configuración SMTP y correo de prueba
router.post('/ajustes/correo', async (req, res) => {
  const mailer = require('../mailer');
  try {
    mailer.saveConfig(req.body);
    const u = str(req.body.public_base_url, 200).replace(/\/$/, '');
    setSetting('public_base_url', /^https?:\/\/[^\s"'<>]+$/.test(u) ? u : '');
    audit(req.user, 'ajustes_correo', str(req.body.smtp_host, 100));
    if (req.body.prueba) {
      await mailer.send({ to: req.user.email, toName: req.user.name, subject: 'Prueba de correo del portal de Can Bonastre',
        html: mailer.layout(`<p>Hola, ${String(req.user.name).split(' ')[0]}:</p><p>Si lees esto, el correo del portal está bien configurado. ✅</p>`) });
      res.flash('ok', `Correo guardado y prueba enviada a ${req.user.email}.`);
    } else res.flash('ok', 'Correo guardado.');
  } catch (e) { res.flash('error', 'Correo: ' + e.message); }
  res.redirect('/admin/ajustes/correo');
});

router.post('/ajustes', (req, res) => {
  const b = req.body;
  // Solo se guardan los campos del apartado que se ha enviado (los demás no venían en el formulario)
  const ap = AJ_FIELDS[b.apartado] ? b.apartado : null;
  const setSetting = (k, v) => { if (!ap || AJ_FIELDS[ap].includes(k)) setSettingAll(k, v); };
  setSetting('site_name', str(b.site_name, 100) || 'AAVV Can Bonastre');
  setSetting('site_tagline', str(b.site_tagline, 200));
  setSetting('main_site_url', httpUrl(b.main_site_url));
  setSetting('statutes_url', httpUrl(b.statutes_url));
  setSetting('contact_email', isEmail(str(b.contact_email, 200)) ? str(b.contact_email, 200) : '');
  setSetting('auto_approve', b.auto_approve ? '1' : '0');
  setSetting('local_town', str(b.local_town, 60) || 'Piera');
  setSetting('local_postcode', /^\d{5}$/.test(str(b.local_postcode, 5)) ? str(b.local_postcode, 5) : '08784');
  setSetting('notify_email', isEmail(str(b.notify_email, 200)) ? str(b.notify_email, 200) : '');
  setSetting('legal_name', str(b.legal_name, 150) || 'Associació de Veïns Can Bonastre');
  setSetting('legal_nif', str(b.legal_nif, 20).toUpperCase());
  setSetting('legal_address', str(b.legal_address, 300));
  setSetting('legal_registry', str(b.legal_registry, 300));
  setSetting('privacy_text', str(b.privacy_text, 5000));
  // Cuota de socio
  const euros = parseFloat(String(b.fee || '').replace(',', '.'));
  if (Number.isFinite(euros) && euros >= 0 && euros <= 1000) setSetting('fee_cents', String(Math.round(euros * 100)));
  const prov = payments.list().find((p) => p.id === b.payment_provider && p.available);
  if (prov) setSetting('payment_provider', prov.id);
  setSetting('payment_manual_instructions', str(b.payment_manual_instructions, 2000));
  setSetting('membership_grace_days', String(Math.min(90, Math.max(0, int(b.membership_grace_days, 15)))));
  setSetting('vote_electorate_default', b.vote_electorate_default === 'vecinos' ? 'vecinos' : 'socios');
  audit(req.user, 'ajustes', ap);
  res.flash('ok', 'Ajustes guardados.' + (b.payment_provider && !prov ? ' La pasarela elegida aún no está conectada; se mantiene la anterior.' : ''));
  res.redirect('/admin/ajustes/' + (ap || 'portal'));
});

// ---------- Roles y accesos (solo administradores) ----------
router.get('/roles', requireAdmin, (req, res) => {
  const roles = allRoles();
  const staff = all(`SELECT u.id, u.name, u.email, u.role, u.role_id, u.status, r.name AS role_name FROM users u LEFT JOIN roles r ON r.id = u.role_id
    WHERE u.role IN ('admin', 'gestor') ORDER BY u.role = 'admin' DESC, u.name`);
  const counts = Object.fromEntries(all("SELECT role_id, COUNT(*) AS n FROM users WHERE role = 'gestor' GROUP BY role_id").map((r) => [r.role_id, r.n]));
  res.render('admin/roles', { title: 'Roles y accesos', roles, staff, counts, PERMS });
});

function readPerms(body) {
  return [].concat(body.perms || []).map((p) => str(p, 20)).filter((p) => p in PERMS);
}

router.post('/roles', requireAdmin, (req, res) => {
  const name = str(req.body.name, 60);
  if (name.length < 2) { res.flash('error', 'Pon un nombre al rol.'); return res.redirect('/admin/roles'); }
  if (get('SELECT id FROM roles WHERE name = ?', name)) { res.flash('error', 'Ya existe un rol con ese nombre.'); return res.redirect('/admin/roles'); }
  run('INSERT INTO roles (name, description, perms, created_at) VALUES (?, ?, ?, ?)', name, str(req.body.description, 200), JSON.stringify(readPerms(req.body)), now());
  audit(req.user, 'crear_rol', name);
  res.flash('ok', `Rol «${name}» creado.`);
  res.redirect('/admin/roles');
});

router.post('/roles/asignar', requireAdmin, (req, res) => {
  const email = str(req.body.email, 200).toLowerCase();
  const u = get('SELECT * FROM users WHERE email = ?', email);
  if (!u) { res.flash('error', 'No hay ninguna cuenta con ese email. El vecino debe registrarse primero (o dalo de alta en Vecinos).'); return res.redirect('/admin/roles'); }
  const a = parseAccess(req.body.access);
  if (u.role === 'admin' && a.role !== 'admin') {
    if (u.id === req.user.id) { res.flash('error', 'No puedes quitarte a ti mismo el rol de administrador.'); return res.redirect('/admin/roles'); }
    if (adminCount() <= 1) { res.flash('error', 'Debe quedar al menos un administrador activo.'); return res.redirect('/admin/roles'); }
  }
  run("UPDATE users SET role = ?, role_id = ?, status = CASE WHEN ? != 'vecino' AND status = 'pendiente' THEN 'activo' ELSE status END WHERE id = ?", a.role, a.role_id, a.role, u.id);
  run('DELETE FROM sessions WHERE user_id = ?', u.id);
  audit(req.user, 'asignar_acceso', `${u.email} → ${a.role}${a.role_id ? '#' + a.role_id : ''}`);
  res.flash('ok', `Acceso de ${u.name} actualizado.`);
  res.redirect('/admin/roles');
});

router.post('/roles/:id', requireAdmin, (req, res) => {
  const r = get('SELECT * FROM roles WHERE id = ?', int(req.params.id));
  if (!r) return notFound(res);
  if (req.body.accion === 'eliminar') {
    run("DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE role_id = ?)", r.id);
    run("UPDATE users SET role = 'vecino', role_id = NULL WHERE role_id = ?", r.id);
    run('DELETE FROM roles WHERE id = ?', r.id);
    audit(req.user, 'borrar_rol', r.name);
    res.flash('ok', `Rol «${r.name}» eliminado. Sus miembros pasan a ser vecinos sin acceso al panel.`);
    return res.redirect('/admin/roles');
  }
  const name = str(req.body.name, 60) || r.name;
  if (get('SELECT id FROM roles WHERE name = ? AND id != ?', name, r.id)) { res.flash('error', 'Ya existe otro rol con ese nombre.'); return res.redirect('/admin/roles'); }
  run('UPDATE roles SET name = ?, description = ?, perms = ? WHERE id = ?', name, str(req.body.description, 200), JSON.stringify(readPerms(req.body)), r.id);
  audit(req.user, 'editar_rol', `${name}: ${readPerms(req.body).join(', ')}`);
  res.flash('ok', `Rol «${name}» guardado.`);
  res.redirect('/admin/roles');
});

router.get('/actividad', (req, res) => {
  const rows = all('SELECT * FROM audit ORDER BY id DESC LIMIT 300');
  res.render('admin/audit', { title: 'Registro de actividad', rows });
});

module.exports = router;
