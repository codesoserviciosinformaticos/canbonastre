'use strict';
// Panel → Web y secciones: menú de la web de la asociación, contenido, portada e imágenes
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const config = require('../config');
const { get, all, run, tx, now, allSettings, getSetting, setSetting, audit } = require('../db');
const { str, int } = require('../util');
const { sanitize, toText } = require('../html');
const web = require('../web');

const router = express.Router();
const UPLOADS = path.join(config.dataDir, 'uploads');

const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,58}[a-z0-9])?$/;
// Rutas que ya usa el portal: una sección no puede llamarse así
const RESERVED_SLUGS = new Set(['admin', 'participa', 'cuenta', 'entrar', 'salir', 'registro', 'vista', 'media', 'static', 's', 'web', 'hazte-socio', 'sugerencias', 'privacidad', 'aviso-legal', 'cookies', 'colaborar', 'felino', 'agenda', 'local']);
// Destinos especiales para los enlaces del menú
const SPECIAL_LINKS = [
  { value: 'socios', label: 'Alta de socios (Hazte socio/a)' },
  { value: 'space:registro', label: 'Registro de vecinos' },
  { value: 'space:votacion', label: 'Votaciones del portal' },
  { value: 'space:peticion', label: 'Firmas del portal' },
  { value: 'space:sugerencias', label: 'Buzón de sugerencias del portal' },
  { value: '/participa', label: 'Inicio del portal vecinal' },
];

const slugify = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);

