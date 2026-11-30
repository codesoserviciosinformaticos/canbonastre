'use strict';
// Datos vivos del portal para la portada y los elementos automáticos del editor visual
const { get, all } = require('./db');
const members = require('./members');
const { itemState, parseConfig, fmtMoney } = require('./util');

function participation() {
  const spaces = all(`SELECT s.*,
      (SELECT COUNT(*) FROM items i WHERE i.space_id = s.id AND i.status = 'abierto') AS open_items
    FROM spaces s WHERE s.status = 'activo' ORDER BY s.title`);
  // Destacados: elementos abiertos ahora mismo en cualquier espacio
  const items = all(`SELECT i.*, s.slug, s.type, s.title AS space_title, s.color, s.status AS space_status,
      (SELECT COUNT(*) FROM signatures WHERE item_id = i.id AND confirmed_at IS NOT NULL) AS n_signatures,
      (SELECT COUNT(*) FROM ballots WHERE item_id = i.id) AS n_ballots
    FROM items i JOIN spaces s ON s.id = i.space_id
    WHERE s.status = 'activo' AND i.status = 'abierto'
    ORDER BY COALESCE(i.closes_at, '9999') ASC LIMIT 12`)
    .filter((i) => itemState(i, { status: i.space_status }) === 'abierto')
    .map((i) => ({ ...i, cfg: parseConfig(i, i.type) }));
  const openByType = {};
  for (const i of items) openByType[i.type] = (openByType[i.type] || 0) + 1;
  const community = {
    vecinos: get("SELECT COUNT(*) AS n FROM users WHERE status = 'activo'").n,
    socios: get("SELECT COUNT(*) AS n FROM members WHERE status = 'activo' AND current_period_end > ?", new Date().toISOString()).n,
    firmas: get('SELECT COUNT(*) AS n FROM signatures WHERE confirmed_at IS NOT NULL').n,
  };
  return { spaces, items, openByType, community, feeText: fmtMoney(members.feeCents()) };
}

const feeText = () => fmtMoney(members.feeCents());

/** Eventos para el elemento «Próximos eventos»: los próximos o, si no hay, los últimos */
function events(n) {
  const ag = require('./agenda');
  const up = ag.upcoming(n);
  return up.length ? { list: up, past: false } : { list: ag.past(n), past: true };
}

/** Subpáginas publicadas de una página (elemento «Tarjetas de subpáginas») */
function pages(parentSlug, n) {
  const i18n = require('./i18n');
  const p = get("SELECT id FROM pages WHERE slug = ? AND published = 1 AND kind = 'page'", parentSlug);
  if (!p) return [];
  return all("SELECT slug, title, title_ca, summary, summary_ca, hero_image FROM pages WHERE parent_id = ? AND published = 1 AND kind = 'page' ORDER BY position LIMIT ?", p.id, n).map((x) => i18n.page(x));
}

/** Subpáginas de una página por id (también enlaces), como las tarjetas automáticas de la ficha */
function children(pageId) {
  const i18n = require('./i18n'); const web = require('./web');
  return all('SELECT id, slug, title, title_ca, summary, summary_ca, hero_image, kind, url, url_ca FROM pages WHERE parent_id = ? AND published = 1 ORDER BY position, id', pageId)
    .map((c) => i18n.page(c)).map((c) => ({ ...c, href: web.hrefOf(c) })).filter((c) => c.href);
}
/** Menú lateral: las páginas hermanas (dentro del mismo apartado) */
function nav(pageId) {
  const i18n = require('./i18n'); const web = require('./web');
  const p = get('SELECT parent_id FROM pages WHERE id = ?', pageId);
  if (!p || !p.parent_id) return null;
  const parent = i18n.page(get('SELECT id, title, title_ca FROM pages WHERE id = ?', p.parent_id));
  const items = all('SELECT id, slug, title, title_ca, kind, url, url_ca FROM pages WHERE parent_id = ? AND published = 1 AND in_menu = 1 ORDER BY position, id', p.parent_id)
    .map((c) => i18n.page(c)).map((c) => ({ ...c, href: web.hrefOf(c) })).filter((c) => c.href);
  return items.length > 1 ? { title: parent.title, items } : null;
}

module.exports = { participation, feeText, events, pages, children, nav };
