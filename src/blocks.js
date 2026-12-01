'use strict';
/*
 * Bloques de las secciones de la web (editor por bloques del panel).
 * Cada bloque: { type, effect, bg, ...campos }. Todo lo que llega del navegador se valida aquí:
 * tipos y campos en lista blanca, textos con longitud máxima, HTML saneado e imágenes/enlaces comprobados.
 */
const { sanitize, toText } = require('./html');
const CBS = require('../public/js/estilo-comun');

const EFFECTS = CBS.EFFECTS;
const HOVERS = CBS.HOVERS;
const BGS = { none: 'Sin fondo', light: 'Suave', dark: 'Oscuro', red: 'Color principal (degradado)', brand: 'Color principal (liso)', gradient: 'Degradado propio', image: 'Imagen de fondo' };

const TYPES = {
  row: 'Sección con columnas',
  hero: 'Portada con imagen',
  text: 'Texto',
  image_text: 'Imagen y texto',
  cards: 'Tarjetas',
  gallery: 'Galería de fotos',
  stats: 'Cifras destacadas',
  quote: 'Cita',
  cta: 'Llamada a la acción',
  columns: 'Columnas de texto',
  button: 'Botón',
  spacer: 'Separador / espacio',
};
// Partes fijas de la portada: se pueden colocar, ordenar o quitar como un bloque más (solo en la portada)
const HOME_PARTS = { carrusel: 'Carrusel de portada', participa: 'Accesos a Participa', intro: 'Quiénes somos', socio: 'Hazte socio/a', servicios: 'Qué hacemos', destacado: 'Destacado (fiestas)', agenda: 'Próximos eventos', decide: 'Decide con nosotros', entidades: 'Entidades del barrio', contacto: 'Franja de contacto' };
const ALIGNS = { left: 'Izquierda', center: 'Centrado', right: 'Derecha' };

// Distribuciones de columnas (fracciones del ancho). Responsive: en tableta las de 3-4 columnas pasan a 2 por fila; en móvil, una debajo de otra.
const LAYOUTS = {
  '1': '1 columna', '1-1': '1/2 + 1/2', '1-1-1': '1/3 + 1/3 + 1/3', '1-1-1-1': '4 × 1/4',
  '2-1': '2/3 + 1/3', '1-2': '1/3 + 2/3', '3-1': '3/4 + 1/4', '1-3': '1/4 + 3/4', '1-2-1': '1/4 + 1/2 + 1/4', '2-1-1': '1/2 + 1/4 + 1/4', '1-1-2': '1/4 + 1/4 + 1/2',
};
// Elementos que se colocan dentro de las columnas
const WIDGETS = {
  heading: 'Título', text: 'Texto', image: 'Imagen', button: 'Botón', iconbox: 'Icono con texto', number: 'Cifra', list: 'Lista con iconos',
  quote: 'Cita', video: 'Vídeo (YouTube / Vimeo)', divider: 'Línea', spacer: 'Espacio',
  slider: 'Carrusel de fotos', card: 'Tarjeta con foto', participa: 'Accesos a Participa (automático)', events: 'Próximos eventos (automático)',
  items: 'Votaciones y firmas abiertas (automático)', pages: 'Tarjetas de subpáginas (automático)', aside: 'Barra lateral: menú, socio o contacto',
  donar: 'Formulario de donación (automático)',
};
// Iconos dibujados (además de los emojis) para «Icono con texto»
const SVG_ICONS = Object.fromEntries(Object.keys(require('../public/js/estilo-comun').ICONS).map((k) => [k, 1]));
const SPACES = { none: 'Sin espacio', compact: 'Compacto', normal: 'Normal', wide: 'Amplio', top: 'Solo arriba', bottom: 'Solo abajo' };

