'use strict';
// Router de un espacio (subdominio). req.space y res.locals.base ya están puestos.
const express = require('express');
const { get, all, run, tx, now } = require('../db');
const { isStaff, loginUrl } = require('../auth');
const {
  TYPES, str, int, isEmail, normalizeDni, isValidDni, parseConfig, itemState, ipHash, rateLimited,
} = require('../util');

const router = express.Router();
const members = require('../members');
const payments = require('../payments');
const { readNeighborForm, validateNeighbor, createNeighbor, updateNeighbor, checkArea, mailNewNeighbor } = require('./auth');
const { createSession } = require('../auth');
const { getSetting, audit } = require('../db');
const { fmtMoney, fmtDate } = require('../util');

// ¿Puede votar este usuario en esta votación? electorate: 'socios' (por defecto) o 'vecinos'
function voteEligibility(user, item) {
  const electorate = item.cfg.electorate || getSetting('vote_electorate_default') || 'socios';
  if (user.status === 'bloqueado') return { ok: false, reason: 'Tu cuenta está bloqueada.' };
  if (electorate === 'socios') {
    if (!members.isCurrentMember(user.id)) {
      return { ok: false, needsMembership: true, reason: 'Solo pueden votar los socios y socias al corriente de la cuota.' };
    }
    return { ok: true };
  }
  if (user.status !== 'activo') return { ok: false, reason: 'Tu cuenta aún no está validada por la junta, todavía no puedes votar.' };
  return { ok: true };
}

// =====================================================================
// vecinos.<dominio>: registro de vecinos
// =====================================================================
const registroRouter = express.Router();

registroRouter.get('/', (req, res) => {
  res.render('space/registro', { title: res.locals.space.title, v: req.user ? { ...req.user } : {} });
});

registroRouter.post('/alta', async (req, res) => {
  const v = readNeighborForm(req.body);
  const base = res.locals.base || '/';
  if (rateLimited('register:' + req.ip, 5, 60 * 60_000)) {
    return res.status(429).render('space/registro', { title: res.locals.space.title, v, errors: ['Demasiados registros desde esta conexión. Inténtalo más tarde.'] });
  }
  if (req.user) {
    // Ya tiene cuenta: completa o actualiza sus datos de vecino
    const errors = validateNeighbor(v, req.body, { excludeUserId: req.user.id });
    if (!errors.length) { const a = await checkArea(v); if (a) errors.push(a); }
    if (errors.length) return res.status(400).render('space/registro', { title: res.locals.space.title, v, errors });
    updateNeighbor(req.user.id, v);
    res.flash('ok', 'Datos de vecino/a actualizados.');
    return res.redirect(base);
  }
  const errors = validateNeighbor(v, req.body, { account: true });
  if (!errors.length) { const a = await checkArea(v); if (a) errors.push(a); }
  if (errors.length) return res.status(400).render('space/registro', { title: res.locals.space.title, v, errors });
  const { id, status } = createNeighbor(v, str(req.body.password, 200));
  createSession(res, id, req);
  mailNewNeighbor(get('SELECT * FROM users WHERE id = ?', id));
  res.flash('ok', status === 'activo' ? 'Registro completado. ¡Bienvenido/a!' : 'Registro completado. La junta validará tus datos en breve.');
  res.redirect(base);
});

// =====================================================================
// socios.<dominio>: alta de socios y cuota anual
// =====================================================================
const sociosRouter = express.Router();

function sociosView(req, extra = {}) {
  const provider = payments.current();
  const member = req.user ? members.getMember(req.user.id) : null;
  const history = member ? all('SELECT * FROM payments WHERE member_id = ? ORDER BY created_at DESC', member.id) : [];
  const fee = members.feeCents();
  const consent = members.consentText({ recurring: provider.recurring, siteName: getSetting('legal_name'), amountCents: fee });
  return {
    title: require('../i18n').space(req.space).title, provider, member, history, fee, feeText: fmtMoney(fee), consent,
    isCurrent: members.isCurrent(member), v: req.user ? { ...req.user } : {}, ...extra,
  };
}

