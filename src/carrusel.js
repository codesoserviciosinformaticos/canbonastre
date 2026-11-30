'use strict';
// Carrusel de la portada: opciones generales (efectos, tiempos, navegación) y diapositivas
// con texto colocable, tamaños, colores, opacidades y vídeo de fondo.
const { EFFECTS, EASES } = require('../public/js/estilo-comun');

const MAX_SLIDES = 8;
const HEIGHTS = ['s', 'm', 'l', 'xl', 'full'];
const TRANS = ['fade', 'slide', 'slide-up', 'zoom', 'zoom-out', 'blur', 'none'];
const IMG_FX = ['zoomout', 'zoomin', 'panl', 'panr', 'none'];
const OVS = ['grad', 'solid', 'bottom', 'none'];
const ALIGNS = ['left', 'center', 'right'];
const VALIGNS = ['top', 'center', 'bottom'];
const POS = ['center', 'top', 'bottom', 'left', 'right'];
const BOXES = ['none', 'dark', 'light', 'glass'];
const BTN_STYLES = ['primary', 'gold', 'outline', 'light', 'dark'];

/** Valores por defecto: el aspecto que tenía la portada */
const DEFAULTS = {
  height: 'l', trans: 'fade', speed: 900, interval: 6500, img_fx: 'zoomout', auto: true, hover_pause: true,
  arrows: false, dots: true, progress: false, swipe: true,
  fx_title: 'fade-up', fx_text: 'fade-up', fx_btn: 'fade-up', fx_speed: 800, fx_step: 180, fx_ease: '',
  ov: 'grad', ov_color: '', ov_op: 100, t_align: 'left', t_valign: 'center',
  eyebrow: 'Associació de Veïns · Can Bonastre', eyebrow_ca: '', socio: true,
};

const clampNum = (v, min, max, def) => { const n = Number(v); return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n * 10) / 10)) : def; };
const oneOf = (v, list, def) => (list.includes(v) ? v : def);
const hex = (v) => (/^#[0-9a-f]{6}$/i.test(String(v || '')) ? String(v).toLowerCase() : '');
const txt = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, n);
const bool = (v, def) => (v === undefined ? def : v === true || v === 1 || v === '1' || v === 'true');
const VIDEO = /^\/media\/[\w.-]+\.(mp4|webm)$/i;

/** Opciones generales, con valores por defecto para lo que falte */
function cleanCar(c) {
  c = c && typeof c === 'object' ? c : {};
  return {
    height: oneOf(c.height, HEIGHTS, DEFAULTS.height),
    trans: oneOf(c.trans, TRANS, DEFAULTS.trans),
    speed: clampNum(c.speed, 0, 3000, DEFAULTS.speed),
    interval: clampNum(c.interval, 2000, 30000, DEFAULTS.interval),
    img_fx: oneOf(c.img_fx, IMG_FX, DEFAULTS.img_fx),
    auto: bool(c.auto, DEFAULTS.auto),
    hover_pause: bool(c.hover_pause, DEFAULTS.hover_pause),
    arrows: bool(c.arrows, DEFAULTS.arrows),
    dots: bool(c.dots, DEFAULTS.dots),
    progress: bool(c.progress, DEFAULTS.progress),
    swipe: bool(c.swipe, DEFAULTS.swipe),
    fx_title: oneOf(c.fx_title, Object.keys(EFFECTS), DEFAULTS.fx_title),
    fx_text: oneOf(c.fx_text, Object.keys(EFFECTS), DEFAULTS.fx_text),
    fx_btn: oneOf(c.fx_btn, Object.keys(EFFECTS), DEFAULTS.fx_btn),
    fx_speed: clampNum(c.fx_speed, 200, 3000, DEFAULTS.fx_speed),
    fx_step: clampNum(c.fx_step, 0, 1000, DEFAULTS.fx_step),
    fx_ease: oneOf(c.fx_ease, Object.keys(EASES), DEFAULTS.fx_ease),
    ov: oneOf(c.ov, OVS, DEFAULTS.ov),
    ov_color: hex(c.ov_color),
    ov_op: clampNum(c.ov_op, 0, 100, DEFAULTS.ov_op),
    t_align: oneOf(c.t_align, ALIGNS, DEFAULTS.t_align),
    t_valign: oneOf(c.t_valign, VALIGNS, DEFAULTS.t_valign),
    eyebrow: c.eyebrow === undefined ? DEFAULTS.eyebrow : txt(c.eyebrow, 80),
    eyebrow_ca: txt(c.eyebrow_ca, 80),
    socio: bool(c.socio, DEFAULTS.socio),
    socio_text: txt(c.socio_text, 40), socio_text_ca: txt(c.socio_text_ca, 40),
  };
}

