'use strict';
const express = require('express');
const { get, all, run, audit } = require('../db');
const { requireLogin, hashPassword, verifyPassword, destroySession, destroyOtherSessions, isStaff } = require('../auth');
const members = require('../members');
const payments = require('../payments');
const config = require('../config');
const { str, int, isValidDni, normalizeDni, itemState, parseConfig, fmtMoney } = require('../util');
const web = require('../web');
const spaceRouter = require('./space');
const adminRouter = require('./admin');

const router = express.Router();

// ---------- Participación: datos comunes a la portada de la web y a la del portal ----------
const { participation } = require('../participation');

function portalHome(req, res) {
  res.render('portal/home', { title: null, portalHome: true, ...participation() });
}

// ---------- Inicio: web de la asociación o portal vecinal, según la versión elegida ----------
router.get('/', (req, res) => {
  if (!res.locals.webMode) return portalHome(req, res);
  res.locals.editLinks = [{ href: '/admin/web/portada/visual' + (require('../i18n').current() === 'ca' ? '?lang=ca' : ''), label: 'Editar la portada (editor visual)', perm: 'web' }, { href: '/admin/web/portada', label: 'Carrusel y opciones', perm: 'web' }, { href: '/admin/web', label: 'Menú y páginas', perm: 'web' }];
  res.render('web/home', { title: null, webHome: true, pruebaBd: require('../db').getSetting('prueba_restauracion'), ...homeData(), homeBlocks: web.resolveBlocks(web.homeBlocks(require('../i18n').current())) });
});
// Datos que usan las partes fijas de la portada (también los pide el editor visual de la portada)
function homeData() {
  const i18n = require('../i18n');
  const intro = i18n.page(get("SELECT slug, title, title_ca, summary, summary_ca, hero_image, content, content_ca FROM pages WHERE slug = 'la-asociacion' AND published = 1"));
  const ent = get("SELECT id FROM pages WHERE slug = 'entidades' AND published = 1");
  const entidades = ent ? all("SELECT slug, title, title_ca, summary, summary_ca, hero_image FROM pages WHERE parent_id = ? AND published = 1 AND kind = 'page' ORDER BY position", ent.id).map((p) => i18n.page(p)) : [];
  return { home: web.home(), intro, entidades, events: require('../agenda').upcoming(3), pastEvents: require('../agenda').past(3), homeParts: require('../blocks').HOME_PARTS, ...participation() };
}
router.homeData = homeData;

// Portada del portal vecinal (en la versión web, "Inicio" del bloque Participa)
router.get('/participa', portalHome);

