'use strict';
// Web de la asociación integrada en el portal: secciones (tabla pages), menú y portada.
const config = require('./config');
const { get, all, getSetting } = require('./db');
const i18n = require('./i18n');

const VIEW_COOKIE = 'vista';

/** Versión que ve el visitante. Ya solo existe la web completa (la «versión anterior» se retiró). */
function viewOf() { return 'web'; }

function firstSpaceUrl(type) {
  const s = get("SELECT slug FROM spaces WHERE type = ? AND status = 'activo' ORDER BY id LIMIT 1", type);
  return s ? config.spaceUrl(s.slug) : null;
}

/** URL final de un enlace del menú: externa, interna, 'socios' o 'space:<tipo>' */
function resolveUrl(url) {
  const u = String(url || '').trim();
  if (!u) return null;
  if (u === 'socios') return firstSpaceUrl('socios') || config.portalUrl('/hazte-socio');
  if (u.startsWith('space:')) return firstSpaceUrl(u.slice(6)) || null;
  if (/^https?:\/\//i.test(u)) return u;
  if (u.startsWith('/') && !u.startsWith('//')) return config.portalUrl(u);
  // Teléfono, correo y anclas de la misma página (#horarios)
  if (/^(tel:|mailto:)[^\s"'<>]+$/i.test(u) || /^#[\w-]+$/.test(u)) return u;
  return null;
}

const isExternal = (href) => /^https?:\/\//i.test(href || '') && !href.includes(config.baseDomain);

function hrefOf(p) {
  return p.kind === 'link' ? resolveUrl(p.url) : config.portalUrl('/web/' + p.slug);
}

/** Árbol del menú principal (solo secciones publicadas y marcadas para el menú) */
function menu() {
  const rows = all('SELECT id, slug, title, title_ca, parent_id, kind, url, url_ca FROM pages WHERE published = 1 AND in_menu = 1 ORDER BY position, id').map((p) => i18n.page(p));
  const byId = new Map(rows.map((r) => [r.id, { ...r, href: hrefOf(r), children: [] }]));
  const roots = [];
  for (const n of byId.values()) {
    if (!n.href) continue;
    n.external = isExternal(n.href);
    const parent = n.parent_id && byId.get(n.parent_id);
    if (parent) parent.children.push(n);
    else if (!n.parent_id) roots.push(n);
  }
  return roots;
}

/** Datos de la portada (carrusel, destacado, colaboradores) */
function home() {
  let h = {};
  try { h = JSON.parse(getSetting('web_home') || '{}') || {}; } catch { h = {}; }
  const ca = i18n.current() === 'ca';
  const fix = (s) => ({ ...s, title: (ca && s.title_ca) || s.title, text: (ca && s.text_ca) || s.text, button: (ca && s.button_ca) || s.button, cta: (ca && s.cta_ca) || s.cta, href: s && s.href ? resolveUrl(s.href) || s.href : null });
  return {
    slides: (h.slides || []).filter((s) => s && (s.image || s.video)).map(fix),
    car: (() => { const c = require('./carrusel').cleanCar(h.car); if (ca && c.eyebrow_ca) c.eyebrow = c.eyebrow_ca; return c; })(),
    featured: h.featured && h.featured.image ? fix(h.featured) : null,
    sponsors: (h.sponsors || []).filter(Boolean),
    raw: h,
  };
}

/** Rutas internas de contenido → URL del portal (en modo por IP quedan relativas) */
function absolutize(html) {
  if (config.singleHost) return html || '';
  return String(html || '').replace(/(href|src)="(\/(?!\/)[^"]*)"/g, (m, attr, p) => {
    if (attr === 'src' && p.startsWith('/static/')) return m;
    return `${attr}="${config.portalUrl(p)}"`;
  });
}

/** Un enlace que ocupa él solo un párrafo se pinta como botón (solo texto, sin imagen) */
function buttonize(html) {
  return String(html || '').replace(/<p>\s*(<a [^>]*>[^<]{1,80}<\/a>)\s*<\/p>/g, '<p class="w-p-btn">$1</p>');
}

// Enlaces internos/especiales de los bloques → URL real (también los de los elementos dentro de columnas)
function resolveBlocks(list) {
  const r = (h) => (h === 'wa-socios' ? h : h ? resolveUrl(h) : null);
  return (list || []).map((b) => ({ ...b, href: r(b.href),
    items: Array.isArray(b.items) ? b.items.map((i) => ({ ...i, href: r(i.href) })) : b.items,
    cols: Array.isArray(b.cols) ? b.cols.map((c) => (c && Array.isArray(c.widgets) ? { ...c, widgets: c.widgets.map((w) => ({ ...w, href: r(w.href), items: (w.type === 'slider' || w.type === 'list') && Array.isArray(w.items) ? w.items.map((x) => ({ ...x, href: r(x.href) })) : w.items })) } : c)) : b.cols }));
}

/** Bloques de la portada (ES o CA, con el castellano como respaldo). Sin guardar: las partes fijas en su orden de siempre. */
function homeBlocks(lang) {
  const blocks = require('./blocks');
  const raw = (lang === 'ca' && getSetting('web_home_blocks_ca')) || getSetting('web_home_blocks');
  if (raw) return blocks.parse(raw, { home: true });
  return Object.keys(blocks.HOME_PARTS).map((part) => ({ type: 'home', part, align: 'left', space: 'normal' }));
}

module.exports = { homeBlocks, resolveBlocks, buttonize, VIEW_COOKIE, viewOf, menu, home, resolveUrl, hrefOf, isExternal, absolutize, firstSpaceUrl };
