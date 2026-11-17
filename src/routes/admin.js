'use strict';
const express = require('express');
const config = require('../config');
const { get, all, run, tx, now, allSettings, setSetting, audit } = require('../db');
const { requireStaff, requireAdmin, hashPassword } = require('../auth');
const {
  TYPES, SUGGESTION_STATUS, str, int, isEmail, normalizeDni, isValidDni, validateSlug,
  parseConfig, itemState, fromLocalInput, sendCsv, fmtDate, randomPassword,
} = require('../util');

const router = express.Router();
router.use(requireStaff);
router.use((req, res, next) => { res.locals.adminSection = req.path.split('/')[1] || 'inicio'; next(); });

const notFound = (res) => res.status(404).render('error', { title: 'No encontrado', message: 'El elemento no existe.' });
const COLOR_RE = /^#[0-9a-f]{6}$/i;

// =====================================================================
// Escritorio
// =====================================================================
router.get('/', (req, res) => {
  const stats = {
    vecinos: get("SELECT COUNT(*) AS n FROM users WHERE status = 'activo'").n,
    pendientes: get("SELECT COUNT(*) AS n FROM users WHERE status = 'pendiente'").n,
    espacios: get("SELECT COUNT(*) AS n FROM spaces WHERE status = 'activo'").n,
    firmas: get('SELECT COUNT(*) AS n FROM signatures').n,
    votos: get('SELECT COUNT(*) AS n FROM ballots').n,
    sugerencias: get("SELECT COUNT(*) AS n FROM suggestions WHERE status = 'nueva'").n,
  };
  const pending = all("SELECT * FROM users WHERE status = 'pendiente' ORDER BY created_at DESC LIMIT 10");
  const spaces = all(`SELECT s.*, (SELECT COUNT(*) FROM items WHERE space_id = s.id) AS n_items
    FROM spaces s WHERE s.status != 'archivado' ORDER BY s.updated_at DESC LIMIT 8`);
  const latestSuggestions = all(`SELECT sg.*, i.title AS item_title, s.title AS space_title FROM suggestions sg
    JOIN items i ON i.id = sg.item_id JOIN spaces s ON s.id = i.space_id
    WHERE sg.status = 'nueva' ORDER BY sg.created_at DESC LIMIT 6`);
  res.render('admin/dashboard', { title: 'Panel', stats, pending, spaces, latestSuggestions });
});