sociosRouter.get('/', (req, res) => {
  if (req.query.pago === 'cancelado') res.locals.flash.push({ type: 'error', msg: 'Has cancelado el pago. No se ha cobrado nada.' });
  res.render('space/socios', sociosView(req));
});

sociosRouter.post('/alta', async (req, res) => {
  const provider = payments.current();
  const v = readNeighborForm(req.body);
  const errors = [];
  if (rateLimited('socio:' + req.ip, 8, 60 * 60_000)) errors.push('Demasiados intentos desde esta conexión. Inténtalo más tarde.');
  errors.push(...validateNeighbor(v, req.body, req.user ? { excludeUserId: req.user.id } : { account: true, minAge: 18 }));
  if (!req.body.terms) errors.push('Debes aceptar las condiciones de la cuota.');
  if (provider.recurring && !req.body.recurring) errors.push('Debes autorizar el cobro anual automático en tu tarjeta.');
  if (req.user && !req.body.adult) errors.push('Para hacerte socio/a debes ser mayor de edad.');
  if (!errors.length) { const a = await checkArea(v); if (a) errors.push(a); }
  if (errors.length) return res.status(400).render('space/socios', sociosView(req, { v, errors }));

  let user = req.user;
  if (!user) {
    const { id } = createNeighbor(v, str(req.body.password, 200));
    createSession(res, id, req);
    user = get('SELECT * FROM users WHERE id = ?', id);
    mailNewNeighbor(user, { member: true });
  } else {
    updateNeighbor(user.id, v);
  }
  const fee = members.feeCents();
  const consent = members.consentText({ recurring: provider.recurring, siteName: getSetting('legal_name'), amountCents: fee });
  const member = members.upsertPending(user, { consent, ipHash: ipHash(req), provider: provider.id });
  audit(user, 'alta_socio_solicitada', `${provider.id}, ${fmtMoney(fee)}`);
  return startPayment(req, res, member, user, provider);
});

// Pagar la cuota pendiente o vencida (sin volver a rellenar los datos)
sociosRouter.post('/pagar', async (req, res) => {
  if (!req.user) return res.redirect(`/entrar?next=${encodeURIComponent(res.locals.base || '/')}`);
  const provider = payments.current();
  let member = members.getMember(req.user.id);
  if (!member) return res.redirect(res.locals.base || '/');
  if (members.isCurrent(member)) { res.flash('ok', 'Tu cuota ya está al día.'); return res.redirect(res.locals.base || '/'); }
  if (provider.recurring && !req.body.recurring) {
    res.flash('error', 'Debes autorizar el cobro anual automático en tu tarjeta.');
    return res.redirect(res.locals.base || '/');
  }
  const fee = members.feeCents();
  const consent = members.consentText({ recurring: provider.recurring, siteName: getSetting('legal_name'), amountCents: fee });
  member = members.upsertPending(req.user, { consent, ipHash: ipHash(req), provider: provider.id });
  return startPayment(req, res, member, req.user, provider);
});

async function startPayment(req, res, member, user, provider) {
  const base = res.locals.base || '';
  const here = `${req.protocol}://${req.get('host')}${base}`;
  let result;
  try {
    result = await provider.start(member, { user, origin: `${req.protocol}://${req.get('host')}`, successUrl: `${here}/?pago=ok`, cancelUrl: `${here}/?pago=cancelado` });
  } catch (e) {
    console.error('Error iniciando el pago', provider.id, e.message);
    audit(user, 'pago_error', `${provider.id}: ${e.message}`.slice(0, 300));
    res.flash('error', 'No se ha podido conectar con la pasarela de pago. Tus datos están guardados: inténtalo de nuevo en unos minutos o avisa a la junta.');
    return res.redirect(base || '/');
  }
  if (result.redirect) return res.redirect(303, result.redirect);
  res.flash('ok', 'Solicitud de alta registrada. ' + (result.instructions || ''));
  return res.redirect(base || '/');
}