const str = (v, max) => String(v == null ? '' : v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim().slice(0, max);
const img = (v) => {
  const u = str(v, 400);
  return /^(\/static\/img\/[\w./-]+|\/media\/[\w.-]+|https:\/\/[^\s"'<>]+)$/i.test(u) && !u.includes('..') ? u : '';
};
const link = (v) => {
  const u = str(v, 400);
  if (u === 'socios' || u === 'wa-socios' || /^space:(registro|votacion|peticion|sugerencias|socios)$/.test(u)) return u;
  if (/^https?:\/\/[^\s"'<>]+$/i.test(u) || /^(mailto:|tel:)[^\s"'<>]+$/i.test(u)) return u;
  if (/^\/(?!\/)[\w\-./?=&%#]*$/.test(u)) return u;
  if (/^#[a-z0-9-]{1,40}$/i.test(u)) return u;
  return '';
};
// Estilo propio de un elemento (pestañas «Estilo» y «Avanzado» del editor). Solo se guarda lo que se ha cambiado.
function styleOf(w) {
  const o = {};
  const c = (k) => { const v = color(w[k]); if (v) o[k] = v; };
  const n = (k, min, max) => { if (w[k] === '' || w[k] == null) return; const v = parseInt(w[k], 10); if (Number.isFinite(v) && v !== 0) o[k] = Math.max(min, Math.min(max, v)); };
  c('s_color'); c('s_bg'); c('s_bc'); c('btn_bg'); c('btn_fg');
  n('s_fs', 10, 120); n('s_mt', -200, 300); n('s_mb', -200, 300); n('s_pad', 0, 120); n('s_rad', 0, 80); n('s_bw', 0, 12); n('s_maxw', 0, 1600); n('btn_rad', 0, 60);
  if (w.s_shadow && { s: 1, m: 1, l: 1 }[w.s_shadow]) o.s_shadow = w.s_shadow;
  if (w.s_weight && { 300: 1, 400: 1, 600: 1, 700: 1, 800: 1, 900: 1 }[w.s_weight]) o.s_weight = String(w.s_weight);
  // Tipografía
  if (w.s_font && CBS.FONTS[w.s_font]) o.s_font = w.s_font;
  n('s_lh', 80, 300); n('s_ls', -10, 60);
  if (w.s_tt && { upper: 1, lower: 1, cap: 1 }[w.s_tt]) o.s_tt = w.s_tt;
  if (w.s_it) o.s_it = true;
  if (w.s_ts && CBS.TSHADOWS[w.s_ts]) o.s_ts = w.s_ts;
  // Fondo en degradado, borde, opacidad, filtros y giro
  c('s_bg2'); n('s_ga', 1, 360);
  if (w.s_bs && { dashed: 1, dotted: 1, double: 1 }[w.s_bs]) o.s_bs = w.s_bs;
  { const v = parseInt(w.s_op, 10); if (Number.isFinite(v) && v >= 0 && v < 100) o.s_op = Math.max(5, v); }
  n('s_gray', 0, 100); n('s_sepia', 0, 100); n('s_blur', 0, 20); n('s_rot', -180, 180);
  { const v = parseInt(w.s_bri, 10); if (Number.isFinite(v) && v !== 100) o.s_bri = Math.max(20, Math.min(200, v)); }
  { const v = parseInt(w.s_sat, 10); if (Number.isFinite(v) && v !== 100) o.s_sat = Math.max(0, Math.min(300, v)); }
  // Movimiento: duración y curva de la entrada, transición del ratón y animación en bucle
  n('s_dur', 150, 4000); n('s_hdur', 100, 2000);
  if (w.s_ease && CBS.EASE_CSS[w.s_ease]) o.s_ease = w.s_ease;
  if (w.s_loop && CBS.LOOPS[w.s_loop]) o.s_loop = w.s_loop;
  const a = str(w.anchor, 40).toLowerCase().replace(/[^a-z0-9-]/g, ''); if (a) o.anchor = a;
  return o;
}
const pick = (v, obj, def) => (Object.prototype.hasOwnProperty.call(obj, v) ? v : def);
const color = (v) => (/^#[0-9a-f]{6}$/i.test(String(v || '')) ? String(v).toLowerCase() : '');
const num = (v, min, max, def) => { const n = parseInt(v, 10); return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : def; };
// Vídeo: solo YouTube y Vimeo, guardando el identificador (se pinta con la versión sin cookies)
function videoOf(u) {
  const s = str(u, 300);
  let m = s.match(/(?:youtube\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/)|youtu\.be\/)([\w-]{11})/i);
  if (m) return { provider: 'youtube', id: m[1] };
  m = s.match(/vimeo\.com\/(?:video\/)?(\d{6,12})/i);
  if (m) return { provider: 'vimeo', id: m[1] };
  return null;
}
function cleanWidget(w) {
  if (!w || typeof w !== 'object' || !WIDGETS[w.type]) return null;
  const out = { type: w.type, align: pick(w.align, ALIGNS, 'left'), effect: pick(w.effect, EFFECTS, 'none'), delay: num(w.delay, 0, 1500, 0),
    hover: pick(w.hover, HOVERS, 'none'), hide: pick(w.hide, { none: 1, mobile: 1, desktop: 1 }, 'none') };
  switch (w.type) {
    case 'heading':
      Object.assign(out, { eyebrow: str(w.eyebrow, 80), eyebrow_color: pick(w.eyebrow_color, { main: 1, gold: 1, light: 1 }, 'main'), text: str(w.text, 200), level: pick(w.level, { h2: 1, h3: 1, h4: 1 }, 'h2'), size: pick(w.size, { s: 1, m: 1, sec: 1, l: 1, xl: 1 }, 'm'), color: color(w.color) });
      break;
    case 'text':
      Object.assign(out, { html: sanitize(String(w.html || '').slice(0, 100_000)), style: pick(w.style, { normal: 1, lead: 1, muted: 1, small: 1 }, 'normal'), image: img(w.image), image_side: pick(w.image_side, { right: 1, left: 1 }, 'right') });
      break;
    case 'image':
      Object.assign(out, { image: img(w.image), alt: str(w.alt, 200), caption: str(w.caption, 200), href: link(w.href), shape: pick(w.shape, { square: 1, rounded: 1, circle: 1 }, 'rounded'),
        ratio: pick(w.ratio, { auto: 1, '1-1': 1, '4-3': 1, '16-9': 1, '3-4': 1 }, 'auto'), shadow: !!w.shadow, badge: str(w.badge, 40), badge_text: str(w.badge_text, 80), maxw: num(w.maxw, 0, 1600, 0) });
      break;
    case 'button':
      Object.assign(out, { text: str(w.text, 60), href: link(w.href), style: pick(w.style, { primary: 1, gold: 1, outline: 1, dark: 1, light: 1, glass: 1, wa: 1, 'ghost-light': 1 }, 'primary'), size: pick(w.size, { s: 1, m: 1, l: 1 }, 'm'), full: !!w.full, inline: !!w.inline });
      break;
    case 'iconbox':
      Object.assign(out, { icon: SVG_ICONS[w.icon] ? w.icon : str(w.icon, 8), title: str(w.title, 120), text: str(w.text, 500), href: link(w.href), boxed: !!w.boxed,
        style: pick(w.style, { plain: 1, boxed: 1, feature: 1 }, w.boxed ? 'boxed' : 'plain'), more: str(w.more, 60) });
      break;
    case 'number':
      Object.assign(out, { number: str(w.number, 20), label: str(w.label, 120), count: !!w.count });
      break;
    case 'list': {
      // Cada punto: texto, título en negrita, icono propio y enlace (todo opcional menos el texto o el título)
      const ico = (v) => (SVG_ICONS[v] ? v : str(v, 8));
      Object.assign(out, {
        style: pick(w.style, { icons: 1, circle: 1, checks: 1, numbers: 1, cards: 1 }, 'icons'), icon: ico(w.icon) || '✔',
        icon_color: color(w.icon_color), icon_bg: color(w.icon_bg), icon_size: w.icon_size ? num(w.icon_size, 12, 48, 16) : 0,
        gap: pick(w.gap, { s: 1, m: 1, l: 1 }, 'm'), cols: pick(String(w.cols || '1'), { 1: 1, 2: 1, 3: 1 }, '1'), sep: !!w.sep, bold: !!w.bold,
        items: list(w.items, 40).map((i) => {
          if (i == null) return null;
          if (typeof i !== 'object') i = { text: i };
          const it = { text: str(i.text, 300) };
          const t = str(i.title, 120); if (t) it.title = t;
          const c = ico(i.icon); if (c) it.icon = c;
          const h = link(i.href); if (h) it.href = h;
          return it;
        }).filter(Boolean),
      });
      break;
    }
    case 'quote':
      Object.assign(out, { text: str(w.text, 600), author: str(w.author, 120) });
      break;
    case 'video': {
      const v = videoOf(w.url);
      Object.assign(out, { url: str(w.url, 300), provider: v ? v.provider : '', vid: v ? v.id : '' });
      break;
    }
    case 'divider':
      Object.assign(out, { style: pick(w.style, { solid: 1, dashed: 1, dotted: 1 }, 'solid'), width: pick(w.width, { '25': 1, '50': 1, '100': 1 }, '100'), color: color(w.color) });
      break;
    case 'spacer':
      Object.assign(out, { size: num(w.size, 8, 200, 32) });
      break;
    case 'slider':
      Object.assign(out, { eyebrow: str(w.eyebrow, 80), height: pick(w.height, { s: 1, m: 1, l: 1, xl: 1, full: 1 }, 'l'), socio: w.socio !== false, socio_text: str(w.socio_text, 40),
        // Tiempos: cuánto se queda cada foto, cuánto tarda el cambio, reproducción automática y pausa al pasar el ratón
        interval: num(w.interval, 1500, 30000, 6500), speed: num(w.speed, 0, 4000, 900), auto: w.auto !== false, hover_pause: w.hover_pause !== false,
        trans: pick(w.trans, { fade: 1, slide: 1, 'slide-up': 1, zoom: 1, 'zoom-out': 1, blur: 1, none: 1 }, 'fade'),
        img_fx: pick(w.img_fx, { zoomout: 1, zoomin: 1, panl: 1, panr: 1, none: 1 }, 'zoomout'),
        // Capa de color sobre las fotos
        ov: pick(w.ov, { grad: 1, solid: 1, bottom: 1, none: 1 }, 'grad'), ov_color: color(w.ov_color), ov_op: w.ov_op === '' || w.ov_op == null ? null : num(w.ov_op, 0, 100, null),
        // Texto: posición y cómo entra cada parte (título, texto y botones), con su velocidad y el escalonado entre ellas
        t_align: pick(w.t_align, ALIGNS, 'left'), t_valign: pick(w.t_valign, { top: 1, center: 1, bottom: 1 }, 'center'),
        fx_title: pick(w.fx_title, EFFECTS, 'none'), fx_text: pick(w.fx_text, EFFECTS, 'none'), fx_btn: pick(w.fx_btn, EFFECTS, 'none'),
        fx_speed: num(w.fx_speed, 150, 4000, 800), fx_step: num(w.fx_step, 0, 2000, 200), fx_ease: pick(w.fx_ease, CBS.EASE_CSS, ''),
        // Navegación
        arrows: !!w.arrows, dots: w.dots !== false, progress: !!w.progress, swipe: w.swipe !== false,
        items: list(w.items, 12).map((x) => ({ image: img(x && x.image), title: str(x && x.title, 160), text: str(x && x.text, 400), button: str(x && x.button, 60), href: link(x && x.href),
          dur: num(x && x.dur, 0, 60, 0), pos: pick(x && x.pos, { center: 1, top: 1, bottom: 1, left: 1, right: 1 }, 'center'),
          // Vídeo de fondo subido al portal (MP4/WebM), texto colocado a mano, tamaños, color, caja y opacidades
          video: slideVideo(x && x.video), vrate: Math.round(fnum(x && x.vrate, 0.25, 2, 1) * 4) / 4 || 1, vmob: !!(x && x.vmob), free: !!(x && x.free), x: fnum(x && x.x, 0, 100, 30), y: fnum(x && x.y, 0, 100, 50), bw: fnum(x && x.bw, 20, 95, 46),
          ts: num(x && x.ts, 0, 120, 0), xs: num(x && x.xs, 0, 48, 0), tc: color(x && x.tc), ta: pick(x && x.ta, { left: 1, center: 1, right: 1 }, ''),
          box: pick(x && x.box, { none: 1, dark: 1, light: 1, glass: 1 }, 'none'), io: num(x && x.io, 10, 100, 100),
          oo: !x || x.oo === '' || x.oo == null ? null : num(x.oo, 0, 100, null),
          // Botones: tamaño, estilo del principal y del de socio, distribución, orden y ocultar el de socio
          bs: pick(x && x.bs, { s: 1, m: 1, l: 1, xl: 1 }, 'l'), bst: pick(x && x.bst, { primary: 1, gold: 1, outline: 1, light: 1, dark: 1 }, 'primary'), sst: pick(x && x.sst, { primary: 1, gold: 1, outline: 1, light: 1, dark: 1 }, 'gold'),
          blay: pick(x && x.blay, { row: 1, col: 1, full: 1 }, 'row'), bswap: !!(x && x.bswap), hso: !!(x && x.hso) })).filter((x) => x.image || x.video || x.title) });
      break;
    case 'card':
      Object.assign(out, { image: img(w.image), title: str(w.title, 120), text: str(w.text, 400), href: link(w.href) });
      break;
    case 'participa':
    case 'donar':
      break;
    case 'aside':
      Object.assign(out, { part: pick(w.part, { nav: 1, socio: 1, contact: 1 }, 'socio') });
      break;
    case 'events':
    case 'items':
    case 'pages':
      Object.assign(out, { eyebrow: str(w.eyebrow, 80), title: str(w.title, 160), intro: str(w.intro, 300), button: str(w.button, 60), href: link(w.href), count: num(w.count, 1, 12, w.type === 'items' ? 6 : 3) });
      if (w.type === 'pages') out.parent = str(w.parent, 60).toLowerCase().replace(/[^a-z0-9-]/g, '');
      if (w.type === 'items') out.stats = w.stats !== false;
      break;
    default: return null;
  }
  return Object.assign(out, styleOf(w));
}
const list = (v, max) => (Array.isArray(v) ? v.slice(0, max) : []);
// Número con un decimal (posición del texto en %)
const fnum = (v, min, max, def) => { const n = Number(v); return Number.isFinite(n) ? Math.max(min, Math.min(max, Math.round(n * 10) / 10)) : def; };
// Vídeo de fondo del carrusel: solo archivos subidos al portal
const slideVideo = (v) => { const s = str(v, 200); return /^\/media\/[\w.-]+\.(mp4|webm)$/i.test(s) && !s.includes('..') ? s : ''; };

function clean(b) {
  if (!b || typeof b !== 'object' || !TYPES[b.type]) return null;
  const out = { type: b.type, effect: pick(b.effect, EFFECTS, 'fade-up'), bg: pick(b.bg, BGS, 'none'),
    align: pick(b.align, ALIGNS, 'left'), space: pick(b.space, SPACES, 'normal') };
  switch (b.type) {
    case 'row': {
      const layout = pick(b.layout, LAYOUTS, '1-1');
      const n = layout.split('-').length;
      const cols = list(b.cols, 4);
      Object.assign(out, {
        layout, bg_image: img(b.bg_image), overlay: num(b.overlay, 0, 90, 40), bg_color: color(b.bg_color), text_color: pick(b.text_color, { auto: 1, light: 1, dark: 1 }, 'auto'),
        width: pick(b.width, { boxed: 1, full: 1, narrow: 1 }, 'boxed'), gap: pick(b.gap, { none: 1, s: 1, m: 1, l: 1 }, 'm'), valign: pick(b.valign, { top: 1, center: 1, bottom: 1 }, 'top'),
        tablet: pick(b.tablet, { auto: 1, stack: 1, keep: 1 }, 'auto'), reverse: !!b.reverse, hide: pick(b.hide, { none: 1, mobile: 1, desktop: 1 }, 'none'), anchor: str(b.anchor, 40).toLowerCase().replace(/[^a-z0-9-]/g, ''),
        pt: b.pt === '' || b.pt == null ? null : num(b.pt, 0, 400, null), pb: b.pb === '' || b.pb == null ? null : num(b.pb, 0, 400, null), minh: num(b.minh, 0, 1200, 0), cw: num(b.cw, 0, 1800, 0),
        bg_color2: color(b.bg_color2), bg_angle: num(b.bg_angle, 0, 360, 135), ov_color: color(b.ov_color), bg_fixed: !!b.bg_fixed, bg_zoom: !!b.bg_zoom,
        bg_pos: pick(b.bg_pos, { center: 1, top: 1, bottom: 1 }, 'center'),
        div_top: pick(b.div_top, CBS.DIVIDERS, ''), div_bot: pick(b.div_bot, CBS.DIVIDERS, ''), div_tc: color(b.div_tc), div_bc: color(b.div_bc), div_h: num(b.div_h, 20, 200, 70), div_flip: !!b.div_flip,
        r_font: pick(b.r_font, CBS.FONTS, ''), r_hfont: pick(b.r_hfont, CBS.FONTS, ''), r_color: color(b.r_color), r_anim: pick(b.r_anim, EFFECTS, 'none'), r_rad: num(b.r_rad, 0, 80, 0), r_mx: num(b.r_mx, 0, 200, 0), r_shadow: pick(b.r_shadow, { '': 1, s: 1, m: 1, l: 1 }, ''),
        title: str(b.title, 160), audience: pick(b.audience, { all: 1, members: 1, nonmembers: 1, guests: 1, users: 1 }, 'all'), overlap: !!b.overlap,
        cols: Array.from({ length: n }, (_, i) => ({ widgets: list(cols[i] && cols[i].widgets, 30).map(cleanWidget).filter(Boolean), boxed: !!(cols[i] && cols[i].boxed) })),
      });
      if (out.bg === 'image' && !out.bg_image) out.bg = 'none';
      break;
    }
    case 'hero':
      Object.assign(out, { title: str(b.title, 160), text: str(b.text, 400), image: img(b.image), button: str(b.button, 60), href: link(b.href), height: pick(b.height, { s: 1, m: 1, l: 1 }, 'm') });
      break;
    case 'text':
      Object.assign(out, { html: sanitize(String(b.html || '').slice(0, 200_000)), width: pick(b.width, { narrow: 1, wide: 1 }, 'narrow') });
      break;
    case 'image_text':
      Object.assign(out, { image: img(b.image), alt: str(b.alt, 200), html: sanitize(String(b.html || '').slice(0, 100_000)), side: pick(b.side, { left: 1, right: 1 }, 'left'), button: str(b.button, 60), href: link(b.href) });
      break;
    case 'cards':
      Object.assign(out, { title: str(b.title, 160), items: list(b.items, 12).map((c) => ({ image: img(c && c.image), title: str(c && c.title, 120), text: str(c && c.text, 400), href: link(c && c.href) })).filter((c) => c.title || c.text || c.image) });
      break;
    case 'gallery':
      Object.assign(out, { title: str(b.title, 160), items: list(b.items, 24).map((g) => ({ image: img(g && g.image), caption: str(g && g.caption, 160) })).filter((g) => g.image) });
      break;
    case 'stats':
      Object.assign(out, { title: str(b.title, 160), items: list(b.items, 6).map((s) => ({ number: str(s && s.number, 20), label: str(s && s.label, 80) })).filter((s) => s.number || s.label) });
      break;
    case 'quote':
      Object.assign(out, { text: str(b.text, 600), author: str(b.author, 120) });
      break;
    case 'cta':
      Object.assign(out, { title: str(b.title, 160), text: str(b.text, 400), button: str(b.button, 60), href: link(b.href) });
      break;
    case 'columns':
      Object.assign(out, { title: str(b.title, 160), cols: list(b.cols, 4).map((c) => ({ html: sanitize(String((c && c.html) || '').slice(0, 60_000)) })) });
      if (out.cols.length < 2) return null;
      break;
    case 'button':
      Object.assign(out, { text: str(b.text, 60), href: link(b.href), style: pick(b.style, { primary: 1, gold: 1, outline: 1 }, 'primary'), size: pick(b.size, { m: 1, l: 1 }, 'l') });
      break;
    case 'spacer':
      Object.assign(out, { size: pick(b.size, { s: 1, m: 1, l: 1 }, 'm'), line: !!b.line });
      break;
    default:
      return null;
  }
  if (out.bg === 'image' && out.type !== 'row') out.bg = 'none';
  return out;
}

/** Valida la lista de bloques que envía el editor (JSON). Devuelve [] si no es válida. */
function parse(json, opts = {}) {
  let arr;
  try { arr = JSON.parse(String(json || '[]')); } catch { return []; }
  const seen = new Set();
  return list(arr, 80).map((b) => {
    if (b && b.type === 'home') {
      // Cada parte de la portada, una sola vez y solo en la portada
      if (!opts.home || !HOME_PARTS[b.part] || seen.has(b.part)) return null;
      seen.add(b.part);
      return { type: 'home', part: b.part, align: 'left', space: 'normal' };
    }
    return clean(b);
  }).filter(Boolean);
}

/** HTML de respaldo (resumen, búsquedas, versión sin bloques) a partir de los bloques */
function toHtml(blocks) {
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const w2h = (w) => {
    if (w.type === 'heading') return w.text ? `<${w.level}>${esc(w.text)}</${w.level}>` : '';
    if (w.type === 'text') return w.html;
    if (w.type === 'iconbox') return (w.title ? `<h3>${esc(w.title)}</h3>` : '') + (w.text ? `<p>${esc(w.text)}</p>` : '');
    if (w.type === 'quote') return w.text ? `<blockquote>${esc(w.text)}</blockquote>` : '';
    if (w.type === 'list') { const li = w.items.filter((i) => i.text || i.title); return li.length ? '<ul>' + li.map((i) => `<li>${i.title ? '<strong>' + esc(i.title) + '</strong> ' : ''}${esc(i.text)}</li>`).join('') + '</ul>' : ''; }
    if (w.type === 'number') return w.number ? `<p><strong>${esc(w.number)}</strong> ${esc(w.label)}</p>` : '';
    return '';
  };
  return blocks.map((b) => {
    if (b.type === 'row') return (b.title ? `<h2>${esc(b.title)}</h2>` : '') + b.cols.map((c) => c.widgets.map(w2h).join('')).join('');
    if (b.type === 'text' || b.type === 'image_text') return b.html;
    if (b.type === 'hero' || b.type === 'cta') return (b.title ? `<h2>${esc(b.title)}</h2>` : '') + (b.text ? `<p>${esc(b.text)}</p>` : '');
    if (b.type === 'quote') return b.text ? `<blockquote>${esc(b.text)}</blockquote>` : '';
    if (b.type === 'columns') return (b.title ? `<h2>${esc(b.title)}</h2>` : '') + b.cols.map((c) => c.html).join('');
    if (b.type === 'cards') return b.items.map((c) => `<h3>${esc(c.title)}</h3><p>${esc(c.text)}</p>`).join('');
    return '';
  }).join('');
}

module.exports = { CBS, SVG_ICONS, TYPES, HOME_PARTS, EFFECTS, HOVERS, BGS, ALIGNS, SPACES, LAYOUTS, WIDGETS, cleanWidget, parse, toHtml, summary: (blocks) => toText(toHtml(blocks).replace(/^<h2>[\s\S]*?<\/h2>/, ''), 180) };