// =====================================================================
// Espacios (subdominios)
// =====================================================================
router.get('/espacios', (req, res) => {
  const spaces = all(`SELECT s.*,
      (SELECT COUNT(*) FROM items WHERE space_id = s.id) AS n_items,
      (SELECT COUNT(*) FROM signatures sg JOIN items i ON i.id = sg.item_id WHERE i.space_id = s.id) AS n_signatures,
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
  };
}

router.get('/espacios/nuevo', (req, res) => {
  res.render('admin/space-form', {
    title: 'Nuevo espacio', s: { color: '#1f6f5c', status: 'borrador', access: 'publico', type: str(req.query.tipo, 20) || 'peticion' }, isNew: true,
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
      (SELECT COUNT(*) FROM signatures WHERE item_id = i.id) AS n_signatures,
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

  run(`UPDATE spaces SET slug = ?, title = ?, description = ?, color = ?, status = ?, access = ?, updated_at = ? WHERE id = ?`,
    s.slug, s.title, s.description, s.color, s.status, s.access, now(), old.id);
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
  };
  let cfg = {};
  if (type === 'peticion') {
    cfg = {
      goal: Math.max(0, int(body.goal, 0)),
      require_login: !!body.require_login,
      require_dni: !!body.require_dni,
      require_address: !!body.require_address,
      show_signers: !!body.show_signers,
    };
  } else if (type === 'votacion') {
    cfg = {
      max_choices: Math.max(1, int(body.max_choices, 1)),
      results: ['siempre', 'al_cerrar', 'nunca'].includes(body.results) ? body.results : 'al_cerrar',
    };
  } else {
    cfg = { allow_anonymous: !!body.allow_anonymous };
  }
  const options = str(body.options, 5000).split(/\r?\n/).map((o) => o.trim()).filter(Boolean).slice(0, 50);
  return { it, cfg, options };
}

router.get('/espacios/:id/items/nuevo', (req, res) => {
  const s = get('SELECT * FROM spaces WHERE id = ?', int(req.params.id));
  if (!s) return notFound(res);
  const item = { status: 'borrador', cfg: { ...TYPES[s.type].defaults }, type: s.type, space_id: s.id };
  res.render('admin/item-form', { title: `Nuevo: ${TYPES[s.type].item}`, s, item, options: [], locked: false, isNew: true });
});

router.post('/espacios/:id/items', (req, res) => {
  const s = get('SELECT * FROM spaces WHERE id = ?', int(req.params.id));
  if (!s) return notFound(res);
  const { it, cfg, options } = readItemForm(req.body, s.type);
  const errors = [];
  if (it.title.length < 3) errors.push('El título es obligatorio.');
  if (s.type === 'votacion' && options.length < 2) errors.push('Una votación necesita al menos dos opciones (una por línea).');
  if (it.opens_at && it.closes_at && it.opens_at >= it.closes_at) errors.push('La fecha de cierre debe ser posterior a la de apertura.');
  if (errors.length) {
    return res.status(400).render('admin/item-form', {
      title: `Nuevo: ${TYPES[s.type].item}`, s, item: { ...it, cfg, type: s.type }, options: options.map((label) => ({ label })), locked: false, isNew: true, errors,
    });
  }
  const id = tx(() => {
    const r = run(`INSERT INTO items (space_id, title, summary, body, status, opens_at, closes_at, config, sort, created_at, updated_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    s.id, it.title, it.summary, it.body, it.status, it.opens_at, it.closes_at, JSON.stringify(cfg), it.sort, now(), now());
    const itemId = Number(r.lastInsertRowid);
    options.forEach((label, i) => run('INSERT INTO options (item_id, label, sort) VALUES (?, ?, ?)', itemId, label, i));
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
  res.render('admin/item-form', { title: item.title, s, item, options, locked, isNew: false });
});

router.post('/items/:id', (req, res) => {
  const item = loadItem(int(req.params.id));
  if (!item) return notFound(res);
  const s = get('SELECT * FROM spaces WHERE id = ?', item.space_id);
  const { it, cfg, options } = readItemForm(req.body, item.type);
  const locked = item.type === 'votacion' && get('SELECT COUNT(*) AS n FROM ballots WHERE item_id = ?', item.id).n > 0;
  const errors = [];
  if (it.title.length < 3) errors.push('El título es obligatorio.');
  if (item.type === 'votacion' && !locked && options.length < 2) errors.push('Una votación necesita al menos dos opciones.');
  if (it.opens_at && it.closes_at && it.opens_at >= it.closes_at) errors.push('La fecha de cierre debe ser posterior a la de apertura.');
  if (errors.length) {
    return res.status(400).render('admin/item-form', {
      title: item.title, s, item: { ...item, ...it, cfg }, options: options.map((label) => ({ label })), locked, isNew: false, errors,
    });
  }
  tx(() => {
    run(`UPDATE items SET title = ?, summary = ?, body = ?, status = ?, opens_at = ?, closes_at = ?, config = ?, sort = ?, updated_at = ? WHERE id = ?`,
      it.title, it.summary, it.body, it.status, it.opens_at, it.closes_at, JSON.stringify(cfg), it.sort, now(), item.id);
    // Las opciones solo se pueden cambiar mientras nadie haya votado
    if (item.type === 'votacion' && !locked) {
      run('DELETE FROM options WHERE item_id = ?', item.id);
      options.forEach((label, i) => run('INSERT INTO options (item_id, label, sort) VALUES (?, ?, ?)', item.id, label, i));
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
  } else if (item.type === 'votacion') {
    data.options = all('SELECT * FROM options WHERE item_id = ? ORDER BY votes DESC, sort', item.id);
    data.rows = all('SELECT * FROM ballots WHERE item_id = ? ORDER BY created_at DESC', item.id);
    data.census = get("SELECT COUNT(*) AS n FROM users WHERE status = 'activo'").n;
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
    return sendCsv(res, fname, ['Fecha', 'Nombre', 'Email', 'DNI/NIE', 'Dirección', 'Comentario', 'Nombre público', 'Cuenta vecino'],
      rows.map((r) => [fmtDate(r.created_at), r.name, r.email, r.dni, r.address, r.comment, r.public_name ? 'Sí' : 'No', r.user_id ? 'Sí' : 'No']));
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
  const q = { q: str(req.query.q, 100), estado: str(req.query.estado, 20), rol: str(req.query.rol, 20) };
  const f = userFilter(q);
  const users = all(`SELECT * FROM users ${f.sql} ORDER BY status = 'pendiente' DESC, name LIMIT 500`, ...f.params);
  const counts = Object.fromEntries(all('SELECT status, COUNT(*) AS n FROM users GROUP BY status').map((r) => [r.status, r.n]));
  res.render('admin/users', { title: 'Vecinos', users, q, counts });
});

router.get('/vecinos/csv', (req, res) => {
  const q = { q: str(req.query.q, 100), estado: str(req.query.estado, 20), rol: str(req.query.rol, 20) };
  const f = userFilter(q);
  const users = all(`SELECT * FROM users ${f.sql} ORDER BY name`, ...f.params);
  audit(req.user, 'exportar_vecinos', `${users.length} registros`);
  sendCsv(res, `vecinos-${new Date().toISOString().slice(0, 10)}.csv`,
    ['Nombre', 'Email', 'Teléfono', 'Dirección', 'DNI/NIE', 'Rol', 'Estado', 'Alta', 'Último acceso', 'Notas'],
    users.map((u) => [u.name, u.email, u.phone, u.address, u.dni, u.role, u.status, fmtDate(u.created_at), fmtDate(u.last_login_at), u.notes]));
});

router.get('/vecinos/nuevo', (req, res) => {
  res.render('admin/user-form', { title: 'Nuevo vecino', u: { role: 'vecino', status: 'activo' }, isNew: true });
});

function readUserForm(body, canSetRole) {
  return {
    name: str(body.name, 120),
    email: str(body.email, 200).toLowerCase(),
    phone: str(body.phone, 30),
    address: str(body.address, 200),
    dni: normalizeDni(body.dni),
    notes: str(body.notes, 2000),
    status: ['pendiente', 'activo', 'bloqueado'].includes(body.status) ? body.status : 'activo',
    role: canSetRole && ['admin', 'gestor', 'vecino'].includes(body.role) ? body.role : undefined,
  };
}

function validateUser(u, excludeId) {
  const errors = [];
  if (u.name.length < 3) errors.push('El nombre es obligatorio.');
  if (!isEmail(u.email)) errors.push('El email no es válido.');
  else if (get('SELECT id FROM users WHERE email = ? AND id != ?', u.email, excludeId || 0)) errors.push('Ya hay otro vecino con ese email.');
  if (u.dni && !isValidDni(u.dni)) errors.push('El DNI/NIE no es válido.');
  return errors;
}

router.post('/vecinos', (req, res) => {
  const isAdmin = req.user.role === 'admin';
  const u = readUserForm(req.body, isAdmin);
  u.role = u.role || 'vecino';
  const errors = validateUser(u);
  if (errors.length) return res.status(400).render('admin/user-form', { title: 'Nuevo vecino', u, isNew: true, errors });
  const temp = randomPassword();
  const r = run(`INSERT INTO users (email, name, password_hash, phone, address, dni, role, status, notes, created_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  u.email, u.name, hashPassword(temp), u.phone || null, u.address || null, u.dni || null, u.role, u.status, u.notes || null, now());
  audit(req.user, 'crear_vecino', u.email);
  res.render('admin/temp-password', { title: 'Vecino creado', u: { ...u, id: Number(r.lastInsertRowid) }, temp });
});

router.get('/vecinos/:id', (req, res) => {
  const u = get('SELECT * FROM users WHERE id = ?', int(req.params.id));
  if (!u) return notFound(res);
  const activity = {
    signatures: all('SELECT sg.created_at, i.title, i.id FROM signatures sg JOIN items i ON i.id = sg.item_id WHERE sg.user_id = ? ORDER BY sg.created_at DESC', u.id),
    ballots: all('SELECT b.created_at, i.title, i.id FROM ballots b JOIN items i ON i.id = b.item_id WHERE b.user_id = ? ORDER BY b.created_at DESC', u.id),
    suggestions: all('SELECT sg.created_at, sg.subject, sg.status, i.id FROM suggestions sg JOIN items i ON i.id = sg.item_id WHERE sg.user_id = ? ORDER BY sg.created_at DESC', u.id),
  };
  res.render('admin/user-form', { title: u.name, u, isNew: false, activity });
});

router.post('/vecinos/:id', (req, res) => {
  const old = get('SELECT * FROM users WHERE id = ?', int(req.params.id));
  if (!old) return notFound(res);
  const isAdmin = req.user.role === 'admin';
  // Un gestor no puede tocar cuentas de la junta
  if (!isAdmin && old.role !== 'vecino') { res.flash('error', 'Solo un administrador puede editar cuentas de la junta.'); return res.redirect(`/admin/vecinos/${old.id}`); }
  const u = readUserForm(req.body, isAdmin);
  u.role = u.role || old.role;
  if (old.id === req.user.id && (u.role !== 'admin' || u.status !== 'activo') && old.role === 'admin') {
    res.flash('error', 'No puedes quitarte a ti mismo el rol de administrador ni bloquearte.');
    return res.redirect(`/admin/vecinos/${old.id}`);
  }
  const errors = validateUser(u, old.id);
  if (errors.length) return res.status(400).render('admin/user-form', { title: old.name, u: { ...old, ...u }, isNew: false, errors, activity: null });
  run('UPDATE users SET name = ?, email = ?, phone = ?, address = ?, dni = ?, notes = ?, status = ?, role = ? WHERE id = ?',
    u.name, u.email, u.phone || null, u.address || null, u.dni || null, u.notes || null, u.status, u.role, old.id);
  if (u.status === 'bloqueado') run('DELETE FROM sessions WHERE user_id = ?', old.id);
  audit(req.user, 'editar_vecino', `${u.email}${old.status !== u.status ? ` (${old.status} → ${u.status})` : ''}${old.role !== u.role ? ` [${old.role} → ${u.role}]` : ''}`);
  res.flash('ok', 'Vecino guardado.');
  res.redirect(`/admin/vecinos/${old.id}`);
});

router.post('/vecinos/:id/aprobar', (req, res) => {
  const u = get('SELECT * FROM users WHERE id = ?', int(req.params.id));
  if (!u) return notFound(res);
  run("UPDATE users SET status = 'activo' WHERE id = ? AND status = 'pendiente'", u.id);
  audit(req.user, 'validar_vecino', u.email);
  res.flash('ok', `${u.name} validado/a.`);
  res.redirect(str(req.body.back, 200).startsWith('/admin') ? str(req.body.back, 200) : '/admin/vecinos');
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
  if (u.id === req.user.id) { res.flash('error', 'No puedes borrar tu propia cuenta desde aquí.'); return res.redirect(`/admin/vecinos/${u.id}`); }
  run('DELETE FROM users WHERE id = ?', u.id);
  audit(req.user, 'borrar_vecino', u.email);
  res.flash('ok', `Cuenta de ${u.name} eliminada.`);
  res.redirect('/admin/vecinos');
});

// =====================================================================
// Ajustes y registro de actividad
// =====================================================================
router.get('/ajustes', requireAdmin, (req, res) => {
  res.render('admin/settings', { title: 'Ajustes', s: allSettings(), cfg: config });
});

router.post('/ajustes', requireAdmin, (req, res) => {
  setSetting('site_name', str(req.body.site_name, 100) || 'AAVV Can Bonastre');
  setSetting('site_tagline', str(req.body.site_tagline, 200));
  setSetting('main_site_url', str(req.body.main_site_url, 200));
  setSetting('contact_email', str(req.body.contact_email, 200));
  setSetting('auto_approve', req.body.auto_approve ? '1' : '0');
  setSetting('privacy_text', str(req.body.privacy_text, 5000));
  audit(req.user, 'ajustes', null);
  res.flash('ok', 'Ajustes guardados.');
  res.redirect('/admin/ajustes');
});

router.get('/actividad', requireAdmin, (req, res) => {
  const rows = all('SELECT * FROM audit ORDER BY id DESC LIMIT 300');
  res.render('admin/audit', { title: 'Registro de actividad', rows });
});

module.exports = router;