// ---------- Agenda de eventos ----------
const agendaLib = require('../agenda');
const siteBase = (req) => (config.singleHost ? `${req.protocol}://${req.get('host')}` : config.portalUrl('').replace(/\/$/, ''));
function agendaData(req) {
  const ym = /^\d{4}-\d{2}$/.test(String(req.query.mes || '')) ? req.query.mes
    : (req.query.mes === 'hoy' || agendaLib.month().events.length ? null : agendaLib.defaultMonth());
  const cal = agendaLib.month(ym);
  const base = siteBase(req);
  const withLinks = (e) => ({ ...e, google: agendaLib.googleUrl(e, base) });
  return { cal: { ...cal, events: cal.events.map(withLinks) }, upcoming: agendaLib.upcoming(6).map(withLinks), past: agendaLib.past(6) };
}
router.get('/agenda', (req, res) => res.redirect((get("SELECT id FROM pages WHERE slug = 'agenda' AND published = 1") ? '/web/agenda' : '/') + (req.query.mes ? '?mes=' + encodeURIComponent(String(req.query.mes).slice(0, 7)) : '') + '#calendario'));
// Suscripción a toda la agenda (Google Calendar, iPhone, Outlook…)
router.get('/agenda.ics', (req, res) => {
  const evs = all('SELECT * FROM events WHERE published = 1 AND COALESCE(ends_at, starts_at) >= ? ORDER BY starts_at', new Date(Date.now() - 365 * 86400_000).toISOString());
  res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
  res.setHeader('Content-Disposition', 'inline; filename="agenda-can-bonastre.ics"');
  res.send(agendaLib.ics(evs, siteBase(req)));
});
router.get('/agenda/:id.ics', (req, res) => {
  const ev = require('../i18n').event(get('SELECT * FROM events WHERE id = ? AND published = 1', int(req.params.id)));
  if (!ev) return res.sendStatus(404);
  res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="evento-${ev.id}.ics"`);
  res.send(agendaLib.ics([ev], siteBase(req), ev.title));
});
router.get('/agenda/:id', (req, res) => {
  const ev = require('../i18n').event(get('SELECT * FROM events WHERE id = ?', int(req.params.id)));
  const staff = isStaff(req.user) && require('../auth').can(req.user, 'web');
  if (!ev || (!ev.published && !staff)) return res.status(404).render('error', { title: 'Evento no encontrado', message: 'Este evento no existe o ya no está publicado.' });
  if (!res.locals.webMode) { const w = require('../web'); Object.assign(res.locals, { webMode: true, webMenu: w.menu(), isExternal: w.isExternal, buttonize: w.buttonize, sponsors: w.home().sponsors }); }
  res.locals.editLinks = [{ href: `/admin/agenda/${ev.id}`, label: 'Editar este evento', perm: 'web' }, { href: '/admin/agenda', label: 'Agenda', perm: 'web' }];
  res.render('web/evento', { title: ev.title, webHome: true, ev, google: agendaLib.googleUrl(ev, siteBase(req)) });
});

// ---------- Can Bonastre Felino: donaciones mensuales ----------
const FELINO_SLUG = 'can-bonastre-felino';
// Página «Hazte padrino o madrina» (/felino): una sección más de la web, editable con el editor visual; el formulario de donación va debajo
const FELINO_DONAR_SLUG = 'felino-donar';
(function ensureFelinoDonarPage() {
  try {
    const { get, run, now } = require('../db');
    if (get('SELECT id FROM pages WHERE slug = ?', FELINO_DONAR_SLUG)) return;
    const parent = get('SELECT id, hero_image FROM pages WHERE slug = ?', FELINO_SLUG);
    run(`INSERT INTO pages (slug, title, title_ca, parent_id, position, kind, hero_image, in_menu, published, blocks, show_children, show_aside, updated_at)
      VALUES (?, ?, ?, ?, 99, 'page', ?, 0, 1, '[]', 0, 0, ?)`, FELINO_DONAR_SLUG, 'Hazte padrino o madrina de los gatos', 'Fes-te padrí o padrina dels gats',
    parent ? parent.id : null, '/media/felino-gatitos-negro-naranja.jpg', now());
  } catch (e) { console.error('No se ha podido crear la página de donación de Felino:', e.message); }
})();
function felinoData(extra = {}, req = null) {
  const D = require('../donations');
  // El mapa de colonias solo lo ven los socios de Can Bonastre Felino
  const mapAllowed = !!(req && D.isFelinoMember(req.user));
  // Colonias activas para el mapa público: solo nombre, posición y número de gatos (sin cuidadores ni notas)
  const C = require('../colonias');
  const cols = C.list(true);
  const CATS = require('../esterilizaciones').catsByColony(false);
  const colonies = cols.filter((c) => c.lat != null).map((c) => ({ id: c.id, cats: CATS[c.id] || [], n: c.name, a: '', ...C.approxPoint(c), m: c.males, f: c.females, u: c.adults_u || 0, k: c.kittens, km: c.kittens_m, kf: c.kittens_f, ku: c.kittens_u,
    s: c.sterilized_males + c.sterilized_females, sm: c.sterilized_males, sf: c.sterilized_females, active: true }));
  return { recurring: payments.current().recurring, concept: D.CONCEPT, colonies: mapAllowed ? colonies : [], mapLocked: !mapAllowed, loggedIn: !!(req && req.user), colTotals: C.totals(cols), ...extra };
}
// Mapa de las colonias a pantalla completa: solo para socios de Can Bonastre Felino
router.get(['/colonias-felinas', '/colonies-felines'], (req, res) => {
  const F = felinoData({}, req);
  res.setHeader('Cache-Control', 'private, no-store');
  res.render('web/colonias-mapa', { colonies: F.colonies, tot: F.colTotals, locked: F.mapLocked, loggedIn: F.loggedIn });
});
// Página propia con solo el bloque de donación (desde el mapa, «Quiero colaborar» y «Donar ahora»)
function renderDonar(req, res, felino, status = 200) {
  const page = get('SELECT * FROM pages WHERE slug = ?', FELINO_DONAR_SLUG);
  if (page && page.published) {
    res.locals.felinoOverride = felino;
    return renderWebPage(req, res, page, status);
  }
  if (!res.locals.webMode) Object.assign(res.locals, { webMode: true, webMenu: web.menu(), isExternal: web.isExternal, buttonize: web.buttonize, sponsors: web.home().sponsors });
  res.locals.editLinks = [{ href: '/admin/felino', label: 'Donantes de Felino', perm: 'felino' }];
  res.status(status).render('web/felino-donar', { title: require('../i18n').t('Hazte padrino o madrina de los gatos'), webHome: true, felino });
}
router.get(['/felino', '/felino/donar'], (req, res) => renderDonar(req, res, felinoData({ cancelled: req.query.pago === 'cancelado', noMap: true })));
router.post('/felino/donar', async (req, res) => {
  const D = require('../donations');
  const { rateLimited, ipHash, isEmail } = require('../util');
  const provider = payments.current();
  const b = req.body;
  const euros = b.amount === 'otra' ? parseFloat(String(b.amount_other || '').replace(',', '.')) : parseFloat(b.amount);
  const v = { name: str(b.name, 120), email: str(b.email, 200).toLowerCase(), phone: str(b.phone, 30), amount_cents: Math.round((Number.isFinite(euros) ? euros : 0) * 100), amount: Math.round((euros || 0) * 100) };
  const errors = [];
  if (rateLimited('felino:' + req.ip, 8, 60 * 60_000)) errors.push('Demasiados intentos desde esta conexión. Inténtalo más tarde.');
  { const ce = require('../captcha').check(req.body); if (ce) errors.push(ce); }
  if (v.name.length < 3) errors.push('Escribe tu nombre y apellidos.');
  if (!isEmail(v.email)) errors.push('El email no es válido.');
  if (!(v.amount_cents >= D.MIN_CENTS)) errors.push('La aportación mínima es de 5 € al mes.');
  if (v.amount_cents > 50000) errors.push('Para aportaciones de más de 500 € al mes, escríbenos.');
  if (provider.recurring && !b.recurring) errors.push('Debes autorizar el cobro mensual.');
  if (!b.accept) errors.push('Debes aceptar la política de privacidad.');
  if (errors.length) return renderDonar(req, res, felinoData({ v, errors, noMap: true }), 400);
  const donor = D.create(v, { user: req.user || null, provider: provider.id, recurring: provider.recurring, ipHash: ipHash(req) });
  require('../db').audit(req.user || null, 'felino_solicitud', `donante #${donor.id} ${v.amount_cents / 100} €/mes`);
  const origin = `${req.protocol}://${req.get('host')}`;
  try {
    const r = await (provider.startDonation ? provider.startDonation(donor, { origin, successUrl: `${origin}/felino/donante/${donor.cancel_token}`, cancelUrl: `${origin}/felino?pago=cancelado` }) : { instructions: '' });
    if (r.redirect) return res.redirect(303, r.redirect);
    res.flash('ok', '¡Gracias! ' + (r.instructions || ''));
    return res.redirect('/felino/donante/' + donor.cancel_token);
  } catch (e) {
    console.error('Error iniciando la donación', e.message);
    return renderDonar(req, res, felinoData({ v, noMap: true, errors: ['No se ha podido conectar con la pasarela de pago. Inténtalo de nuevo en unos minutos.'] }), 502);
  }
});
// Página del donante (enlace privado): estado y baja
router.get(['/felino/donante/:token', '/felino/gracias/:token'], (req, res) => {
  const d = get('SELECT * FROM donors WHERE cancel_token = ?', str(req.params.token, 60));
  if (!d) return res.status(404).render('error', { title: 'Enlace no válido', message: 'Este enlace no existe. Si quieres darte de baja, escríbenos.' });
  if (!res.locals.webMode) Object.assign(res.locals, { webMode: true, webMenu: web.menu(), isExternal: web.isExternal, buttonize: web.buttonize, sponsors: web.home().sponsors });
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  const p = payments.get(d.provider);
  res.render('web/felino-gestion', { title: 'Can Bonastre Felino', webHome: true, d, concept: require('../donations').CONCEPT,
    instructions: d.status === 'pendiente_pago' && !p.recurring ? 'Haz cada mes una transferencia indicando «Donación Can Bonastre Felino» y tu nombre, o entrega la aportación a la junta.' : null });
});
router.post('/felino/donante/:token/baja', async (req, res) => {
  const D = require('../donations');
  const d = get('SELECT * FROM donors WHERE cancel_token = ?', str(req.params.token, 60));
  if (!d) return res.redirect('/felino');
  if (d.status !== 'baja') {
    try { await D.cancel(d, str(req.body.reason, 200) || 'Baja por el donante'); } catch (e) {
      console.error('Baja donación', e.message);
      res.flash('error', 'No se ha podido cancelar en la pasarela de pago. Inténtalo de nuevo o escríbenos.');
      return res.redirect('/felino/donante/' + d.cancel_token);
    }
  }
  res.flash('ok', 'Tu donación mensual está cancelada. No se te cobrará nada más.');
  res.redirect('/felino/donante/' + d.cancel_token);
});

