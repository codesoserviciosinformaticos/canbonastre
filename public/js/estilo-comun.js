/*
 * Estilos compartidos entre el servidor (plantillas EJS y validación) y el editor visual (panel y lienzo):
 * tipografías, cabecera de página y efectos. Un solo sitio para que lo que ves al editar sea lo que se publica.
 * Solo tipografías del sistema: no se carga nada de servidores externos (privacidad de los visitantes).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.CBS = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const FONTS = {
    '': ['Automática (la del tema)', ''],
    titulos: ['Títulos de la web (clásica)', 'var(--w-serif)'],
    texto: ['Texto de la web (moderna)', 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif'],
    georgia: ['Georgia (elegante)', 'Georgia, "Times New Roman", serif'],
    garamond: ['Garamond (libro)', 'Garamond, "EB Garamond", "Cormorant Garamond", "Book Antiqua", Palatino, serif'],
    didone: ['Bodoni (revista)', 'Didot, "Bodoni 72", "Bodoni MT", "Playfair Display", Georgia, serif'],
    slab: ['Rockwell (cartel)', 'Rockwell, "Roboto Slab", "Courier New", serif'],
    humanist: ['Optima / Candara (cálida)', 'Optima, Candara, "Segoe UI", "Noto Sans", sans-serif'],
    geometric: ['Century Gothic (geométrica)', 'Avenir, "Century Gothic", Montserrat, "Trebuchet MS", sans-serif'],
    grotesk: ['Helvetica / Arial (neutra)', '"Helvetica Neue", Helvetica, Arial, sans-serif'],
    verdana: ['Verdana (muy legible)', 'Verdana, Tahoma, "DejaVu Sans", sans-serif'],
    rounded: ['Redondeada (amable)', 'ui-rounded, "SF Pro Rounded", "Arial Rounded MT Bold", Nunito, "Segoe UI", sans-serif'],
    condensed: ['Estrecha (titulares)', '"Arial Narrow", "Roboto Condensed", "Liberation Sans Narrow", sans-serif'],
    impact: ['Impact (muy gruesa)', 'Impact, Haettenschweiler, "Arial Black", sans-serif'],
    hand: ['Manuscrita', '"Segoe Print", "Bradley Hand", "Comic Neue", "Comic Sans MS", cursive'],
    script: ['Caligráfica', '"Brush Script MT", "Lucida Handwriting", "Segoe Script", cursive'],
    mono: ['Máquina de escribir', 'ui-monospace, Consolas, "Courier New", monospace'],
  };
  const fontStack = (k) => (FONTS[k] ? FONTS[k][1] : '');
  const fontLabels = () => Object.fromEntries(Object.keys(FONTS).map((k) => [k, FONTS[k][0]]));

  // Efectos de entrada, al pasar el ratón y en bucle (los mismos para elementos, secciones y cabecera)
  const EFFECTS = { none: 'Sin efecto', 'fade-up': 'Aparecer subiendo', 'fade-down': 'Aparecer bajando', fade: 'Aparecer', zoom: 'Acercar', 'zoom-out': 'Alejar', 'zoom-big': 'Acercar mucho',
    'slide-left': 'Entrar desde la izquierda', 'slide-right': 'Entrar desde la derecha', 'slide-up': 'Subir desde abajo (largo)', flip: 'Girar hacia delante', 'flip-y': 'Girar de lado',
    rotate: 'Rotar al entrar', bounce: 'Rebote', blur: 'Desenfoque a nítido', skew: 'Inclinado a recto' };
  const HOVERS = { none: 'Ninguno', lift: 'Elevar', grow: 'Agrandar', shrink: 'Encoger', shadow: 'Sombra', glow: 'Brillo', tilt: 'Inclinar', rotate: 'Girar un poco', color: 'De gris a color', dim: 'Atenuar', bright: 'Iluminar' };
  const LOOPS = { '': 'Ninguno', float: 'Flotar', pulse: 'Latir', swing: 'Balancear', shake: 'Temblar (suave)', spin: 'Girar sin parar', glow: 'Brillar' };
  const EASES = { '': 'Suave (por defecto)', ease: 'Natural', linear: 'Constante', back: 'Con rebote', snap: 'Rápido al final' };
  const EASE_CSS = { ease: 'ease', linear: 'linear', back: 'cubic-bezier(.34,1.56,.64,1)', snap: 'cubic-bezier(.7,0,.2,1)' };
  const SHADOWS = { s: '0 4px 14px rgba(0,0,0,.08)', m: '0 10px 30px rgba(0,0,0,.12)', l: '0 22px 60px rgba(0,0,0,.18)' };
  const TSHADOWS = { s: '0 1px 2px rgba(0,0,0,.25)', m: '0 2px 10px rgba(0,0,0,.35)', l: '0 4px 24px rgba(0,0,0,.55)' };
  const DIVIDERS = { '': 'Ninguna', wave: 'Ola', curve: 'Curva', tilt: 'Inclinada', triangle: 'Pico', zigzag: 'Zigzag', waves: 'Olas en capas' };
  const DIVIDER_PATHS = {
    wave: 'M0,64 C240,128 480,0 720,48 C960,96 1200,32 1440,64 L1440,120 L0,120 Z',
    curve: 'M0,120 Q720,-40 1440,120 Z',
    tilt: 'M0,120 L1440,20 L1440,120 Z',
    triangle: 'M0,120 L720,30 L1440,120 Z',
    zigzag: 'M0,120 L0,80 L80,40 L160,80 L240,40 L320,80 L400,40 L480,80 L560,40 L640,80 L720,40 L800,80 L880,40 L960,80 L1040,40 L1120,80 L1200,40 L1280,80 L1360,40 L1440,80 L1440,120 Z',
    waves: 'M0,70 C320,140 520,10 900,60 C1150,92 1300,40 1440,50 L1440,120 L0,120 Z M0,90 C300,130 600,50 900,90 C1150,120 1300,80 1440,90 L1440,120 L0,120 Z',
  };
  const divider = (kind, pos, color, h) => {
    if (!DIVIDER_PATHS[kind]) return '';
    return '<svg class="cb-div cb-div-' + pos + '" viewBox="0 0 1440 120" preserveAspectRatio="none" aria-hidden="true" style="height:' + (h || 70) + 'px"><path d="' + DIVIDER_PATHS[kind] + '" fill="' + (color || 'var(--w-bg)') + '"' + (kind === 'waves' ? ' fill-opacity=".85"' : '') + '/></svg>';
  };

  // ---- Validación ----
  const color = (v) => (/^#[0-9a-f]{6}$/i.test(String(v || '')) ? String(v).toLowerCase() : '');
  const pick = (v, obj, def) => (v != null && Object.prototype.hasOwnProperty.call(obj, v) ? v : def);
  const num = (v, min, max) => { if (v === '' || v == null) return null; const n = parseInt(v, 10); return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : null; };

  /** Estilo de la cabecera de una página (todo opcional; lo vacío usa el diseño de la web). */
  function cleanHead(h) {
    h = h && typeof h === 'object' ? h : {};
    const o = {};
    const set = (k, v) => { if (v !== null && v !== '' && v !== undefined) o[k] = v; };
    set('al', pick(h.al, { left: 1, center: 1, right: 1 }, ''));
    set('va', pick(h.va, { top: 1, center: 1, bottom: 1 }, ''));
    set('h', pick(h.h, { s: 1, m: 1, l: 1, xl: 1, full: 1 }, ''));
    set('ov', pick(h.ov, { grad: 1, solid: 1, bottom: 1, radial: 1, none: 1 }, ''));
    set('ovc', color(h.ovc)); set('ovc2', color(h.ovc2));
    set('ovo', num(h.ovo, 0, 100));
    set('iop', num(h.iop, 0, 100));
    set('ip', pick(h.ip, { center: 1, top: 1, bottom: 1, left: 1, right: 1 }, ''));
    set('ifx', pick(h.ifx, { zoom: 1, parallax: 1, gray: 1, blur: 1, sepia: 1 }, ''));
    set('bg1', color(h.bg1)); set('bg2', color(h.bg2)); set('ga', num(h.ga, 0, 360));
    set('tf', pick(h.tf, FONTS, '')); set('ts', num(h.ts, 18, 120)); set('tc', color(h.tc)); set('tw', pick(h.tw, { 400: 1, 600: 1, 700: 1, 800: 1, 900: 1 }, ''));
    set('tt', pick(h.tt, { upper: 1, lower: 1, cap: 1 }, '')); set('tls', num(h.tls, -10, 40)); set('tsh', pick(h.tsh, TSHADOWS, '')); if (h.ti) o.ti = true;
    set('lf', pick(h.lf, FONTS, '')); set('ls', num(h.ls, 12, 48)); set('lc', color(h.lc)); if (h.li) o.li = true;
    if (h.crumbs === false) o.crumbs = false;
    set('anim', pick(h.anim, EFFECTS, ''));
    set('div', pick(h.div, DIVIDER_PATHS, '')); set('divc', color(h.divc)); set('divh', num(h.divh, 20, 200));
    set('mw', num(h.mw, 300, 1400));
    return o;
  }

  /** Clases y estilo en línea de la cabecera a partir de su estilo validado. */
  function headAttrs(h) {
    h = h || {};
    const cls = []; const st = [];
    if (h.al) cls.push('ph-al-' + h.al);
    if (h.va) cls.push('ph-va-' + h.va);
    if (h.h) cls.push('ph-h-' + h.h);
    if (h.ov) cls.push('ph-ov-' + h.ov);
    if (h.ifx) cls.push('ph-fx-' + h.ifx);
    if (h.ovc) st.push('--ph-ov:' + h.ovc);
    if (h.ovc2) st.push('--ph-ov2:' + h.ovc2);
    if (h.ovo != null) st.push('--ph-ovo:' + h.ovo / 100);
    if (h.iop != null) st.push('--ph-iop:' + h.iop / 100);
    if (h.ip) st.push('--ph-ip:' + ({ center: 'center', top: 'center top', bottom: 'center bottom', left: 'left center', right: 'right center' })[h.ip]);
    if (h.bg1 || h.bg2) st.push('background:linear-gradient(' + (h.ga != null ? h.ga : 120) + 'deg,' + (h.bg1 || 'var(--w-red-dark)') + ',' + (h.bg2 || h.bg1 || 'var(--w-red)') + ')');
    if (h.tf) st.push('--ph-tf:' + fontStack(h.tf));
    if (h.ts) st.push('--ph-ts:min(' + h.ts + 'px, 11vw)');
    if (h.tc) st.push('--ph-tc:' + h.tc);
    if (h.tw) st.push('--ph-tw:' + h.tw);
    if (h.tt) st.push('--ph-tt:' + ({ upper: 'uppercase', lower: 'lowercase', cap: 'capitalize' })[h.tt]);
    if (h.tls != null) st.push('--ph-tls:' + h.tls / 100 + 'em');
    if (h.tsh) st.push('--ph-tsh:' + TSHADOWS[h.tsh]);
    if (h.ti) st.push('--ph-ti:italic');
    if (h.lf) st.push('--ph-lf:' + fontStack(h.lf));
    if (h.ls) st.push('--ph-ls:' + h.ls + 'px');
    if (h.lc) st.push('--ph-lc:' + h.lc);
    if (h.li) st.push('--ph-li:italic');
    if (h.mw) st.push('--ph-mw:' + h.mw + 'px');
    if (h.crumbs === false) cls.push('ph-no-crumbs');
    if (h.div) cls.push('ph-has-div');
    return { cls: cls.join(' '), style: st.join(';'), anim: h.anim && h.anim !== 'none' ? h.anim : '', div: h.div ? divider(h.div, 'bottom', h.divc, h.divh) : '' };
  }

  // Iconos dibujados (trazo 24×24) para «Icono con texto» y «Lista con iconos»: [nombre, trazo]
  const ICONS = {
    check: ['Visto bueno', '<path d="M5 12.5l4.5 4.5L19 7.5"/>'],
    checkc: ['Visto en círculo', '<circle cx="12" cy="12" r="9"/><path d="M8 12.3l2.8 2.8 5.7-5.6"/>'],
    arrow: ['Flecha', '<path d="M5 12h14M13 6l6 6-6 6"/>'],
    chevron: ['Flecha fina', '<path d="M9 6l6 6-6 6"/>'],
    plus: ['Más', '<path d="M12 5v14M5 12h14"/>'],
    dot: ['Punto', '<circle cx="12" cy="12" r="3.5" fill="currentColor"/>'],
    star: ['Estrella', '<path d="M12 3l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.4 6.8 19.1l1-5.8L3.5 9.2l5.9-.9z"/>'],
    heart: ['Corazón', '<path d="M12 20s-7-4.4-9.3-9A5 5 0 0 1 12 6a5 5 0 0 1 9.3 5c-2.3 4.6-9.3 9-9.3 9z"/>'],
    home: ['Casa', '<path d="M3 11l9-8 9 8M5 10v10h14V10M10 20v-6h4v6"/>'],
    users: ['Personas', '<path d="M16 19v-1a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v1M9 10a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM22 19v-1a4 4 0 0 0-3-3.9M16 4.1a3 3 0 0 1 0 5.8"/>'],
    calendar: ['Calendario', '<path d="M4 6h16v14H4zM4 10h16M9 3v4M15 3v4"/>'],
    clock: ['Reloj', '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'],
    pin: ['Lugar', '<path d="M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11zM12 12.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z"/>'],
    phone: ['Teléfono', '<path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.5c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2z"/>'],
    mail: ['Correo', '<path d="M4 5h16v14H4zM4 6l8 7 8-7"/>'],
    chat: ['Mensaje', '<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/>'],
    music: ['Música', '<path d="M9 18V5l12-2v13M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM21 16a3 3 0 1 1-6 0 3 3 0 0 1 6 0z"/>'],
    gift: ['Regalo', '<path d="M4 11h16v10H4zM3 7h18v4H3zM12 7v14M12 7c-4.5 0-4.9-3.6-3-3.9C10.6 2.8 12 7 12 7zm0 0c4.5 0 4.9-3.6 3-3.9C13.4 2.8 12 7 12 7z"/>'],
    ball: ['Deporte', '<circle cx="12" cy="12" r="9"/><path d="M12 7l4 3-1.5 4.5h-5L8 10z"/>'],
    book: ['Libro', '<path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2zM4 21V5M8 7h7"/>'],
    camera: ['Foto', '<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>'],
    leaf: ['Hoja', '<path d="M5 21c8 0 14-6 14-16C9 5 4 10 4 16c0 1.8.4 3.4 1 5zM5 21l7-7"/>'],
    tree: ['Árbol', '<path d="M12 3l6 8h-3l4 6H5l4-6H6zM12 17v4"/>'],
    sun: ['Sol', '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>'],
    paw: ['Huella', '<circle cx="6.5" cy="10" r="1.8"/><circle cx="10" cy="6" r="1.8"/><circle cx="14" cy="6" r="1.8"/><circle cx="17.5" cy="10" r="1.8"/><path d="M12 12c-3 0-5.5 3.2-5.5 5.5 0 1.8 1.6 2.5 3 2.2 1.1-.2 1.7-.7 2.5-.7s1.4.5 2.5.7c1.4.3 3-.4 3-2.2 0-2.3-2.5-5.5-5.5-5.5z"/>'],
    euro: ['Euro', '<path d="M17 6.5A7 7 0 1 0 17 17.5M4 10h9M4 14h9"/>'],
    shield: ['Escudo', '<path d="M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6z"/>'],
    key: ['Llave', '<circle cx="8" cy="15" r="4"/><path d="M11 12l9-9M17 6l3 3M15 8l2 2"/>'],
    bolt: ['Rayo', '<path d="M13 2L4 14h7l-1 8 9-12h-7z"/>'],
    flag: ['Bandera', '<path d="M5 21V4M5 4h12l-2 4 2 4H5"/>'],
    info: ['Información', '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.5"/>'],
    wifi: ['Wifi', '<path d="M2 8.5a15 15 0 0 1 20 0M5 12a10 10 0 0 1 14 0M8.5 15.5a5 5 0 0 1 7 0M12 19h.01"/>'],
  };
  const iconSvg = (k, sz) => (ICONS[k] ? '<svg width="' + (sz || 24) + '" height="' + (sz || 24) + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + ICONS[k][1] + '</svg>' : '');

  return { ICONS, iconSvg, FONTS, fontStack, fontLabels, EFFECTS, HOVERS, LOOPS, EASES, EASE_CSS, SHADOWS, TSHADOWS, DIVIDERS, divider, cleanHead, headAttrs, color, pick, num };
});
