/* Mapas del panel de la junta (Leaflet). Sin dependencias externas salvo los mosaicos del mapa base. */
(function () {
  'use strict';
  if (!window.L) return;

  var canVecinos = false; var canSocios = false;
  var COLORS = { socio: '#1e7a45', pendiente: '#d97706', baja: '#7c7f84', vecino: '#2563eb' };
  var LABELS = { socio: 'Socio/a al corriente', pendiente: 'Cuota pendiente o vencida', baja: 'Baja', vecino: 'Vecino/a (no socio)' };

  function baseLayers(map) {
    var osm = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19, attribution: '&copy; colaboradores de OpenStreetMap',
    });
    var orto = L.tileLayer('https://www.ign.es/wmts/pnoa-ma?request=GetTile&service=WMTS&VERSION=1.0.0&Layer=OI.OrthoimageCoverage&Style=default&Format=image/jpeg&TileMatrixSet=GoogleMapsCompatible&TileMatrix={z}&TileRow={y}&TileCol={x}', {
      maxZoom: 20, attribution: 'Ortofoto PNOA &copy; IGN',
    });
    osm.addTo(map);
    L.control.layers({ 'Mapa': osm, 'Vista aérea': orto }, null, { position: 'topright' }).addTo(map);
  }

  // Contorno oficial de la urbanización
  function boundary(map, fit) {
    return fetch('/static/data/can-bonastre.geojson').then(function (r) { return r.json(); }).then(function (gj) {
      var layer = L.geoJSON(gj, { style: { color: '#a3141b', weight: 2, fillColor: '#d4a84f', fillOpacity: 0.08, dashArray: '6 4' }, interactive: false }).addTo(map);
      if (fit) map.fitBounds(layer.getBounds(), { padding: [20, 20] });
      return layer;
    }).catch(function () { /* sin contorno */ });
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; });
  }

  // ---------- Ficha emergente y vista previa de una vivienda ----------
  var fmtD = function (d) { if (!d) return '—'; var x = new Date(d); return isNaN(x) ? '—' : x.toLocaleDateString('es-ES', { day: 'numeric', month: 'short', year: 'numeric' }); };
  var eur = function (c) { return ((c || 0) / 100).toFixed(2).replace('.', ',') + ' €'; };
  var initials = function (n) { return String(n || '?').trim().split(/\s+/).filter(function (w) { return /^[a-zà-ÿ]/i.test(w); }).slice(0, 2).map(function (w) { return w[0]; }).join('').toUpperCase() || '?'; };
  var avatar = function (p, cls) { return p.photo ? '<img class="' + cls + '" src="' + esc(p.photo) + '" alt="">' : '<span class="' + cls + '">' + esc(initials(p.n || p.name)) + '</span>'; };
  function popupCard(p) {
    var rows = [['📍', esc(p.a)]];
    if (p.s) rows.push(['🎫', 'Socio/a nº <b>' + esc(p.s) + '</b>']);
    if (p.p) rows.push(['👪', '<b>' + esc(p.p) + '</b> persona' + (p.p == 1 ? '' : 's') + ' en la vivienda']);
    if (p.e) rows.push(['📅', (p.c === 'socio' ? 'Cuota al día hasta ' : 'Cuota vencida el ') + '<b>' + fmtD(p.e) + '</b>']);
    if (p.v === 'pendiente') rows.push(['⏳', 'Cuenta pendiente de validar']);
    return '<div class="hp" style="--c:' + COLORS[p.c] + '">' +
      '<div class="hp-head">' + avatar(p, 'hp-av') + '<div><strong>' + esc(p.n) + '</strong><span class="hp-tag">' + LABELS[p.c] + '</span></div></div>' +
      '<ul class="hp-rows">' + rows.map(function (r) { return '<li><span>' + r[0] + '</span><span>' + r[1] + '</span></li>'; }).join('') + '</ul>' +
      '<div class="hp-actions"><button type="button" class="hp-btn hp-primary" data-preview="' + p.id + '">👁 Vista previa</button>' +
      (canVecinos ? '<a class="hp-btn" href="/admin/vecinos/' + p.id + '">Ficha</a>' : '') +
      (p.m && canSocios ? '<a class="hp-btn" href="/admin/socios/' + p.m + '">Socio/a</a>' : '') + '</div></div>';
  }
  function previewHtml(d, p) {
    var col = COLORS[p ? p.c : 'vecino'];
    var stat = function (n, l) { return '<div class="pv-stat"><b>' + n + '</b><span>' + l + '</span></div>'; };
    var dl = function (rows) {
      return '<dl class="pv-dl">' + rows.filter(function (r) { return r && r[1] != null && r[1] !== ''; })
        .map(function (r) { return '<dt>' + r[0] + '</dt><dd>' + r[1] + '</dd>'; }).join('') + '</dl>';
    };
    var h = '<div class="pv-head" style="--c:' + col + '">' + avatar({ name: d.name, photo: d.photo }, 'pv-av') +
      '<div><h2>' + esc(d.name) + '</h2><p>' + esc(d.address || '') + '</p><span class="pv-tag">' + (p ? LABELS[p.c] : '') + '</span>' +
      (d.member && d.member.number ? ' <span class="pv-tag pv-tag-soft">Socio/a nº ' + esc(d.member.number) + '</span>' : '') + '</div>' +
      '<button type="button" class="pv-close" data-pv-close aria-label="Cerrar">×</button></div><div class="pv-body">';
    if (d.contact) {
      h += '<section><h3>Contacto</h3>' + dl([
        ['Email', '<a href="mailto:' + esc(d.contact.email) + '">' + esc(d.contact.email) + '</a>' + (d.contact.mail_optout ? ' <small class="pv-muted">(no quiere avisos)</small>' : '')],
        ['Móvil', d.contact.phone ? '<a href="tel:' + esc(d.contact.phone) + '">' + esc(d.contact.phone) + '</a>' : '—'],
        ['Nacionalidad', esc(d.nationality || '—')]]) + '</section>';
    }
    var mates = d.household.mates.map(function (x) {
      return esc(x.name) + (x.member ? ' <small class="pv-muted">(' + (x.member.current ? 'socio/a' : 'socio/a con cuota pendiente') + (x.member.number ? ' nº ' + esc(x.member.number) : '') + ')</small>' : '');
    });
    h += '<section><h3>Vivienda</h3>' + dl([
      ['Dirección', esc(d.address || '—')],
      ['Personas', esc(d.household.size || d.household_size || '—')],
      ['Otras cuentas en la casa', mates.length ? mates.join('<br>') : 'Nadie más registrado'],
      ['Ref. catastral', d.cadastral_ref ? '<code>' + esc(d.cadastral_ref) + '</code>' : null],
      ['Ubicación', d.lat ? '<a href="https://www.google.com/maps?q=' + d.lat + ',' + d.lng + '" target="_blank" rel="noopener">Abrir en Google Maps ↗</a>' : '—']]) + '</section>';
    if (d.member) {
      var mm = d.member;
      var state = mm.current ? '✔ Cuota al día hasta ' + fmtD(mm.period_end)
        : '✖ ' + (mm.status === 'baja' ? 'Dado/a de baja' + (mm.cancelled_at ? ' el ' + fmtD(mm.cancelled_at) : '')
          : 'Cuota pendiente' + (mm.period_end ? ' (venció el ' + fmtD(mm.period_end) + ')' : ''));
      h += '<section><h3>Socio/a</h3><div class="pv-member ' + (mm.current ? 'ok' : 'ko') + '">' + state + '</div>' +
        dl([['Número', mm.number ? 'nº ' + esc(mm.number) : 'Sin asignar'], ['Socio/a desde', fmtD(mm.since)], ['Cuota', eur(mm.fee_cents) + ' / año'],
          ['Renovación', mm.auto_renew ? 'Automática' : 'Manual'],
          d.payments ? ['Último pago', d.payments.last ? eur(d.payments.last.amount_cents) + ' · ' + fmtD(d.payments.last.created_at) : 'Ninguno'] : null,
          d.payments ? ['Total pagado', eur(d.payments.total_cents) + ' en ' + d.payments.count + ' pago' + (d.payments.count === 1 ? '' : 's')] : null]) + '</section>';
    }
    var pa = d.participation;
    h += '<section><h3>Participación</h3><div class="pv-stats">' + stat(pa.votes, 'votos') + stat(pa.signatures, 'firmas') +
      stat(pa.suggestions, 'sugerencias') + stat(pa.reservations, 'reservas') + '</div></section>';
    h += '<section><h3>Cuenta</h3>' + dl([['Registro', fmtD(d.created_at)], ['Último acceso', fmtD(d.last_login_at)],
      ['Estado', d.status === 'activo' ? 'Validada' : d.status === 'pendiente' ? 'Pendiente de validar' : esc(d.status)]]) + '</section>';
    h += '</div><div class="pv-foot">' + (d.links.vecino ? '<a class="btn" href="' + d.links.vecino + '">Abrir ficha del vecino/a</a>' : '') +
      (d.links.socio ? '<a class="btn btn-ghost" href="' + d.links.socio + '">Ficha de socio/a</a>' : '') +
      '<button type="button" class="btn btn-ghost" data-pv-close>Cerrar</button></div>';
    return h;
  }
  var dlg = null;
  function openPreview(id, p) {
    if (!dlg) {
      dlg = document.createElement('dialog'); dlg.className = 'pv-dialog'; document.body.appendChild(dlg);
      dlg.addEventListener('click', function (e) { if (e.target === dlg || e.target.closest('[data-pv-close]')) dlg.close(); });
    }
    dlg.innerHTML = '<div class="pv-loading">Cargando…</div>';
    if (!dlg.open) dlg.showModal();
    fetch('/admin/mapa/ficha/' + encodeURIComponent(id), { headers: { accept: 'application/json' }, credentials: 'same-origin' })
      .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
      .then(function (d) { dlg.innerHTML = previewHtml(d, p); })
      .catch(function () { dlg.innerHTML = '<div class="pv-loading">No se ha podido cargar la ficha. <button type="button" class="btn btn-ghost" data-pv-close>Cerrar</button></div>'; });
  }

  // ---------- Mapa general de la urbanización ----------
  var big = document.getElementById('mapa-urbanizacion');
  if (big) {
    var data = [];
    try { data = JSON.parse(document.getElementById('map-data').textContent); } catch (e) { /* vacío */ }
    var c = big.dataset.center.split(',').map(Number);
    var map = L.map(big, { scrollWheelZoom: true }).setView(c, 15);
    baseLayers(map);
    boundary(map, true);
    canVecinos = big.dataset.canVecinos === '1'; canSocios = big.dataset.canSocios === '1';
    var byId = {}; data.forEach(function (p) { byId[p.id] = p; });
    big.addEventListener('click', function (e) { var b = e.target.closest('[data-preview]'); if (b) openPreview(b.dataset.preview, byId[b.dataset.preview]); });
    var groups = {};
    Object.keys(COLORS).forEach(function (k) { groups[k] = L.layerGroup(); });
    data.forEach(function (p) {
      var m = L.circleMarker([p.lat, p.lng], { radius: 8, color: '#fff', weight: 2, fillColor: COLORS[p.c], fillOpacity: 0.95 });
      m.bindPopup(popupCard(p), { className: 'home-pop', maxWidth: 320, minWidth: 260 });
      groups[p.c].addLayer(m);
    });
    var filters = document.querySelectorAll('#map-filters input');
    function sync() {
      filters.forEach(function (f) {
        if (f.checked) groups[f.value].addTo(map); else map.removeLayer(groups[f.value]);
      });
    }
    filters.forEach(function (f) { f.addEventListener('change', sync); });
    sync();
  }

  // ---------- Mapa de una vivienda (ficha del vecino): punto arrastrable ----------
  var one = document.getElementById('mapa-vecino');
  if (one) {
    var lat = parseFloat(one.dataset.lat);
    var lng = parseFloat(one.dataset.lng);
    var has = isFinite(lat) && isFinite(lng);
    var ctr = has ? [lat, lng] : one.dataset.center.split(',').map(Number);
    var m1 = L.map(one).setView(ctr, has ? 18 : 15);
    baseLayers(m1);
    boundary(m1, !has);
    var inLat = document.getElementById('geo-lat');
    var inLng = document.getElementById('geo-lng');
    var save = document.getElementById('geo-save');
    var marker = L.marker(ctr, {
      draggable: one.dataset.editable === '1', autoPan: true,
      icon: L.divIcon({ className: 'house-pin', html: '<span></span>', iconSize: [28, 28], iconAnchor: [14, 28] }),
    }).addTo(m1);
    function moved(ll) {
      if (!inLat) return;
      inLat.value = ll.lat.toFixed(6);
      inLng.value = ll.lng.toFixed(6);
      if (save) { save.disabled = false; save.textContent = 'Guardar esta posición'; }
    }
    marker.on('dragend', function () { moved(marker.getLatLng()); });
    if (one.dataset.editable === '1') {
      m1.on('click', function (e) { marker.setLatLng(e.latlng); moved(e.latlng); });
    }
  }
})();