sociosRouter.post('/renovacion', async (req, res) => {
  if (!req.user) return res.redirect(`/entrar?next=${encodeURIComponent(res.locals.base || '/')}`);
  const member = members.getMember(req.user.id);
  if (!member) return res.redirect(res.locals.base || '/');
  const provider = payments.get(member.provider);
  if (req.body.accion === 'cancelar') {
    try { await provider.cancel(member); } catch (e) {
      console.error('No se pudo cancelar en la pasarela', e.message);
      res.flash('error', 'No se ha podido cancelar en la pasarela de pago. Inténtalo de nuevo o avisa a la junta.');
      return res.redirect(res.locals.base || '/');
    }
    members.setAutoRenew(member.id, false);
    audit(req.user, 'socio_cancela_renovacion', `socio ${member.member_number}`);
    res.flash('ok', member.current_period_end
      ? `Renovación automática cancelada. Sigues siendo socio/a hasta el ${fmtDate(member.current_period_end)} y no se te cobrará nada más.`
      : 'Renovación automática cancelada.');
  } else if (req.body.accion === 'reactivar' && provider.resume) {
    try { await provider.resume(member); } catch (e) {
      console.error('No se pudo reactivar en la pasarela', e.message);
      res.flash('error', 'No se ha podido reactivar en la pasarela de pago. Inténtalo de nuevo o avisa a la junta.');
      return res.redirect(res.locals.base || '/');
    }
    members.setAutoRenew(member.id, true);
    audit(req.user, 'socio_reactiva_renovacion', `socio ${member.member_number}`);
    res.flash('ok', 'Renovación automática reactivada.');
  }
  res.redirect(res.locals.base || '/');
});

// ---------- Portada del espacio ----------

// ---------- Control de acceso al espacio ----------
router.use((req, res, next) => {
  const space = req.space;
  res.locals.space = require('../i18n').space(space);
  res.locals.editLinks = [{ href: '/admin/espacios/' + space.id, label: 'Gestionar este espacio' }];
  res.locals.typeInfo = TYPES[space.type];
  if (res.locals.base === undefined) res.locals.base = '';
  const staff = isStaff(req.user);
  res.locals.staffPreview = staff && space.status === 'borrador';

  if (space.status === 'borrador' && !staff) {
    return res.status(404).render('error', { title: 'Espacio no disponible', message: 'Este espacio todavía no está publicado.' });
  }
  if (space.access === 'vecinos' && !req.user) return res.redirect(loginUrl(req));
  if (space.access === 'vecinos' && req.user.status !== 'activo' && !staff) {
    return res.status(403).render('error', {
      title: 'Pendiente de validación',
      message: 'Este espacio es solo para vecinos validados. La junta revisará tu registro en breve.',
    });
  }
  next();
});

function loadItem(req, res) {
  const item = get('SELECT * FROM items WHERE id = ? AND space_id = ?', int(req.params.id), req.space.id);
  if (!item || (item.status === 'borrador' && !isStaff(req.user))) {
    res.status(404).render('error', { title: 'No encontrado', message: 'Este contenido no existe o ya no está disponible.' });
    return null;
  }
  item.cfg = parseConfig(item, req.space.type);
  // Para firmar peticiones hay que estar registrado/a como vecino/a (siempre, sea cual sea la configuración de la recogida)
  if (req.space.type === 'peticion') item.cfg.require_login = true;
  item.state = itemState(item, req.space);
  res.locals.editLinks = [{ href: '/admin/items/' + item.id, label: 'Editar esto' }, { href: '/admin/items/' + item.id + '/datos', label: 'Ver datos' }];
  return require('../i18n').item(item);
}

const itemPath = (res, item) => `${res.locals.base}/i/${item.id}`;

// ---------- Espacios de alta: vecinos.* y socios.* ----------
router.use((req, res, next) => {
  if (req.space.type === 'registro') return registroRouter(req, res, next);
  if (req.space.type === 'socios') return sociosRouter(req, res, next);
  next();
});