// ---------- Reservas del local social ----------
const reservasLib = require('../reservas');
function reservaData(extra = {}) {
  const day = (ms) => new Date(Date.now() + ms).toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' });
  return { rules: reservasLib.RULES, reasons: reservasLib.REASONS, minDate: day(86400_000), maxDate: day(365 * 86400_000),
    busy: reservasLib.busyBetween(day(0), day(120 * 86400_000)), ...extra };
}
router.get('/local/disponibilidad', (req, res) => {
  const d = String(req.query.fecha || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return res.json({ busy: [] });
  res.setHeader('Cache-Control', 'no-store');
  res.json({ busy: reservasLib.busyOn(d) });
});
router.post('/local/reservar', (req, res) => {
  const { rateLimited, ipHash } = require('../util');
  const page = get("SELECT * FROM pages WHERE slug = 'local-social'");
  const { v, errors } = reservasLib.read(req.body, req.user || null);
  if (rateLimited('reserva:' + req.ip, 6, 60 * 60_000)) errors.unshift('Has enviado muchas solicitudes seguidas. Inténtalo más tarde.');
  { const ce = require('../captcha').check(req.body); if (ce) errors.push(ce); }
  if (errors.length || !page) {
    res.locals.reservaOverride = reservaData({ v, errors });
    return renderWebPage(req, res, page, 400);
  }
  const id = reservasLib.create(v, req.user || null, ipHash(req));
  require('../db').audit(req.user || null, 'reserva_solicitada', `#${id} ${v.date} ${v.start_time}-${v.end_time}`);
  res.flash('ok', '¡Solicitud de reserva enviada! La junta te la confirmará.');
  res.redirect('/web/local-social?enviada=1#reservar');
});

// ---------- Baja de los avisos por correo ----------
router.get('/avisos/baja/:uid/:token', (req, res) => {
  const mailer = require('../mailer');
  const uid = int(req.params.uid);
  const okTok = /^[a-f0-9]{32}$/.test(req.params.token) && require('crypto').timingSafeEqual(Buffer.from(req.params.token), Buffer.from(mailer.optoutToken(uid)));
  if (!okTok) return res.status(404).render('error', { title: 'Enlace no válido', message: 'Este enlace de baja no es válido.' });
  run('UPDATE users SET mail_optout = 1 WHERE id = ?', uid);
  require('../db').audit({ id: uid }, 'baja_avisos_correo', null);
  res.render('error', { title: 'Baja de avisos', message: 'Hecho: ya no recibirás más avisos por correo. Puedes volver a activarlos en «Mi cuenta».' });
});

// ---------- Donaciones puntuales (sección «Donaciones») ----------
const DONAR_SLUG = 'donaciones';
const donarData = (extra = {}) => { const G = require('../gifts'); return { purposes: G.PURPOSES, min: G.MIN_CENTS, recurring: false, ...extra }; };
router.get('/donar', (req, res) => res.redirect('/web/' + DONAR_SLUG + (req.query.pago === 'cancelado' ? '?pago=cancelado' : '') + '#donar'));
router.post('/donar', async (req, res) => {
  const { rateLimited, ipHash } = require('../util');
  const G = require('../gifts');
  const page = get('SELECT * FROM pages WHERE slug = ?', DONAR_SLUG);
  const { v, errors } = G.read(req.body, req.user || null);
  if (rateLimited('donar:' + req.ip, 8, 60 * 60_000)) errors.unshift('Demasiados intentos desde esta conexión. Inténtalo más tarde.');
  { const ce = require('../captcha').check(req.body); if (ce) errors.push(ce); }
  if (errors.length || !page) { res.locals.donarOverride = donarData({ v, errors }); return renderWebPage(req, res, page, 400); }
  const provider = payments.current();
  if (!provider.startGift) { res.locals.donarOverride = donarData({ v, errors: ['Las donaciones con tarjeta no están disponibles ahora mismo. Escríbenos y te indicamos cómo hacerla.'] }); return renderWebPage(req, res, page, 503); }
  const g = G.create(v, { user: req.user || null, provider: provider.id, ipHash: ipHash(req) });
  require('../db').audit(req.user || null, 'donacion_solicitada', `#${g.id} ${v.amount_cents / 100} €`);
  const origin = `${req.protocol}://${req.get('host')}`;
  try {
    const r = await provider.startGift(g, { origin, successUrl: `${origin}/donar/recibo/${g.token}`, cancelUrl: `${origin}/donar?pago=cancelado` });
    if (r.redirect) return res.redirect(303, r.redirect);
    if (r.instructions) res.flash('ok', r.instructions);
    return res.redirect(303, '/donar/recibo/' + g.token);
  } catch (e) {
    console.error('Error iniciando la donación', e.message);
    G.markFailed(g.id, 'No se pudo conectar con la pasarela');
    res.locals.donarOverride = donarData({ v, errors: ['No se ha podido conectar con la pasarela de pago. Inténtalo de nuevo en unos minutos.'] });
    return renderWebPage(req, res, page, 502);
  }
});
// Recibo del donante (enlace privado)
router.get('/donar/recibo/:token', (req, res) => {
  const G = require('../gifts');
  const g = G.byToken(req.params.token);
  if (!g) return res.status(404).render('error', { title: 'Enlace no válido', message: 'Este enlace no existe.' });
  if (!res.locals.webMode) Object.assign(res.locals, { webMode: true, webMenu: web.menu(), isExternal: web.isExternal, buttonize: web.buttonize, sponsors: web.home().sponsors });
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.render('web/donacion-recibo', { title: 'Tu donación', webHome: true, g, PURPOSES: G.PURPOSES, concept: G.CONCEPT });
});

// ---------- Solicitudes de colaboración (sección «Colaboradores») ----------
const COLAB_SLUG = 'colaboradores';
router.post('/colaborar', (req, res) => {
  const { rateLimited, ipHash } = require('../util');
  const C = require('../colaboradores');
  const page = get('SELECT * FROM pages WHERE slug = ?', COLAB_SLUG);
  const { v, logo, errors } = C.read(req.body);
  if (rateLimited('colabora:' + req.ip, 5, 60 * 60_000)) errors.unshift('Has enviado muchas solicitudes seguidas. Inténtalo más tarde.');
  { const ce = require('../captcha').check(req.body); if (ce) errors.push(ce); }
  if (errors.length || !page) {
    res.locals.colaboraOverride = { v, errors };
    return renderWebPage(req, res, page, 400);
  }
  const id = C.create(v, logo, ipHash(req));
  require('../db').audit(req.user || null, 'colaboracion_solicitada', `#${id} ${v.business}`);
  res.redirect(303, `/web/${COLAB_SLUG}?enviada=1#colabora`);
});

// ---------- Secciones de la web ----------
router.get('/web/:slug', (req, res) => renderWebPage(req, res, get('SELECT * FROM pages WHERE slug = ?', str(req.params.slug, 80).toLowerCase())));
function renderWebPage(req, res, page, statusCode = 200) {
  const i18n = require('../i18n');
  if (page && page.kind === 'page') res.locals.editLinks = [{ href: `/admin/web/${page.id}/visual${i18n.current() === 'ca' ? '?lang=ca' : ''}`, label: 'Editar esta sección (editor visual)', perm: 'web' }, { href: `/admin/web/${page.id}`, label: 'Ficha de la sección', perm: 'web' }];
  if (page && page.slug === FELINO_DONAR_SLUG) res.locals.editLinks.push({ href: '/admin/felino', label: 'Donantes de Felino', perm: 'felino' });
  page = i18n.page(page);
  const staff = isStaff(req.user) && require('../auth').can(req.user, 'web');
  if (!page || (!page.published && !staff)) {
    return res.status(404).render('error', { title: 'Página no encontrada', message: 'Esta sección no existe o ya no está publicada.' });
  }
  if (page.kind === 'link') {
    const href = web.resolveUrl(page.url);
    return href ? res.redirect(href) : res.redirect('/');
  }
  const parent = page.parent_id ? i18n.page(get('SELECT id, slug, title, title_ca, kind, url, url_ca FROM pages WHERE id = ?', page.parent_id)) : null;
  const children = all('SELECT id, slug, title, title_ca, summary, summary_ca, hero_image, kind, url, url_ca FROM pages WHERE parent_id = ? AND published = 1 ORDER BY position, id', page.id)
    .map((c) => i18n.page(c)).map((c) => ({ ...c, href: web.hrefOf(c) })).filter((c) => c.href);
  const siblings = parent
    ? all('SELECT id, slug, title, title_ca, kind, url, url_ca FROM pages WHERE parent_id = ? AND published = 1 AND in_menu = 1 ORDER BY position, id', parent.id)
      .map((c) => i18n.page(c)).map((c) => ({ ...c, href: web.hrefOf(c) })).filter((c) => c.href)
    : [];
  let blocks = null;
  if (page.blocks) {
    try {
      blocks = web.resolveBlocks(JSON.parse(page.blocks));
    } catch { blocks = null; }
  }
  if (!res.locals.webMode) Object.assign(res.locals, { webMode: true, webMenu: web.menu(), isExternal: web.isExternal, buttonize: web.buttonize, sponsors: web.home().sponsors });
  if (page.slug === FELINO_DONAR_SLUG && !blocks) blocks = [];
  res.status(statusCode).render((blocks && blocks.length) || page.slug === FELINO_DONAR_SLUG ? 'web/page-blocks' : 'web/page', { title: page.title, webHome: true, page, parent, children, siblings, draft: !page.published, blocks,
    agenda: page.slug === 'agenda' ? agendaData(req) : null,
    reserva: page.slug === 'local-social' ? (res.locals.reservaOverride || reservaData({ sent: req.query.enviada === '1' })) : null,
    donar: page.slug === DONAR_SLUG ? (res.locals.donarOverride || donarData({ cancelled: req.query.pago === 'cancelado' })) : null,
    colabora: page.slug === COLAB_SLUG ? (res.locals.colaboraOverride || { sent: req.query.enviada === '1' }) : null,
    felino: page.slug === FELINO_SLUG ? (res.locals.felinoOverride || felinoData({ cancelled: req.query.pago === 'cancelado' }, req))
      : page.slug === FELINO_DONAR_SLUG ? (res.locals.felinoOverride || felinoData({ cancelled: req.query.pago === 'cancelado', noMap: true }, req)) : null });
}

// Enlaces de la web antigua y de los textos: "Hazte socio" lleva al alta de socios del portal
router.get(['/hazte-socio', '/la-asociacion/hazte-socio'], (req, res) => {
  res.redirect(web.firstSpaceUrl('socios') || web.firstSpaceUrl('registro') || '/registro');
});
router.get('/sugerencias', (req, res) => res.redirect(web.firstSpaceUrl('sugerencias') || '/'));

// ---------- Mi cuenta ----------
router.get('/cuenta', requireLogin, (req, res) => {
  const uid = req.user.id;
  const signatures = all(`SELECT sg.created_at, i.id AS item_id, i.title, s.slug FROM signatures sg
    JOIN items i ON i.id = sg.item_id JOIN spaces s ON s.id = i.space_id WHERE sg.user_id = ? ORDER BY sg.created_at DESC`, uid);
  const ballots = all(`SELECT b.created_at, i.id AS item_id, i.title, s.slug FROM ballots b
    JOIN items i ON i.id = b.item_id JOIN spaces s ON s.id = i.space_id WHERE b.user_id = ? ORDER BY b.created_at DESC`, uid);
  const suggestions = all(`SELECT sg.*, i.id AS item_id, s.slug, s.title AS space_title FROM suggestions sg
    JOIN items i ON i.id = sg.item_id JOIN spaces s ON s.id = i.space_id WHERE sg.user_id = ? ORDER BY sg.created_at DESC`, uid);
  const member = members.getMember(uid);
  res.render('portal/account', { title: 'Mi cuenta', signatures, ballots, suggestions, member, memberCurrent: members.isCurrent(member) });
});

router.post('/cuenta', requireLogin, async (req, res) => {
  const { readNeighborForm, validateNeighbor, checkArea } = require('./auth');
  const name = str(req.body.name, 120);
  const v = readNeighborForm(req.body);
  const errors = validateNeighbor(v, { ...req.body, consent: '1' }, { excludeUserId: req.user.id });
  if (name.length < 3) errors.unshift('El nombre es obligatorio.');
  if (!errors.length && v.address !== req.user.address) { const a = await checkArea(v); if (a) errors.push(a); }
  if (errors.length) { res.flash('error', errors.join(' ')); return res.redirect('/cuenta'); }
  const before = get('SELECT address, cadastral_ref FROM users WHERE id = ?', req.user.id);
  run('UPDATE users SET name = ?, phone = ?, address = ?, dni = ?, cadastral_ref = ?, household_size = ?, nationality = ? WHERE id = ?',
    name, v.phone || null, v.address, v.dni, v.cadastral_ref || null, v.household_size, v.nationality || null, req.user.id);
  if (before.address !== v.address || (before.cadastral_ref || '') !== (v.cadastral_ref || '')) require('../geo').onAddressChange(req.user.id);
  res.flash('ok', 'Datos actualizados.');
  res.redirect('/cuenta');
});

// Foto de perfil (opcional)
router.post('/cuenta/foto', requireLogin, (req, res) => {
  const err = require('../photos').save(req.user.id, req.body && req.body.photo_data);
  res.flash(err ? 'error' : 'ok', err || 'Foto guardada.');
  res.redirect('/cuenta');
});
router.post('/cuenta/foto/borrar', requireLogin, (req, res) => {
  require('../photos').remove(req.user.id);
  res.flash('ok', 'Foto quitada.');
  res.redirect('/cuenta');
});

router.post('/cuenta/password', requireLogin, (req, res) => {
  const u = get('SELECT password_hash FROM users WHERE id = ?', req.user.id);
  const pw = str(req.body.password, 200);
  if (!verifyPassword(str(req.body.current, 200), u.password_hash)) res.flash('error', 'La contraseña actual no es correcta.');
  else if (pw.length < 8) res.flash('error', 'La nueva contraseña debe tener al menos 8 caracteres.');
  else if (pw !== str(req.body.password2, 200)) res.flash('error', 'Las contraseñas no coinciden.');
  else {
    run('UPDATE users SET password_hash = ? WHERE id = ?', hashPassword(pw), req.user.id);
    destroyOtherSessions(req.user.id, req); // cierra la sesión en los demás dispositivos
    audit(req.user, 'cambio_password', null);
    res.flash('ok', 'Contraseña cambiada. Se ha cerrado la sesión en tus otros dispositivos.');
  }
  res.redirect('/cuenta');
});

router.post('/cuenta/eliminar', requireLogin, (req, res) => {
  if (req.user.role === 'admin' && get("SELECT COUNT(*) AS n FROM users WHERE role = 'admin'").n <= 1) {
    res.flash('error', 'Eres el único administrador: nombra a otro antes de borrar tu cuenta.');
    return res.redirect('/cuenta');
  }
  const u = get('SELECT password_hash FROM users WHERE id = ?', req.user.id);
  if (!verifyPassword(str(req.body.password, 200), u.password_hash)) {
    res.flash('error', 'Contraseña incorrecta: no se ha borrado la cuenta.');
    return res.redirect('/cuenta');
  }
  // Si es socio/a, se cancela antes el cobro recurrente en la pasarela
  const member = members.getMember(req.user.id);
  if (member && member.auto_renew) {
    try { payments.get(member.provider).cancel(member); } catch (e) { console.error('No se pudo cancelar en la pasarela', e); }
  }
  audit(req.user, 'baja_vecino', req.user.email);
  destroySession(req, res);
  run('DELETE FROM users WHERE id = ?', req.user.id);
  res.flash('ok', 'Tu cuenta se ha eliminado. Tus firmas y sugerencias se conservan sin vínculo a la cuenta.');
  res.redirect('/');
});

// ---------- Modo ruta: portal/s/<slug> (sin DNS comodín, o en pruebas) ----------
router.use('/s/:slug', (req, res, next) => {
  const space = get('SELECT * FROM spaces WHERE slug = ?', str(req.params.slug, 60).toLowerCase());
  if (!space) return res.status(404).render('error', { title: 'Espacio no encontrado', message: 'No existe ningún espacio con esa dirección.' });
  req.space = space;
  res.locals.base = `/s/${space.slug}`;
  next();
}, spaceRouter);

// ---------- Panel de administración ----------
router.use('/admin', adminRouter);

// Atajo: si un miembro de la junta entra en /panel
router.get('/panel', (req, res) => res.redirect(isStaff(req.user) ? '/admin' : '/'));

module.exports = router;
