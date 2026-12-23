/* Esterilizaciones: subir la factura (PDF o foto) arrastrándola o con el botón; se guarda fuera de la carpeta pública */
(function () {
  'use strict';
  // Informe en PDF por periodos
  var rep = document.querySelector('[data-rep-dlg]');
  if (rep) {
    var repRows = JSON.parse(rep.dataset.rows || '[]'); var rf = rep.querySelector('form');
    var iso = function (y, m, d) { var t = new Date(y, m, d, 12); return t.getFullYear() + '-' + ('0' + (t.getMonth() + 1)).slice(-2) + '-' + ('0' + t.getDate()).slice(-2); };
    var range = function (k) {
      var n = new Date(); var y = n.getFullYear(); var m = n.getMonth(); var q = m - m % 3;
      return { mes: [iso(y, m, 1), iso(y, m + 1, 0)], 'mes-ant': [iso(y, m - 1, 1), iso(y, m, 0)], trim: [iso(y, q, 1), iso(y, q + 3, 0)], anio: [iso(y, 0, 1), iso(y, 11, 31)], 'anio-ant': [iso(y - 1, 0, 1), iso(y - 1, 11, 31)], todo: ['', ''] }[k];
    };
    var repSync = function () {
      var a = rf.desde.value; var b = rf.hasta.value; var c = +rf.colonia.value;
      var bad = a && b && a > b;
      var n = bad ? 0 : repRows.filter(function (r) { return (!a || r[0] >= a) && (!b || r[0] <= b) && (!c || r[1] === c); }).length;
      rep.querySelector('[data-rep-n]').textContent = bad ? 'La fecha «Desde» es posterior a «Hasta».' : n ? (n === 1 ? 'Saldrá 1 ficha.' : 'Saldrán ' + n + ' fichas.') : 'No hay gatos esterilizados en ese periodo.';
      rep.querySelector('[data-rep-go]').disabled = !n;
      rep.querySelectorAll('[data-rep-p]').forEach(function (x) { var r = range(x.dataset.repP); x.classList.toggle('is-on', r[0] === a && r[1] === b); });
    };
    // Se recuerda en este navegador qué datos se marcaron la última vez
    var repF = [].slice.call(rep.querySelectorAll('[name=campos]'));
    try { var sv = JSON.parse(localStorage.getItem('rep-campos')); if (Array.isArray(sv)) repF.forEach(function (c) { c.checked = sv.indexOf(c.value) >= 0; }); } catch (e) { /* sin memoria */ }
    var repSet = function (k) { var r = range(k); rf.desde.value = r[0]; rf.hasta.value = r[1]; repSync(); };
    document.querySelector('[data-rep-open]').addEventListener('click', function () { if (!rep.dataset.ready) { rep.dataset.ready = '1'; repSet('anio'); } rep.showModal(); });
    rep.addEventListener('click', function (e) {
      var p = e.target.closest('[data-rep-p]');
      if (p) repSet(p.dataset.repP); else if (e.target === rep || e.target.closest('[data-rep-close]')) rep.close();
    });
    rf.addEventListener('input', repSync);
    rf.addEventListener('submit', function () { try { localStorage.setItem('rep-campos', JSON.stringify(repF.filter(function (c) { return c.checked; }).map(function (c) { return c.value; }))); } catch (e) { /* sin memoria */ } setTimeout(function () { rep.close(); }, 300); });
  }
  // Vista previa de la factura
  var viewer = null;
  var openInvoice = function (a) {
    var url = a.getAttribute('href'); if (!url || url === '#') return;
    var name = a.dataset.invName || 'factura';
    if (!viewer) {
      viewer = document.createElement('dialog'); viewer.className = 'inv-dlg';
      viewer.innerHTML = '<div class="inv-dlg-head"><strong data-t></strong><span class="inv-dlg-act"><a class="btn btn-sm" data-dl>⬇ Descargar</a><a class="btn btn-sm btn-ghost" data-tab target="_blank" rel="noopener">↗ Abrir en otra pestaña</a><button type="button" class="inv-dlg-x" data-x aria-label="Cerrar">×</button></span></div><div class="inv-dlg-body" data-b></div>';
      document.body.appendChild(viewer);
      viewer.querySelector('[data-x]').addEventListener('click', function () { viewer.close(); });
      viewer.addEventListener('click', function (e) { if (e.target === viewer) viewer.close(); });
      viewer.addEventListener('close', function () { viewer.querySelector('[data-b]').innerHTML = ''; });
    }
    var q = (url.indexOf('?') < 0 ? '?' : '&') + 'nombre=' + encodeURIComponent(name);
    viewer.querySelector('[data-t]').textContent = a.dataset.invTitle || 'Factura';
    viewer.querySelector('[data-dl]').href = url + q + '&descargar=1';
    if (/^\/media\//.test(url)) viewer.querySelector('[data-dl]').setAttribute('download', name + '.' + url.split('.').pop()); else viewer.querySelector('[data-dl]').removeAttribute('download');
    viewer.querySelector('[data-tab]').href = url + q;
    var body = viewer.querySelector('[data-b]');
    body.innerHTML = /\.pdf($|\?)/i.test(url) ? '<iframe src="' + url + q + '#view=FitH" title="Factura"></iframe>' : '<img src="' + url + '" alt="Factura">';
    viewer.showModal();
  };
  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('a[data-inv-view]');
    if (!a || e.ctrlKey || e.metaKey || e.shiftKey || e.button === 1) return;
    e.preventDefault(); openInvoice(a);
  });
  var OKT = { 'application/pdf': 1, 'image/png': 1, 'image/jpeg': 1, 'image/webp': 1 };
  var uploadInvoice = async function (f, csrf) {
    if (!f) throw new Error('');
    if (!OKT[f.type]) throw new Error('Tiene que ser un PDF o una foto (JPG, PNG o WebP).');
    if (f.size > 10 * 1024 * 1024) throw new Error('El archivo pasa de 10 MB.');
    var r = await fetch('/admin/felino/esterilizaciones/factura', { method: 'POST', body: f, credentials: 'same-origin', headers: { 'Content-Type': f.type, 'X-CSRF-Token': csrf } });
    var d = await r.json().catch(function () { return {}; });
    if (!r.ok || !d.file) throw new Error(d.error || 'No se ha podido subir.');
    return d.file;
  };
  // Lista: «Subir factura» (o soltarla en la página) → se abre el registro ya relleno con los datos de la factura
  var upBtn = document.querySelector('[data-upload-invoice]');
  if (upBtn) {
    var zone = document.querySelector('[data-invoice-drop]');
    // Una factura → su registro; varias → un lote para ir guardándolas una tras otra
    var go = async function (list) {
      var files = [].slice.call(list || []).slice(0, 50); if (!files.length) return;
      var txt = upBtn.innerHTML; upBtn.disabled = true; var done = []; var errs = [];
      for (var k = 0; k < files.length; k++) {
        upBtn.textContent = files.length > 1 ? 'Subiendo ' + (k + 1) + '/' + files.length + '…' : 'Leyendo la factura…';
        try { done.push(await uploadInvoice(files[k], upBtn.dataset.csrf)); } catch (e) { errs.push(files[k].name + ': ' + (e.message || 'error')); }
      }
      if (errs.length) alert('No se han podido subir:\n' + errs.join('\n'));
      if (!done.length) { upBtn.disabled = false; upBtn.innerHTML = txt; return; }
      if (upBtn.dataset.target) { location.href = upBtn.dataset.target + '?factura=' + encodeURIComponent(done[0]); return; }
      location.href = done.length === 1 ? '/admin/felino/esterilizaciones/nueva?factura=' + encodeURIComponent(done[0]) : '/admin/felino/esterilizaciones/nueva?lote=' + encodeURIComponent(done.join(',')) + '&i=0';
    };
    upBtn.addEventListener('click', function () { var p = document.createElement('input'); p.type = 'file'; p.multiple = !upBtn.dataset.target; p.accept = 'application/pdf,image/png,image/jpeg,image/webp'; p.addEventListener('change', function () { go(p.files); }); p.click(); });
    var depth = 0;
    document.addEventListener('dragenter', function (e) { if (e.dataTransfer && [].indexOf.call(e.dataTransfer.types, 'Files') >= 0) { depth++; zone.hidden = false; } });
    document.addEventListener('dragleave', function () { if (--depth <= 0) { depth = 0; zone.hidden = true; } });
    document.addEventListener('dragover', function (e) { e.preventDefault(); });
    document.addEventListener('drop', function (e) { e.preventDefault(); depth = 0; zone.hidden = true; if (e.dataTransfer.files.length) go(e.dataTransfer.files); });
  }
  var form = document.querySelector('[data-ster-form]');
  if (!form) return;
  var clinic = form.querySelector('[data-clinic]'); var cost = form.querySelector('[data-cost]'); var hint = form.querySelector('[data-cost-hint]');
  var box = form.querySelector('[data-items]'); var totalEl = form.querySelector('[data-total]');
  var mem = []; try { mem = JSON.parse((document.getElementById('ster-mem') || {}).textContent || '[]'); } catch (e) { mem = []; }
  var money = function (c) { return (c / 100).toFixed(2).replace('.', ','); };
  var cents = function (v) { var n = parseFloat(String(v || '').replace(/\./g, '').replace(',', '.')); return isFinite(n) && n > 0 ? Math.round(n * 100) : 0; };
  var clinicId = function () { return clinic && clinic.value ? parseInt(clinic.value, 10) : 0; };
  var sexOf = function () { return (form.querySelector('input[name=sex]:checked') || {}).value; };
  var isSter = function (c) { return /esteril|castra|orqui|ovario/i.test(c || ''); };
  // Precio para un concepto: el acordado con la clínica (si es la esterilización) o el último que se pagó por ese concepto
  var priceFor = function (c) {
    if (!c) return 0;
    if (isSter(c) && clinic) { var o = clinic.options[clinic.selectedIndex]; var sx = sexOf(); var p = o && o.value && sx ? parseInt(o.dataset[sx === 'm' ? 'pm' : 'pf'], 10) || 0 : 0; if (p) return p; }
    var lc = c.toLowerCase(); var same = null; var any = null;
    mem.forEach(function (m) { if (m.c.toLowerCase() === lc) { if (m.k === clinicId() && !same) same = m; if (!any) any = m; } });
    return (same || any || {}).a || 0;
  };
  var total = function () {
    var t = 0; box.querySelectorAll('[data-item-a]').forEach(function (i) { t += cents(i.value); });
    totalEl.textContent = money(t) + ' €'; cost.value = t ? money(t) : '';
  };
  var fill = function (row, force) {
    var c = row.querySelector('[data-item-c]').value.trim(); var a = row.querySelector('[data-item-a]');
    var p = priceFor(c);
    if (p && (force || !a.value || a.dataset.auto === a.value)) { a.value = money(p); a.dataset.auto = a.value; }
    total();
  };
  var wire = function (row) {
    var c = row.querySelector('[data-item-c]'); var a = row.querySelector('[data-item-a]');
    c.addEventListener('change', function () { fill(row); }); c.addEventListener('input', function () { if (mem.some(function (m) { return m.c.toLowerCase() === c.value.trim().toLowerCase(); })) fill(row); });
    a.addEventListener('input', total);
    row.querySelector('[data-item-del]').addEventListener('click', function () { if (box.querySelectorAll('[data-item]').length > 1) row.remove(); else { c.value = ''; a.value = ''; } total(); });
  };
  var addRow = function (concept) {
    var first = box.querySelector('[data-item]'); var empty = [].find.call(box.querySelectorAll('[data-item]'), function (r) { return !r.querySelector('[data-item-c]').value && !r.querySelector('[data-item-a]').value; });
    var row = empty || first.cloneNode(true);
    if (!empty) { row.querySelectorAll('input').forEach(function (i) { i.value = ''; delete i.dataset.auto; }); box.appendChild(row); wire(row); }
    var c = row.querySelector('[data-item-c]'); if (concept) { c.value = concept; fill(row, true); } else c.focus();
  };
  if (box) {
    box.querySelectorAll('[data-item]').forEach(wire);
    form.querySelector('[data-item-add]').addEventListener('click', function () { addRow(''); });
    form.querySelectorAll('[data-chip]').forEach(function (b) { b.addEventListener('click', function () { addRow(b.dataset.chip); }); });
    // Al cambiar clínica o sexo, se actualiza el precio de la esterilización (si no se ha tocado a mano)
    var refresh = function () {
      var o = clinic && clinic.options[clinic.selectedIndex]; var sx = sexOf();
      var p = o && o.value && sx ? parseInt(o.dataset[sx === 'm' ? 'pm' : 'pf'], 10) || 0 : 0;
      hint.textContent = p ? '· precio acordado de la esterilización: ' + money(p) + ' €' : '';
      box.querySelectorAll('[data-item]').forEach(function (r) { if (isSter(r.querySelector('[data-item-c]').value)) fill(r); });
      // Formulario nuevo y vacío: se propone la línea de esterilización
      if (p && !form.querySelector('input[name=_id]') && [].every.call(box.querySelectorAll('[data-item-c]'), function (i) { return !i.value; })) addRow(sx === 'f' ? 'Esterilización (hembra)' : 'Esterilización (castración macho)');
    };
    if (clinic) clinic.addEventListener('change', refresh);
    form.querySelectorAll('input[name=sex]').forEach(function (r) { r.addEventListener('change', refresh); });
    total();
  }
  var fillFrom = async function (file) {
    try {
      var r = await fetch('/admin/felino/esterilizaciones/factura/' + encodeURIComponent(file) + '/datos', { credentials: 'same-origin' });
      var d = await r.json(); if (!r.ok) return;
      var isSter = !!form.querySelector('[name=cat_name]');
      if (isSter && d.cats && d.cats.length > 1 && !form.querySelector('[name=lote]') && !/\/esterilizaciones\/\d+/.test(location.pathname)) { location.href = '/admin/felino/esterilizaciones/nueva?lote=' + encodeURIComponent(file) + '&i=0'; return; }
      if (isSter && d.cats && d.cats[0]) { d.items = d.cats[0].items; d.cat_name = d.cats[0].name; d.sex = d.cats[0].sex || d.sex; }
      // Gasto: se marcan los gatos de la factura que ya tienen ficha
      if (!isSter && d.cats) { var nm = d.cats.map(function (c) { return c.name.toLowerCase(); }); form.querySelectorAll('[data-cat-check]').forEach(function (c) { if (nm.indexOf((c.dataset.name || '').toLowerCase()) >= 0) { c.checked = true; c.dispatchEvent(new Event('change', { bubbles: true })); } }); }
      var set = function (name, v) { var el = form.querySelector('[name=' + name + ']'); if (el && v && !el.value) el.value = v; };
      set('cat_name', d.cat_name); set('invoice_ref', (d.refs || []).join(', ').slice(0, 60));
      if (d.date) { var dt = form.querySelector('[name=date]'); dt.value = d.date; var pdt = form.querySelector('[data-paid-date]'); if (pdt) pdt.value = d.date; }
      if (d.clinic_id && clinic && !clinic.value) { clinic.value = String(d.clinic_id); clinic.dispatchEvent(new Event('change')); }
      if (d.sex && !form.querySelector('input[name=sex]:checked')) { var rs = form.querySelector('input[name=sex][value=' + d.sex + ']'); if (rs) { rs.checked = true; rs.dispatchEvent(new Event('change')); } }
      if (box && d.items && d.items.length) {
        box.querySelectorAll('[data-item]').forEach(function (row, i) { if (i) row.remove(); else { row.querySelectorAll('input').forEach(function (x) { x.value = ''; }); } });
        d.items.forEach(function (it, i) {
          if (i) form.querySelector('[data-item-add]').click();
          var rows = box.querySelectorAll('[data-item]'); var row = rows[rows.length - 1];
          row.querySelector('[data-item-c]').value = it.c; row.querySelector('[data-item-a]').value = money(it.a);
        });
        total();
      }

      var box2 = document.createElement('div'); box2.className = 'alert alert-info ster-notice';
      var ws = (d.warnings || []).filter(function (w) { return !/pendiente de pago/i.test(w); });
      box2.textContent = '📄 Datos leídos de la factura (se da por pagada): revísalos antes de guardar.' + (ws.length ? ' ' + ws.join(' ') : '');
      form.parentNode.insertBefore(box2, form);
    } catch (e) { /* se rellena a mano */ }
  };
  // Quién paga: si no es la asociación, no hay pago pendiente ni gasto en Contabilidad
  var payers = form.querySelectorAll('[data-payer]');
  if (payers.length) {
    var syncPayer = function () {
      var own = ((form.querySelector('[data-payer]:checked') || {}).value || 'asociacion') === 'asociacion';
      form.querySelectorAll('[data-own-only]').forEach(function (el) { el.hidden = !own; });
      var n = form.querySelector('[data-payer-note]'); if (n) n.hidden = own;
    };
    payers.forEach(function (r) { r.addEventListener('change', syncPayer); }); syncPayer();
  }
  // Pagada / pendiente: la fecha de pago solo se ve si está pagada
  var paidBox = form.querySelector('[data-paid]'); var paidWrap = form.querySelector('[data-paid-date-wrap]');
  if (paidBox) { var syncPaid = function () { paidWrap.hidden = !paidBox.checked; }; paidBox.addEventListener('change', syncPaid); syncPaid(); }
  var fixData = null; try { fixData = JSON.parse((document.getElementById('ster-fix') || {}).textContent || 'null'); } catch (e) { fixData = null; }
  document.querySelectorAll('[data-fix-cat]').forEach(function (b) {
    b.addEventListener('click', function () {
      if (!fixData || !box) return;
      box.querySelectorAll('[data-item]').forEach(function (row, i) { if (i) row.remove(); else row.querySelectorAll('input').forEach(function (x) { x.value = ''; }); });
      fixData.items.forEach(function (it, i) {
        if (i) form.querySelector('[data-item-add]').click();
        var rows = box.querySelectorAll('[data-item]'); var row = rows[rows.length - 1];
        row.querySelector('[data-item-c]').value = it.c; row.querySelector('[data-item-a]').value = money(it.a);
      });
      if (fixData.sex) { var rs = form.querySelector('input[name=sex][value=' + fixData.sex + ']'); if (rs) rs.checked = true; }
      if (fixData.date) form.querySelector('[name=date]').value = fixData.date;
      total();
      b.closest('.alert').className = 'alert alert-info ster-notice'; b.closest('.alert').textContent = '✔ Conceptos de ' + fixData.name + ' aplicados (' + money(fixData.total) + ' €). Revisa y pulsa Guardar.';
      box.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
  });
  // Foto del gato
  var ph = form.querySelector('input[data-photo]');
  if (ph) {
    var phDrop = form.querySelector('[data-photo-drop]'); var phImg = form.querySelector('[data-photo-img]'); var phPh = form.querySelector('[data-photo-ph]');
    var phMsg = form.querySelector('[data-photo-msg]'); var phUp = form.querySelector('[data-photo-up]'); var phDel = form.querySelector('[data-photo-del]');
    var phView = form.querySelector('[data-photo-view]');
    var setPhoto = function (u) { ph.value = u || ''; if (phView) { phView.href = u || '#'; phView.hidden = !u; } phImg.src = u || ''; phImg.hidden = !u; phPh.hidden = !!u; phDel.hidden = !u; phUp.textContent = u ? 'Cambiar' : '📷 Subir foto'; phMsg.textContent = u ? 'Foto añadida' : 'Arrastra aquí una foto o hazla con el móvil'; };
    // La foto se reduce y se pasa a JPG en el propio móvil: vale cualquier tamaño y formato que sepa abrir
    // (también HEIC en iPhone) y se quitan los datos ocultos, como el lugar donde se hizo.
    var shrink = async function (f) {
      var im;
      try { im = await createImageBitmap(f); } catch (e) {
        im = await new Promise(function (ok, ko) {
          var fr = new FileReader(); fr.onerror = ko;
          fr.onload = function () { var i = new Image(); i.onload = function () { ok(i); }; i.onerror = ko; i.src = String(fr.result).replace(/^data:(application\/octet-stream)?[;,]/, function (m) { return 'data:image/jpeg' + m.slice(-1); }); };
          fr.readAsDataURL(f);
        });
      }
      var w = im.naturalWidth || im.width; var h = im.naturalHeight || im.height; var k = Math.min(1, 1600 / Math.max(w, h));
      var cv = document.createElement('canvas'); cv.width = Math.max(1, Math.round(w * k)); cv.height = Math.max(1, Math.round(h * k));
      var cx = cv.getContext('2d'); cx.fillStyle = '#fff'; cx.fillRect(0, 0, cv.width, cv.height); cx.drawImage(im, 0, 0, cv.width, cv.height);
      if (im.close) im.close();
      var out = await new Promise(function (ok) { cv.toBlob(ok, 'image/jpeg', 0.86); });
      if (!out) throw new Error('canvas');
      return out;
    };
    var phBusy = false;
    var sendPhoto = async function (f) {
      if (!f || phBusy) return;
      phBusy = true; phMsg.textContent = 'Preparando la foto…'; phUp.disabled = true;
      try {
        try { f = await shrink(f); } catch (e) {
          if (!/^image\/(jpeg|png|webp)$/.test(f.type) || f.size > 8 * 1024 * 1024) throw new Error('Este dispositivo no puede abrir esa foto. Prueba con otra o guárdala como JPG.');
        }
        phMsg.textContent = 'Subiendo…';
        var r = await fetch('/admin/felino/esterilizaciones/foto', { method: 'POST', body: f, credentials: 'same-origin', headers: { 'Content-Type': f.type, 'X-CSRF-Token': form.dataset.csrf, 'X-Cat-Name': encodeURIComponent((form.querySelector('[name=cat_name]') || {}).value || '') } }).catch(function () { throw new Error('No hay conexión. Vuelve a intentarlo.'); });
        var d = await r.json().catch(function () { return {}; });
        if (!r.ok || !d.url) throw new Error(d.error || (r.redirected || r.status === 401 || r.status === 403 ? 'La sesión ha caducado: recarga la página y vuelve a entrar.' : 'No se ha podido subir (error ' + r.status + ').'));
        setPhoto(d.url);
      } catch (e) { phMsg.textContent = '⚠ ' + e.message; }
      phBusy = false; phUp.disabled = false;
    };
    // Si se guarda mientras la foto sube, se perdería
    form.addEventListener('submit', function (e) { if (phBusy) { e.preventDefault(); e.stopImmediatePropagation(); phMsg.textContent = 'Espera un momento: la foto aún se está subiendo.'; phMsg.scrollIntoView({ block: 'center' }); } }, true);
    // El selector va dentro de la página: en iPhone, si está suelto, a veces no avisa de la foto elegida
    var phFile = document.createElement('input'); phFile.type = 'file'; phFile.accept = 'image/*'; phFile.hidden = true; phDrop.appendChild(phFile);
    phFile.addEventListener('change', function () { var f = phFile.files[0]; sendPhoto(f).then(function () { phFile.value = ''; }); });
    phUp.addEventListener('click', function () { phFile.click(); });
    phDel.addEventListener('click', function () { setPhoto(''); });
    phDrop.addEventListener('dragover', function (e) { e.preventDefault(); e.stopPropagation(); phDrop.classList.add('is-drag'); });
    phDrop.addEventListener('dragleave', function () { phDrop.classList.remove('is-drag'); });
    phDrop.addEventListener('drop', function (e) { e.preventDefault(); e.stopPropagation(); phDrop.classList.remove('is-drag'); sendPhoto(e.dataTransfer.files[0]); });
  }
  // Fallecido: muestra la fecha, la nota y la opción del censo
  var dead = form.querySelector('[data-dead]'); var deadMore = form.querySelector('[data-dead-more]');
  if (dead) { var syncDead = function () { deadMore.hidden = !dead.checked; }; dead.addEventListener('change', syncDead); syncDead(); }
  var catPick = form.querySelector('[data-cat-pick]');
  if (catPick) catPick.addEventListener('change', function () {
    var o = catPick.options[catPick.selectedIndex]; if (!o || !o.value) return;
    var set = function (n, v) { var el = form.querySelector('[name=' + n + ']'); if (el && v != null) el.value = v; };
    set('cat_name', o.dataset.name); set('color', o.dataset.color || '');
    if (o.dataset.colony) { var col = form.querySelector('[name=colony_id]'); if (col) col.value = o.dataset.colony; }
    if (o.dataset.sex) { var rs = form.querySelector('input[name=sex][value=' + o.dataset.sex + ']'); if (rs) { rs.checked = true; rs.dispatchEvent(new Event('change')); } }
    if (o.dataset.photo && setPhoto) setPhoto(o.dataset.photo); // la foto que ya tenía la ficha del gato
  });
  // Gasto: buscador y recuento de gatos marcados
  var catFilter = form.querySelector('[data-cat-filter]');
  if (catFilter) {
    var countEl = form.querySelector('[data-cat-count]');
    var recount = function () { var n = form.querySelectorAll('[data-cat-check]:checked').length; countEl.textContent = n ? n + ' gato' + (n === 1 ? '' : 's') + ' · el importe se reparte entre ellos' : 'Ningún gato marcado (gasto general)'; };
    catFilter.addEventListener('input', function () { var v = catFilter.value.toLowerCase(); form.querySelectorAll('[data-cat-row]').forEach(function (r) { r.hidden = !!v && r.textContent.toLowerCase().indexOf(v) < 0; }); });
    form.addEventListener('change', function (e) { if (e.target.matches && e.target.matches('[data-cat-check]')) recount(); });
    recount();
  }
  var hidden = form.querySelector('[data-inv]'); var drop = form.querySelector('[data-inv-drop]');
  var nameEl = form.querySelector('[data-inv-name]'); var msg = form.querySelector('[data-inv-msg]');
  var link = form.querySelector('[data-inv-link]'); var btn = form.querySelector('[data-inv-up]');
  var OK = { 'application/pdf': 1, 'image/png': 1, 'image/jpeg': 1, 'image/webp': 1 };
  var send = async function (f) {
    if (!f) return;
    if (!OK[f.type]) { msg.textContent = 'Tiene que ser un PDF o una foto (JPG, PNG o WebP).'; drop.classList.add('is-error'); return; }
    if (f.size > 10 * 1024 * 1024) { msg.textContent = 'El archivo pasa de 10 MB.'; drop.classList.add('is-error'); return; }
    drop.classList.remove('is-error'); drop.classList.add('is-busy'); msg.textContent = 'Subiendo…'; btn.disabled = true;
    try {
      var r = await fetch('/admin/felino/esterilizaciones/factura', { method: 'POST', body: f, credentials: 'same-origin', headers: { 'Content-Type': f.type, 'X-CSRF-Token': form.dataset.csrf } });
      var d = await r.json().catch(function () { return {}; });
      if (!r.ok || !d.file) throw new Error(d.error || 'No se ha podido subir.');
      hidden.value = d.file;
      nameEl.textContent = f.name; msg.textContent = 'Factura subida. Se guarda al registrar.';
      link.href = '/admin/felino/esterilizaciones/factura/' + d.file; link.hidden = false; btn.textContent = 'Cambiar';
      drop.classList.add('is-done');
      var pd = form.querySelector('[data-paid]'); if (pd && !pd.checked) { pd.checked = true; pd.dispatchEvent(new Event('change')); }
      if (/\.pdf$/i.test(d.file)) fillFrom(d.file);
    } catch (e) { msg.textContent = e.message; drop.classList.add('is-error'); }
    drop.classList.remove('is-busy'); btn.disabled = false;
  };
  if (btn) btn.addEventListener('click', function () {
    var p = document.createElement('input'); p.type = 'file'; p.accept = 'application/pdf,image/png,image/jpeg,image/webp';
    p.addEventListener('change', function () { send(p.files[0]); }); p.click();
  });
  if (drop) {
    drop.addEventListener('dragover', function (e) { e.preventDefault(); drop.classList.add('is-drag'); });
    drop.addEventListener('dragleave', function () { drop.classList.remove('is-drag'); });
    drop.addEventListener('drop', function (e) { e.preventDefault(); drop.classList.remove('is-drag'); send(e.dataTransfer.files[0]); });
  }
})();