/** Una diapositiva; null si no tiene ni imagen ni vídeo */
function cleanSlide(s, validImage, validLink) {
  if (!s || typeof s !== 'object') return null;
  const image = validImage(s.image) || '';
  const video = VIDEO.test(String(s.video || '')) && !String(s.video).includes('..') ? String(s.video) : '';
  if (!image && !video) return null;
  const out = {
    image, video,
    title: txt(s.title, 120), text: txt(s.text, 240), cta: txt(s.cta, 60), href: validLink(s.href) || '',
    title_ca: txt(s.title_ca, 120), text_ca: txt(s.text_ca, 240), cta_ca: txt(s.cta_ca, 60),
    dur: s.dur ? clampNum(s.dur, 2, 30, 0) : 0,
    pos: oneOf(s.pos, POS, 'center'),
    free: bool(s.free, false),
    x: clampNum(s.x, 0, 100, 30), y: clampNum(s.y, 0, 100, 50), bw: clampNum(s.bw, 20, 95, 46),
    ts: s.ts ? clampNum(s.ts, 16, 120, 0) : 0,
    xs: s.xs ? clampNum(s.xs, 10, 48, 0) : 0,
    tc: hex(s.tc),
    ta: oneOf(s.ta, ALIGNS, ''),
    box: oneOf(s.box, BOXES, 'none'),
    io: clampNum(s.io, 10, 100, 100),
    bs: oneOf(s.bs, ['s', 'm', 'l', 'xl'], 'l'), bst: oneOf(s.bst, BTN_STYLES, 'primary'), sst: oneOf(s.sst, BTN_STYLES, 'gold'),
    blay: oneOf(s.blay, ['row', 'col', 'full'], 'row'), bswap: bool(s.bswap, false), hso: bool(s.hso, false),
    vrate: Math.min(2, Math.max(0.25, Math.round((Number(s.vrate) || 1) * 4) / 4)), vmob: bool(s.vmob, false),
    oo: s.oo === null || s.oo === '' || s.oo === undefined ? null : clampNum(s.oo, 0, 100, null),
  };
  return out;
}

// ---------- El carrusel real de la portada: el bloque «Carrusel de fotos» del editor visual ----------
const CAR_KEYS = ['socio_text', 'height', 'trans', 'speed', 'interval', 'img_fx', 'auto', 'hover_pause', 'arrows', 'dots', 'progress', 'swipe',
  'fx_title', 'fx_text', 'fx_btn', 'fx_speed', 'fx_step', 'fx_ease', 'ov', 'ov_color', 'ov_op', 't_align', 't_valign', 'eyebrow', 'socio'];
const ITEM_KEYS = ['bs', 'bst', 'sst', 'blay', 'bswap', 'hso', 'image', 'video', 'vrate', 'vmob', 'href', 'dur', 'pos', 'free', 'x', 'y', 'bw', 'ts', 'xs', 'tc', 'ta', 'box', 'io', 'oo'];
/** Primer bloque «Carrusel de fotos» de una lista de bloques de la portada */
function sliderIn(list) {
  for (const b of list || []) for (const c of (b && b.cols) || []) for (const w of (c && c.widgets) || []) if (w && w.type === 'slider') return w;
  return null;
}
/** Datos para el editor a partir del bloque (castellano) y su versión en catalán */
function fromBlocks(es, ca) {
  const w = sliderIn(es); if (!w) return null;
  const wc = sliderIn(ca);
  const car = {}; for (const k of CAR_KEYS) car[k] = w[k];
  if (car.ov_op == null) car.ov_op = 100;
  car.eyebrow_ca = wc && wc.eyebrow !== w.eyebrow ? wc.eyebrow || '' : '';
  car.socio_text_ca = wc && wc.socio_text && wc.socio_text !== w.socio_text ? wc.socio_text : '';
  const slides = (w.items || []).map((x, i) => {
    const y = (wc && wc.items && wc.items[i]) || {};
    const o = {}; for (const k of ITEM_KEYS) o[k] = x[k];
    return { ...o, title: x.title || '', text: x.text || '', cta: x.button || '',
      title_ca: y.title && y.title !== x.title ? y.title : '', text_ca: y.text && y.text !== x.text ? y.text : '', cta_ca: y.button && y.button !== x.button ? y.button : '' };
  });
  return { car, slides };
}
/** Escribe en el bloque de una lista las opciones y diapositivas del editor (en el idioma indicado) */
function toBlocks(list, car, slides, lang) {
  const w = sliderIn(list); if (!w) return false;
  for (const k of CAR_KEYS) w[k] = car[k];
  if (lang === 'ca' && car.eyebrow_ca) w.eyebrow = car.eyebrow_ca;
  // en catalán, su propio texto; si no hay, el de siempre traducido (nunca el castellano)
  if (lang === 'ca') w.socio_text = car.socio_text_ca || '';
  w.items = slides.map((s) => {
    const o = {}; for (const k of ITEM_KEYS) o[k] = s[k];
    const ca = lang === 'ca';
    return { ...o, title: (ca && s.title_ca) || s.title, text: (ca && s.text_ca) || s.text, button: (ca && s.cta_ca) || s.cta };
  });
  return true;
}

module.exports = { sliderIn, fromBlocks, toBlocks, MAX_SLIDES, HEIGHTS, TRANS, IMG_FX, OVS, POS, BOXES, DEFAULTS, cleanCar, cleanSlide, VIDEO };