// ---------- Portada del espacio ----------
router.get('/', (req, res) => {
  const staff = isStaff(req.user);
  const items = all(`SELECT i.*,
      (SELECT COUNT(*) FROM signatures WHERE item_id = i.id AND confirmed_at IS NOT NULL) AS n_signatures,
      (SELECT COUNT(*) FROM ballots WHERE item_id = i.id) AS n_ballots
    FROM items i WHERE i.space_id = ? ${staff ? '' : "AND i.status != 'borrador'"}
    ORDER BY i.sort, i.created_at DESC`, req.space.id)
    .map((i) => require('../i18n').item({ ...i, cfg: parseConfig(i, req.space.type), state: itemState(i, req.space) }));
  const order = { abierto: 0, proximo: 1, borrador: 2, cerrado: 3 };
  items.sort((a, b) => order[a.state] - order[b.state]);

  // Un buzón de sugerencias con un único elemento va directo al formulario
  if (req.space.type === 'sugerencias' && items.length === 1) return res.redirect(itemPath(res, items[0]));
  res.render('space/index', { title: res.locals.space.title, items });
});

// ---------- Ficha de un elemento ----------
router.get('/i/:id', (req, res) => {
  const item = loadItem(req, res);
  if (!item) return;
  const type = req.space.type;
  const user = req.user;

  if (type === 'peticion') {
    const count = get('SELECT COUNT(*) AS n FROM signatures WHERE item_id = ? AND confirmed_at IS NOT NULL', item.id).n;
    const signers = all('SELECT name, created_at FROM signatures WHERE item_id = ? AND public_name = 1 AND anonymized_at IS NULL AND confirmed_at IS NOT NULL ORDER BY created_at DESC LIMIT 50', item.id);
    const mine = user ? get('SELECT created_at, confirmed_at FROM signatures WHERE item_id = ? AND (user_id = ? OR email = ?)', item.id, user.id, user.email) : null;
    return res.render('space/peticion', { title: item.title, item, count, signers, mine, v: { nationality: user ? user.nationality || '' : '' }, reqs: require('../petitions').requirements(item.cfg) });
  }

  if (type === 'votacion') {
    const options = all('SELECT * FROM options WHERE item_id = ? ORDER BY sort, id', item.id).map((o) => require('../i18n').option(o));
    const total = get('SELECT COUNT(*) AS n FROM ballots WHERE item_id = ?', item.id).n;
    const voted = user ? get('SELECT created_at FROM ballots WHERE item_id = ? AND user_id = ?', item.id, user.id) : null;
    const showResults = isStaff(user) || item.cfg.results === 'siempre' ||
      (item.cfg.results === 'al_cerrar' && item.state === 'cerrado');
    const elig = user ? voteEligibility(user, item) : { ok: false };
    return res.render('space/votacion', { title: item.title, item, options, total, voted, showResults, elig });
  }

  // sugerencias
  const mine = user ? all('SELECT * FROM suggestions WHERE item_id = ? AND user_id = ? ORDER BY created_at DESC', item.id, user.id) : [];
  return res.render('space/sugerencias', { title: item.title, item, mine, v: {} });
});

