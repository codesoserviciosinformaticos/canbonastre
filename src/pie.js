'use strict';
// Pie de página de la web: textos, columnas de enlaces, redes, barra inferior y colores.
// Se guarda en Ajustes (web_footer y web_footer_ca). Sin guardar: el pie de siempre.
const { getSetting } = require('./db');

const KINDS = {
  menu: 'Páginas del menú (automático)',
  participa: 'Participa: portal vecinal (automático)',
  contact: 'Contacto: dirección, teléfono y correo',
  links: 'Solo mis enlaces',
  text: 'Texto libre',
};
const MAX_COLS = 4;
const MAX_LINKS = 12;

const DEFAULT = () => ({
  about: 'Trabajamos para que nuestro barrio sea, día a día, un lugar mejor: actividades para todas las edades, fiestas, local social y la voz del barrio ante el Ayuntamiento de Piera.',
  logo: true, social: true,
  cols: [
    { title: 'La asociación', kind: 'menu', links: [] },
    { title: 'Participa', kind: 'participa', links: [] },
    { title: 'Contacto', kind: 'contact', text: "C/ de l'Associació, 12\nUrb. Can Bonastre · 08784 Piera (Barcelona)", links: [] },
  ],
  bottom: '', legal: true, cookies: true,
  bg: '', fg: '', accent: '', align: 'left',
});

const str = (v, max) => String(v == null ? '' : v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim().slice(0, max);
const color = (v) => (/^#[0-9a-f]{6}$/i.test(String(v || '')) ? String(v).toLowerCase() : '');
const link = (v) => {
  const u = str(v, 400);
  if (u === 'socios' || u === 'wa-socios' || /^space:(registro|votacion|peticion|sugerencias|socios)$/.test(u)) return u;
  if (/^https?:\/\/[^\s"'<>]+$/i.test(u) || /^(mailto:|tel:)[^\s"'<>]+$/i.test(u)) return u;
  if (/^\/(?!\/)[\w\-./?=&%#]*$/.test(u)) return u;
  if (/^#[a-z0-9-]{1,40}$/i.test(u)) return u;
  return '';
};

/** Valida lo que llega del editor */
function clean(raw) {
  let v = raw;
  if (typeof v === 'string') { try { v = JSON.parse(v); } catch { v = null; } }
  if (!v || typeof v !== 'object') return DEFAULT();
  const cols = (Array.isArray(v.cols) ? v.cols : []).slice(0, MAX_COLS).map((c) => ({
    title: str(c && c.title, 60),
    kind: Object.prototype.hasOwnProperty.call(KINDS, c && c.kind) ? c.kind : 'links',
    text: str(c && c.text, 600),
    links: (Array.isArray(c && c.links) ? c.links : []).slice(0, MAX_LINKS)
      .map((l) => ({ text: str(l && l.text, 80), href: link(l && l.href), ext: !!(l && l.ext) }))
      .filter((l) => l.text && l.href),
  }));
  return {
    about: str(v.about, 600), logo: v.logo !== false, social: v.social !== false,
    cols, bottom: str(v.bottom, 200), legal: v.legal !== false, cookies: v.cookies !== false,
    bg: color(v.bg), fg: color(v.fg), accent: color(v.accent), align: v.align === 'center' ? 'center' : 'left',
  };
}

const parse = (s) => { try { return s ? clean(JSON.parse(s)) : null; } catch { return null; } };

/** Pie guardado para un idioma (el catalán usa el castellano si no tiene el suyo). fresh = nunca guardado. */
function load(lang) {
  const own = lang === 'ca' ? parse(getSetting('web_footer_ca')) : null;
  const es = parse(getSetting('web_footer'));
  return { data: own || es || DEFAULT(), fresh: !(own || (lang !== 'ca' && es)), custom: !!(own || es) };
}

/** Datos listos para la plantilla: enlaces resueltos y estilo de colores */
function forView(lang, draft) {
  const web = require('./web');
  const f = draft ? clean(draft) : load(lang).data;
  const custom = !!draft || load(lang).custom;
  const st = [];
  if (f.bg) st.push('background:' + f.bg);
  if (f.fg) st.push('color:' + f.fg + ';--f-fg:' + f.fg);
  if (f.accent) st.push('--f-ac:' + f.accent);
  return {
    ...f, custom, style: st.join(';'),
    cols: f.cols.map((c) => ({ ...c, links: c.links.map((l) => {
      const href = l.href === 'wa-socios' ? l.href : web.resolveUrl(l.href) || l.href;
      return { ...l, href, ext: l.ext || web.isExternal(href) };
    }) })),
  };
}

module.exports = { KINDS, MAX_COLS, MAX_LINKS, DEFAULT, clean, load, forView };
