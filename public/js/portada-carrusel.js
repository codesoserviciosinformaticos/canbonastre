// Editor del carrusel de la portada (Panel → Web → Portada y opciones)
// - Pestaña «Diapositivas»: miniaturas que se reordenan arrastrando, vista previa real de la diapositiva
//   en la que el texto se arrastra con el ratón o el dedo, y controles de fondo, texto, estilo y tiempo.
// - Pestaña «Efectos y tiempos»: transición, velocidad, movimiento de la foto, efectos de entrada del texto,
//   oscurecido, navegación…
// - «Ver en movimiento»: el carrusel completo funcionando, igual que en la web.
// Todo se guarda en el campo oculto carousel_json del formulario de la página.
(function () {
  'use strict';
  var root = document.querySelector('[data-car-editor]');
  if (!root) return;
  var dataEl = document.getElementById('car-data');
  var jsonIn = root.querySelector('[data-ce-json]');
  var mount = root.querySelector('[data-ce-root]');
  var csrf = root.getAttribute('data-csrf');
  var D = {};
  try { D = JSON.parse(dataEl.textContent); } catch (e) { mount.textContent = 'No se ha podido cargar el editor.'; return; }
  var car = D.car || {};
  var slides = (D.slides || []).map(normSlide);
  var MAX = D.max || 8;
  var EFFECTS = D.effects || { none: 'Sin efecto', 'fade-up': 'Aparecer subiendo' };
  var EASES = D.eases || { '': 'Suave' };
  var VIDEOS = D.videos || [];
  var cur = 0;
  var W = 1280; // ancho de referencia del diseño (los tamaños se guardan para este ancho)
  var HEIGHTS = { s: 400, m: 500, l: 620, xl: 760, full: 760 };

  function normSlide(s) {
    s = s || {};
    return {
      image: s.image || '', video: s.video || '', title: s.title || '', text: s.text || '', cta: s.cta || '', href: s.href || '',
      title_ca: s.title_ca || '', text_ca: s.text_ca || '', cta_ca: s.cta_ca || '',
      dur: +s.dur || 0, pos: s.pos || 'center', free: !!s.free, x: s.x != null ? +s.x : 30, y: s.y != null ? +s.y : 50, bw: s.bw != null ? +s.bw : 46,
      ts: +s.ts || 0, xs: +s.xs || 0, tc: s.tc || '', ta: s.ta || '', box: s.box || 'none', io: s.io != null ? +s.io : 100, oo: s.oo == null ? null : +s.oo,
      vrate: +s.vrate || 1, vmob: !!s.vmob,
      bs: s.bs || 'l', bst: s.bst || 'primary', sst: s.sst || 'gold', blay: s.blay || 'row', bswap: !!s.bswap, hso: !!s.hso,
    };
  }
  var esc = function (v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var save = function () { jsonIn.value = JSON.stringify({ car: car, slides: slides }); };

  // ---------- Marcado de una diapositiva (igual que views/web/_carrusel.ejs) ----------
  var EASE_CSS = { ease: 'ease', linear: 'linear', back: 'cubic-bezier(.34,1.56,.64,1)', snap: 'cubic-bezier(.7,0,.2,1)' };
  var OP = { top: 'center top', bottom: 'center bottom', left: 'left center', right: 'right center' };
  var fxOn = function (e) { return e && e !== 'none'; };
  function heroAttrs(extraCls) {
    var SLI = car.interval || 6500, SLS = car.speed != null ? car.speed : 900;
    var st = ['--sl-sp:' + SLS + 'ms', '--sl-kb:' + Math.round((SLI + SLS) * 1.15) + 'ms', '--sl-fxs:' + (car.fx_speed || 800) + 'ms'];
    if (car.ov_color) st.push('--sl-ov:' + car.ov_color);
    if (car.ov_op != null && car.ov_op !== 100) st.push('--sl-ovo:' + car.ov_op / 100);
    if (car.fx_ease && EASE_CSS[car.fx_ease]) st.push('--sl-ease:' + EASE_CSS[car.fx_ease]);
    var cls = 'w-hero el-slider home-car el-slider-' + (car.height || 'l') + ' sl-tr-' + (car.trans || 'fade') + ' sl-img-' + (car.img_fx || 'zoomout') +
      ' sl-ov-' + (car.ov || 'grad') + (car.ov_color ? ' sl-has-ovc' : '') + ' sl-al-' + (car.t_align || 'left') + ' sl-va-' + (car.t_valign || 'center') +
      (car.progress ? ' sl-has-prog' : '') + (extraCls ? ' ' + extraCls : '');
    return { cls: cls, style: st.join(';') };
  }
  function slideClassVars(s, on) {
    var cls = ['w-slide'], vs = [];
    if (on) cls.push('is-on');
    if (s.free) { cls.push('sl-free'); vs.push('--x:' + s.x + '%', '--y:' + s.y + '%', '--bw:' + s.bw + '%'); }
    if (s.ts) { cls.push('sl-ts'); vs.push('--ts:' + s.ts); }
    if (s.xs) { cls.push('sl-xs'); vs.push('--xs:' + s.xs); }
    if (s.tc) { cls.push('sl-tc'); vs.push('--tc:' + s.tc); }
    if (s.ta) cls.push('sl-ta-' + s.ta);
    if (s.box && s.box !== 'none') cls.push('sl-bx-' + s.box);
    if (s.io != null && s.io < 100) vs.push('--io:' + s.io / 100);
    if (s.oo != null) vs.push('--sl-ovo:' + s.oo / 100);
    if (s.bs && s.bs !== 'l') cls.push('sl-bs-' + s.bs);
    if (s.blay && s.blay !== 'row') cls.push('sl-bl-' + s.blay);
    if (s.bswap) cls.push('sl-bswap');
    return { cls: cls.join(' '), style: vs.join(';') };
  }
  var BTN = { primary: 'w-btn-primary', gold: 'w-btn-gold', outline: 'sl-btn-outline', light: 'sl-btn-light', dark: 'sl-btn-dark' };
  var btnC = function (st, def) { return 'w-btn ' + (BTN[st] || BTN[def]) + ' w-btn-lg'; };
  // ed = vista previa editable: cada parte lleva data-ed y, si está vacía, un texto de ayuda para poder pulsarla
  function bodyHTML(s, i, ed) {
    var SLS = car.speed != null ? car.speed : 900, FXT = car.fx_step != null ? car.fx_step : 180, k = 0;
    var fxa = function (e) { return fxOn(e) ? ' data-sl-fx="' + e + '"' : ''; };
    var fxd = function () { return ' style="--fd:' + (Math.round(SLS * 0.45) + (k++) * FXT) + 'ms"'; };
    var at = function (key, val, ph) { return ed ? ' data-ed="' + key + '"' + (val ? '' : ' data-ph="' + ph + '"') : ''; };
    var hx = i === 0 ? 'h1' : 'h2', h = '';
    if (car.eyebrow || ed) h += '<p class="w-eyebrow w-eyebrow-light' + (car.eyebrow ? '' : ' ce-ph') + '"' + at('eyebrow', car.eyebrow, 'Texto pequeño (opcional)') + fxa(car.fx_title) + fxd() + '>' + esc(car.eyebrow) + '</p>';
    if (s.title || ed) h += '<' + hx + ' class="el-slide-h' + (s.title ? '' : ' ce-ph') + '"' + at('title', s.title, 'Escribe el título') + fxa(car.fx_title) + fxd() + '>' + esc(s.title) + '</' + hx + '>';
    if (s.text || ed) h += '<p class="w-slide-text' + (s.text ? '' : ' ce-ph') + '"' + at('text', s.text, 'Escribe el texto (opcional)') + fxa(car.fx_text) + fxd() + '>' + esc(s.text) + '</p>';
    var btns = '';
    if (s.href || ed) btns += '<span class="' + btnC(s.bst, 'primary') + (s.href ? '' : ' ce-ph-btn') + '"' + (ed ? ' data-ed="cta"' + (s.href ? '' : ' title="Sin enlace no se muestra en la web: pulsa para ponérselo"') : '') + '>' + esc(s.cta || 'Saber más') + '</span>';
    if (car.socio !== false && !/hazte-socio|\/s\/socios|socios/.test(s.href || '') && (!s.hso || ed)) btns += '<span class="' + btnC(s.sst, 'gold') + (s.hso ? ' ce-ph-btn' : '') + '"' + (ed ? ' data-ed="socio"' + (s.hso ? ' title="Oculto en esta diapositiva"' : '') : '') + '>' + esc(car.socio_text || 'Hazte socio/a') + '</span>';
    h += '<div class="w-hero-actions"' + fxa(car.fx_btn) + fxd() + '>' + btns + '</div>';
    return h;
  }
  function mediaHTML(s, i) {
    var st = s.pos && OP[s.pos] ? ' style="object-position:' + OP[s.pos] + '"' : '';
    if (s.video) return '<video class="w-slide-img w-slide-vid" src="' + esc(s.video) + '"' + (s.image ? ' poster="' + esc(s.image) + '"' : '') + ' muted loop playsinline autoplay preload="auto"' + (s.vrate && s.vrate !== 1 ? ' data-rate="' + s.vrate + '"' : '') + st + '></video>';
    if (s.image) return '<img class="w-slide-img" src="' + esc(s.image) + '" alt=""' + st + '>';
    return '<div class="w-slide-img ce-noimg">Elige una imagen o un vídeo de fondo</div>';
  }
  function slideHTML(s, i, on, ed) {
    var cv = slideClassVars(s, on);
    return '<div class="' + cv.cls + '" data-w-slide' + (s.dur ? ' data-dur="' + Math.round(s.dur * 1000) + '"' : '') + (cv.style ? ' style="' + cv.style + '"' : '') + '>' +
      mediaHTML(s, i) + '<div class="w-slide-body' + (s.free ? '' : ' w-wrap') + '" data-ce-box>' + bodyHTML(s, i, ed) + '</div></div>';
  }

  // ---------- Interfaz ----------
  mount.innerHTML =
    '<div class="ce-tabs" role="tablist">' +
      '<button type="button" role="tab" class="ce-tab is-on" data-tab="slides" aria-selected="true">🖼 Diapositivas</button>' +
      '<button type="button" role="tab" class="ce-tab" data-tab="fx" aria-selected="false">✨ Efectos y tiempos</button>' +
      '<button type="button" class="btn btn-sm ce-play" data-ce-play>▶ Ver en movimiento</button>' +
    '</div>' +
    '<div class="ce-pane" data-pane="slides">' +
      '<div class="ce-strip" data-strip></div>' +
      '<div class="ce-work">' +
        '<div class="ce-stage-col">' +
          '<div class="ce-stage" data-stage><div class="ce-scale theme-web" data-scale></div><div class="ce-guide ce-guide-v" hidden></div><div class="ce-guide ce-guide-h" hidden></div></div>' +
          '<div class="ce-tbar" data-tbar></div>' +
          '<div class="ce-stage-bar">' +
            '<span class="ce-hint">👆 Pulsa un texto o un botón para escribir y cambiarlo · ✋ arrastra para mover · ⇔ cambia el ancho</span>' +
            '<span class="ce-bar-btns"><button type="button" class="btn btn-sm btn-ghost" data-replay>▶ Probar efectos</button><button type="button" class="btn btn-sm btn-ghost" data-reset-pos>↺ Texto en su sitio</button></span>' +
          '</div>' +
        '</div>' +
        '<div class="ce-ctrls" data-ctrls></div>' +
      '</div>' +
    '</div>' +
    '<div class="ce-pane" data-pane="fx" hidden><div class="ce-fx" data-fx></div></div>';

  var strip = mount.querySelector('[data-strip]');
  var stage = mount.querySelector('[data-stage]');
  var scaleEl = mount.querySelector('[data-scale]');
  var ctrls = mount.querySelector('[data-ctrls]');
  var fxBox = mount.querySelector('[data-fx]');
  var guideV = stage.querySelector('.ce-guide-v'), guideH = stage.querySelector('.ce-guide-h');
  var tbar = mount.querySelector('[data-tbar]');

  // Pestañas
  mount.querySelectorAll('.ce-tab').forEach(function (t) {
    t.addEventListener('click', function () {
      mount.querySelectorAll('.ce-tab').forEach(function (o) { o.classList.toggle('is-on', o === t); o.setAttribute('aria-selected', String(o === t)); });
      mount.querySelectorAll('.ce-pane').forEach(function (p) { p.hidden = p.getAttribute('data-pane') !== t.getAttribute('data-tab'); });
      if (t.getAttribute('data-tab') === 'slides') fit();
    });
  });

  // ---------- Miniaturas (arrastrar para reordenar) ----------
  var dragFrom = null;
  function renderStrip() {
    var h = slides.map(function (s, i) {
      var pic = s.image ? '<img src="' + esc(s.image) + '" alt="">' : s.video ? '<video src="' + esc(s.video) + '" muted preload="metadata"></video>' : '<span class="ce-th-ph">Sin fondo</span>';
      return '<button type="button" class="ce-th' + (i === cur ? ' is-on' : '') + '" draggable="true" data-i="' + i + '" title="Diapositiva ' + (i + 1) + (s.title ? ': ' + esc(s.title) : '') + ' · arrastra para cambiar el orden">' +
        pic + '<span class="ce-th-n">' + (i + 1) + '</span>' + (s.video ? '<span class="ce-th-v">▶ vídeo</span>' : '') + '<span class="ce-th-t">' + esc(s.title || 'Sin título') + '</span></button>';
    }).join('');
    if (slides.length < MAX) h += '<button type="button" class="ce-th ce-th-add" data-add>＋<span>Añadir diapositiva</span></button>';
    strip.innerHTML = h;
  }
  strip.addEventListener('click', function (e) {
    if (e.target.closest('[data-add]')) {
      slides.push(normSlide({ title: '', free: false }));
      cur = slides.length - 1; refreshAll(); return;
    }
    var th = e.target.closest('.ce-th[data-i]');
    if (th) { cur = +th.getAttribute('data-i'); refreshAll(); }
  });
  strip.addEventListener('dragstart', function (e) { var th = e.target.closest('.ce-th[data-i]'); if (!th) return; dragFrom = +th.getAttribute('data-i'); th.classList.add('is-drag'); e.dataTransfer.effectAllowed = 'move'; try { e.dataTransfer.setData('text/plain', String(dragFrom)); } catch (er) { /* */ } });
  strip.addEventListener('dragend', function () { dragFrom = null; strip.querySelectorAll('.is-drag,.is-over').forEach(function (x) { x.classList.remove('is-drag', 'is-over'); }); });
  strip.addEventListener('dragover', function (e) { var th = e.target.closest('.ce-th[data-i]'); if (dragFrom == null || !th) return; e.preventDefault(); strip.querySelectorAll('.is-over').forEach(function (x) { x.classList.remove('is-over'); }); th.classList.add('is-over'); });
  strip.addEventListener('drop', function (e) {
    var th = e.target.closest('.ce-th[data-i]'); if (dragFrom == null || !th) return; e.preventDefault();
    var to = +th.getAttribute('data-i'); move(dragFrom, to);
  });
  function move(from, to) {
    if (from === to || to < 0 || to >= slides.length) return;
    var item = slides.splice(from, 1)[0]; slides.splice(to, 0, item);
    cur = to; refreshAll();
  }

  // ---------- Escenario: la diapositiva real, a escala ----------
  var scale = 1;
  function H() { return HEIGHTS[car.height] || 620; }
  function renderStage() {
    var s = slides[cur];
    if (!s) { scaleEl.innerHTML = '<div class="ce-empty">Añade una diapositiva para empezar.</div>'; fit(); return; }
    var ha = heroAttrs('ce-hero');
    scaleEl.innerHTML = '<section class="' + ha.cls + '" style="' + ha.style + ';height:' + H() + 'px;min-height:0">' + slideHTML(s, cur, true, true) + '</section>';
    decorateBox();
    markSel();
    applyRate(scaleEl);
    fit();
  }
  function applyRate(rootEl) {
    rootEl.querySelectorAll('video[data-rate]').forEach(function (v) { var r = parseFloat(v.getAttribute('data-rate')) || 1; v.defaultPlaybackRate = r; v.playbackRate = r; });
  }
  function slideEl() { return scaleEl.querySelector('.w-slide'); }
  function boxEl() { return scaleEl.querySelector('[data-ce-box]'); }
  function decorateBox() {
    var b = boxEl(); if (!b) return;
    b.tabIndex = 0; b.setAttribute('role', 'group'); b.setAttribute('aria-label', 'Texto de la diapositiva: arrástralo o muévelo con las flechas del teclado');
    var r = document.createElement('span'); r.className = 'ce-rs'; r.title = 'Arrastra para cambiar el ancho del texto'; r.textContent = '⇔'; b.appendChild(r);
  }
  // Cambios ligeros (texto, tamaños, posición…) sin reconstruir el fondo: así no se reinicia el movimiento de la foto
  function updateSlide() {
    var s = slides[cur], el = slideEl(); if (!s || !el) return renderStage();
    var cv = slideClassVars(s, true);
    el.className = cv.cls; el.setAttribute('style', cv.style);
    var b = boxEl();
    b.className = 'w-slide-body' + (s.free ? '' : ' w-wrap');
    b.innerHTML = bodyHTML(s, cur, true);
    decorateBox();
    markSel();
  }
  function fit() {
    var w = stage.clientWidth || 600;
    scale = w / W;
    scaleEl.style.width = W + 'px'; scaleEl.style.height = H() + 'px';
    scaleEl.style.transform = 'scale(' + scale + ')';
    stage.style.height = Math.round(H() * scale) + 'px';
  }
  if (window.ResizeObserver) new ResizeObserver(fit).observe(stage); else window.addEventListener('resize', fit);

  // Un clic en un texto o botón: se escribe en él y aparecen sus opciones. Arrastrar: se mueve todo el bloque.
  var drag = null, press = null;
  stage.addEventListener('pointerdown', function (e) {
    if (e.button > 0) return;
    if (e.target.closest('[contenteditable="true"]')) return; // escribiendo: el ratón selecciona texto
    var b = e.target.closest('[data-ce-box]');
    if (!b) { stopEdit(); select(null); return; }
    press = { id: e.pointerId, x0: e.clientX, y0: e.clientY, target: e.target, resize: !!e.target.closest('.ce-rs') };
    stage.setPointerCapture(e.pointerId);
    if (press.resize) startDrag(e);
    e.preventDefault();
  });
  function startDrag(e) {
    stopEdit();
    var b = boxEl(); var s = slides[cur]; var el = slideEl(); var sr = el.getBoundingClientRect(); var br = b.getBoundingClientRect();
    if (!s.free) {
      // la primera vez se pasa a posición libre desde donde está ahora
      s.free = true;
      // el ancho real del contenido (no el de la columna entera)
      var L = Infinity, R = -Infinity;
      [].forEach.call(b.children, function (c) { if (c.classList.contains('ce-rs')) return; var rg = document.createRange(); rg.selectNodeContents(c); var cr = rg.getBoundingClientRect(); if (cr.width) { L = Math.min(L, cr.left); R = Math.max(R, cr.right); } });
      if (!isFinite(L)) { L = br.left; R = br.right; }
      s.bw = Math.round(Math.min(90, Math.max(30, (R - L) / sr.width * 100 + 2)));
      s.x = Math.round(((L + R) / 2 - sr.left) / sr.width * 1000) / 10;
      s.y = Math.round(((br.top + br.height / 2) - sr.top) / sr.height * 1000) / 10;
      updateSlide(); b = boxEl();
    }
    var resize = press.resize;
    var bb = b.getBoundingClientRect();
    drag = { id: press.id, resize: resize, x0: press.x0, y0: press.y0, sx: s.x, sy: s.y, sw: s.bw, sr: sr, hh: Math.min(48, bb.height / 2 / sr.height * 100 + 1.5) };
    stage.classList.add(resize ? 'is-resizing' : 'is-dragging');
  }
  stage.addEventListener('pointermove', function (e) {
    if (press && !drag && e.pointerId === press.id && Math.hypot(e.clientX - press.x0, e.clientY - press.y0) > 5) startDrag(e);
    if (!drag || e.pointerId !== drag.id) return;
    var s = slides[cur], sr = drag.sr;
    var dx = (e.clientX - drag.x0) / sr.width * 100, dy = (e.clientY - drag.y0) / sr.height * 100;
    if (drag.resize) {
      s.bw = Math.round(Math.min(95, Math.max(20, drag.sw + dx * 2)));
      s.x = clampX(s.x, s.bw);
    } else {
      var nx = drag.sx + dx, ny = drag.sy + dy;
      var snapX = Math.abs(nx - 50) < 1.6, snapY = Math.abs(ny - 50) < 2.2;
      if (snapX) nx = 50; if (snapY) ny = 50;
      guideV.hidden = !snapX; guideH.hidden = !snapY;
      s.x = Math.round(clampX(nx, s.bw) * 10) / 10;
      s.y = Math.round(Math.min(100 - drag.hh, Math.max(drag.hh, ny)) * 10) / 10;
    }
    var el = slideEl(); el.style.setProperty('--x', s.x + '%'); el.style.setProperty('--y', s.y + '%'); el.style.setProperty('--bw', s.bw + '%');
  });
  var endDrag = function (e) {
    if (press && !drag && e && e.pointerId === press.id) {
      // no se ha movido: es un clic
      var p = press; press = null;
      if (e.type === 'pointercancel') return;
      var ed = p.target.closest && p.target.closest('[data-ed]');
      if (ed) { select(ed.getAttribute('data-ed')); startEdit(boxEl().querySelector('[data-ed="' + ed.getAttribute('data-ed') + '"]'), e.clientX, e.clientY); }
      else select('box');
      return;
    }
    press = null;
    if (!drag || (e && e.pointerId !== drag.id)) return;
    drag = null; guideV.hidden = guideH.hidden = true;
    stage.classList.remove('is-dragging', 'is-resizing');
    save(); syncPosCtrls();
  };
  stage.addEventListener('pointerup', endDrag); stage.addEventListener('pointercancel', endDrag);
  stage.addEventListener('keydown', function (e) {
    if (!e.target.closest('[data-ce-box]') || e.target.closest('[contenteditable="true"]')) return;
    var d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]; if (!d) return;
    e.preventDefault();
    var s = slides[cur]; if (!s.free) { s.free = true; }
    var step = e.shiftKey ? 5 : 1;
    s.x = Math.round(clampX(s.x + d[0] * step, s.bw) * 10) / 10; s.y = Math.min(95, Math.max(5, s.y + d[1] * step));
    updateSlide(); save(); syncPosCtrls(); var b = boxEl(); if (b) b.focus();
  });
  // ---------- Escribir directamente en la vista previa ----------
  var FIELD = { eyebrow: [car, 'eyebrow'], socio: [car, 'socio_text'] };
  function fieldOf(key) { return FIELD[key] || [slides[cur], key]; }
  var editing = null;
  function startEdit(el, x, y) {
    if (!el) return;
    stopEdit();
    var key = el.getAttribute('data-ed'), f = fieldOf(key);
    editing = { el: el, key: key, orig: f[0][f[1]] || '' };
    el.classList.remove('ce-ph'); el.removeAttribute('data-ph');
    if (!f[0][f[1]]) el.textContent = key === 'cta' ? (slides[cur].cta || 'Saber más') : key === 'socio' ? (car.socio_text || 'Hazte socio/a') : '';
    try { el.contentEditable = 'plaintext-only'; } catch (er) { el.contentEditable = 'true'; }
    if (el.contentEditable !== 'plaintext-only') el.contentEditable = 'true';
    el.setAttribute('contenteditable', 'true');
    el.spellcheck = true;
    el.focus({ preventScroll: true });
    // el cursor donde se ha pulsado (o al final)
    var rg = null;
    if (x != null && document.caretRangeFromPoint) rg = document.caretRangeFromPoint(x, y);
    else if (x != null && document.caretPositionFromPoint) { var cp = document.caretPositionFromPoint(x, y); if (cp) { rg = document.createRange(); rg.setStart(cp.offsetNode, cp.offset); } }
    if (!rg || !el.contains(rg.startContainer)) { rg = document.createRange(); rg.selectNodeContents(el); rg.collapse(false); }
    var sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(rg);
  }
  function stopEdit(cancel) {
    if (!editing) return;
    var ed = editing; editing = null;
    var f = fieldOf(ed.key);
    if (cancel) f[0][f[1]] = ed.orig;
    else f[0][f[1]] = ed.el.textContent.replace(/\s+/g, ' ').trim().slice(0, ed.key === 'text' ? 240 : ed.key === 'title' ? 120 : ed.key === 'eyebrow' ? 80 : 60);
    ed.el.removeAttribute('contenteditable');
    updateSlide(); renderCtrls(); renderStrip(); save();
    if (ed.key === 'eyebrow' || ed.key === 'socio') renderFx();
  }
  stage.addEventListener('input', function (e) {
    if (!editing || e.target !== editing.el) return;
    var f = fieldOf(editing.key); f[0][f[1]] = editing.el.textContent.replace(/\s+/g, ' ').trim(); save();
  });
  stage.addEventListener('keydown', function (e) {
    if (!editing || e.target !== editing.el) return;
    if (e.key === 'Enter') { e.preventDefault(); stopEdit(); }
    else if (e.key === 'Escape') { e.preventDefault(); stopEdit(true); }
  });
  stage.addEventListener('focusout', function (e) { if (editing && e.target === editing.el) setTimeout(function () { if (editing && document.activeElement !== editing.el && !tbar.contains(document.activeElement)) stopEdit(); }, 0); });
  stage.addEventListener('paste', function (e) {
    if (!editing) return; e.preventDefault();
    var t = ((e.clipboardData || window.clipboardData).getData('text') || '').replace(/\s+/g, ' ');
    document.execCommand('insertText', false, t);
  });

  // ---------- Lo seleccionado y su barra de opciones ----------
  var selKey = null;
  var NAMES = { eyebrow: 'Texto pequeño de arriba', title: 'Título', text: 'Texto', cta: 'Botón principal', socio: 'Botón «Hazte socio/a»', box: 'Bloque de texto' };
  function select(key) { selKey = key; markSel(); renderTbar(); }
  function markSel() {
    scaleEl.querySelectorAll('.ce-sel').forEach(function (x) { x.classList.remove('ce-sel'); });
    if (!selKey) return;
    var el = selKey === 'box' ? boxEl() : scaleEl.querySelector('[data-ed="' + selKey + '"]');
    if (el) el.classList.add('ce-sel');
  }
  function seg(name, list, val) { return '<div class="ce-seg ce-seg-s" data-tb="' + name + '">' + list.map(function (o) { return '<button type="button" data-v="' + o[0] + '" class="' + (String(val) === String(o[0]) ? 'is-on' : '') + '" title="' + (o[2] || '') + '">' + o[1] + '</button>'; }).join('') + '</div>'; }
  var STY = { primary: 'Color de la web', gold: 'Dorado', outline: 'Solo borde', light: 'Blanco', dark: 'Oscuro' };
  function renderTbar() {
    var s = slides[cur];
    if (!s || !selKey) { tbar.innerHTML = ''; tbar.hidden = true; return; }
    tbar.hidden = false;
    var tip = selKey !== 'box' ? 'Escribe directamente en la vista previa · Intro para terminar · Esc para deshacer' : 'Arrástralo para moverlo · pulsa un texto o un botón para cambiarlo';
    var h = '<div class="ce-tb-head" title="' + tip + '"><strong>✎ ' + NAMES[selKey] + '</strong></div><div class="ce-tb-row">';
    var isBtn = selKey === 'cta' || selKey === 'socio';
    if (selKey === 'title' || selKey === 'text') {
      var k = selKey === 'title' ? 'ts' : 'xs';
      h += '<span class="ce-tb-g"><label>Tamaño</label><button type="button" class="btn btn-sm btn-ghost" data-tb-size="-1" title="Más pequeño">A−</button><output>' + (s[k] ? s[k] + ' px' : 'Auto') + '</output><button type="button" class="btn btn-sm btn-ghost" data-tb-size="1" title="Más grande">A+</button>' + (s[k] ? '<button type="button" class="btn btn-sm btn-ghost" data-tb-size="0" title="Tamaño automático">Auto</button>' : '') + '</span>';
    }
    if (!isBtn) {
      h += '<span class="ce-tb-g"><label>Color</label><input type="color" data-tb-color value="' + (s.tc || '#ffffff') + '">' + (s.tc ? '<button type="button" class="btn btn-sm btn-ghost" data-tb-color-auto>Auto</button>' : '') + '</span>';
      h += '<span class="ce-tb-g"><label>Alineación</label>' + seg('ta', [['left', '⟸', 'Izquierda'], ['center', '≡', 'Centro'], ['right', '⟹', 'Derecha']], s.ta || car.t_align || 'left') + '</span>';
    }
    if (selKey === 'box') {
      h += '<span class="ce-tb-g"><label>Fondo</label><select data-tb-box>' + opts({ none: 'Sin fondo', dark: 'Caja oscura', light: 'Caja clara', glass: 'Cristal' }, s.box) + '</select></span>';
    }
    if (isBtn) {
      h += '<span class="ce-tb-g"><label>Tamaño</label>' + seg('bs', [['s', 'S', 'Pequeños'], ['m', 'M', 'Medianos'], ['l', 'L', 'Grandes (por defecto)'], ['xl', 'XL', 'Muy grandes']], s.bs || 'l') + '</span>';
      h += '<span class="ce-tb-g"><label>Estilo</label><select data-tb-style>' + opts(STY, selKey === 'cta' ? s.bst : s.sst) + '</select></span>';
      h += '<span class="ce-tb-g"><label>Distribución</label>' + seg('blay', [['row', '⇆ Fila', 'Uno al lado del otro'], ['col', '⇅ Columna', 'Uno debajo del otro'], ['full', '▭ Ancho', 'Ocupan todo el ancho del bloque']], s.blay || 'row') + '</span>';
      h += '<span class="ce-tb-g"><button type="button" class="btn btn-sm btn-ghost" data-tb-swap title="Poner primero el otro botón">⇄ Orden</button></span>';
      if (selKey === 'cta') h += '<span class="ce-tb-g ce-tb-link"><label>🔗</label><input data-tb-href value="' + esc(s.href) + '" placeholder="Enlace: /web/agenda… (vacío = sin botón)" title="Enlace del botón"></span>';
      else h += '<span class="ce-tb-g"><label class="check ce-inl"><input type="checkbox" data-tb-hso' + (s.hso ? ' checked' : '') + '> <span>Ocultar aquí</span></label></span>';
    }
    if (selKey === 'eyebrow' && car.eyebrow) h += '<span class="ce-tb-g"><button type="button" class="btn btn-sm btn-danger-text" data-tb-noeyebrow>Quitar este texto (todas las diapositivas)</button></span>';
    h += '</div>';
    if (selKey === 'eyebrow' || selKey === 'socio') h += '<p class="ce-tb-note">Este texto es el mismo en todas las diapositivas.' + (selKey === 'socio' ? ' Para el catalán, en «Efectos y tiempos».' : '') + '</p>';
    else if (selKey !== 'box') h += '<p class="ce-tb-note">Aquí se escribe el castellano; el catalán, en «✏️ Texto → En catalán».</p>';
    h += '<button type="button" class="ce-tb-x" data-tb-close title="Cerrar">✕</button>';
    tbar.innerHTML = h;
  }
  function after() { updateSlide(); renderTbar(); renderCtrls(); save(); }
  tbar.addEventListener('mousedown', function (e) { if (editing && !e.target.closest('input,select')) e.preventDefault(); }); // no perder el cursor al pulsar botones
  tbar.addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (!b) return;
    var s = slides[cur]; if (!s) return;
    if (b.hasAttribute('data-tb-close')) { stopEdit(); select(null); return; }
    if (b.hasAttribute('data-tb-size')) {
      var k = selKey === 'title' ? 'ts' : 'xs', d = parseInt(b.getAttribute('data-tb-size'), 10);
      if (!d) s[k] = 0;
      else {
        var el = scaleEl.querySelector('[data-ed="' + selKey + '"]');
        var curPx = s[k] || (el ? Math.round(parseFloat(getComputedStyle(el).fontSize)) : (k === 'ts' ? 64 : 20));
        var step = k === 'ts' ? 4 : 2;
        s[k] = Math.max(k === 'ts' ? 16 : 10, Math.min(k === 'ts' ? 120 : 48, curPx + d * step));
      }
      stopEdit(); return after();
    }
    if (b.hasAttribute('data-tb-color-auto')) { s.tc = ''; return after(); }
    if (b.hasAttribute('data-tb-swap')) { s.bswap = !s.bswap; stopEdit(); return after(); }
    if (b.hasAttribute('data-tb-noeyebrow')) { car.eyebrow = ''; stopEdit(true); car.eyebrow = ''; select(null); renderFx(); return after(); }
    var sg = b.closest('[data-tb]');
    if (sg) { var name = sg.getAttribute('data-tb'); s[name] = b.getAttribute('data-v'); stopEdit(); return after(); }
  });
  tbar.addEventListener('input', function (e) {
    var t = e.target, s = slides[cur]; if (!s) return;
    if (t.hasAttribute('data-tb-color')) { s.tc = t.value; updateSlide(); save(); }
    if (t.hasAttribute('data-tb-href')) { s.href = t.value.trim(); save(); }
  });
  tbar.addEventListener('change', function (e) {
    var t = e.target, s = slides[cur]; if (!s) return;
    if (t.hasAttribute('data-tb-style')) { if (selKey === 'cta') s.bst = t.value; else s.sst = t.value; return after(); }
    if (t.hasAttribute('data-tb-box')) { s.box = t.value; return after(); }
    if (t.hasAttribute('data-tb-hso')) { s.hso = t.checked; return after(); }
    if (t.hasAttribute('data-tb-href')) { return after(); }
    if (t.hasAttribute('data-tb-color')) { renderTbar(); renderCtrls(); }
  });
  function clampX(x, bw) { var half = bw / 2; return Math.min(100 - half, Math.max(half, x)); }

  mount.querySelector('[data-reset-pos]').addEventListener('click', function () { var s = slides[cur]; if (!s) return; s.free = false; updateSlide(); save(); syncPosCtrls(); });
  mount.querySelector('[data-replay]').addEventListener('click', function () {
    var el = slideEl(); if (!el) return;
    el.classList.remove('is-on'); void el.offsetWidth;
    setTimeout(function () { el.classList.add('is-on'); }, 260);
  });

  // ---------- Controles de la diapositiva ----------
  function field(label, html, hint) { return '<div class="field ce-f"><label>' + label + '</label>' + html + (hint ? '<span class="ce-help">' + hint + '</span>' : '') + '</div>'; }
  function range(key, min, max, step, unit, zeroLabel) {
    var s = slides[cur], v = s[key] == null ? '' : s[key];
    return '<div class="ce-range"><input type="range" min="' + min + '" max="' + max + '" step="' + step + '" value="' + (v === '' ? min : v) + '" data-k="' + key + '" data-num><output>' + (key === 'vrate' ? (+v === 1 ? 'Normal' : String(v).replace('.', ',') + '×') : v === '' || (zeroLabel && !v) ? (zeroLabel || '') : v + unit) + '</output></div>';
  }
  function opts(map, val) { return Object.keys(map).map(function (k) { return '<option value="' + esc(k) + '"' + (String(val) === k ? ' selected' : '') + '>' + esc(map[k]) + '</option>'; }).join(''); }
  function renderCtrls() {
    var s = slides[cur];
    if (!s) { ctrls.innerHTML = '<p class="muted">Pulsa «＋ Añadir diapositiva».</p>'; return; }
    ctrls.innerHTML =
      '<div class="ce-ctrl-head"><strong>Diapositiva ' + (cur + 1) + ' de ' + slides.length + '</strong><span>' +
        '<button type="button" class="btn btn-sm btn-ghost" data-mv="-1" title="Mover antes"' + (cur === 0 ? ' disabled' : '') + '>◀</button>' +
        '<button type="button" class="btn btn-sm btn-ghost" data-mv="1" title="Mover después"' + (cur === slides.length - 1 ? ' disabled' : '') + '>▶</button>' +
        '<button type="button" class="btn btn-sm btn-ghost" data-dup title="Duplicar"' + (slides.length >= MAX ? ' disabled' : '') + '>⧉</button>' +
        '<button type="button" class="btn btn-sm btn-danger-text" data-del title="Quitar esta diapositiva">🗑</button></span></div>' +
      '<details class="ce-g" open><summary>🎬 Vídeo de fondo <span class="opt">(opcional)</span></summary>' + videoCtrls(s) + '</details>' +
      '<details class="ce-g" open><summary>🖼 Imagen de fondo</summary>' +
        field(s.video ? 'Imagen (se ve mientras carga el vídeo)' : 'Imagen', '<div class="ce-pick">' + (s.image ? '<img src="' + esc(s.image) + '" alt="">' : '') + '<input data-k="image" value="' + esc(s.image) + '" placeholder="/media/… o https://…"><button type="button" class="btn btn-sm btn-ghost" data-up="image">Subir imagen</button></div>', s.video ? 'También puedes sacarla del propio vídeo con «📸 Usar este fotograma».' : 'Horizontal y grande (mínimo 1400 px de ancho). También puedes soltarla sobre la vista previa.') +
        field('Encuadre', '<select data-k="pos">' + opts({ center: 'Centrado', top: 'Arriba', bottom: 'Abajo', left: 'Izquierda', right: 'Derecha' }, s.pos) + '</select>') +
        field('Opacidad del fondo', range('io', 10, 100, 1, '%'), 'Menos opacidad = fondo más oscuro y texto más legible.') +
        field('Oscurecido sobre el fondo', '<label class="check ce-inl"><input type="checkbox" data-oo-auto' + (s.oo == null ? ' checked' : '') + '> <span>Usar el general (' + (car.ov_op != null ? car.ov_op : 100) + '%)</span></label>' + (s.oo == null ? '' : range('oo', 0, 100, 1, '%'))) +
      '</details>' +
      '<details class="ce-g" open><summary>✏️ Texto</summary>' +
        field('Título', '<input data-k="title" maxlength="120" value="' + esc(s.title) + '">') +
        field('Texto', '<textarea data-k="text" maxlength="240" rows="2">' + esc(s.text) + '</textarea>') +
        '<div class="grid2">' + field('Texto del botón', '<input data-k="cta" maxlength="60" value="' + esc(s.cta) + '" placeholder="Saber más">') + field('Enlace del botón', '<input data-k="href" value="' + esc(s.href) + '" placeholder="/web/agenda, socios…">') + '</div>' +
        '<details class="ce-sub"><summary>En catalán</summary>' +
          field('Títol', '<input data-k="title_ca" maxlength="120" value="' + esc(s.title_ca) + '">') +
          field('Text', '<textarea data-k="text_ca" maxlength="240" rows="2">' + esc(s.text_ca) + '</textarea>') +
          field('Botó', '<input data-k="cta_ca" maxlength="60" value="' + esc(s.cta_ca) + '">') +
        '</details>' +
      '</details>' +
      '<details class="ce-g" open><summary>🎨 Tamaño, color y posición del texto</summary>' +
        field('Tamaño del título', range('ts', 0, 120, 1, ' px', 'Automático'), '0 = automático. Se adapta solo en móviles.') +
        field('Tamaño del texto', range('xs', 0, 48, 1, ' px', 'Automático')) +
        field('Color del texto', '<div class="ce-color"><input type="color" data-k="tc" value="' + (s.tc || '#ffffff') + '"><label class="check ce-inl"><input type="checkbox" data-tc-auto' + (s.tc ? '' : ' checked') + '> <span>Automático</span></label></div>') +
        field('Alineación', '<div class="ce-seg" data-seg="ta">' + [['', 'General'], ['left', '⟸ Izquierda'], ['center', '≡ Centro'], ['right', 'Derecha ⟹']].map(function (o) { return '<button type="button" data-v="' + o[0] + '" class="' + (s.ta === o[0] ? 'is-on' : '') + '">' + o[1] + '</button>'; }).join('') + '</div>') +
        field('Fondo del texto', '<select data-k="box">' + opts({ none: 'Sin fondo', dark: 'Caja oscura', light: 'Caja clara', glass: 'Cristal translúcido' }, s.box) + '</select>') +
        '<div data-pos-ctrls></div>' +
      '</details>' +
      '<details class="ce-g" open><summary>⏱ Tiempo en pantalla</summary>' +
        field('Esta diapositiva', range('dur', 0, 30, 0.5, ' s', 'General (' + ((car.interval || 6500) / 1000) + ' s)'), '0 = usa el tiempo general de «Efectos y tiempos».') +
      '</details>';
    syncPosCtrls();
  }
  function fmtTime(sec) { sec = Math.round(sec || 0); return Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0'); }
  function fmtMB(b) { return b ? (b / 1048576).toFixed(b > 10485760 ? 0 : 1).replace('.', ',') + ' MB' : ''; }
  function videoCtrls(s) {
    var lib = VIDEOS.filter(function (v) { return v.url !== s.video; });
    var pickLib = lib.length ? '<select data-vlib><option value="">🎞 Elegir uno ya subido (' + lib.length + ')…</option>' + lib.map(function (v) { return '<option value="' + esc(v.url) + '">' + esc((v.title || v.url.split('/').pop()) + (v.size ? ' · ' + fmtMB(v.size) : '')) + '</option>'; }).join('') + '</select>' : '';
    if (!s.video) {
      return '<div class="ce-vnew">' +
          '<button type="button" class="btn btn-sm" data-up="video">⬆ Subir un vídeo</button>' + pickLib +
        '</div>' +
        '<div class="ce-prog" data-prog hidden><i></i><span></span></div>' +
        '<span class="ce-help">MP4 (H.264) o WebM, sin sonido, hasta 40 MB. Mejor cortos (10–20 s) y de 1920 px de ancho como mucho: se repiten en bucle. También puedes soltarlo sobre la vista previa.</span>' +
        '<details class="ce-sub"><summary>Pegar la dirección de un vídeo del portal</summary><input data-k="video" value="" placeholder="/media/….mp4"></details>';
    }
    return '<div class="ce-vbox">' +
        '<video class="ce-vprev" data-vprev src="' + esc(s.video) + '" muted loop playsinline controls preload="metadata"' + (s.image ? ' poster="' + esc(s.image) + '"' : '') + '></video>' +
        '<div class="ce-vinfo" data-vinfo>' + esc(s.video.split('/').pop()) + '</div>' +
      '</div>' +
      '<div class="ce-vacts">' +
        '<button type="button" class="btn btn-sm btn-ghost" data-vframe title="Pausa el vídeo donde quieras y pulsa">📸 Usar este fotograma como imagen</button>' +
        '<button type="button" class="btn btn-sm btn-ghost" data-vdur title="La diapositiva dura lo mismo que el vídeo">⏱ Tiempo = duración del vídeo</button>' +
        '<button type="button" class="btn btn-sm btn-ghost" data-up="video">⬆ Cambiar</button>' +
        '<button type="button" class="btn btn-sm btn-danger-text" data-novideo>Quitar vídeo</button>' +
      '</div>' +
      (pickLib ? '<div class="ce-f">' + pickLib + '</div>' : '') +
      '<div class="ce-prog" data-prog hidden><i></i><span></span></div>' +
      field('Velocidad', range('vrate', 0.25, 2, 0.25, '×'), 'Más lento queda más suave y elegante como fondo.') +
      '<label class="check"><input type="checkbox" data-k="vmob"' + (s.vmob ? ' checked' : '') + (s.image ? '' : ' disabled') + '> <span>En móviles, mostrar la imagen en lugar del vídeo (ahorra datos)' + (s.image ? '' : ' · pon antes una imagen') + '</span></label>';
  }
  function syncPosCtrls() {
    var box = ctrls.querySelector('[data-pos-ctrls]'); var s = slides[cur]; if (!box || !s) return;
    box.innerHTML = s.free
      ? field('Posición', '<span class="ce-pos">Horizontal ' + Math.round(s.x) + '% · Vertical ' + Math.round(s.y) + '%</span>', 'Arrástralo en la vista previa. Con el teclado: flechas (Mayús = más rápido).') + field('Ancho del texto', range('bw', 20, 95, 1, '%'))
      : field('Posición', '<span class="ce-pos">La de siempre (según «Efectos y tiempos»)</span>', 'Arrastra el texto en la vista previa para colocarlo donde quieras.');
  }
  ctrls.addEventListener('input', function (e) {
    var t = e.target, k = t.getAttribute('data-k'), s = slides[cur]; if (!s) return;
    if (t.hasAttribute('data-tc-auto') || t.hasAttribute('data-oo-auto') || t.hasAttribute('data-vlib') || t.getAttribute('data-k') === 'vmob') return;
    if (!k) return;
    if (t.hasAttribute('data-num')) {
      var v = parseFloat(t.value); s[k] = v;
      var out = t.parentNode.querySelector('output');
      if (out) out.textContent = k === 'vrate' ? (v === 1 ? 'Normal' : String(v).replace('.', ',') + '×') : (k === 'ts' || k === 'xs') && !v ? 'Automático' : k === 'dur' && !v ? 'General (' + ((car.interval || 6500) / 1000) + ' s)' : v + (k === 'dur' ? ' s' : (k === 'ts' || k === 'xs') ? ' px' : '%');
      if (k === 'vrate') { [scaleEl.querySelector('video'), ctrls.querySelector('[data-vprev]')].forEach(function (vv) { if (vv) { vv.defaultPlaybackRate = v; vv.playbackRate = v; } }); var sv = scaleEl.querySelector('video'); if (sv) { if (v === 1) sv.removeAttribute('data-rate'); else sv.setAttribute('data-rate', v); } save(); return; }
      if (k === 'bw') s.x = clampX(s.x, s.bw);
    } else if (k === 'tc') { s.tc = t.value; var ac = ctrls.querySelector('[data-tc-auto]'); if (ac) ac.checked = false; }
    else s[k] = t.value;
    if (k === 'image' || k === 'video' || k === 'pos') { renderStage(); renderStrip(); }
    else { updateSlide(); if (k === 'title') renderStrip(); }
    save();
  });
  ctrls.addEventListener('change', function (e) {
    var t = e.target, s = slides[cur]; if (!s) return;
    if (t.hasAttribute('data-tc-auto')) { s.tc = t.checked ? '' : (ctrls.querySelector('[data-k="tc"]').value || '#ffffff'); updateSlide(); save(); }
    else if (t.hasAttribute('data-oo-auto')) { s.oo = t.checked ? null : (car.ov_op != null ? car.ov_op : 100); updateSlide(); renderCtrls(); save(); }
    else if (t.getAttribute('data-k') === 'box') { s.box = t.value; updateSlide(); save(); }
    else if (t.getAttribute('data-k') === 'vmob') { s.vmob = t.checked; save(); }
    else if (t.hasAttribute('data-vlib')) { if (t.value) { s.video = t.value; renderStage(); renderStrip(); renderCtrls(); save(); } }
    else if (t.getAttribute('data-k') === 'image' || t.getAttribute('data-k') === 'video') { renderCtrls(); }
  });
  ctrls.addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (!b) return;
    var s = slides[cur];
    if (b.hasAttribute('data-mv')) return move(cur, cur + parseInt(b.getAttribute('data-mv'), 10));
    if (b.hasAttribute('data-dup')) { slides.splice(cur + 1, 0, normSlide(JSON.parse(JSON.stringify(s)))); cur++; return refreshAll(); }
    if (b.hasAttribute('data-del')) {
      if (!confirm('¿Quitar la diapositiva ' + (cur + 1) + '? Se borra al guardar la página.')) return;
      slides.splice(cur, 1); cur = Math.max(0, Math.min(cur, slides.length - 1)); return refreshAll();
    }
    if (b.hasAttribute('data-novideo')) { s.video = ''; s.vmob = false; renderStage(); renderStrip(); renderCtrls(); save(); return; }
    if (b.hasAttribute('data-vdur')) {
      var pv = ctrls.querySelector('[data-vprev]');
      if (!pv || !isFinite(pv.duration) || !pv.duration) { alert('Espera a que cargue el vídeo e inténtalo otra vez.'); return; }
      s.dur = Math.max(2, Math.min(30, Math.round(pv.duration / (s.vrate || 1) * 2) / 2));
      renderCtrls(); save(); flash(b, '✔ ' + String(s.dur).replace('.', ',') + ' s'); return;
    }
    if (b.hasAttribute('data-vframe')) return grabFrame(b);
    if (b.hasAttribute('data-up')) return upload(b, b.getAttribute('data-up'));
    var seg = b.closest('[data-seg]');
    if (seg) { s[seg.getAttribute('data-seg')] = b.getAttribute('data-v'); seg.querySelectorAll('button').forEach(function (x) { x.classList.toggle('is-on', x === b); }); updateSlide(); save(); }
  });
  function flash(btn, txt) { var o = btn.textContent; btn.textContent = txt; setTimeout(function () { if (btn.isConnected) btn.textContent = o; }, 1600); }
  // Sube un archivo con barra de progreso (los vídeos pueden tardar)
  function sendFile(file, kind, onProg) {
    return new Promise(function (resolve, reject) {
      var x = new XMLHttpRequest();
      x.open('POST', kind === 'video' ? '/admin/web/video' : '/admin/web/imagen');
      x.withCredentials = true;
      x.setRequestHeader('Content-Type', file.type || 'application/octet-stream');
      x.setRequestHeader('X-CSRF-Token', csrf);
      x.setRequestHeader('X-File-Name', encodeURIComponent(file.name || ''));
      if (onProg) x.upload.onprogress = function (e) { if (e.lengthComputable) onProg(e.loaded, e.total); };
      x.onload = function () { var d = {}; try { d = JSON.parse(x.responseText); } catch (e) { d = { error: x.status === 413 ? 'El archivo es demasiado grande.' : 'No se ha podido subir el archivo.' }; } if (d.error || !d.url) reject(new Error(d.error || 'No se ha podido subir el archivo.')); else resolve(d); };
      x.onerror = function () { reject(new Error('No se ha podido subir el archivo. Revisa la conexión.')); };
      x.send(file);
    });
  }
  function kindOf(file) { return /^video\/(mp4|webm)$/.test(file.type) ? 'video' : /^image\/(png|jpeg|webp|gif)$/.test(file.type) ? 'image' : null; }
  function doUpload(file, kind, btn) {
    var lim = kind === 'video' ? 40 : 6;
    if (file.size > lim * 1024 * 1024) { alert((kind === 'video' ? 'El vídeo' : 'La imagen') + ' pesa ' + fmtMB(file.size) + ' y el máximo es ' + lim + ' MB. Redúcelo antes de subirlo.'); return; }
    var idx = cur, prog = ctrls.querySelector('[data-prog]'), label = btn ? btn.textContent : '';
    if (btn) { btn.disabled = true; btn.textContent = 'Subiendo…'; }
    var show = function (l, t) { if (!prog) return; prog.hidden = false; var p = Math.round(l / t * 100); prog.querySelector('i').style.width = p + '%'; prog.querySelector('span').textContent = (kind === 'video' ? 'Subiendo el vídeo… ' : 'Subiendo la imagen… ') + p + '% · ' + fmtMB(l) + ' de ' + fmtMB(t); };
    show(0, file.size || 1);
    sendFile(file, kind, show).then(function (d) {
      slides[idx][kind] = d.url;
      if (kind === 'video') VIDEOS.unshift({ url: d.url, title: (file.name || '').replace(/\.[a-z0-9]+$/i, ''), size: file.size });
      if (idx === cur) { renderStage(); renderCtrls(); }
      renderStrip(); save();
    }).catch(function (er) { alert(er.message); if (prog) prog.hidden = true; })
      .then(function () { if (btn && btn.isConnected) { btn.disabled = false; btn.textContent = label; } });
  }
  function upload(btn, kind) {
    var picker = document.createElement('input'); picker.type = 'file';
    picker.accept = kind === 'video' ? 'video/mp4,video/webm' : 'image/png,image/jpeg,image/webp,image/gif';
    picker.addEventListener('change', function () { var f = picker.files && picker.files[0]; if (f) doUpload(f, kind, btn); });
    picker.click();
  }
  // Soltar una imagen o un vídeo sobre la vista previa
  stage.addEventListener('dragover', function (e) { if (e.dataTransfer && [].indexOf.call(e.dataTransfer.types || [], 'Files') >= 0) { e.preventDefault(); stage.classList.add('is-drop'); } });
  stage.addEventListener('dragleave', function () { stage.classList.remove('is-drop'); });
  stage.addEventListener('drop', function (e) {
    stage.classList.remove('is-drop');
    var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]; if (!f) return;
    e.preventDefault();
    if (!slides[cur]) { alert('Añade antes una diapositiva.'); return; }
    var k = kindOf(f); if (!k) { alert('Suelta una imagen (PNG, JPG, WebP o GIF) o un vídeo (MP4 o WebM).'); return; }
    doUpload(f, k, null);
  });
  // Fotograma del vídeo → imagen de la diapositiva (sirve de imagen mientras carga y en móviles)
  function grabFrame(btn) {
    var v = ctrls.querySelector('[data-vprev]');
    if (!v || v.readyState < 2 || !v.videoWidth) { alert('Espera a que cargue el vídeo (o dale a reproducir) e inténtalo otra vez.'); return; }
    var w = Math.min(1920, v.videoWidth), h = Math.round(v.videoHeight * w / v.videoWidth);
    var c = document.createElement('canvas'); c.width = w; c.height = h;
    try { c.getContext('2d').drawImage(v, 0, 0, w, h); } catch (er) { alert('No se ha podido capturar el fotograma.'); return; }
    c.toBlob(function (blob) {
      if (!blob) { alert('No se ha podido capturar el fotograma.'); return; }
      var file = new File([blob], 'fotograma-' + Math.round(v.currentTime) + 's.jpg', { type: 'image/jpeg' });
      doUpload(file, 'image', btn);
    }, 'image/jpeg', 0.86);
  }
  // Datos del vídeo (duración, tamaño) cuando carga la vista del panel
  ctrls.addEventListener('loadedmetadata', function (e) {
    var v = e.target; if (!v.hasAttribute || !v.hasAttribute('data-vprev')) return;
    var s = slides[cur]; if (s && s.vrate) { v.defaultPlaybackRate = s.vrate; v.playbackRate = s.vrate; }
    var info = ctrls.querySelector('[data-vinfo]'); if (!info) return;
    var meta = VIDEOS.filter(function (x) { return x.url === (s && s.video); })[0];
    info.textContent = [s.video.split('/').pop(), fmtTime(v.duration), v.videoWidth ? v.videoWidth + '×' + v.videoHeight : '', meta && meta.size ? fmtMB(meta.size) : ''].filter(Boolean).join(' · ');
    if (v.videoWidth > 2560) info.textContent += ' · ⚠ muy grande: mejor 1920 px de ancho';
  }, true);
  ctrls.addEventListener('error', function (e) {
    var v = e.target; if (!v.hasAttribute || !v.hasAttribute('data-vprev')) return;
    var info = ctrls.querySelector('[data-vinfo]'); if (info) info.textContent = '⚠ No se puede reproducir este vídeo. Usa MP4 (H.264) o WebM.';
  }, true);

  // ---------- Efectos y tiempos (para todo el carrusel) ----------
  function gRange(key, min, max, step, fmt) { return '<div class="ce-range"><input type="range" min="' + min + '" max="' + max + '" step="' + step + '" value="' + car[key] + '" data-g="' + key + '" data-num><output>' + fmt(car[key]) + '</output></div>'; }
  var FMT = {
    interval: function (v) { return (v / 1000) + ' s'; }, speed: function (v) { return v ? (v / 1000) + ' s' : 'Al instante'; },
    fx_speed: function (v) { return (v / 1000) + ' s'; }, fx_step: function (v) { return v + ' ms'; }, ov_op: function (v) { return v + '%'; },
  };
  function gSel(key, map) { return '<select data-g="' + key + '">' + opts(map, car[key]) + '</select>'; }
  function gChk(key, label) { return '<label class="check"><input type="checkbox" data-g="' + key + '"' + (car[key] ? ' checked' : '') + '> <span>' + label + '</span></label>'; }
  function renderFx() {
    fxBox.innerHTML =
      '<div class="ce-fx-grid">' +
      '<fieldset class="ce-gf"><legend>⏱ Tiempos</legend>' +
        field('Tiempo de cada diapositiva', gRange('interval', 2000, 20000, 500, FMT.interval), 'Cada diapositiva puede tener el suyo propio.') +
        field('Duración del cambio de diapositiva', gRange('speed', 0, 3000, 100, FMT.speed)) +
        gChk('auto', 'Pasar solas') + gChk('hover_pause', 'Pausar al pasar el ratón por encima') +
      '</fieldset>' +
      '<fieldset class="ce-gf"><legend>🎞 Transición y movimiento</legend>' +
        field('Cómo cambia de diapositiva', gSel('trans', { fade: 'Fundido', slide: 'Deslizar de lado', 'slide-up': 'Deslizar hacia arriba', zoom: 'Acercar', 'zoom-out': 'Alejar', blur: 'Desenfoque', none: 'Corte directo' })) +
        field('Movimiento de la foto mientras se ve', gSel('img_fx', { zoomout: 'Alejarse despacio', zoomin: 'Acercarse despacio (Ken Burns)', panl: 'Desplazarse a la izquierda', panr: 'Desplazarse a la derecha', none: 'Quieta' })) +
        field('Alto del carrusel', gSel('height', { s: 'Bajo', m: 'Medio', l: 'Alto (por defecto)', xl: 'Muy alto', full: 'Pantalla completa' })) +
      '</fieldset>' +
      '<fieldset class="ce-gf"><legend>✨ Entrada del texto</legend>' +
        field('Efecto del título', gSel('fx_title', EFFECTS)) + field('Efecto del texto', gSel('fx_text', EFFECTS)) + field('Efecto de los botones', gSel('fx_btn', EFFECTS)) +
        field('Duración del efecto', gRange('fx_speed', 200, 3000, 100, FMT.fx_speed)) +
        field('Retraso entre título, texto y botones', gRange('fx_step', 0, 1000, 20, FMT.fx_step)) +
        field('Curva de movimiento', gSel('fx_ease', EASES)) +
      '</fieldset>' +
      '<fieldset class="ce-gf"><legend>🌓 Oscurecido y texto</legend>' +
        field('Oscurecido sobre la foto', gSel('ov', { grad: 'Degradado desde la izquierda', bottom: 'Degradado desde abajo', solid: 'Capa uniforme', none: 'Ninguno' })) +
        field('Color del oscurecido', '<div class="ce-color"><input type="color" data-g="ov_color" value="' + (car.ov_color || '#6f0d12') + '"><label class="check ce-inl"><input type="checkbox" data-ovc-auto' + (car.ov_color ? '' : ' checked') + '> <span>El de la web</span></label></div>') +
        field('Intensidad del oscurecido', gRange('ov_op', 0, 100, 1, FMT.ov_op)) +
        field('Posición del texto por defecto', gSel('t_align', { left: 'A la izquierda', center: 'Centrado', right: 'A la derecha' }) + ' ' + gSel('t_valign', { top: 'Arriba', center: 'En medio', bottom: 'Abajo' })) +
        field('Texto pequeño encima del título', '<input data-g="eyebrow" maxlength="80" value="' + esc(car.eyebrow) + '"><input data-g="eyebrow_ca" maxlength="80" value="' + esc(car.eyebrow_ca) + '" placeholder="En catalán (opcional)">', 'Déjalo vacío para no mostrarlo.') +
        gChk('socio', 'Mostrar el botón «Hazte socio/a»') +
        field('Texto del botón de socio', '<input data-g="socio_text" maxlength="40" value="' + esc(car.socio_text) + '" placeholder="Hazte socio/a"><input data-g="socio_text_ca" maxlength="40" value="' + esc(car.socio_text_ca) + '" placeholder="En catalán: Fes-te\'n soci/a">') +
      '</fieldset>' +
      '<fieldset class="ce-gf"><legend>🧭 Navegación</legend>' +
        gChk('dots', 'Puntos para elegir diapositiva') + gChk('arrows', 'Flechas ‹ ›') + gChk('progress', 'Barra de tiempo') + gChk('swipe', 'Deslizar con el dedo en el móvil') +
      '</fieldset>' +
      '</div>';
  }
  fxBox.addEventListener('input', function (e) {
    var t = e.target, k = t.getAttribute('data-g'); if (!k) return;
    if (t.type === 'checkbox') return;
    if (t.hasAttribute('data-num')) { car[k] = parseFloat(t.value); var o = t.parentNode.querySelector('output'); if (o && FMT[k]) o.textContent = FMT[k](car[k]); }
    else if (k === 'ov_color') { car.ov_color = t.value; var a = fxBox.querySelector('[data-ovc-auto]'); if (a) a.checked = false; }
    else car[k] = t.value;
    save();
  });
  fxBox.addEventListener('change', function (e) {
    var t = e.target, k = t.getAttribute('data-g');
    if (t.hasAttribute('data-ovc-auto')) car.ov_color = t.checked ? '' : fxBox.querySelector('[data-g="ov_color"]').value;
    else if (k && t.type === 'checkbox') car[k] = t.checked;
    save(); renderStage();
  });

  // ---------- Ver el carrusel completo en movimiento ----------
  var modal = null;
  mount.querySelector('[data-ce-play]').addEventListener('click', function () {
    if (!slides.length) { alert('Añade al menos una diapositiva.'); return; }
    if (!modal) {
      modal = document.createElement('div'); modal.className = 'ce-modal'; modal.setAttribute('role', 'dialog'); modal.setAttribute('aria-modal', 'true'); modal.setAttribute('aria-label', 'Vista previa del carrusel');
      modal.innerHTML = '<div class="ce-modal-in"><div class="ce-modal-head"><strong>Vista previa del carrusel</strong><span class="muted small">Así se verá en la web (los botones no navegan aquí)</span><button type="button" class="btn btn-sm" data-close>✕ Cerrar</button></div><div class="ce-modal-stage"><div class="ce-scale theme-web" data-mscale></div></div></div>';
      document.body.appendChild(modal);
      modal.addEventListener('click', function (e) { if (e.target === modal || e.target.closest('[data-close]')) closeModal(); });
      document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && modal && !modal.hidden) closeModal(); });
    }
    modal.hidden = false; document.body.classList.add('ce-modal-open');
    var ms = modal.querySelector('[data-mscale]'), stg = modal.querySelector('.ce-modal-stage');
    var ha = heroAttrs();
    var SLI = car.interval || 6500, SLS = car.speed != null ? car.speed : 900;
    var fx = fxOn(car.fx_title) || fxOn(car.fx_text) || fxOn(car.fx_btn);
    var h = '<section class="' + ha.cls + '" style="' + ha.style + ';height:' + H() + 'px;min-height:0" data-w-carousel data-interval="' + SLI + '" data-speed="' + SLS + '" data-auto="' + (car.auto === false ? 0 : 1) + '" data-hover="' + (car.hover_pause === false ? 0 : 1) + '" data-swipe="' + (car.swipe === false ? 0 : 1) + '"' + (fx ? ' data-fx=1' : '') + ' data-force-motion>';
    h += slides.map(function (s, i) { return slideHTML(s, i, i === 0); }).join('');
    if (slides.length > 1 && car.arrows) h += '<button type="button" class="sl-arrow sl-prev" data-w-prev aria-label="Anterior">‹</button><button type="button" class="sl-arrow sl-next" data-w-next aria-label="Siguiente">›</button>';
    if (slides.length > 1 && car.progress) h += '<span class="sl-prog" aria-hidden="true"><i></i></span>';
    if (slides.length > 1 && car.dots !== false) h += '<div class="w-hero-dots" role="tablist">' + slides.map(function (s, i) { return '<button type="button" class="' + (i === 0 ? 'is-on' : '') + '" data-w-dot="' + i + '" aria-label="Diapositiva ' + (i + 1) + '"></button>'; }).join('') + '</div>';
    h += '</section>';
    ms.innerHTML = h;
    ms.querySelectorAll('[data-ce-box]').forEach(function (b) { b.removeAttribute('data-ce-box'); });
    var k = Math.min(1, (stg.clientWidth || 900) / W, (window.innerHeight - 120) / H());
    ms.style.width = W + 'px'; ms.style.height = H() + 'px'; ms.style.transform = 'scale(' + k + ')';
    stg.style.height = Math.round(H() * k) + 'px'; stg.style.width = Math.round(W * k) + 'px';
    applyRate(ms);
    if (window.cbInitCarousels) window.cbInitCarousels(ms);
  });
  function closeModal() { modal.hidden = true; document.body.classList.remove('ce-modal-open'); modal.querySelector('[data-mscale]').innerHTML = ''; }

  function refreshAll() { editing = null; selKey = null; renderStrip(); renderStage(); renderCtrls(); renderTbar(); save(); }
  renderFx();
  refreshAll();
  // Guardar con el formulario: si hay algo en el editor, se manda
  var form = root.closest('form');
  if (form) form.addEventListener('submit', save);
})();