// ---------- Firmar una petición ----------
router.post('/i/:id/firmar', async (req, res) => {
  const item = loadItem(req, res);
  if (!item) return;
  if (req.space.type !== 'peticion') return res.redirect(itemPath(res, item));
  const cfg = item.cfg;
  const user = req.user;
  const back = itemPath(res, item);

  if (item.state !== 'abierto') { res.flash('error', 'Esta recogida de firmas no está abierta.'); return res.redirect(back); }
  if (cfg.require_login && !user) { res.flash('error', 'Para firmar tienes que entrar con tu cuenta de vecino/a.'); return res.redirect(`/entrar?next=${encodeURIComponent(back)}`); }
  if (cfg.require_login && user.status !== 'activo') { res.flash('error', 'Tu cuenta aún no está validada por la junta.'); return res.redirect(back); }

  const petitions = require('../petitions');
  const reqs = petitions.requirements(cfg);
  const v = {
    name: user ? user.name : str(req.body.name, 120),
    email: user ? user.email : str(req.body.email, 200).toLowerCase(),
    dni: normalizeDni(req.body.dni || (user && user.dni) || ''),
    address: str(req.body.address || (user && user.address) || '', 200),
    comment: '',
    public_name: req.body.public_name ? 1 : 0,
    nationality: petitions.NATIONALITIES.includes(req.body.nationality) ? req.body.nationality : (user && petitions.NATIONALITIES.includes(user.nationality) ? user.nationality : ''),
    birth_date: /^\d{4}-\d{2}-\d{2}$/.test(String(req.body.birth_date || '')) ? String(req.body.birth_date) : '',
  };
  const errors = [];
  if (rateLimited('sign:' + req.ip, 20, 10 * 60_000)) errors.push('Demasiadas firmas desde esta conexión. Inténtalo más tarde.');
  { const ce = require('../captcha').check(req.body); if (ce) errors.push(ce); }
  if (v.name.length < 3) errors.push('Escribe tu nombre y apellidos.');
  if (!isEmail(v.email)) errors.push('El email no es válido.');
  if (reqs.dni && !isValidDni(v.dni)) errors.push('Indica un DNI/NIE válido.');
  if (!reqs.dni && v.dni && !isValidDni(v.dni)) errors.push('El DNI/NIE no es válido.');
  if (reqs.address && v.address.length < 4) errors.push(reqs.modalidad === 'iniciativa' ? 'Indica tu domicilio de empadronamiento en Piera.' : 'Indica tu dirección.');
  if (reqs.nationality && !v.nationality) errors.push('Indica tu nacionalidad.');
  if (reqs.birth) {
    const age = v.birth_date ? petitions.ageOn(v.birth_date) : null;
    if (age === null || age > 120) errors.push('Indica tu fecha de nacimiento.');
    else if (age < reqs.minAge) errors.push(`Para firmar esta iniciativa hay que tener al menos ${reqs.minAge} años.`);
  }
  if (reqs.declaration && !req.body.declaration) errors.push('Debes confirmar la declaración responsable.');
  if (!v.public_name) errors.push('Para firmar debes aceptar que tu nombre aparezca en la lista pública de firmantes.');
  const drawnSig = reqs.drawn ? petitions.readSignature(req.body.signature_png) : null;
  if (reqs.drawn && !drawnSig) errors.push('Dibuja tu firma en el recuadro.');
  if (!req.body.consent) errors.push('Debes aceptar la política de privacidad.');
  const confirmBase = `${req.protocol}://${req.get('host')}${back}/confirmar`;
  const SC = require('../sigconfirm');
  const prev = !errors.length ? get('SELECT * FROM signatures WHERE item_id = ? AND email = ?', item.id, v.email) : null;
  if (prev && !prev.confirmed_at && reqs.confirmEmail) {
    // Ya firmó pero no confirmó: se le reenvía el correo (como mucho uno cada 2 minutos)
    if (SC.canResend(prev)) {
      const err = await SC.sendMail(prev, item, confirmBase, res.locals.lang);
      res.flash(err ? 'error' : 'ok', err ? err + ' Inténtalo de nuevo en unos minutos.' : `Ya habías firmado, pero falta confirmarlo. Te hemos vuelto a enviar el correo a ${v.email}: pulsa «Validar mi firma».`);
    } else res.flash('ok', `Te acabamos de enviar el correo de confirmación a ${v.email}. Revisa también la carpeta de spam.`);
    return res.redirect(back);
  }
  if (prev) errors.push('Ya hay una firma registrada con este email. ¡Gracias!');
  if (errors.length) {
    const count = get('SELECT COUNT(*) AS n FROM signatures WHERE item_id = ? AND confirmed_at IS NOT NULL', item.id).n;
    const signers = all('SELECT name, created_at FROM signatures WHERE item_id = ? AND public_name = 1 AND anonymized_at IS NULL AND confirmed_at IS NOT NULL ORDER BY created_at DESC LIMIT 50', item.id);
    return res.status(400).render('space/peticion', { title: item.title, item, count, signers, mine: null, v, errors, reqs });
  }

  const ins = run(`INSERT INTO signatures (item_id, user_id, name, email, dni, address, comment, public_name, ip_hash, created_at, nationality, birth_date, declared_at, signature_png, confirmed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  item.id, user ? user.id : null, v.name, v.email, v.dni || null, v.address || null, v.comment || null, v.public_name, ipHash(req), now(),
  v.nationality || null, reqs.birth ? v.birth_date : null, reqs.declaration ? now() : null, drawnSig, reqs.confirmEmail ? null : now());
  // Si la cuenta aún no tenía nacionalidad, se guarda para las próximas firmas
  if (user && v.nationality && !user.nationality) run('UPDATE users SET nationality = ? WHERE id = ?', v.nationality, user.id);
  if (reqs.confirmEmail) {
    const sig = get('SELECT * FROM signatures WHERE id = ?', Number(ins.lastInsertRowid));
    const err = await SC.sendMail(sig, item, confirmBase, res.locals.lang);
    res.flash(err ? 'error' : 'ok', err
      ? 'Tu firma está guardada, pero no hemos podido enviarte el correo para confirmarla. Vuelve a firmar con el mismo email en unos minutos para recibirlo.'
      : `¡Casi está! Te hemos enviado un correo a ${v.email}. Pulsa «Validar mi firma» en ese correo para que tu firma cuente (revisa también la carpeta de spam).`);
    return res.redirect(back + '?pendiente=1#firmar');
  }
  res.flash('ok', reqs.paperRequired
    ? '¡Gracias! Tu pre-adhesión está registrada. Para que cuente ante el Ayuntamiento, firma a mano el pliego en el local social (la junta te avisará).'
    : '¡Gracias! Tu firma se ha registrado.');
  res.redirect(back);
});

// ---------- Votar ----------
// ---------- Confirmar la firma desde el enlace del correo ----------
// GET solo muestra el botón: así los antivirus que abren los enlaces del correo no confirman la firma por nadie.
function confirmView(req, res) {
  const item = loadItem(req, res);
  if (!item) return null;
  if (req.space.type !== 'peticion') { res.redirect(itemPath(res, item)); return null; }
  const r = require('../sigconfirm').find(req.params.token);
  if (r.sig && r.sig.item_id !== item.id) return { item, r: { error: 'invalid' } };
  return { item, r };
}
router.get('/i/:id/confirmar/:token', (req, res) => {
  const c = confirmView(req, res);
  if (!c) return;
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.status(c.r.error ? 400 : 200).render('space/firma-confirmar', { title: c.item.title, item: c.item, r: c.r, token: req.params.token, done: false });
});
router.post('/i/:id/confirmar/:token', (req, res) => {
  const c = confirmView(req, res);
  if (!c) return;
  if (c.r.error) return res.status(400).render('space/firma-confirmar', { title: c.item.title, item: c.item, r: c.r, token: req.params.token, done: false });
  if (c.r.already) return res.render('space/firma-confirmar', { title: c.item.title, item: c.item, r: c.r, token: '', done: false });
  require('../sigconfirm').confirm(c.r.sig, ipHash(req));
  res.render('space/firma-confirmar', { title: c.item.title, item: c.item, r: c.r, token: '', done: true,
    count: get('SELECT COUNT(*) AS n FROM signatures WHERE item_id = ? AND confirmed_at IS NOT NULL', c.item.id).n });
});

router.post('/i/:id/votar', (req, res) => {
  const item = loadItem(req, res);
  if (!item) return;
  if (req.space.type !== 'votacion') return res.redirect(itemPath(res, item));
  const user = req.user;
  const back = itemPath(res, item);

  if (!user) return res.redirect(`/entrar?next=${encodeURIComponent(back)}`);
  if (item.state !== 'abierto') { res.flash('error', 'Esta votación no está abierta.'); return res.redirect(back); }
  const elig = voteEligibility(user, item);
  if (!elig.ok) { res.flash('error', elig.reason); return res.redirect(back); }
  { const ce = require('../captcha').check(req.body); if (ce) { res.flash('error', ce); return res.redirect(back); } }

  const valid = new Set(all('SELECT id FROM options WHERE item_id = ?', item.id).map((o) => o.id));
  const raw = [].concat(req.body.option || []);
  const chosen = [...new Set(raw.map((x) => int(x, -1)))].filter((x) => valid.has(x));
  const max = Math.max(1, int(item.cfg.max_choices, 1));
  if (!chosen.length) { res.flash('error', 'Elige una opción.'); return res.redirect(back); }
  if (chosen.length > max || chosen.length !== raw.length) { res.flash('error', `Puedes elegir como máximo ${max} opción(es).`); return res.redirect(back); }

  try {
    tx(() => {
      // Primero se registra QUE el vecino ha votado (falla si ya votó)...
      run('INSERT INTO ballots (item_id, user_id, user_name, user_email, created_at) VALUES (?, ?, ?, ?, ?)',
        item.id, user.id, user.name, user.email, now());
      // ...y después se suman los votos a los contadores, sin vínculo con el vecino (voto secreto).
      for (const id of chosen) run('UPDATE options SET votes = votes + 1 WHERE id = ? AND item_id = ?', id, item.id);
    });
  } catch (e) {
    if (String(e.message).includes('UNIQUE')) { res.flash('error', 'Ya habías votado en esta consulta.'); return res.redirect(back); }
    throw e;
  }
  res.flash('ok', 'Tu voto se ha registrado. ¡Gracias por participar!');
  res.redirect(back);
});

// ---------- Enviar sugerencia ----------
router.post('/i/:id/enviar', (req, res) => {
  const item = loadItem(req, res);
  if (!item) return;
  if (req.space.type !== 'sugerencias') return res.redirect(itemPath(res, item));
  const user = req.user;
  const back = itemPath(res, item);

  if (item.state !== 'abierto') { res.flash('error', 'Este buzón está cerrado.'); return res.redirect(back); }
  if (!item.cfg.allow_anonymous && !user) return res.redirect(`/entrar?next=${encodeURIComponent(back)}`);

  const v = {
    subject: str(req.body.subject, 150),
    message: str(req.body.message, 5000),
    name: user ? user.name : str(req.body.name, 120),
    email: user ? user.email : str(req.body.email, 200).toLowerCase(),
  };
  const errors = [];
  if (rateLimited('suggest:' + req.ip, 10, 60 * 60_000)) errors.push('Has enviado muchas sugerencias seguidas. Inténtalo más tarde.');
  { const ce = require('../captcha').check(req.body); if (ce) errors.push(ce); }
  if (v.message.length < 10) errors.push('Cuéntanos un poco más (mínimo 10 caracteres).');
  if (v.email && !isEmail(v.email)) errors.push('El email no es válido.');
  if (!req.body.consent) errors.push('Debes aceptar la política de privacidad.');
  if (errors.length) {
    const mine = user ? all('SELECT * FROM suggestions WHERE item_id = ? AND user_id = ? ORDER BY created_at DESC', item.id, user.id) : [];
    return res.status(400).render('space/sugerencias', { title: item.title, item, mine, v, errors });
  }
  run(`INSERT INTO suggestions (item_id, user_id, name, email, subject, message, ip_hash, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  item.id, user ? user.id : null, v.name || null, v.email || null, v.subject || null, v.message, ipHash(req), now());
  res.flash('ok', user
    ? 'Sugerencia enviada. Verás la respuesta de la junta aquí y en «Mi cuenta».'
    : 'Sugerencia enviada. ¡Gracias!');
  res.redirect(back);
});

module.exports = router;