function validImage(u) {
  const v = str(u, 400);
  if (!v) return '';
  return /^(\/static\/img\/[\w./-]+|\/media\/[\w.-]+|https:\/\/[^\s"'<>]+)$/i.test(v) && !v.includes('..') ? v : null;
}
function validLink(u) {
  const v = str(u, 400);
  if (SPECIAL_LINKS.some((l) => l.value === v)) return v;
  if (/^https?:\/\/[^\s"'<>]+$/i.test(v)) return v;
  if (/^\/(?!\/)[\w\-./?=&%#]*$/.test(v)) return v;
  return null;
}

function tree() {
  const rows = all(`SELECT p.*, u.name AS editor FROM pages p LEFT JOIN users u ON u.id = p.updated_by ORDER BY p.position, p.id`);
  const roots = rows.filter((r) => !r.parent_id || !rows.some((x) => x.id === r.parent_id));
  return roots.map((r) => ({ ...r, children: rows.filter((c) => c.parent_id === r.id) }));
}

// Coloca la sección al final de sus hermanas
const nextPosition = (parentId) => (get('SELECT MAX(position) AS m FROM pages WHERE parent_id IS ?', parentId ?? null).m ?? -1) + 1;

// Las rutas con :id solo aceptan números (las demás, como /nueva o /portada, siguen su camino)
router.param('id', (req, res, next, id) => (/^\d{1,9}$/.test(id) ? next() : next('route')));
// Importar contenido de la web antigua (canbonastre.org)
router.use('/importar', require('./admin-contenido').importar);

// ---------- Menú y páginas (gestor del menú) ----------
// Plantillas para empezar una página nueva (se validan con blocks.parse como cualquier otro contenido)
const W = (type, extra) => ({ type, align: 'left', effect: 'fade-up', delay: 0, hover: 'none', hide: 'none', ...extra });
const ROW = (layout, cols, extra) => ({ type: 'row', layout, effect: 'none', bg: 'none', align: 'left', space: 'normal', width: 'boxed', gap: 'm', valign: 'top', tablet: 'auto', ...extra,
  cols: cols.map((widgets) => ({ widgets })) });
const TEMPLATES = {
  blank: { label: 'En blanco', desc: 'Empiezas desde cero', blocks: () => [] },
  text: { label: 'Texto', desc: 'Título y párrafos', blocks: (t) => [ROW('1', [[W('heading', { text: t, level: 'h2', size: 'l' }), W('text', { html: '<p>Escribe aquí el contenido de la página. Haz doble clic sobre el texto para editarlo directamente.</p>' })]], { width: 'narrow' })] },
  split: { label: 'Texto e imagen', desc: '1/2 texto + 1/2 foto', blocks: (t) => [ROW('1-1', [[W('heading', { text: t, level: 'h2', size: 'l' }), W('text', { html: '<p>Explica aquí de qué trata esta página.</p>' }), W('button', { text: 'Contacta con nosotros', href: '/web/contacto', style: 'primary', size: 'm' })], [W('image', { image: '', shape: 'rounded', ratio: '4-3', shadow: true, effect: 'slide-right' })]], { valign: 'center' })] },
  three: { label: 'Tres columnas', desc: '3 bloques con icono', blocks: (t) => [ROW('1-1-1', [
    [W('iconbox', { icon: '🏡', title: 'Primer punto', text: 'Una frase que lo explique.', boxed: true, hover: 'lift' })],
    [W('iconbox', { icon: '🤝', title: 'Segundo punto', text: 'Una frase que lo explique.', boxed: true, hover: 'lift', delay: 120 })],
    [W('iconbox', { icon: '🌳', title: 'Tercer punto', text: 'Una frase que lo explique.', boxed: true, hover: 'lift', delay: 240 })]], { title: t, align: 'center', bg: 'light', effect: 'fade-up' })] },
  landing: { label: 'Página completa', desc: 'Portada, texto, cifras y llamada', blocks: (t) => [
    { type: 'hero', effect: 'fade-up', bg: 'none', align: 'left', space: 'normal', title: t, text: 'Un texto breve que invite a seguir leyendo.', image: '', button: '', href: '', height: 'm' },
    ROW('2-1', [[W('heading', { text: 'Quiénes somos', level: 'h2', size: 'm' }), W('text', { html: '<p>Cuenta aquí la historia o el objetivo.</p>' })], [W('list', { icon: '✔', items: [{ text: 'Primer punto' }, { text: 'Segundo punto' }, { text: 'Tercer punto' }] })]], { valign: 'center' }),
    ROW('1-1-1', [[W('number', { number: '+300', label: 'familias socias', count: true, align: 'center' })], [W('number', { number: '50', label: 'años de asociación', count: true, align: 'center', delay: 120 })], [W('number', { number: '25 €', label: 'cuota anual', align: 'center', delay: 240 })]], { bg: 'dark' }),
    { type: 'cta', effect: 'fade-up', bg: 'red', align: 'left', space: 'normal', title: 'Hazte socio/a', text: 'Por muy poco al año, toda tu familia forma parte de la asociación.', button: 'Quiero ser socio/a', href: 'socios' }] },
};
const uniqueSlug = (base) => {
  let slug = slugify(base) || 'pagina';
  if (RESERVED_SLUGS.has(slug)) slug += '-web';
  let n = 2; const root = slug.slice(0, 56);
  while (get('SELECT id FROM pages WHERE slug = ?', slug)) slug = `${root}-${n++}`;
  return slug;
};

router.get('/', (req, res) => {
  res.locals.navSub = 'menu';
  const t = tree();
  res.render('admin/web-menu', { title: 'Menú y páginas', tree: t, SPECIAL_LINKS, templates: Object.fromEntries(Object.entries(TEMPLATES).map(([k, v]) => [k, { label: v.label, desc: v.desc }])),
    roots: t.map((r) => ({ id: r.id, title: r.title })), hrefOf: (p) => web.hrefOf(p) });
});
router.get('/portada', (req, res) => {
  res.locals.navSub = 'portada';
  const CR = require('../carrusel');
  const CBS = require('../../public/js/estilo-comun');
  const raw = web.home().raw;
  const esB = getSetting('web_home_blocks') ? blocksLib.parse(getSetting('web_home_blocks'), { home: true }) : [];
  const caB = getSetting('web_home_blocks_ca') ? blocksLib.parse(getSetting('web_home_blocks_ca'), { home: true }) : null;
  const fb = CR.fromBlocks(esB, caB);
  const carData = fb
    ? { source: 'blocks', car: CR.cleanCar(fb.car), slides: fb.slides }
    : { source: 'home', car: CR.cleanCar(raw.car), slides: (raw.slides || []).filter((x) => x && (x.image || x.video)) };
  Object.assign(carData, { max: CR.MAX_SLIDES, effects: CBS.EFFECTS, eases: CBS.EASES,
    videos: all("SELECT url, title, size, created_at FROM media WHERE mime LIKE 'video/%' ORDER BY created_at DESC LIMIT 60").filter((v) => CR.VIDEO.test(v.url)) });
  res.render('admin/web', { title: 'Portada y opciones de la web', s: allSettings(), home: raw, carData });
});

// Añadir al menú: página nueva (con plantilla) o enlace
router.post('/menu/nuevo', (req, res) => {
  const b = req.body;
  const title = str(b.title, 120);
  const kind = b.kind === 'link' ? 'link' : 'page';
  let parentId = int(b.parent_id, 0) || null;
  if (parentId && !get('SELECT id FROM pages WHERE id = ? AND parent_id IS NULL', parentId)) parentId = null;
  if (title.length < 2) { res.flash('error', 'Escribe el nombre que saldrá en el menú.'); return res.redirect('/admin/web#anadir'); }
  let url = null; let blocksJson = null; let content = null; let summary = null;
  if (kind === 'link') {
    url = validLink(b.link_special && b.link_special !== 'otra' ? b.link_special : b.url);
    if (!url) { res.flash('error', 'Indica a dónde lleva el enlace: una dirección que empiece por https:// o /, o una de la lista.'); return res.redirect('/admin/web#anadir'); }
  } else {
    const tpl = TEMPLATES[b.template] || TEMPLATES.text;
    const list = blocksLib.parse(JSON.stringify(tpl.blocks(title)));
    if (list.length) { blocksJson = JSON.stringify(list); content = sanitize(blocksLib.toHtml(list)); summary = blocksLib.summary(list); }
  }
  const slug = uniqueSlug(title);
  const r = run(`INSERT INTO pages (slug, title, parent_id, position, kind, url, summary, content, blocks, in_menu, published, updated_at, updated_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`, slug, title, parentId, nextPosition(parentId), kind, url, summary, content, blocksJson, kind === 'link' ? 1 : (b.publish ? 1 : 0), now(), req.user.id);
  audit(req.user, 'web_menu_nuevo', `${kind} ${slug}`);
  if (kind === 'link') { res.flash('ok', `Enlace «${title}» añadido al menú.`); return res.redirect('/admin/web#m' + r.lastInsertRowid); }
  res.flash('ok', `Página «${title}» creada${b.publish ? ' y publicada' : ' (oculta hasta que la publiques)'}. Ya puedes diseñarla.`);
  res.redirect(`/admin/web/${r.lastInsertRowid}/visual`);
});

// Guardar el orden y la jerarquía del menú (arrastrar y soltar). Dos niveles como máximo.
router.post('/menu/orden', (req, res) => {
  let items;
  try { items = JSON.parse(String(req.body.items || '[]')); } catch { items = null; }
  if (!Array.isArray(items) || items.length > 500) return res.status(400).json({ error: 'Datos no válidos.' });
  const all_ = all('SELECT id FROM pages');
  const known = new Set(all_.map((r) => r.id));
  const seen = new Set();
  const clean = [];
  for (const it of items) {
    const id = int(it && it.id, 0); const parent = int(it && it.parent, 0) || null;
    if (!known.has(id) || seen.has(id) || (parent && !known.has(parent)) || parent === id) return res.status(400).json({ error: 'Datos no válidos.' });
    seen.add(id); clean.push({ id, parent });
  }
  if (seen.size !== known.size) return res.status(400).json({ error: 'Falta alguna página: recarga la página y vuelve a intentarlo.' });
  const parents = new Set(clean.filter((c) => c.parent).map((c) => c.parent));
  if (clean.some((c) => c.parent && (parents.has(c.id) || clean.find((x) => x.id === c.parent).parent))) return res.status(400).json({ error: 'El menú solo admite dos niveles: un apartado y sus subapartados.' });
  tx(() => {
    const pos = new Map();
    for (const c of clean) {
      const k = c.parent || 0; const n = pos.get(k) || 0; pos.set(k, n + 1);
      run('UPDATE pages SET parent_id = ?, position = ? WHERE id = ?', c.parent, n, c.id);
    }
  });
  audit(req.user, 'web_menu_orden', null);
  res.json({ ok: true });
});

// Cambios rápidos desde el gestor: nombre, visible en el menú, publicada
router.post('/:id/rapido', (req, res) => {
  const page = get('SELECT * FROM pages WHERE id = ?', int(req.params.id));
  if (!page) return res.status(404).json({ error: 'No existe.' });
  const b = req.body;
  if (b.title !== undefined) {
    const t = str(b.title, 120);
    if (t.length < 2) return res.status(400).json({ error: 'El nombre es demasiado corto.' });
    run('UPDATE pages SET title = ? WHERE id = ?', t, page.id);
  }
  if (b.in_menu !== undefined) run('UPDATE pages SET in_menu = ? WHERE id = ?', b.in_menu === '1' ? 1 : 0, page.id);
  if (b.published !== undefined) run('UPDATE pages SET published = ? WHERE id = ?', b.published === '1' ? 1 : 0, page.id);
  run('UPDATE pages SET updated_at = ?, updated_by = ? WHERE id = ?', now(), req.user.id, page.id);
  audit(req.user, 'web_menu_rapido', page.slug);
  const p = get('SELECT id, title, in_menu, published FROM pages WHERE id = ?', page.id);
  res.json({ ok: true, page: p });
});

// ---------- Formulario ----------
function formLocals(page) {
  return {
    page,
    parents: all('SELECT id, title FROM pages WHERE parent_id IS NULL AND id IS NOT ? ORDER BY position, id', page && page.id ? page.id : null),
    hasChildren: page && page.id ? !!get('SELECT id FROM pages WHERE parent_id = ? LIMIT 1', page.id) : false,
    SPECIAL_LINKS,
    publicUrl: page && page.id ? web.hrefOf(page) : null,
    blockMeta: (() => { const b = require('../blocks'); return { types: b.TYPES, effects: b.EFFECTS, hovers: b.HOVERS, bgs: b.BGS, aligns: b.ALIGNS, spaces: b.SPACES, layouts: b.LAYOUTS, widgets: b.WIDGETS }; })(),
  };
}

router.get('/nueva', (req, res) => {
  const parent = int(req.query.padre, 0) || null;
  res.render('admin/web-form', { title: 'Nueva sección', ...formLocals({ kind: 'page', in_menu: 1, published: 1, parent_id: parent }) });
});

router.get('/:id', (req, res) => {
  res.locals.navSub = 'menu';
  const page = get('SELECT * FROM pages WHERE id = ?', int(req.params.id));
  if (!page) return res.redirect('/admin/web');
  res.render('admin/web-form', { title: page.title, ...formLocals(page) });
});

function readForm(b, existing) {
  const errors = [];
  const v = {
    title: str(b.title, 120),
    slug: slugify(str(b.slug, 80) || str(b.title, 120)),
    kind: b.kind === 'link' ? 'link' : 'page',
    parent_id: int(b.parent_id, 0) || null,
    in_menu: b.in_menu ? 1 : 0,
    published: b.published ? 1 : 0,
  };
  if (v.title.length < 2) errors.push('El título es obligatorio.');
  if (!SLUG_RE.test(v.slug)) errors.push('La dirección solo puede tener minúsculas, números y guiones.');
  else if (RESERVED_SLUGS.has(v.slug)) errors.push(`«${v.slug}» es una dirección reservada del portal.`);
  else if (get('SELECT id FROM pages WHERE slug = ? AND id IS NOT ?', v.slug, existing ? existing.id : null)) errors.push(`Ya hay otra sección con la dirección «${v.slug}».`);
  if (v.parent_id) {
    const parent = get('SELECT id, parent_id FROM pages WHERE id = ?', v.parent_id);
    if (!parent || parent.parent_id) errors.push('El menú padre no es válido (solo hay dos niveles).');
    if (existing && v.parent_id === existing.id) errors.push('Una sección no puede colgar de sí misma.');
    if (existing && get('SELECT id FROM pages WHERE parent_id = ? LIMIT 1', existing.id)) errors.push('Esta sección tiene subsecciones: no puede ir dentro de otro menú.');
  }
  if (v.kind === 'link') {
    const raw = b.link_special && b.link_special !== 'otra' ? b.link_special : b.url;
    v.url = validLink(raw);
    if (!v.url) errors.push('Indica a dónde lleva el enlace (una dirección que empiece por https:// o una de la lista).');
    v.content = existing ? existing.content : null;
    v.summary = existing ? existing.summary : null;
    v.blocks = existing ? existing.blocks : null;
  } else {
    v.url = null;
    // Editor por bloques: la página se guarda como lista de bloques y un HTML de respaldo
    const blocks = require('../blocks');
    const list = b.blocks !== undefined ? blocks.parse(b.blocks) : null;
    if (list && list.length) {
      v.blocks = JSON.stringify(list);
      v.content = sanitize(blocks.toHtml(list));
      v.summary = str(b.summary, 300) || blocks.summary(list);
    } else {
      v.blocks = null;
      v.content = sanitize(String(b.content || '').slice(0, 400_000));
      v.summary = str(b.summary, 300) || toText(v.content.replace(/^<h2>[\s\S]*?<\/h2>/, ''), 180);
    }
  }
  // Versión en catalán (opcional: si falta, la web muestra el castellano)
  v.title_ca = str(b.title_ca, 120) || null;
  v.summary_ca = str(b.summary_ca, 300) || null;
  v.url_ca = v.kind === 'link' ? (validLink(b.url_ca) || null) : null;
  v.content_ca = b.content_ca !== undefined ? (sanitize(String(b.content_ca || '').slice(0, 400_000)) || null) : (existing ? existing.content_ca : null);
  if (v.content_ca && !toText(v.content_ca).trim() && !/<img/.test(v.content_ca)) v.content_ca = null;
  const img = validImage(b.hero_image);
  if (img === null) errors.push('La imagen de cabecera no es válida: súbela con el botón o usa una dirección https://.');
  v.hero_image = img || null;
  return { v, errors };
}

router.post('/', (req, res) => {
  const { v, errors } = readForm(req.body, null);
  if (errors.length) {
    return res.status(422).render('admin/web-form', { title: 'Nueva sección', errors, ...formLocals({ ...v, content: v.content }) });
  }
  const r = run(`INSERT INTO pages (slug, title, parent_id, position, kind, url, summary, content, blocks, hero_image, in_menu, published, updated_at, updated_by, title_ca, summary_ca, content_ca, url_ca)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  v.slug, v.title, v.parent_id, nextPosition(v.parent_id), v.kind, v.url, v.summary, v.content, v.blocks, v.hero_image, v.in_menu, v.published, now(), req.user.id,
  v.title_ca, v.summary_ca, v.content_ca, v.url_ca);
  audit(req.user, 'web_seccion_nueva', v.slug);
  res.flash('ok', `Sección «${v.title}» creada${v.published ? ' y publicada' : ' como borrador'}.`);
  res.redirect('/admin/web/' + r.lastInsertRowid);
});

router.post('/:id', (req, res) => {
  const page = get('SELECT * FROM pages WHERE id = ?', int(req.params.id));
  if (!page) return res.redirect('/admin/web');
  const { v, errors } = readForm(req.body, page);
  if (errors.length) {
    return res.status(422).render('admin/web-form', { title: page.title, errors, ...formLocals({ ...page, ...v }) });
  }
  const position = (page.parent_id || null) === v.parent_id ? page.position : nextPosition(v.parent_id);
  run(`UPDATE pages SET slug = ?, title = ?, parent_id = ?, position = ?, kind = ?, url = ?, summary = ?, content = ?, blocks = ?, hero_image = ?,
    in_menu = ?, published = ?, updated_at = ?, updated_by = ?, title_ca = ?, summary_ca = ?, content_ca = ?, url_ca = ? WHERE id = ?`,
  v.slug, v.title, v.parent_id, position, v.kind, v.url, v.summary, v.content, v.blocks, v.hero_image, v.in_menu, v.published, now(), req.user.id,
  v.title_ca, v.summary_ca, v.content_ca, v.url_ca, page.id);
  audit(req.user, 'web_seccion_editada', v.slug);
  res.flash('ok', 'Cambios guardados.');
  res.redirect('/admin/web/' + page.id);
});

router.post('/:id/eliminar', (req, res) => {
  const page = get('SELECT * FROM pages WHERE id = ?', int(req.params.id));
  if (!page) return res.redirect('/admin/web');
  if (get('SELECT id FROM pages WHERE parent_id = ? LIMIT 1', page.id)) {
    res.flash('error', 'Esta sección tiene subsecciones. Muévelas o bórralas antes.');
    return res.redirect('/admin/web/' + page.id);
  }
  run('DELETE FROM pages WHERE id = ?', page.id);
  audit(req.user, 'web_seccion_borrada', page.slug);
  res.flash('ok', `«${page.title}» eliminada.`);
  res.redirect('/admin/web');
});

// Subir o bajar en el menú
router.post('/:id/mover', (req, res) => {
  const page = get('SELECT * FROM pages WHERE id = ?', int(req.params.id));
  if (page) {
    tx(() => {
      const sibs = all('SELECT id FROM pages WHERE parent_id IS ? ORDER BY position, id', page.parent_id ?? null);
      const i = sibs.findIndex((s) => s.id === page.id);
      const j = req.body.dir === 'arriba' ? i - 1 : i + 1;
      if (j >= 0 && j < sibs.length) [sibs[i], sibs[j]] = [sibs[j], sibs[i]];
      sibs.forEach((s, k) => run('UPDATE pages SET position = ? WHERE id = ?', k, s.id));
    });
  }
  res.redirect('/admin/web#m' + (page ? page.id : ''));
});

// Publicar / ocultar rápido desde el listado
router.post('/:id/publicar', (req, res) => {
  const page = get('SELECT id, published, slug FROM pages WHERE id = ?', int(req.params.id));
  if (page) {
    run('UPDATE pages SET published = ?, updated_at = ?, updated_by = ? WHERE id = ?', page.published ? 0 : 1, now(), req.user.id, page.id);
    audit(req.user, page.published ? 'web_seccion_ocultada' : 'web_seccion_publicada', page.slug);
  }
  res.redirect('/admin/web#m' + (page ? page.id : ''));
});

// =====================================================================
// Editor visual (tipo Elementor): la página real dentro de un lienzo editable
// =====================================================================
const blocksLib = require('../blocks');
const blockMeta = () => ({ types: blocksLib.TYPES, effects: blocksLib.EFFECTS, hovers: blocksLib.HOVERS, bgs: blocksLib.BGS, aligns: blocksLib.ALIGNS, spaces: blocksLib.SPACES, layouts: blocksLib.LAYOUTS, widgets: blocksLib.WIDGETS,
  pages: Object.fromEntries(all("SELECT slug, title FROM pages WHERE kind = 'page' AND parent_id IS NULL ORDER BY position, id").map((p) => [p.slug, p.title])),
  links: linkOptions() });
// Opciones del selector de enlaces del editor: páginas (con su apartado), acciones del portal y contacto
function linkOptions() {
  const rows = all("SELECT id, slug, title, parent_id FROM pages WHERE kind = 'page' ORDER BY position, id");
  const pages = [{ v: '/', t: 'Inicio (portada)', d: 0 }];
  rows.filter((p) => !p.parent_id).forEach((p) => { pages.push({ v: '/web/' + p.slug, t: p.title, d: 0 }); rows.filter((c) => c.parent_id === p.id).forEach((c) => pages.push({ v: '/web/' + c.slug, t: c.title, d: 1 })); });
  const s = allSettings();
  const actions = [{ v: 'socios', t: 'Hazte socio/a (alta de socios)' }, { v: 'wa-socios', t: 'WhatsApp de socios (solo lo ven los socios)' }, { v: '/participa', t: 'Portal vecinal (Participa)' },
    { v: 'space:votacion', t: 'Votaciones' }, { v: 'space:peticion', t: 'Firmas' }, { v: 'space:sugerencias', t: 'Sugerencias' }, { v: 'space:registro', t: 'Registro de vecinos' },
    { v: '/agenda', t: 'Agenda de eventos' }, { v: '/colonias-felinas', t: 'Mapa de colonias felinas' }, { v: '/cuenta', t: 'Mi cuenta' }];
  const contact = [];
  if (s.contact_phone) contact.push({ v: 'tel:+34' + String(s.contact_phone).replace(/[^0-9]/g, ''), t: 'Llamar al ' + s.contact_phone });
  if (s.contact_email) contact.push({ v: 'mailto:' + s.contact_email, t: 'Escribir a ' + s.contact_email });
  if (s.whatsapp_url) contact.push({ v: s.whatsapp_url, t: 'Grupo de WhatsApp de la urbanización' });
  if (s.facebook_url) contact.push({ v: s.facebook_url, t: 'Facebook de la asociación' });
  return { pages, actions, contact };
}
const blocksOf = (page) => {
  try { const b = page.blocks ? JSON.parse(page.blocks) : null; if (b && b.length) return b; } catch { /* vacío */ }
  // Al pasar una sección clásica a bloques se conserva su foto (en la vista clásica sale junto al texto)
  if (page.content && page.hero_image) return [{ type: 'image_text', effect: 'fade-up', bg: 'none', align: 'left', space: 'normal', image: page.hero_image, alt: '', side: 'left', html: page.content }];
  return page.content ? [{ type: 'text', effect: 'fade-up', bg: 'none', align: 'left', space: 'normal', width: 'narrow', html: page.content }] : [];
};
// Variables de la web (menú, colaboradores…) aunque quien edita esté viendo la versión anterior del portal
function webLocals(res) {
  Object.assign(res.locals, { webMode: true, webMenu: web.menu(), isExternal: web.isExternal, buttonize: web.buttonize, sponsors: web.home().sponsors });
}
// Enlaces internos/especiales → URL real (igual que en la página pública)
const resolveBlocks = (list) => web.resolveBlocks(list);

// Bloques de una sección en un idioma. En catalán, si aún no hay bloques, se parte del texto catalán o del castellano.
const blocksIn = (page, lang) => (lang === 'ca'
  ? blocksOf({ ...page, blocks: page.blocks_ca, content: page.content_ca || null }).length
    ? blocksOf({ ...page, blocks: page.blocks_ca, content: page.content_ca || null }) : blocksOf(page)
  : blocksOf(page));
const langOfReq = (req) => (((req.query && req.query.lang) || (req.body && req.body.lang)) === 'ca' ? 'ca' : 'es');

const headStyleOf = (page) => { try { return blocksLib.CBS.cleanHead(JSON.parse(page.head_style || '{}')); } catch { return {}; } };
// Cabecera de la página para el editor visual. Si no tiene subtítulo propio, se toma el primer título del texto (como en la web).
function headOf(page, lang) {
  const ca = lang === 'ca';
  const content = (ca && page.content_ca) || page.content || '';
  let lead = (ca ? page.lead_ca : page.lead) || null;
  if (!lead && !page.parent_id) { const m = content.match(/^<h2>([\s\S]*?)<\/h2>/); if (m) { const h = m[1].replace(/<[^>]*>/g, '').trim(); if (h.toLowerCase() !== String(page.title).toLowerCase()) lead = h; } }
  return { title: (ca && page.title_ca) || page.title, lead: lead || '', hero_image: page.hero_image || '', show_children: page.show_children !== 0, show_aside: page.show_aside !== 0,
    style: headStyleOf(page),
    has_children: !!get('SELECT id FROM pages WHERE parent_id = ? LIMIT 1', page.id) };
}

router.get('/:id/visual', (req, res) => {
  const page = get('SELECT * FROM pages WHERE id = ?', int(req.params.id));
  if (!page || page.kind !== 'page') return res.redirect('/admin/web');
  const lang = langOfReq(req);
  res.render('admin/web-visual', {
    title: 'Editor visual · ' + page.title, page, editLang: lang,
    data: { page: { id: page.id, title: page.title, published: !!page.published, url: web.hrefOf(page) + (lang === 'ca' ? '?lang=ca' : ''), lang,
      fresh: lang === 'ca' && !page.blocks_ca, head: headOf(page, lang) }, blocks: blocksIn(page, lang).map((b, i) => (i === 0 && b.html ? { ...b, html: stripLead(b.html, headOf(page, lang).lead) } : b)), meta: blockMeta() },
  });
});

// Lienzo: la sección con el diseño real, cargada dentro del editor (solo desde el propio portal)
router.get('/:id/lienzo', (req, res) => {
  const page = get('SELECT * FROM pages WHERE id = ?', int(req.params.id));
  if (!page) return res.status(404).send('');
  webLocals(res);
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Content-Security-Policy', String(res.getHeader('Content-Security-Policy') || '').replace("frame-ancestors 'none'", "frame-ancestors 'self'"));
  const lang = langOfReq(req);
  const i18n = require('../i18n');
  const parent = page.parent_id ? i18n.page(get('SELECT id, slug, title, title_ca, kind, url, url_ca FROM pages WHERE id = ?', page.parent_id), lang) : null;
  const kids = all('SELECT id, slug, title, title_ca, summary, summary_ca, hero_image, kind, url, url_ca FROM pages WHERE parent_id = ? AND published = 1 ORDER BY position, id', page.id)
    .map((c) => i18n.page(c, lang)).map((c) => ({ ...c, href: web.hrefOf(c) })).filter((c) => c.href);
  const siblings = parent ? all('SELECT id, slug, title, title_ca, kind, url, url_ca FROM pages WHERE parent_id = ? AND published = 1 AND in_menu = 1 ORDER BY position, id', parent.id)
    .map((c) => i18n.page(c, lang)).map((c) => ({ ...c, href: web.hrefOf(c) })).filter((c) => c.href) : [];
  const AUTO = { agenda: 'el calendario de la agenda', 'local-social': 'el formulario de reserva del local', 'can-bonastre-felino': 'el formulario de donación y el mapa de colonias', 'felino-donar': 'el formulario para hacerse padrino o madrina de Can Bonastre Felino', donaciones: 'el formulario de donación', colaboradores: 'el muro de logotipos y el formulario de colaboración' };
  const pg = i18n.page(page, lang);
  res.render('web/page-blocks', { title: page.title, webHome: true, page: { ...pg, lead: headOf(page, lang).lead }, parent, children: kids, siblings, draft: false,
    blocks: resolveBlocks(blocksIn(page, lang)), editing: true, autoForm: AUTO[page.slug] || null, donar: donarPreview(page) });
});

// Datos para la vista previa del formulario de donación en el editor (solo en la página Donaciones)
const donarPreview = (page) => { if (!page || page.slug !== 'donaciones') return null; const G = require('../gifts'); return { purposes: G.PURPOSES, min: G.MIN_CENTS, recurring: false, preview: true }; };

// Pinta los bloques (mientras se edita) sin guardar
router.post('/:id/lienzo/render', (req, res, next) => {
  const page = get('SELECT * FROM pages WHERE id = ?', int(req.params.id));
  if (!page) return res.status(404).send('');
  webLocals(res);
  const list = blocksLib.parse(req.body.blocks);
  res.render('web/_blocks', { blocks: resolveBlocks(list), editing: true, page, parent: null, donar: donarPreview(page) }, (err, html) => {
    if (err) return next(err);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ html, blocks: list });
  });
});

// El subtítulo pasa a la cabecera: se quita del primer bloque para no repetirlo
function stripLead(html, lead) {
  if (!lead) return html;
  const m = String(html).match(/^<h2>([\s\S]*?)<\/h2>/);
  return m && m[1].replace(/<[^>]*>/g, '').trim() === lead ? html.slice(m[0].length) : html;
}
// Cabecera enviada por el editor visual: título, subtítulo, foto y partes automáticas visibles
function saveHead(page, raw, lang) {
  let h = null;
  try { h = JSON.parse(String(raw || '')); } catch { return; }
  if (!h || typeof h !== 'object') return;
  const title = str(h.title, 120);
  const lead = str(h.lead, 200) || null;
  const img = validImage(h.hero_image);
  if (lang === 'ca') run('UPDATE pages SET title_ca = ?, lead_ca = ? WHERE id = ?', title || null, lead, page.id);
  else if (title.length >= 2) run('UPDATE pages SET title = ?, lead = ? WHERE id = ?', title, lead, page.id);
  if (img !== null) run('UPDATE pages SET hero_image = ? WHERE id = ?', img || null, page.id);
  run('UPDATE pages SET show_children = ?, show_aside = ? WHERE id = ?', h.show_children === false ? 0 : 1, h.show_aside === false ? 0 : 1, page.id);
  if (h.style && typeof h.style === 'object') { const st = blocksLib.CBS.cleanHead(h.style); run('UPDATE pages SET head_style = ? WHERE id = ?', Object.keys(st).length ? JSON.stringify(st) : null, page.id); }
}

// Guardar desde el editor visual
router.post('/:id/bloques', (req, res) => {
  const page = get('SELECT * FROM pages WHERE id = ?', int(req.params.id));
  if (!page || page.kind !== 'page') return res.status(404).json({ error: 'Sección no encontrada.' });
  saveHead(page, req.body.head, langOfReq(req));
  const list = blocksLib.parse(req.body.blocks);
  const published = req.body.published === '1' ? 1 : req.body.published === '0' ? 0 : page.published;
  if (langOfReq(req) === 'ca') {
    // Versión en catalán: no toca el castellano
    run('UPDATE pages SET blocks_ca = ?, content_ca = ?, summary_ca = ?, published = ?, updated_at = ?, updated_by = ? WHERE id = ?',
      list.length ? JSON.stringify(list) : null, list.length ? sanitize(blocksLib.toHtml(list)) : null, list.length ? blocksLib.summary(list) : null, published, now(), req.user.id, page.id);
    audit(req.user, 'web_editor_visual', `${page.slug} [ca] (${list.length} bloques)`);
    return res.json({ ok: true, blocks: list, published: !!published, savedAt: new Date().toISOString() });
  }
  run('UPDATE pages SET blocks = ?, content = ?, summary = ?, published = ?, updated_at = ?, updated_by = ? WHERE id = ?',
    list.length ? JSON.stringify(list) : null, sanitize(blocksLib.toHtml(list)), page.summary && page.summary !== (page._auto || '') ? page.summary : blocksLib.summary(list),
    published, now(), req.user.id, page.id);
  audit(req.user, 'web_editor_visual', `${page.slug} (${list.length} bloques)`);
  res.json({ ok: true, blocks: list, published: !!published, savedAt: new Date().toISOString() });
});

// ---------- Portada con el editor visual ----------
// La portada es una lista de bloques guardada en Ajustes (web_home_blocks / _ca). Las partes fijas son bloques «home».
const homeMeta = () => ({ ...blockMeta(), homeParts: blocksLib.HOME_PARTS });
const homeData = () => require('./portal').homeData();
router.get('/portada/visual', (req, res) => {
  const lang = langOfReq(req);
  const saved = lang === 'ca' ? !!getSetting('web_home_blocks_ca') : true;
  res.render('admin/web-visual', {
    title: 'Editor visual · Portada', page: { id: 'portada', title: 'Portada de la web', published: 1 }, editLang: lang,
    data: { page: { id: 'portada', home: true, title: 'Portada', published: true, url: '/' + (lang === 'ca' ? '?lang=ca' : ''), lang, fresh: !saved, head: {} },
      blocks: web.homeBlocks(lang), meta: homeMeta() },
  });
});
router.get('/portada/lienzo', (req, res) => {
  webLocals(res);
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Content-Security-Policy', String(res.getHeader('Content-Security-Policy') || '').replace("frame-ancestors 'none'", "frame-ancestors 'self'"));
  res.render('web/home', { title: null, webHome: true, ...homeData(), homeBlocks: resolveBlocks(web.homeBlocks(langOfReq(req))), editing: true });
});
router.post('/portada/lienzo/render', (req, res, next) => {
  webLocals(res);
  const list = blocksLib.parse(req.body.blocks, { home: true });
  res.render('web/_blocks', { ...homeData(), blocks: resolveBlocks(list), editing: true, page: null, parent: null }, (err, html) => {
    if (err) return next(err);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ html, blocks: list });
  });
});
router.post('/portada/bloques', (req, res) => {
  const lang = langOfReq(req);
  const list = blocksLib.parse(req.body.blocks, { home: true });
  setSetting(lang === 'ca' ? 'web_home_blocks_ca' : 'web_home_blocks', JSON.stringify(list));
  audit(req.user, 'web_editor_visual', `portada${lang === 'ca' ? ' [ca]' : ''} (${list.length} bloques)`);
  res.json({ ok: true, blocks: list, published: true, savedAt: new Date().toISOString() });
});

// ---------- Pie de página ----------
const pieLinks = () => [
  ...SPECIAL_LINKS,
  ...all('SELECT slug, title FROM pages WHERE published = 1 AND kind != \'link\' ORDER BY position, id').map((p) => ({ value: '/web/' + p.slug, label: 'Página: ' + p.title })),
  { value: '/participa', label: 'Portal vecinal' }, { value: '/cuenta', label: 'Mi cuenta' }, { value: '/agenda', label: 'Agenda' },
  { value: '/privacidad', label: 'Privacidad' }, { value: '/aviso-legal', label: 'Aviso legal' },
];
router.get('/pie', (req, res) => {
  const pie = require('../pie');
  const lang = req.query.lang === 'ca' ? 'ca' : 'es';
  const st = pie.load(lang);
  res.locals.navSub = 'pie';
  res.render('admin/web-pie', { title: 'Pie de página', lang, fresh: st.fresh, data: { footer: st.data, kinds: pie.KINDS, maxCols: pie.MAX_COLS, maxLinks: pie.MAX_LINKS, links: pieLinks(), def: pie.DEFAULT() } });
});
router.post('/pie', (req, res) => {
  const pie = require('../pie');
  const lang = req.body.lang === 'ca' ? 'ca' : 'es';
  if (req.body.reset === '1') {
    setSetting(lang === 'ca' ? 'web_footer_ca' : 'web_footer', '');
    audit(req.user, 'web_pie', `restaurado${lang === 'ca' ? ' [ca]' : ''}`);
    res.flash('ok', 'Pie de página restaurado al de siempre.');
  } else {
    const f = pie.clean(req.body.footer);
    setSetting(lang === 'ca' ? 'web_footer_ca' : 'web_footer', JSON.stringify(f));
    audit(req.user, 'web_pie', `guardado${lang === 'ca' ? ' [ca]' : ''} (${f.cols.length} columnas)`);
    res.flash('ok', 'Pie de página guardado: ya se ve así en toda la web.');
  }
  res.redirect('/admin/web/pie' + (lang === 'ca' ? '?lang=ca' : ''));
});
// Vista previa en directo (el formulario se envía a un iframe sin guardar nada)
router.post('/pie/vista', (req, res) => {
  const pie = require('../pie');
  const lang = req.body.lang === 'ca' ? 'ca' : 'es';
  res.set('X-Frame-Options', 'SAMEORIGIN');
  res.set('Content-Security-Policy', "default-src 'self'; img-src 'self' https: data:; style-src 'self' 'unsafe-inline'; script-src 'none'; frame-ancestors 'self'; form-action 'none'");
  res.render('admin/web-pie-vista', { footerData: pie.forView(lang, req.body.footer || '{}'), webMenu: web.menu(), sponsors: [] });
});

// ---------- Portada y opciones de la web ----------
router.post('/portada', (req, res) => {
  const b = req.body;
  const list = (k) => (Array.isArray(b[k]) ? b[k] : b[k] != null ? [b[k]] : []);
  const CR = require('../carrusel');
  let carJson = null;
  if (b.carousel_json) { try { carJson = JSON.parse(String(b.carousel_json)); } catch { carJson = null; } }
  const imgs = list('slide_image'); const titles = list('slide_title'); const texts = list('slide_text');
  const ctas = list('slide_cta'); const hrefs = list('slide_href');
  const titlesCa = list('slide_title_ca'); const textsCa = list('slide_text_ca'); const ctasCa = list('slide_cta_ca');
  const slides = [];
  const errors = [];
  if (carJson && Array.isArray(carJson.slides)) {
    carJson.slides.forEach((s, i) => {
      if (slides.length >= CR.MAX_SLIDES) return;
      const c = CR.cleanSlide(s, validImage, validLink);
      if (c) slides.push(c);
      else if (s && (s.image || s.video || s.title)) errors.push(`La diapositiva ${i + 1} necesita una imagen o un vídeo válido.`);
    });
  }
  for (let i = 0; !carJson && i < imgs.length && slides.length < 6; i++) {
    const image = validImage(imgs[i]);
    const title = str(titles[i], 120);
    if (!image && !title) continue;
    if (!image) { errors.push(`La imagen de la diapositiva ${i + 1} no es válida.`); continue; }
    slides.push({ image, title, text: str(texts[i], 240), cta: str(ctas[i], 60), href: validLink(hrefs[i]) || '',
      title_ca: str(titlesCa[i], 120), text_ca: str(textsCa[i], 240), cta_ca: str(ctasCa[i], 60) });
  }
  const fImage = validImage(b.featured_image);
  const featured = fImage && str(b.featured_title, 120)
    ? { image: fImage, title: str(b.featured_title, 120), text: str(b.featured_text, 300), href: validLink(b.featured_href) || '',
      title_ca: str(b.featured_title_ca, 120), text_ca: str(b.featured_text_ca, 300) }
    : null;
  const sponsors = String(b.sponsors || '').split(/\r?\n/).map((s) => validImage(s.trim())).filter(Boolean).slice(0, 40);
  if (errors.length) res.flash('error', errors.join(' '));
  const prev = web.home().raw;
  const car = carJson ? CR.cleanCar(carJson.car) : (prev.car || undefined);
  setSetting('web_home', JSON.stringify({ slides, featured, sponsors, car }));
  if (carJson) {
    for (const key of ['web_home_blocks', 'web_home_blocks_ca']) {
      if (!getSetting(key)) continue;
      const blist = blocksLib.parse(getSetting(key), { home: true });
      if (CR.toBlocks(blist, car, slides, key.endsWith('_ca') ? 'ca' : 'es')) setSetting(key, JSON.stringify(blocksLib.parse(JSON.stringify(blist), { home: true })));
    }
  }
  setSetting('contact_phone', str(b.contact_phone, 40));
  const fb = str(b.facebook_url, 300);
  setSetting('facebook_url', /^https:\/\/[^\s"'<>]+$/i.test(fb) ? fb : '');
  // Enlaces de invitación de WhatsApp: se guarda solo la invitación (sin los parámetros de seguimiento ?s=…&p=…)
  for (const k of ['whatsapp_url', 'whatsapp_felino_url', 'whatsapp_socios_url']) {
    const m = /^https:\/\/(chat\.whatsapp\.com|wa\.me)\/[\w-]+/i.exec(str(b[k], 300));
    setSetting(k, m ? m[0] : '');
  }
  audit(req.user, 'web_portada', null);
  if (!errors.length) res.flash('ok', 'Portada y opciones de la web guardadas.');
  res.redirect('/admin/web/portada');
});

// ---------- Subida de imágenes (desde el editor; cuerpo binario) ----------
const MAGIC = [
  { ext: 'png', test: (b) => b.length > 8 && b.readUInt32BE(0) === 0x89504e47 },
  { ext: 'jpg', test: (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { ext: 'gif', test: (b) => b.length > 6 && /^GIF8[79]a$/.test(b.subarray(0, 6).toString('latin1')) },
  { ext: 'webp', test: (b) => b.length > 12 && b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP' },
];
router.post('/imagen', (req, res) => {
  const buf = req.body;
  if (!Buffer.isBuffer(buf) || !buf.length) return res.status(400).json({ error: 'Elige una imagen PNG, JPG, WebP o GIF (máximo 6 MB).' });
  const kind = MAGIC.find((m) => m.test(buf));
  if (!kind) return res.status(400).json({ error: 'El archivo no es una imagen válida (PNG, JPG, WebP o GIF).' });
  fs.mkdirSync(UPLOADS, { recursive: true });
  const name = `${new Date().toISOString().slice(0, 10)}-${crypto.randomBytes(8).toString('hex')}.${kind.ext}`;
  fs.writeFileSync(path.join(UPLOADS, name), buf);
  run('INSERT OR IGNORE INTO media (url, title, mime, size, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    '/media/' + name, str(req.get('x-file-name') ? decodeURIComponent(req.get('x-file-name')) : '', 200).replace(/\.[a-z0-9]+$/i, ''), 'image/' + (kind.ext === 'jpg' ? 'jpeg' : kind.ext), buf.length, req.user.id, now());
  audit(req.user, 'web_imagen_subida', name);
  res.json({ url: '/media/' + name });
});

const VIDEO_MAGIC = [
  { ext: 'mp4', mime: 'video/mp4', test: (b) => b.length > 12 && b.subarray(4, 8).toString('latin1') === 'ftyp' },
  { ext: 'webm', mime: 'video/webm', test: (b) => b.length > 4 && b.readUInt32BE(0) === 0x1a45dfa3 },
];
router.post('/video', (req, res) => {
  const buf = req.body;
  if (!Buffer.isBuffer(buf) || !buf.length) return res.status(400).json({ error: 'Elige un vídeo MP4 o WebM (máximo 40 MB).' });
  const kind = VIDEO_MAGIC.find((m) => m.test(buf));
  if (!kind) return res.status(400).json({ error: 'El archivo no es un vídeo MP4 o WebM válido.' });
  fs.mkdirSync(UPLOADS, { recursive: true });
  const name = `${new Date().toISOString().slice(0, 10)}-${crypto.randomBytes(8).toString('hex')}.${kind.ext}`;
  fs.writeFileSync(path.join(UPLOADS, name), buf);
  run('INSERT OR IGNORE INTO media (url, title, mime, size, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    '/media/' + name, str(req.get('x-file-name') ? decodeURIComponent(req.get('x-file-name')) : '', 200).replace(/\.[a-z0-9]+$/i, ''), kind.mime, buf.length, req.user.id, now());
  audit(req.user, 'web_video_subido', name);
  res.json({ url: '/media/' + name });
});

module.exports = router;
