// Datos ocultos (quién cuida la colonia): tapados salvo que se pulse «Mostrar»
  (function () {
    document.querySelectorAll('[data-secret-toggle]').forEach(function (b) {
      var i = document.getElementById(b.getAttribute('aria-controls')); if (!i) return;
      b.addEventListener('click', function () { var on = i.classList.toggle('is-secret'); b.textContent = on ? '👁 Mostrar' : '🙈 Ocultar'; });
      var f = i.form; if (f) f.addEventListener('submit', function () { i.classList.add('is-secret'); });
    });
  })();
// Formulario de colonias: total de crías al momento
  (function () {
    var box = document.querySelector('[data-kits]'); if (!box) return;
    var ins = box.querySelectorAll('input[type=number]'); var tot = box.querySelector('[data-kits-tot]'); var sum = box.querySelector('[data-kits-sum]');
    var upd = function () { var n = 0; ins.forEach(function (i) { n += Math.max(0, parseInt(i.value, 10) || 0); }); tot.textContent = n; sum.value = n; };
    ins.forEach(function (i) { i.addEventListener('input', upd); });
  })();
// Formulario de colonias: total de gatos adultos, «sin identificar» y que machos + hembras no lo superen
  (function () {
    var box = document.querySelector('[data-adults]'); if (!box) return;
    var form = box.closest('form');
    var T = box.querySelector('[data-ad-total]'); var M = form.querySelector('[name=males]'); var F = form.querySelector('[name=females]');
    var SM = form.querySelector('[name=sterilized_males]'); var SF = form.querySelector('[name=sterilized_females]');
    var U = box.querySelector('[data-ad-u]'); var badge = box.querySelector('[data-ad-tot-badge]'); var err = box.querySelector('[data-ad-err]');
    var n = function (i) { return i ? Math.max(0, parseInt(i.value, 10) || 0) : 0; };
    var touched = false; // si nunca se ha tocado el total y no había «sin identificar», sigue a machos + hembras
    var follow = n(T) === n(M) + n(F);
    var upd = function () {
      var m = n(M), f = n(F);
      if (follow && !touched) T.value = m + f;
      var t = n(T); var u = t - m - f;
      U.textContent = Math.max(0, u); badge.textContent = t;
      var msg = '';
      if (u < 0) msg = 'Machos y hembras (' + (m + f) + ') no pueden ser más que el total de gatos (' + t + ').';
      else if (SM && n(SM) > m) msg = 'No puede haber más machos esterilizados (' + n(SM) + ') que machos (' + m + ').';
      else if (SF && n(SF) > f) msg = 'No puede haber más hembras esterilizadas (' + n(SF) + ') que hembras (' + f + ').';
      err.hidden = !msg; err.innerHTML = '';
      if (msg) {
        err.appendChild(document.createTextNode('⚠ ' + msg + ' '));
        if (u < 0) { var b = document.createElement('button'); b.type = 'button'; b.className = 'btn btn-sm btn-ghost'; b.textContent = 'Subir el total a ' + (m + f); b.addEventListener('click', function () { T.value = m + f; touched = true; upd(); }); err.appendChild(b); }
      }
      T.setCustomValidity(u < 0 ? msg : '');
      if (SM) SM.setCustomValidity(n(SM) > m ? 'Más esterilizados que machos' : '');
      if (SF) SF.setCustomValidity(n(SF) > f ? 'Más esterilizadas que hembras' : '');
      box.classList.toggle('is-bad', !!msg);
    };
    T.addEventListener('input', function () { touched = true; upd(); });
    [M, F, SM, SF].forEach(function (i) { if (i) i.addEventListener('input', upd); });
    upd();
  })();
