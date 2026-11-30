/* Alta manual de socios de Can Bonastre Felino: datos del vecino/a, hoja de consentimiento (RGPD) y firma en pantalla */
(function () {
  'use strict';
  // Página de impresión de la hoja
  document.querySelectorAll('[data-print-now]').forEach(function (b) { b.addEventListener('click', function () { window.print(); }); });

  var form = document.querySelector('[data-felino-new]');
  if (!form) return;
  var pick = form.querySelector('[data-user-pick]');
  var fields = { name: form.querySelector('[data-f=name]'), email: form.querySelector('[data-f=email]'), phone: form.querySelector('[data-f=phone]') };
  pick.addEventListener('change', function () {
    var o = pick.options[pick.selectedIndex];
    if (!o || !o.value) return;
    ['name', 'email', 'phone'].forEach(function (k) { fields[k].value = o.dataset[k] || ''; });
    reset();
  });

  // ---------- Consentimiento ----------
  var dlg = document.querySelector('[data-cs-dlg]');
  var check = form.querySelector('[data-cs-check]');
  var state = form.querySelector('[data-cs-state]');
  var H = {}; form.querySelectorAll('[data-cs]').forEach(function (i) { H[i.dataset.cs] = i; });
  var $ = function (s) { return dlg.querySelector(s); };
  var err = $('[data-cs-err]');
  var METHOD = { efectivo: 'en efectivo', transferencia: 'por transferencia o Bizum', otro: 'por otro medio' };
  var MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  var today = function () { var d = new Date(); return d.getDate() + ' de ' + MESES[d.getMonth()] + ' de ' + d.getFullYear(); };
  var amount = function () { var n = parseFloat(String(form.amount.value).replace(',', '.')); return isFinite(n) ? n.toFixed(2).replace('.', ',').replace(',00', '') : ''; };
  var data = function () { return { name: fields.name.value.trim(), email: fields.email.value.trim(), phone: fields.phone.value.trim(), amount: amount(), method: METHOD[form.method.value] || '', date: today() }; };
  var fillDoc = function () {
    var d = data();
    dlg.querySelectorAll('[data-cv]').forEach(function (el) { el.textContent = d[el.dataset.cv] || (el.dataset.cv === 'email' || el.dataset.cv === 'phone' ? '—' : '______'); });
    var pr = $('[data-cs-print]');
    if (pr) pr.href = '/admin/felino/consentimiento/imprimir?' + new URLSearchParams({ name: d.name, email: d.email, phone: d.phone, amount: d.amount, method: form.method.value }).toString();
    $('[data-cs-copy-row]').hidden = !d.email;
  };

  // Recuadro de firma (dedo, lápiz o ratón)
  var pad = $('[data-cs-pad]'); var ctx = pad.getContext('2d'); var hint = $('[data-cs-pad-hint]');
  var ink = 0; var drawing = false; var last = null;
  var sizePad = function () {
    var r = pad.getBoundingClientRect(); if (!r.width) return;
    var dpr = window.devicePixelRatio || 1;
    pad.width = Math.round(r.width * dpr); pad.height = Math.round(r.height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.lineWidth = 2.4; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = '#111827';
    ink = 0; hint.hidden = false;
  };
  var pos = function (e) { var r = pad.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  pad.addEventListener('pointerdown', function (e) { e.preventDefault(); pad.setPointerCapture(e.pointerId); drawing = true; last = pos(e); hint.hidden = true; });
  pad.addEventListener('pointermove', function (e) {
    if (!drawing) return; var p = pos(e);
    ctx.beginPath(); ctx.moveTo(last.x, last.y); ctx.lineTo(p.x, p.y); ctx.stroke();
    ink += Math.hypot(p.x - last.x, p.y - last.y); last = p;
  });
  ['pointerup', 'pointercancel', 'pointerleave'].forEach(function (t) { pad.addEventListener(t, function () { drawing = false; }); });
  $('[data-cs-clear]').addEventListener('click', function () { ctx.clearRect(0, 0, pad.width, pad.height); ink = 0; hint.hidden = false; });

  var how = function () { var r = dlg.querySelector('input[name=cs_how]:checked'); return r ? r.value : 'firma'; };
  dlg.querySelectorAll('input[name=cs_how]').forEach(function (r) {
    r.addEventListener('change', function () { dlg.querySelectorAll('[data-pane]').forEach(function (p) { p.hidden = p.dataset.pane !== how(); }); if (how() === 'firma') sizePad(); err.textContent = ''; });
  });

  var open = function () {
    if (fields.name.value.trim().length < 2) { fields.name.focus(); fields.name.reportValidity && fields.name.setCustomValidity('Escribe primero el nombre de la persona.'); fields.name.reportValidity(); fields.name.setCustomValidity(''); return; }
    fillDoc(); err.textContent = '';
    var sg = $('[data-cs-signer]'); if (!sg.value) sg.value = fields.name.value.trim();
    dlg.showModal();
    dlg.querySelector('.cs-dlg-body').scrollTop = 0;
    requestAnimationFrame(sizePad);
  };
  var reset = function () {
    if (!H.method.value) return;
    ['method', 'sig', 'signer', 'comms', 'copy'].forEach(function (k) { H[k].value = ''; });
    check.checked = false; state.textContent = '· los datos han cambiado: vuelve a pedir la firma'; state.className = 'cs-state cs-state-warn';
  };
  ['input', 'change'].forEach(function (ev) { [fields.name, fields.email, form.amount, form.method].forEach(function (el) { el.addEventListener(ev, reset); }); });

  check.addEventListener('click', function (e) {
    if (check.checked) { e.preventDefault(); open(); }
    else { ['method', 'sig', 'signer', 'comms', 'copy'].forEach(function (k) { H[k].value = ''; }); state.textContent = '· pendiente: pulsa para firmar'; state.className = 'cs-state'; }
  });
  form.addEventListener('submit', function (e) { if (!H.method.value) { e.preventDefault(); open(); } });
  dlg.querySelectorAll('[data-cs-close]').forEach(function (b) { b.addEventListener('click', function () { dlg.close(); }); });

  $('[data-cs-ok]').addEventListener('click', function () {
    var m = how(); err.textContent = '';
    var signer = $('[data-cs-signer]').value.trim();
    if (m === 'firma') {
      if (signer.length < 2) { err.textContent = 'Escribe el nombre de quien firma.'; return; }
      if (ink < 60) { err.textContent = 'Falta la firma: que firme en el recuadro.'; return; }
    }
    if (m === 'papel' && !$('[data-cs-paper]').checked) { err.textContent = 'Confirma que tienes la hoja firmada.'; return; }
    if (m === 'verbal' && !$('[data-cs-verbal]').checked) { err.textContent = 'Confirma que le has leído la información y la ha aceptado.'; return; }
    if (!$('[data-cs-accept]').checked) { err.textContent = 'Para darse de alta tiene que dar su consentimiento (casilla obligatoria).'; return; }
    H.method.value = m;
    H.sig.value = m === 'firma' ? pad.toDataURL('image/png') : '';
    H.signer.value = m === 'firma' ? signer : fields.name.value.trim();
    H.comms.value = $('[data-cs-comms]').checked ? '1' : '';
    H.copy.value = fields.email.value.trim() && $('[data-cs-copy]').checked ? '1' : '';
    check.checked = true;
    state.textContent = { firma: '· ✔ firmado en pantalla por ' + signer, papel: '· ✔ firmado en papel', verbal: '· ✔ aceptado por teléfono' }[m];
    state.className = 'cs-state cs-state-ok';
    dlg.close();
  });
})();