/* Mapa de colonias felinas (panel Can Bonastre Felino) y mapa del informe para el Ayuntamiento */
(function () {
  'use strict';
  if (!window.L) return;
  var el = document.getElementById('mapa-colonias');
  if (!el) return;
  var data = { colonies: [] };
  try { data = JSON.parse(document.getElementById('colonias-data').textContent); } catch (e) { /* vacío */ }
  (data.colonies || []).forEach(function (x) { x.u = x.u || 0; }); // adultos sin identificar
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var c = el.dataset.center.split(',').map(Number);
  var pub = el.hasAttribute('data-public');
  var map = L.map(el, { scrollWheelZoom: true, zoomControl: !pub }).setView(c, 15);
  if (pub) L.control.zoom({ position: 'bottomright' }).addTo(map);
  var osm = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; colaboradores de OpenStreetMap' }).addTo(map);
  var orto = L.tileLayer('https://www.ign.es/wmts/pnoa-ma?request=GetTile&service=WMTS&VERSION=1.0.0&Layer=OI.OrthoimageCoverage&Style=default&Format=image/jpeg&TileMatrixSet=GoogleMapsCompatible&TileMatrix={z}&TileRow={y}&TileCol={x}', { maxZoom: 20, attribution: 'Ortofoto PNOA &copy; IGN' });
  if (!el.hasAttribute('data-static')) L.control.layers({ 'Mapa': osm, 'Vista aérea': orto }, null, { position: 'topright' }).addTo(map);
  fetch('/static/data/can-bonastre.geojson').then(function (r) { return r.json(); }).then(function (gj) {
    var layer = L.geoJSON(gj, { style: { color: '#a3141b', weight: 2, fillColor: '#d4a84f', fillOpacity: 0.08, dashArray: '6 4' }, interactive: false }).addTo(map);
    if (!data.colonies.length) map.fitBounds(layer.getBounds(), { padding: [20, 20] });
  }).catch(function () {});

  var PIN = '<svg class="cpin-svg" viewBox="0 0 40 52" aria-hidden="true"><path d="M20 1.5C9.8 1.5 1.5 9.6 1.5 19.7c0 13.2 16.3 28.6 17.2 29.5a1.9 1.9 0 0 0 2.6 0c.9-.9 17.2-16.3 17.2-29.5C38.5 9.6 30.2 1.5 20 1.5z"/></svg>';
  var pinIcon = function (kind, label, extra, kits) {
    return L.divIcon({ className: 'cpin cpin-' + kind + (extra ? ' ' + extra : ''), iconSize: [40, 52], iconAnchor: [20, 50], popupAnchor: [0, -44], tooltipAnchor: [0, -46],
      html: PIN + '<span class="cpin-n">' + label + '</span>' + (kits ? '<span class="cpin-kits" title="Crías">🍼' + kits + '</span>' : '') + '<span class="cpin-shadow"></span>' });
  };
  var kindOf = function (pending, active, kits) { return !active ? 'off' : pending ? 'bad' : kits ? 'kit' : 'ok'; };
  var icon = function (pending, active, label, kits) { return pinIcon(kindOf(pending, active, kits), esc(label), '', kits); };
  // Ficha emergente de un gato (al pulsarlo en la lista de la colonia)
  var CATREG = []; var catDlg = null;
  var st = document.createElement('style');
  st.textContent = '.cat-dlg{border:0;padding:0;border-radius:18px;width:min(380px,92vw);box-shadow:0 20px 60px rgba(0,0,0,.35);overflow:hidden;font:inherit}' +
    '.cat-dlg::backdrop{background:rgba(17,24,39,.55)}.cat-dlg-pic{position:relative;background:#f3efe6;aspect-ratio:4/3;max-height:50vh;width:100%;overflow:hidden;display:grid;place-items:center}' +
    '.cp-cats li img.cp-cat-m{border-color:#2f6db5}.cp-cats li img.cp-cat-f{border-color:#c2417a}.cat-dlg-pic img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;object-position:center 30%;display:block}' +
    '.cat-dlg-x{position:absolute;top:10px;right:10px;width:34px;height:34px;border-radius:50%;border:0;background:rgba(255,255,255,.92);font-size:22px;line-height:1;cursor:pointer;box-shadow:0 1px 4px rgba(0,0,0,.25)}' +
    '.cat-dlg-b{padding:16px 18px 18px}.cat-dlg-h{display:flex;align-items:center;gap:8px;margin:0 0 10px;font-size:20px}' +
    '.cat-dlg-sx{display:inline-grid;place-items:center;width:24px;height:24px;border-radius:50%;color:#fff;font-size:14px;font-weight:700}.cat-dlg-sx.m{background:#2f6db5}.cat-dlg-sx.f{background:#c2417a}' +
    '.cat-dlg dl{display:grid;grid-template-columns:auto 1fr;gap:6px 14px;margin:0;font-size:14px}.cat-dlg dt{color:#6b7280}.cat-dlg dd{margin:0;font-weight:600}' +
    '.cat-dlg-dead{margin:0 0 10px;display:inline-block;background:#374151;color:#fff;font-size:12px;font-weight:700;padding:3px 9px;border-radius:999px}' +
    '.cat-dlg.is-dead img{filter:grayscale(1)}.cat-dlg-a{display:inline-block;margin-top:14px;font-weight:700}' +
    '.cp-cats .cp-cat-btn{all:unset;box-sizing:border-box;display:flex;align-items:center;gap:8px;width:100%;cursor:pointer;border-radius:10px;padding:3px 6px;text-align:left;font:inherit;color:inherit}.cp-cats .cp-cat-btn>span{display:grid;line-height:1.2;min-width:0}.cp-cats .cp-cat-btn b{font-size:13px;color:#111827}.cp-cats .cp-cat-btn small{color:#6b7280;font-size:11px}.cp-cats .cp-cat-btn:hover,.cp-cats .cp-cat-btn:focus-visible{background:#f3f4f6}';
  document.head.appendChild(st);
  var openCat = function (k) {
    var r = CATREG[k]; if (!r) return; var c = r.c; var ca = data.lang === 'ca';
    var T = function (es, cat) { return ca ? cat : es; };
    var fd = function (d) { var p = String(d || '').split('-'); return p.length === 3 ? p[2] + '/' + p[1] + '/' + p[0] : ''; };
    if (!catDlg) {
      catDlg = document.createElement('dialog'); catDlg.className = 'cat-dlg'; document.body.appendChild(catDlg);
      catDlg.addEventListener('click', function (e) { if (e.target === catDlg || e.target.closest('[data-cat-x]')) catDlg.close(); });
    }
    var sx = c.s === 'm' ? ['m', '♂', T('Macho', 'Mascle')] : ['f', '♀', T('Hembra', 'Femella')];
    var rows = [[T('Sexo', 'Sexe'), sx[2]], [T('Colonia', 'Colònia'), r.col], c.co ? [T('Pelaje', 'Pelatge'), c.co] : null,
      [T('Esterilizado', 'Esterilitzat'), fd(c.d)], c.c ? [T('Clínica', 'Clínica'), c.c] : null].filter(Boolean);
    catDlg.classList.toggle('is-dead', !!c.x);
    catDlg.innerHTML = '<div class="cat-dlg-pic">' + '<img src="' + esc(c.p || '/static/img/gato-sin-foto-felina.jpg') + '" alt="' + (c.p ? esc(c.n) : T('Sin foto', 'Sense foto')) + '">' +
      '<button type="button" class="cat-dlg-x" data-cat-x aria-label="' + T('Cerrar', 'Tancar') + '">×</button></div>' +
      '<div class="cat-dlg-b"><h3 class="cat-dlg-h">' + esc(c.n) + ' <span class="cat-dlg-sx ' + sx[0] + '">' + sx[1] + '</span></h3>' +
      (c.x ? '<p class="cat-dlg-dead">✝ ' + T('Fallecid', 'Mort') + (ca ? (c.s === 'f' ? 'a' : '') : (c.s === 'f' ? 'a' : 'o')) + (c.xd ? ' · ' + fd(c.xd) : '') + '</p>' : '') +
      '<dl>' + rows.map(function (w) { return '<dt>' + w[0] + '</dt><dd>' + esc(w[1]) + '</dd>'; }).join('') + '</dl>' +
      (c.id && !pub ? '<a class="cat-dlg-a" href="/admin/felino/gatos/' + c.id + '">' + T('Abrir su ficha →', 'Obrir la fitxa →') + '</a>' : '') + '</div>';
    catDlg.showModal();
  };
  document.addEventListener('click', function (e) { var b = e.target.closest && e.target.closest('[data-cp-cat]'); if (b) { e.preventDefault(); openCat(+b.dataset.cpCat); } });
  var popupHtml = function (x) {
    var ca = data.lang === 'ca';
    var T = function (es, cat) { return ca ? cat : es; };
    var sm = x.sm != null ? x.sm : 0; var sf = x.sf != null ? x.sf : Math.max(0, x.s - sm);
    var adults = x.m + x.f + x.u; var done = Math.min(x.s, adults); var left = Math.max(0, adults - done);
    var pct = adults ? Math.round(done * 100 / adults) : 100;
    var state = !x.active ? ['off', T('Inactiva', 'Inactiva')] : left ? ['bad', T('Faltan ', 'Falten ') + left + T(' por esterilizar', ' per esterilitzar')] : x.k ? ['kit', T('Adultos esterilizados · faltan ', 'Adults esterilitzats · falten ') + x.k + T(x.k === 1 ? ' cría' : ' crías', x.k === 1 ? ' cria' : ' cries')] : ['ok', T('Todos esterilizados', 'Tots esterilitzats')];
    var row = function (sym, label, tot, st) {
      var no = Math.max(0, tot - st);
      return '<div class="cp-row"><span class="cp-sex">' + sym + '</span><span class="cp-lab">' + label + ' <b>' + tot + '</b></span>' +
        '<span class="cp-pill cp-ok" title="' + T('Esterilizados', 'Esterilitzats') + '">✔ ' + Math.min(st, tot) + '</span>' +
        '<span class="cp-pill cp-no' + (no ? '' : ' cp-zero') + '" title="' + T('Sin esterilizar', 'Sense esterilitzar') + '">✖ ' + no + '</span></div>';
    };
    var dots = '';
    if (adults + (x.k || 0) <= 50) {
      for (var i = 0; i < adults; i++) dots += '<i class="' + (i < done ? 'ok' : 'no') + '"></i>';
      for (var j = 0; j < (x.k || 0); j++) dots += '<i class="kit" title="' + T('Cría', 'Cria') + '"></i>';
    }
    return '<div class="cp">' +
      '<div class="cp-head"><span class="cp-cat">🐾</span><div><strong>' + esc(x.n) + '</strong>' + (x.a ? '<small>' + esc(x.a) + '</small>' : '') + '</div></div>' +
      (data.approx ? '<div class="cp-approx">📍 <span><b>' + T('Ubicación aproximada', 'Ubicació aproximada') + '</b>' + T('El círculo rojo marca la zona.', 'El cercle vermell marca la zona.') + '</span></div>' : '') +
      '<div class="cp-state cp-' + state[0] + '">' + state[1] + '</div>' +
      '<div class="cp-bar" role="img" aria-label="' + pct + '%"><span style="width:' + pct + '%"></span></div>' +
      '<div class="cp-pct"><span class="cp-g">' + done + ' ' + T('esterilizados', 'esterilitzats') + '</span><span class="cp-r">' + left + ' ' + T('sin esterilizar', 'sense esterilitzar') + '</span></div>' +
      (dots ? '<div class="cp-dots">' + dots + '</div>' : '') +
      row('♂', T('Machos', 'Mascles'), x.m, sm) + row('♀', T('Hembras', 'Femelles'), x.f, sf) +
      (x.u ? '<div class="cp-row"><span class="cp-sex">?</span><span class="cp-lab">' + T('Sin identificar', 'Sense identificar') + ' <b>' + x.u + '</b></span></div>' : '') +
      (x.k ? (function () {
        var km = x.km || 0, kf = x.kf || 0, ku = x.ku != null ? x.ku : Math.max(0, x.k - km - kf);
        var pill = function (cls, sym, n, title) { return '<span class="cp-pill cp-kp ' + cls + (n ? '' : ' cp-zero') + '" title="' + title + '">' + sym + ' ' + n + '</span>'; };
        return '<div class="cp-row cp-krow"><span class="cp-sex">🍼</span><span class="cp-lab">' + T('Crías', 'Cries') + ' <b>' + x.k + '</b></span>' +
          pill('cp-km', '♂', km, T('Crías macho', 'Cries mascle')) + pill('cp-kf', '♀', kf, T('Crías hembra', 'Cries femella')) + pill('cp-ku', '?', ku, T('Sin identificar', 'Sense identificar')) + '</div>' +
          '<div class="cp-khint">' + T('Se esterilizan al alcanzar la edad adecuada', 'S\'esterilitzen quan arriben a l\'edat adequada') + '</div>';
      })() : '') +
      (x.cats && x.cats.length ? (function () {
        var MES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
        var fd = function (d) { var p = String(d || '').split('-'); return p.length === 3 ? (+p[2]) + ' ' + MES[+p[1] - 1] + ' ' + p[0].slice(2) : ''; };
        var list = x.cats.slice(0, 12).map(function (c) {
          var pic = c.p ? '<img src="' + esc(c.p) + '" alt="" loading="lazy">' : '<img class="cp-cat-no cp-cat-' + (c.s === 'm' ? 'm' : 'f') + '" src="/static/img/gato-sin-foto-mini.jpg" alt="" loading="lazy">';
          CATREG.push({ c: c, col: x.n }); return '<li' + (c.x ? ' class="is-dead"' : '') + '><button type="button" class="cp-cat-btn" data-cp-cat="' + (CATREG.length - 1) + '" title="' + T('Ver su ficha', 'Veure la fitxa') + '">' + pic + '<span><b>' + esc(c.n) + (c.x ? ' ✝' : '') + '</b><small>' + fd(c.d) + (c.c ? ' · ' + esc(c.c) : '') + (c.x ? ' · ' + T('fallecido', 'mort') : '') + '</small></span></button></li>';
        }).join('');
        return '<div class="cp-cats"><p class="cp-cats-t">✂️ ' + T('Esterilizados aquí', 'Esterilitzats aquí') + ' <b>' + x.cats.length + '</b></p><ul>' + list + '</ul>' +
          (x.cats.length > 12 ? '<p class="cp-cats-more">' + T('y ', 'i ') + (x.cats.length - 12) + T(' más', ' més') + '</p>' : '') + '</div>';
      })() : '') +
      (el.hasAttribute('data-static') || pub ? '' : '<a class="cp-edit" href="/admin/felino/colonias/' + x.id + '">✎ ' + T('Editar colonia', 'Editar colònia') + '</a>') +
      '</div>';
  };
  var bounds = [];
  var zones = {};
  var formEl = document.querySelector('[data-colony-form]');
  var editId = formEl ? parseInt(formEl.dataset.editId, 10) || 0 : 0;
  var editing = null;
  data.colonies.forEach(function (x) {
    var adults = x.m + x.f + x.u;
    bounds.push([x.lat, x.lng]);
    if (editId && x.id === editId) { editing = x; return; } // la que se edita se pinta aparte, para poder moverla
    if (el.hasAttribute('data-zones')) { // informe: solo la zona aproximada; las colonias de una misma zona van juntas
      var key = x.lat + ',' + x.lng; var k = kindOf(x.s < adults, x.active, x.k);
      var z = zones[key] || (zones[key] = { lat: x.lat, lng: x.lng, idx: [], kind: k });
      z.idx.push(x.idx); if (k === 'bad' || (k === 'ok' && z.kind === 'off')) z.kind = k;
      return;
    }
    if (data.approx) L.circle([x.lat, x.lng], { radius: x.r || 110, color: '#c0262d', weight: 1.5, opacity: 0.55, fillColor: '#e5484d', fillOpacity: 0.14, interactive: false }).addTo(map);
    var m = L.marker([x.lat, x.lng], { icon: icon(x.s < adults, x.active, adults + x.k, x.k), riseOnHover: true }).addTo(map);
    m.bindPopup(popupHtml(x), { className: 'col-pop', maxWidth: 300, minWidth: 250 });
    m.bindTooltip(esc(x.n) + (data.approx ? ' · ' + (data.lang === 'ca' ? 'ubicació aproximada' : 'ubicación aproximada') : ''), { direction: 'top', className: 'cpin-tip', opacity: 1 });
  });
  Object.keys(zones).forEach(function (key) {
    var z = zones[key]; var zc = ({ off: '#7c7f84', bad: '#c0262d', ok: '#1e7a45' })[z.kind];
    L.circle([z.lat, z.lng], { radius: 190, color: zc, weight: 2, fillColor: zc, fillOpacity: 0.18, dashArray: '5 4', interactive: false }).addTo(map)
      .bindTooltip(z.idx.join(' · '), { permanent: true, direction: 'center', className: 'zone-lbl', opacity: 1 });
  });
  if (el.hasAttribute('data-zones')) map.setMaxZoom(16);
  // Con el recuadro de datos abierto (pantallas anchas), el encuadre deja libre su espacio
  var panelW = document.querySelector('[data-mp]') && window.innerWidth >= 700 && window.innerHeight >= 560 ? 360 : 50;
  if (bounds.length && !editId) map.fitBounds(bounds, { paddingTopLeft: [panelW, 50], paddingBottomRight: [50, 50], maxZoom: el.hasAttribute('data-zones') ? 16 : 17 });
  // Leyenda de colores
  var legend = L.control({ position: 'bottomleft' });
  legend.onAdd = function () {
    var d = L.DomUtil.create('div', 'cpin-legend');
    var ca = data.lang === 'ca';
    d.innerHTML = '<span><i class="lg-bad"></i>' + (ca ? 'Per esterilitzar' : 'Por esterilizar') + '</span><span><i class="lg-kitp"></i>' + (ca ? 'Adults esterilitzats, cries pendents' : 'Adultos esterilizados, crías pendientes') + '</span><span><i class="lg-ok"></i>' + (ca ? 'Tots esterilitzats' : 'Todos esterilizados') + '</span><span><i class="lg-off"></i>' + (ca ? 'Inactiva' : 'Inactiva') + '</span><span><i class="lg-kit">🍼</i>' + (ca ? 'Cries' : 'Crías') + '</span>' +
      (formEl ? '<span><i class="lg-new"></i>' + (editId ? 'La que editas' : 'Nueva colonia') + '</span>' : '');
    return d;
  };
  if (data.colonies.length || formEl) legend.addTo(map);

  // ---------- Formulario: situar la colonia ----------
  var mp = document.querySelector('[data-mp]');
  if (mp) {
    var tg = mp.querySelector('[data-mp-toggle]');
    var setMp = function (closed) { mp.classList.toggle('is-closed', closed); tg.setAttribute('aria-expanded', closed ? 'false' : 'true'); };
    if (window.innerWidth < 700 || window.innerHeight < 560) setMp(true);
    tg.addEventListener('click', function () { setMp(!mp.classList.contains('is-closed')); });
  }
  var form = formEl;
  if (!form) return;
  // El formulario de colonia nueva solo se abre al pulsar «Nueva colonia»
  var panel = document.querySelector('[data-col-panel]');
  var grid = document.querySelector('[data-col-grid]');
  var isOpen = function () { return !!editId || (panel && !panel.hidden); };
  var addLink = null;
  var setCtl = function () {
    if (!addLink || editId) return;
    if (isOpen()) { addLink.classList.add('is-on'); addLink.innerHTML = '<b>＋</b> Haz clic en el mapa para situarla'; addLink.removeAttribute('href'); }
    else { addLink.classList.remove('is-on'); addLink.innerHTML = '<b>＋</b> Nueva colonia'; addLink.href = '/admin/felino/colonias?nueva=1#nueva'; }
  };
  var openNew = function (focus) {
    if (editId || !panel) return;
    panel.hidden = false; if (grid) grid.classList.remove('col-grid-solo');
    el.classList.add('cpin-picking'); setCtl();
    setTimeout(function () { map.invalidateSize(); }, 30);
    if (focus !== false) {
      panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
      var nm = form.querySelector('[name=name]'); if (nm) setTimeout(function () { nm.focus({ preventScroll: true }); }, 350);
    }
  };
  var closeNew = function () {
    if (editId || !panel) return;
    panel.hidden = true; if (grid) grid.classList.add('col-grid-solo');
    el.classList.remove('cpin-picking');
    if (draft) { map.removeLayer(draft); draft = null; }
    latI.value = ''; lngI.value = ''; if (msg) msg.textContent = '';
    setCtl(); setTimeout(function () { map.invalidateSize(); }, 30);
    if (history.replaceState && /nueva/.test(location.search + location.hash)) history.replaceState(null, '', location.pathname);
    el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  };
  // Botón en el mapa para empezar una colonia nueva
  var addCtl = L.control({ position: 'topleft' });
  addCtl.onAdd = function () {
    var a = L.DomUtil.create('a', 'cpin-add'); addLink = a;
    a.href = '/admin/felino/colonias' + (editId ? '?nueva=1#nueva' : ''); a.innerHTML = '<b>＋</b> Nueva colonia'; a.title = 'Añadir una colonia nueva';
    if (!editId) a.addEventListener('click', function (e) { e.preventDefault(); if (!isOpen()) openNew(); });
    L.DomEvent.disableClickPropagation(a);
    return a;
  };
  addCtl.addTo(map);
  setCtl();
  if (isOpen() && !editId) el.classList.add('cpin-picking');
  if (!editId) {
    document.querySelectorAll('[data-new-colony]').forEach(function (b) { b.addEventListener('click', function (e) { e.preventDefault(); openNew(); }); });
    document.querySelectorAll('[data-new-close]').forEach(function (b) { b.addEventListener('click', function (e) { e.preventDefault(); closeNew(); }); });
  }
  var latI = form.querySelector('[data-lat]'); var lngI = form.querySelector('[data-lng]');
  var msg = form.querySelector('[data-geo-msg]');
  var draft = null;
  var place = function (lat, lng, text) {
    latI.value = lat.toFixed(6); lngI.value = lng.toFixed(6);
    if (!draft) {
      var lbl = editing ? esc(editing.m + editing.f + editing.u + editing.k) : '+';
      var kind = editing ? kindOf(editing.s < editing.m + editing.f + editing.u, editing.active, editing.k) : 'new';
      draft = L.marker([lat, lng], { draggable: true, autoPan: true, zIndexOffset: 1000, icon: pinIcon(kind, lbl, 'cpin-sel', editing ? editing.k : 0) }).addTo(map);
      draft.bindTooltip(editing ? esc(editing.n) + ' · arrástrala para moverla' : 'Nueva colonia · arrástrala para afinar', { direction: 'top', className: 'cpin-tip', opacity: 1, permanent: true });
      draft.on('dragstart', function () { draft.getElement().classList.add('is-drag'); });
      draft.on('dragend', function () { draft.getElement().classList.remove('is-drag'); var p = draft.getLatLng(); latI.value = p.lat.toFixed(6); lngI.value = p.lng.toFixed(6); msg.textContent = 'Posición ajustada a mano. Guarda para que se quede.'; });
    } else draft.setLatLng([lat, lng]);
    map.setView([lat, lng], Math.max(map.getZoom(), 17));
    el.classList.remove('cpin-picking');
    msg.textContent = text || 'Situada en el mapa. Puedes arrastrar el marcador para afinar.';
  };
  if (latI.value && lngI.value) place(parseFloat(latI.value), parseFloat(lngI.value), 'Situada en el mapa. Puedes arrastrar el marcador para afinar.');
  // Un clic en el mapa solo sitúa la colonia nueva (o una que aún no tiene sitio): así no se mueve otra sin querer
  map.on('click', function (e) {
    if (!isOpen()) return;
    if (editId && latI.value) { msg.textContent = 'Para mover esta colonia, arrastra su chincheta.'; return; }
    place(e.latlng.lat, e.latlng.lng, 'Situada donde has hecho clic. Puedes arrastrar la chincheta para afinar.');
  });
  if (!editId && (location.hash === '#nueva' || /[?&]nueva=1/.test(location.search))) openNew();
  var full = form.querySelector('[data-addr-full]');
  var parts = form.querySelectorAll('[data-addr-part]');
  var joinAddr = function () { var a = [].map.call(parts, function (p) { return p.value.trim(); }).filter(Boolean).join(' '); if (full) full.value = a; return a; };
  parts.forEach(function (p) { p.addEventListener('input', joinAddr); });
  var btn = form.querySelector('[data-geocode]');
  btn.addEventListener('click', async function () {
    var addr = parts.length ? joinAddr() : form.querySelector('[name=address]').value.trim();
    if (addr.length < 4) { msg.textContent = 'Escribe primero la dirección.'; return; }
    btn.disabled = true; msg.textContent = 'Buscando…';
    try {
      var body = new URLSearchParams({ _csrf: btn.dataset.csrf, address: addr });
      var r = await fetch('/admin/felino/colonias/situar', { method: 'POST', body: body, credentials: 'same-origin' });
      var d = await r.json();
      if (d.lat) place(d.lat, d.lng, 'Encontrada: ' + (d.label || addr) + '. Arrastra el marcador si no es el sitio exacto.');
      else msg.textContent = 'No se ha encontrado esa dirección. Haz clic en el mapa para situarla.';
    } catch (e) { msg.textContent = 'No se ha podido buscar ahora. Haz clic en el mapa para situarla.'; }
    btn.disabled = false;
  });
})();
