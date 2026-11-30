// Pequeñas mejoras de interfaz (todo funciona también sin JavaScript)

// Diálogo de confirmación propio (sustituye al cuadro gris del navegador). Devuelve una promesa true/false.
window.cbConfirm = (message, opts = {}) => new Promise((resolve) => {
  const ca = document.documentElement.lang === 'ca';
  const danger = opts.danger != null ? opts.danger : /borra|elimin|baja|cancel|quitar|anular|esborr|baixa|treure/i.test(message);
  const dlg = document.createElement('dialog');
  dlg.className = 'cb-confirm' + (danger ? ' is-danger' : '');
  dlg.setAttribute('aria-labelledby', 'cb-confirm-msg');
  dlg.innerHTML = `<div class="cb-confirm-ico" aria-hidden="true">${danger ? '!' : '?'}</div>
    <p class="cb-confirm-title">${ca ? 'Confirma-ho' : 'Confirma'}</p>
    <p class="cb-confirm-msg" id="cb-confirm-msg"></p>
    <div class="cb-confirm-actions">
      <button type="button" class="btn btn-ghost" data-no>${opts.no || (ca ? 'Cancel·la' : 'Cancelar')}</button>
      <button type="button" class="btn ${danger ? 'btn-danger' : ''}" data-yes>${opts.yes || (ca ? 'Sí, continua' : 'Sí, continuar')}</button>
    </div>`;
  dlg.querySelector('#cb-confirm-msg').textContent = message;
  document.body.appendChild(dlg);
  const done = (v) => { dlg.close(); dlg.remove(); resolve(v); };
  dlg.querySelector('[data-yes]').addEventListener('click', () => done(true));
  dlg.querySelector('[data-no]').addEventListener('click', () => done(false));
  dlg.addEventListener('cancel', (e) => { e.preventDefault(); done(false); });
  dlg.addEventListener('click', (e) => { if (e.target === dlg) done(false); });
  if (typeof dlg.showModal === 'function') dlg.showModal(); else { dlg.remove(); resolve(window.confirm(message)); return; }
  dlg.querySelector(danger ? '[data-no]' : '[data-yes]').focus();
});

document.addEventListener('DOMContentLoaded', () => {
  // Confirmaciones antes de enviar formularios delicados
  document.querySelectorAll('form[data-confirm]').forEach((form) => {
    form.addEventListener('submit', async (e) => {
      if (form.dataset.confirmed === '1') { delete form.dataset.confirmed; return; }
      e.preventDefault();
      e.stopImmediatePropagation();
      const submitter = e.submitter;
      if (await window.cbConfirm(form.dataset.confirm)) {
        form.dataset.confirmed = '1';
        if (form.requestSubmit) form.requestSubmit(submitter && submitter.form === form ? submitter : undefined); else form.submit();
      }
    });
  });

  // Límite de opciones en votaciones múltiples
  document.querySelectorAll('form[data-max-choices]').forEach((form) => {
    const max = parseInt(form.dataset.maxChoices, 10);
    const boxes = form.querySelectorAll('input[type=checkbox][name=option]');
    if (!boxes.length) return;
    const sync = () => {
      const n = form.querySelectorAll('input[type=checkbox][name=option]:checked').length;
      boxes.forEach((b) => { b.disabled = !b.checked && n >= max; });
    };
    boxes.forEach((b) => b.addEventListener('change', sync));
  });

  // Botones "Copiar"
  document.querySelectorAll('[data-copy]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      // data-copy-abs: ruta del propio portal → se copia la dirección completa
      const text = btn.dataset.copyAbs ? new URL(btn.dataset.copyAbs, location.origin).href : btn.dataset.copy;
      const label = btn.textContent;
      try {
        if (navigator.clipboard && window.isSecureContext) await navigator.clipboard.writeText(text);
        else { // http sin cifrar: el portapapeles moderno no está disponible
          const ta = document.createElement('textarea'); ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
          document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove();
        }
        btn.textContent = 'Copiado';
      } catch { window.prompt('Copia el enlace:', text); }
      setTimeout(() => { btn.textContent = label; }, 1500);
    });
  });

  // Subdominio: forzar minúsculas y caracteres válidos mientras se escribe
  document.querySelectorAll('[data-slug-preview]').forEach((input) => {
    input.addEventListener('input', () => {
      const pos = input.selectionStart;
      input.value = input.value.toLowerCase()
        .normalize('NFD').replace(/[̀-ͯ]/g, '')
        .replace(/[^a-z0-9-]/g, '-').replace(/-{2,}/g, '-');
      input.setSelectionRange(pos, pos);
    });
  });
});

// ---------- Buscar la referencia catastral a partir de la dirección (ventana emergente con foto) ----------
// Muestra la casa encontrada con su foto de fachada; si no es, se puede pasar al número anterior o siguiente.
document.addEventListener('click', async (ev) => {
  const btn = ev.target.closest('[data-catastro]');
  if (!btn) return;
  const form = btn.closest('form');
  const status = btn.closest('.catastro-help') && btn.closest('.catastro-help').querySelector('[data-catastro-result]');
  const addr = form && form.querySelector('#address');
  const field = form && form.querySelector('#cadastral_ref');
  if (!field) return;
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const say = (html, cls) => { if (!status) return; status.hidden = false; status.className = 'catastro-result ' + (cls || ''); status.innerHTML = html; };
  if (!addr || addr.value.trim().length < 4) {
    say('Escribe primero la <strong>dirección</strong> (calle y número) y vuelve a pulsar.', 'is-error');
    if (addr) addr.focus();
    return;
  }
  if (status) status.hidden = true;

  const numEl = form.querySelector('#address-number');
  const typed = (addr.value.trim() + (numEl && numEl.value.trim() ? ', ' + numEl.value.trim() : '')).trim();
  const typedNum = (typed.match(/\d+/) || [])[0];
  const withNumber = (n) => (typedNum ? typed.replace(/\d+/, String(n)) : typed + ' ' + n);
  const numOf = (d) => parseInt(((d && d.encontrada) || '').match(/\d+/) || ['0'], 10) || null;
  const search = async (address) => {
    try {
      const body = new URLSearchParams({ _csrf: btn.dataset.csrf, address });
      const r = await fetch('/catastro/buscar', { method: 'POST', body, headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, credentials: 'same-origin' });
      return await r.json().catch(() => ({ error: 'No se ha podido consultar el Catastro.' }));
    } catch {
      return { error: 'No se ha podido consultar el Catastro. Inténtalo más tarde o déjala en blanco.' };
    }
  };

  btn.disabled = true;
  const label = btn.innerHTML;
  btn.textContent = 'Buscando en el Catastro…';
  const first = await search(typed);
  btn.disabled = false;
  btn.innerHTML = label;
  if (first.error) { say(esc(first.error), 'is-error'); return; }

  const piso = (i) => {
    const p = [];
    if (i.escalera && i.escalera !== 'T') p.push('Escalera ' + esc(i.escalera));
    if (i.planta && !/^(OD|00)$/.test(i.planta)) p.push('Planta ' + esc(i.planta));
    if (i.puerta && i.puerta !== 'OS') p.push('Puerta ' + esc(i.puerta));
    return p.join(' · ');
  };
  const detail = (i) => [i.uso, i.superficie ? i.superficie + ' m²' : '', i.anyo ? 'construido en ' + i.anyo : ''].filter(Boolean).map(esc).join(' · ');

  const dlg = document.createElement('dialog');
  dlg.className = 'cat-modal';
  dlg.setAttribute('aria-labelledby', 'cat-modal-title');
  document.body.appendChild(dlg);
  let current = first;
  let busy = false;

  const render = (data, note) => {
    current = data;
    const n = numOf(data);
    const one = data.inmuebles.length === 1;
    let html = '<div class="cat-modal-in">' +
      '<div class="cat-modal-head"><div><h2 id="cat-modal-title">' + (one ? '¿Es esta tu vivienda?' : '¿Cuál es tu vivienda?') + '</h2>' +
      '<p class="small muted">Dirección encontrada: <strong>' + esc(data.encontrada) + '</strong></p></div>' +
      '<button type="button" class="cat-close" data-cat-close aria-label="Cerrar">×</button></div>' +
      '<div class="cat-modal-body">' +
      (n ? '<div class="cat-nav" role="group" aria-label="Cambiar de número">' +
        '<button type="button" class="btn btn-sm btn-ghost" data-cat-step="-1"' + (n <= 1 ? ' disabled' : '') + '>‹ Nº ' + (n - 1 || '') + '</button>' +
        '<span class="cat-nav-now">Nº <strong>' + n + '</strong></span>' +
        '<button type="button" class="btn btn-sm btn-ghost" data-cat-step="1">Nº ' + (n + 1) + ' ›</button></div>' : '') +
      (note ? '<p class="cat-note">' + note + '</p>' : '') +
      (one ? '' : '<p class="small">En esta parcela hay varios inmuebles. Elige el tuyo:</p>') +
      '<ul class="catastro-list">';
    data.inmuebles.slice(0, 30).forEach((i) => {
      html += '<li><div><strong>' + esc(i.direccion) + '</strong>' +
        (piso(i) ? '<br><span>' + piso(i) + '</span>' : '') +
        (detail(i) ? '<br><span class="muted small">' + detail(i) + '</span>' : '') +
        '<br><code>' + esc(i.rc) + '</code></div>' +
        '<button type="button" class="btn btn-sm" data-rc="' + esc(i.rc) + '">' + (one ? 'Sí, es la mía' : 'Es esta') + '</button></li>';
    });
    // Primero las opciones (es la mía / no la encuentro) y debajo la foto de la fachada para comprobarlo
    html += '</ul>' +
      '<div class="cat-nofind"><button type="button" class="btn btn-sm btn-ghost" data-cat-no>No la encuentro</button></div>' +
      '<figure class="cat-photo"><span data-cat-photo-msg>Cargando la foto del Catastro…</span>' +
      '<img alt="Fachada de la parcela según el Catastro" src="/catastro/foto/' + encodeURIComponent(data.parcela) + '" hidden>' +
      '<figcaption>Foto de fachada · Sede Electrónica del Catastro</figcaption></figure></div>' +
      '<div class="cat-modal-foot"><span class="hint">¿No es tu casa? Prueba con el número anterior o el siguiente. Datos públicos del Catastro: solo se consulta la dirección.</span></div></div>';
    dlg.innerHTML = html;

    const img = dlg.querySelector('.cat-photo img');
    const msg = dlg.querySelector('[data-cat-photo-msg]');
    img.addEventListener('load', () => { img.hidden = false; msg.hidden = true; });
    img.addEventListener('error', () => { msg.textContent = 'El Catastro no tiene foto de esta fachada.'; dlg.querySelector('.cat-photo figcaption').hidden = true; });

    dlg.querySelector('[data-cat-close]').addEventListener('click', () => dlg.close());
    dlg.querySelector('[data-cat-no]').addEventListener('click', () => {
      dlg.close();
      say('De acuerdo. Puedes escribirla a mano (está en el recibo del IBI) o dejarla en blanco.', '');
    });
    dlg.querySelectorAll('[data-cat-step]').forEach((b) => b.addEventListener('click', () => step(parseInt(b.dataset.catStep, 10))));
    dlg.querySelectorAll('[data-rc]').forEach((b) => b.addEventListener('click', () => {
      field.value = b.dataset.rc;
      const chosen = numOf(current);
      dlg.close();
      if (chosen && typedNum && String(chosen) !== typedNum) {
        say('Referencia catastral añadida: <code>' + esc(b.dataset.rc) + '</code>. Es la del <strong>nº ' + chosen + '</strong> y en la dirección pusiste el nº ' + esc(typedNum) + '. ' +
          '<button type="button" class="btn btn-sm btn-ghost" data-cat-fix>Cambiar la dirección al nº ' + chosen + '</button>', 'is-ok');
        const fix = status && status.querySelector('[data-cat-fix]');
        if (fix) fix.addEventListener('click', () => {
          addr.value = typed.replace(/\d+/, String(chosen));
          say('Dirección y referencia catastral actualizadas. Recuerda guardar el formulario.', 'is-ok');
        });
      } else {
        say('Referencia catastral añadida: <code>' + esc(b.dataset.rc) + '</code>. Recuerda guardar el formulario.', 'is-ok');
      }
    }));
  };

  // Pasar al número anterior/siguiente. Si el Catastro devuelve la misma parcela (ese número no le consta), se sigue avanzando.
  const step = async (dir) => {
    if (busy) return;
    busy = true;
    dlg.querySelectorAll('[data-cat-step]').forEach((b) => { b.disabled = true; });
    const nowEl = dlg.querySelector('.cat-nav-now');
    if (nowEl) nowEl.textContent = 'Buscando…';
    let n = numOf(current) || parseInt(typedNum || '0', 10);
    let found = null;
    let skipped = [];
    for (let k = 0; k < 4; k++) {
      n += dir;
      if (n < 1) break;
      const d = await search(withNumber(n));
      if (d && !d.error && d.parcela && d.parcela !== current.parcela) { found = d; break; }
      skipped.push(n);
    }
    busy = false;
    if (found) {
      const realN = numOf(found);
      const note = skipped.length ? 'El Catastro no tiene el nº ' + skipped.join(', ') + '; te mostramos el siguiente que sí tiene.' :
        (realN && realN !== n ? 'Del nº ' + n + ' no hay datos; esta es la parcela más cercana.' : '');
      render(found, note);
    } else {
      render(current, 'No hemos encontrado otra casa en esa dirección ' + (dir < 0 ? 'hacia atrás' : 'hacia delante') + '.');
    }
  };

  dlg.addEventListener('close', () => { dlg.remove(); btn.focus(); });
  dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); }); // clic fuera
  render(first);
  if (typeof dlg.showModal === 'function') dlg.showModal(); else dlg.setAttribute('open', '');
});

// ---------- Web de la asociación: menú móvil, submenús, cabecera y carrusel ----------
document.addEventListener('DOMContentLoaded', () => {
  const header = document.querySelector('[data-w-header]');
  if (header) {
    const burger = header.querySelector('[data-w-burger]');
    if (burger) burger.addEventListener('click', () => {
      const open = header.classList.toggle('is-open');
      burger.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
    header.querySelectorAll('[data-w-sub]').forEach((b) => b.addEventListener('click', () => {
      const li = b.closest('li');
      const open = li.classList.toggle('is-sub-open');
      b.setAttribute('aria-expanded', open ? 'true' : 'false');
    }));
    const onScroll = () => header.classList.toggle('is-scrolled', window.scrollY > 10);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
  }

  window.cbInitCarousels = (root) => (root || document).querySelectorAll('[data-w-carousel]').forEach(initCarousel);
  window.cbInitCarousels();
});

// Carrusel: cada diapositiva con su tiempo en pantalla, transición configurable, flechas, puntos, barra de progreso y deslizar con el dedo
function initCarousel(car) {
  if (car.dataset.ready) return;
  car.dataset.ready = '1';
  const slides = [...car.querySelectorAll('[data-w-slide]')];
  const dots = [...car.querySelectorAll('[data-w-dot]')];
  const prog = car.querySelector('.sl-prog i');
  // (en la vista previa del panel se reproduce siempre, para poder ver los efectos)
  const reduce = !car.hasAttribute('data-force-motion') && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  // Animar también los textos de la primera diapositiva al cargar
  // Vídeo de fondo: solo suena (sin audio) el de la diapositiva visible
  const playVid = (k) => slides.forEach((s, j) => {
    const v = s.querySelector('video'); if (!v) return;
    const shown = getComputedStyle(v).display !== 'none';
    if (j === k && !reduce && shown) {
      const r = parseFloat(v.dataset.rate); if (r) { v.defaultPlaybackRate = r; v.playbackRate = r; }
      const p = v.play(); if (p && p.catch) p.catch(() => {});
    } else v.pause();
  });
  playVid(0);
  if (car.dataset.fx && slides[0] && !reduce) { slides[0].classList.remove('is-on'); void car.offsetWidth; requestAnimationFrame(() => slides[0].classList.add('is-on')); }
  if (slides.length < 2) return;
  const base = parseInt(car.dataset.interval, 10) || 6500;
  const speed = parseInt(car.dataset.speed, 10) || 900;
  const auto = car.dataset.auto !== '0' && !reduce;
  let i = 0; let timer = null; let hover = false;
  const durOf = (k) => parseInt(slides[k].dataset.dur, 10) || base;
  const schedule = () => {
    clearTimeout(timer);
    if (prog) { prog.style.animation = 'none'; void prog.offsetWidth; }
    if (!auto || hover || document.hidden || !car.isConnected) return;
    const d = durOf(i);
    timer = setTimeout(() => show(i + 1, false), d);
    if (prog) prog.style.animation = 'sl-prog ' + d + 'ms linear forwards';
  };
  const show = (n, back) => {
    if (!car.isConnected) return;
    const prev = i;
    i = (n + slides.length) % slides.length;
    if (prev === i) return schedule();
    car.classList.toggle('sl-back', !!back);
    void car.offsetWidth; // la nueva entra por el lado correcto
    slides.forEach((s, k) => { s.classList.toggle('is-on', k === i); s.classList.toggle('is-out', k === prev); s.setAttribute('aria-hidden', k === i ? 'false' : 'true'); });
    setTimeout(() => slides[prev].classList.remove('is-out'), speed + 60);
    dots.forEach((d, k) => d.classList.toggle('is-on', k === i));
    playVid(i);
    schedule();
  };
  dots.forEach((d) => d.addEventListener('click', () => { const k = parseInt(d.dataset.wDot, 10); show(k, k < i); }));
  const prevB = car.querySelector('[data-w-prev]'); const nextB = car.querySelector('[data-w-next]');
  if (prevB) prevB.addEventListener('click', () => show(i - 1, true));
  if (nextB) nextB.addEventListener('click', () => show(i + 1, false));
  if (car.dataset.hover !== '0') {
    car.addEventListener('mouseenter', () => { hover = true; clearTimeout(timer); if (prog) prog.style.animationPlayState = 'paused'; });
    car.addEventListener('mouseleave', () => { hover = false; schedule(); });
  }
  if (car.dataset.swipe !== '0') {
    let x0 = null;
    car.addEventListener('touchstart', (e) => { x0 = e.touches[0].clientX; }, { passive: true });
    car.addEventListener('touchend', (e) => { if (x0 == null) return; const dx = e.changedTouches[0].clientX - x0; x0 = null; if (Math.abs(dx) > 45) show(dx < 0 ? i + 1 : i - 1, dx > 0); });
  }
  car.addEventListener('keydown', (e) => { if (e.key === 'ArrowLeft') show(i - 1, true); else if (e.key === 'ArrowRight') show(i + 1, false); });
  document.addEventListener('visibilitychange', () => (document.hidden ? clearTimeout(timer) : schedule()));
  schedule();
}

// ---------- Panel: editor de secciones de la web ----------
document.addEventListener('DOMContentLoaded', () => {
  // Subir una imagen y ponerla en el campo de al lado (o insertarla en el texto / añadirla a la lista)
  document.querySelectorAll('[data-upload]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const picker = document.createElement('input');
      picker.type = 'file';
      picker.accept = 'image/png,image/jpeg,image/webp,image/gif';
      picker.addEventListener('change', async () => {
        const file = picker.files && picker.files[0];
        if (!file) return;
        if (file.size > 6 * 1024 * 1024) { alert('La imagen pesa más de 6 MB. Redúcela antes de subirla.'); return; }
        const label = btn.textContent;
        btn.disabled = true;
        btn.textContent = 'Subiendo…';
        try {
          const r = await fetch('/admin/web/imagen', {
            method: 'POST', body: file, credentials: 'same-origin',
            headers: { 'Content-Type': file.type || 'application/octet-stream', 'X-CSRF-Token': btn.dataset.csrf, 'X-File-Name': encodeURIComponent(file.name || '') },
          });
          const data = await r.json().catch(() => ({ error: 'No se ha podido subir la imagen.' }));
          if (data.error) { alert(data.error); return; }
          if (btn.hasAttribute('data-upload-insert')) {
            const ta = document.querySelector('[data-editor]');
            const alt = (prompt('Describe brevemente la imagen (para personas con discapacidad visual):', '') || '').replace(/"/g, '');
            replaceSel(ta, '<img src="' + data.url + '" alt="' + alt + '">');
          } else if (btn.hasAttribute('data-upload-append')) {
            const ta = btn.closest('.field').querySelector('[data-sponsors]');
            ta.value = (ta.value.trim() ? ta.value.trim() + '\n' : '') + data.url;
            ta.dispatchEvent(new Event('input'));
          } else {
            const input = btn.closest('.img-pick').querySelector('input');
            input.value = data.url;
            input.dispatchEvent(new Event('input'));
          }
        } catch { alert('No se ha podido subir la imagen.'); } finally {
          btn.disabled = false;
          btn.textContent = label;
        }
      });
      picker.click();
    });
  });
  // Miniatura al cambiar la dirección de una imagen
  document.querySelectorAll('.img-pick input').forEach((input) => {
    input.addEventListener('input', () => {
      const img = input.closest('.img-pick').querySelector('[data-img-preview]');
      if (!img) return;
      const v = input.value.trim();
      const ok = /^(\/static\/|\/media\/|https:\/\/)/.test(v);
      img.hidden = !ok;
      if (ok) img.src = v;
    });
  });

  // Tipo de sección: página o enlace
  const syncKind = () => {
    const checked = document.querySelector('[data-kind]:checked');
    const k = checked ? checked.value : 'page';
    document.querySelectorAll('[data-kind-show]').forEach((el) => { el.hidden = el.dataset.kindShow !== k; });
  };
  document.querySelectorAll('[data-kind]').forEach((r) => r.addEventListener('change', syncKind));
  const special = document.querySelector('[data-link-special]');
  if (special) special.addEventListener('change', () => {
    document.querySelector('[data-link-other]').hidden = special.value !== 'otra';
  });

  // Dirección automática a partir del título (solo en secciones nuevas, hasta que se toque a mano)
  const slug = document.querySelector('[data-slug-auto="1"]');
  const src = document.querySelector('[data-slug-source]');
  if (slug && src) {
    let touched = !!slug.value;
    slug.addEventListener('input', () => { touched = true; });
    src.addEventListener('input', () => {
      if (touched) return;
      slug.value = src.value.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
        .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
    });
  }

  // Barra de formato
  const ta = document.querySelector('[data-editor]');
  if (!ta) return;
  document.querySelectorAll('[data-wrap]').forEach((b) => b.addEventListener('click', () => {
    const t = b.dataset.wrap;
    wrapSel(ta, '<' + t + '>', '</' + t + '>', t === 'strong' || t === 'em' ? 'texto' : 'Escribe aquí');
  }));
  document.querySelectorAll('[data-insert]').forEach((b) => b.addEventListener('click', () => replaceSel(ta, b.dataset.insert)));
  const listBtn = document.querySelector('[data-list]');
  if (listBtn) listBtn.addEventListener('click', () => {
    const sel = ta.value.slice(ta.selectionStart, ta.selectionEnd);
    const lines = (sel || 'Primer punto\nSegundo punto').split(/\r?\n/).filter((l) => l.trim());
    replaceSel(ta, '<ul>\n' + lines.map((l) => '  <li>' + l.trim() + '</li>').join('\n') + '\n</ul>');
  });
  const linkBtn = document.querySelector('[data-link]');
  if (linkBtn) linkBtn.addEventListener('click', () => {
    const url = prompt('Dirección del enlace (https://…, mailto:…, tel:… o /web/…):', 'https://');
    if (!url || url === 'https://') return;
    wrapSel(ta, '<a href="' + url.replace(/"/g, '') + '">', '</a>', 'texto del enlace');
  });
  // Vista previa (el servidor vuelve a sanear el HTML al guardar)
  const preview = document.querySelector('[data-editor-preview]');
  document.querySelectorAll('[data-editor-tab]').forEach((b) => b.addEventListener('click', () => {
    const show = b.dataset.editorTab === 'preview';
    document.querySelectorAll('[data-editor-tab]').forEach((x) => x.classList.toggle('on', x === b));
    if (show) preview.innerHTML = ta.value;
    preview.hidden = !show;
    ta.hidden = show;
    document.querySelector('.editor-bar').style.visibility = show ? 'hidden' : '';
  }));
});

function replaceSel(ta, text) {
  ta.setRangeText(text, ta.selectionStart, ta.selectionEnd, 'end');
  ta.focus();
}
function wrapSel(ta, open, close, placeholder) {
  const s = ta.selectionStart;
  const e = ta.selectionEnd;
  const sel = ta.value.slice(s, e) || placeholder;
  ta.setRangeText(open + sel + close, s, e, 'end');
  ta.setSelectionRange(s + open.length, s + open.length + sel.length);
  ta.focus();
}

// ---------- Panel: editor visual de secciones (negritas, títulos, listas, enlaces, imágenes; arrastrar y pegar) ----------
document.addEventListener('DOMContentLoaded', () => {
  const ve = document.querySelector('[data-ve]');
  if (!ve) return;
  const area = ve.querySelector('[data-ve-area]');
  const html = document.querySelector('[data-ve-html]');
  const form = ve.closest('form');
  const status = ve.querySelector('[data-ve-status]');
  const drop = ve.querySelector('[data-ve-drop]');
  const blockSel = ve.querySelector('[data-ve-block]');
  const csrf = ve.dataset.csrf;
  let mode = 'visual';
  try { document.execCommand('defaultParagraphSeparator', false, 'p'); } catch { /* navegadores antiguos */ }

  const tell = (msg, isErr) => {
    status.hidden = !msg;
    status.textContent = msg || '';
    status.classList.toggle('is-error', !!isErr);
  };

  // Limpieza de lo que se pega o se arrastra: solo etiquetas de texto (el servidor vuelve a sanear al guardar)
  const KEEP = { P: 1, H2: 1, H3: 1, H4: 1, UL: 1, OL: 1, LI: 1, BLOCKQUOTE: 1, STRONG: 1, B: 1, EM: 1, I: 1, U: 1, A: 1, IMG: 1, BR: 1, HR: 1, TABLE: 1, THEAD: 1, TBODY: 1, TR: 1, TH: 1, TD: 1, FIGURE: 1, FIGCAPTION: 1 };
  const RENAME = { H1: 'h2', H5: 'h4', H6: 'h4', DIV: 'p' };
  const cleanHtml = (dirty) => {
    const tpl = document.createElement('template');
    tpl.innerHTML = dirty;
    const walk = (node) => {
      [...node.childNodes].forEach((n) => {
        if (n.nodeType === 8) { n.remove(); return; } // comentarios (Word)
        if (n.nodeType !== 1) return;
        const tag = n.tagName;
        if (/^(SCRIPT|STYLE|META|LINK|TITLE|IFRAME|OBJECT|SVG|XML|O:P)$/.test(tag)) { n.remove(); return; }
        walk(n);
        let el = n;
        if (RENAME[tag]) {
          el = document.createElement(RENAME[tag]);
          while (n.firstChild) el.appendChild(n.firstChild);
          n.replaceWith(el);
        } else if (!KEEP[tag]) {
          n.replaceWith(...n.childNodes); // se desenvuelve: se queda el texto
          return;
        }
        [...el.attributes].forEach((a) => {
          const ok = (el.tagName === 'A' && a.name === 'href' && /^(https?:|mailto:|tel:|\/)/i.test(a.value)) ||
            (el.tagName === 'IMG' && (a.name === 'alt' || (a.name === 'src' && /^(https:|\/media\/|\/static\/)/i.test(a.value))));
          if (!ok) el.removeAttribute(a.name);
        });
        if (el.tagName === 'IMG' && !el.getAttribute('src')) el.remove();
      });
    };
    walk(tpl.content);
    return tpl.innerHTML.replace(/<p>\s*<\/p>/g, '');
  };

  const uploadImage = async (file) => {
    if (!/^image\/(png|jpe?g|webp|gif)$/.test(file.type)) { tell('Solo se pueden subir imágenes PNG, JPG, WebP o GIF.', true); return null; }
    if (file.size > 6 * 1024 * 1024) { tell('La imagen «' + file.name + '» pesa más de 6 MB. Redúcela antes de subirla.', true); return null; }
    tell('Subiendo «' + (file.name || 'imagen') + '»…');
    try {
      const r = await fetch('/admin/web/imagen', { method: 'POST', body: file, credentials: 'same-origin', headers: { 'Content-Type': file.type, 'X-CSRF-Token': csrf } });
      const data = await r.json().catch(() => ({ error: 'No se ha podido subir la imagen.' }));
      if (data.error) { tell(data.error, true); return null; }
      tell('');
      return data.url;
    } catch { tell('No se ha podido subir la imagen.', true); return null; }
  };

  // Recordar dónde estaba el cursor (al pulsar un botón o abrir el selector de archivos se pierde)
  let saved = null;
  const saveSel = () => {
    const s = window.getSelection();
    if (s.rangeCount && area.contains(s.getRangeAt(0).commonAncestorContainer)) saved = s.getRangeAt(0).cloneRange();
  };
  const restoreSel = () => {
    area.focus();
    if (saved) { const s = window.getSelection(); s.removeAllRanges(); s.addRange(saved); }
  };
  ['keyup', 'mouseup', 'input', 'focus'].forEach((e) => area.addEventListener(e, () => { saveSel(); syncBlock(); }));

  const insertImages = async (files, range) => {
    for (const f of files) {
      const url = await uploadImage(f);
      if (!url) continue;
      if (range) { const s = window.getSelection(); s.removeAllRanges(); s.addRange(range); } else restoreSel();
      document.execCommand('insertHTML', false, '<img src="' + url + '" alt="">');
    }
    sync();
  };

  // Tipo de bloque del sitio del cursor
  const syncBlock = () => {
    const s = window.getSelection();
    if (!s.rangeCount) return;
    let n = s.anchorNode;
    while (n && n !== area) {
      if (n.nodeType === 1 && /^(P|H2|H3|H4|BLOCKQUOTE)$/.test(n.tagName)) { blockSel.value = n.tagName.toLowerCase(); return; }
      n = n.parentNode;
    }
    blockSel.value = 'p';
  };

  ve.querySelectorAll('[data-ve-cmd]').forEach((b) => {
    b.addEventListener('mousedown', (e) => e.preventDefault()); // no perder la selección
    b.addEventListener('click', () => { restoreSel(); document.execCommand(b.dataset.veCmd, false, null); sync(); });
  });
  blockSel.addEventListener('change', () => { restoreSel(); document.execCommand('formatBlock', false, blockSel.value); sync(); });

  const addLink = () => {
    saveSel();
    const url = prompt('Dirección del enlace (https://…, mailto:…, tel:… o /web/…):', 'https://');
    if (!url || url === 'https://') return;
    if (!/^(https?:\/\/|mailto:|tel:|\/)/i.test(url.trim())) { alert('La dirección debe empezar por https://, mailto:, tel: o /'); return; }
    restoreSel();
    const s = window.getSelection();
    if (s.isCollapsed) document.execCommand('insertHTML', false, '<a href="' + url.trim().replace(/"/g, '') + '">' + url.trim().replace(/[<>&"]/g, '') + '</a>');
    else document.execCommand('createLink', false, url.trim());
    sync();
  };
  const linkBtn = ve.querySelector('[data-ve-link]');
  linkBtn.addEventListener('mousedown', (e) => e.preventDefault());
  linkBtn.addEventListener('click', addLink);

  const imgBtn = ve.querySelector('[data-ve-image]');
  imgBtn.addEventListener('mousedown', (e) => e.preventDefault());
  imgBtn.addEventListener('click', () => {
    saveSel();
    const picker = document.createElement('input');
    picker.type = 'file';
    picker.accept = 'image/png,image/jpeg,image/webp,image/gif';
    picker.multiple = true;
    picker.addEventListener('change', () => insertImages([...picker.files], saved));
    picker.click();
  });

  area.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); addLink(); }
  });

  // Pegar: imágenes del portapapeles se suben; el texto con formato se limpia
  area.addEventListener('paste', (e) => {
    const cd = e.clipboardData;
    if (!cd) return;
    const imgs = [...cd.files].filter((f) => f.type.startsWith('image/'));
    if (imgs.length) { e.preventDefault(); saveSel(); insertImages(imgs, saved); return; }
    const h = cd.getData('text/html');
    if (h) { e.preventDefault(); document.execCommand('insertHTML', false, cleanHtml(h)); sync(); }
  });

  // Arrastrar imágenes desde el ordenador
  let dragDepth = 0;
  const hasFiles = (e) => e.dataTransfer && [...e.dataTransfer.types].includes('Files');
  ve.addEventListener('dragenter', (e) => { if (!hasFiles(e)) return; dragDepth++; drop.hidden = false; ve.classList.add('is-drag'); });
  ve.addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; drop.hidden = true; ve.classList.remove('is-drag'); } });
  ve.addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault(); });
  ve.addEventListener('drop', (e) => {
    dragDepth = 0; drop.hidden = true; ve.classList.remove('is-drag');
    if (!hasFiles(e)) {
      // Texto/HTML arrastrado desde otra página: se limpia
      const h = e.dataTransfer.getData('text/html');
      if (h) { e.preventDefault(); placeCaret(e); document.execCommand('insertHTML', false, cleanHtml(h)); sync(); }
      return;
    }
    e.preventDefault();
    const files = [...e.dataTransfer.files].filter((f) => f.type.startsWith('image/'));
    insertImages(files, placeCaret(e));
  });
  const placeCaret = (e) => {
    let range = null;
    if (document.caretRangeFromPoint) range = document.caretRangeFromPoint(e.clientX, e.clientY);
    else if (document.caretPositionFromPoint) { const p = document.caretPositionFromPoint(e.clientX, e.clientY); if (p) { range = document.createRange(); range.setStart(p.offsetNode, p.offset); } }
    if (range && area.contains(range.startContainer)) { const s = window.getSelection(); s.removeAllRanges(); s.addRange(range); return range; }
    return saved;
  };

  // Seleccionar una imagen con un clic (para borrarla con Supr o cambiar su texto alternativo con doble clic)
  area.addEventListener('click', (e) => {
    if (e.target.tagName !== 'IMG') return;
    const r = document.createRange();
    r.selectNode(e.target);
    const s = window.getSelection(); s.removeAllRanges(); s.addRange(r);
  });
  area.addEventListener('dblclick', (e) => {
    if (e.target.tagName !== 'IMG') return;
    const alt = prompt('Describe la imagen (ayuda a personas con discapacidad visual):', e.target.getAttribute('alt') || '');
    if (alt !== null) { e.target.setAttribute('alt', alt); sync(); }
  });

  // Visual ⇄ código HTML
  const sync = () => { if (mode === 'visual') html.value = area.innerHTML; };
  area.addEventListener('input', sync);
  document.querySelectorAll('[data-ve-mode]').forEach((b) => b.addEventListener('click', () => {
    const next = b.dataset.veMode;
    if (next === mode) return;
    if (next === 'html') { sync(); html.hidden = false; ve.hidden = true; }
    else { area.innerHTML = cleanHtml(html.value) || '<p><br></p>'; html.hidden = true; ve.hidden = false; }
    mode = next;
    document.querySelectorAll('[data-ve-mode]').forEach((x) => x.classList.toggle('on', x === b));
  }));
  form.addEventListener('submit', () => { if (mode === 'visual') html.value = area.innerHTML; });
  sync();
});

// Botón "Imprimir o guardar en PDF" (pliegos de firma y certificados)
document.addEventListener('click', (e) => { if (e.target.closest('[data-print]')) window.print(); });

// Efectos de entrada de los bloques: se activan cuando el bloque aparece en pantalla
(() => {
  if (!('IntersectionObserver' in window)) return;
  if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  document.documentElement.classList.add('js-anim');
  const start = () => {
    const io = new IntersectionObserver((entries) => entries.forEach((e) => {
      if (e.isIntersecting) { e.target.classList.add('is-in'); io.unobserve(e.target); }
    }), { threshold: 0.12, rootMargin: '0px 0px -40px 0px' });
    document.querySelectorAll('[data-anim]').forEach((el) => io.observe(el));
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();

// Formularios que se envían solos (paso a la página de pago del banco)
document.addEventListener('DOMContentLoaded', () => {
  const f = document.querySelector('form[data-autosubmit]');
  if (f) setTimeout(() => f.submit(), 600);
});

// Firma dibujada en pantalla (peticiones). Se envía como PNG en un campo oculto.
document.addEventListener('DOMContentLoaded', () => {
  // Firma dibujada: se abre en una ventana grande (diálogo) y, al aceptar, queda la miniatura en el formulario
  document.querySelectorAll('[data-sigfield]').forEach((field) => {
    const dlg = field.querySelector('[data-sig-dialog]');
    const pad = dlg.querySelector('[data-sigpad]');
    const canvas = pad.querySelector('canvas');
    const ctx = canvas.getContext('2d');
    const form = field.closest('form');
    const input = field.querySelector('[data-sig-input]');
    const openBtn = field.querySelector('[data-sig-open]');
    const preview = field.querySelector('[data-sig-preview]');
    const openTxt = field.querySelector('[data-sig-open-txt]');
    const okBtn = dlg.querySelector('[data-sig-ok]');
    const hint = pad.querySelector('[data-sig-hint]');
    const hintText = hint.textContent;
    let drawing = false; let last = null; let ink = 0;
    const setup = () => { ctx.lineWidth = 6; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = '#13233f'; };
    setup();
    const pos = (e) => { const r = canvas.getBoundingClientRect(); return { x: (e.clientX - r.left) * canvas.width / r.width, y: (e.clientY - r.top) * canvas.height / r.height }; };
    canvas.addEventListener('pointerdown', (e) => { drawing = true; last = pos(e); canvas.setPointerCapture(e.pointerId); e.preventDefault(); });
    canvas.addEventListener('pointermove', (e) => {
      if (!drawing) return;
      const p = pos(e);
      ctx.beginPath(); ctx.moveTo(last.x, last.y); ctx.lineTo(p.x, p.y); ctx.stroke();
      ink += Math.hypot(p.x - last.x, p.y - last.y); last = p;
      pad.classList.add('has-ink'); pad.classList.remove('is-error');
      okBtn.disabled = ink < 60;
      e.preventDefault();
    });
    const end = () => { drawing = false; };
    canvas.addEventListener('pointerup', end); canvas.addEventListener('pointercancel', end); canvas.addEventListener('pointerleave', end);
    const clear = () => { ctx.clearRect(0, 0, canvas.width, canvas.height); setup(); ink = 0; pad.classList.remove('has-ink'); okBtn.disabled = true; hint.textContent = hintText; };
    dlg.querySelector('[data-sig-clear]').addEventListener('click', clear);
    dlg.querySelector('[data-sig-cancel]').addEventListener('click', () => dlg.close());
    const open = () => {
      if (typeof dlg.showModal === 'function') dlg.showModal(); else dlg.setAttribute('open', '');
      document.body.classList.add('sig-open');
    };
    dlg.addEventListener('close', () => document.body.classList.remove('sig-open'));
    openBtn.addEventListener('click', open);
    okBtn.addEventListener('click', () => {
      if (ink < 60) return;
      // Se recorta el espacio en blanco para que la firma se vea bien en el pliego
      const w = canvas.width; const h = canvas.height; const d = ctx.getImageData(0, 0, w, h).data;
      let x0 = w; let y0 = h; let x1 = 0; let y1 = 0;
      for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2) if (d[(y * w + x) * 4 + 3] > 0) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      const m = 20; x0 = Math.max(0, x0 - m); y0 = Math.max(0, y0 - m); x1 = Math.min(w, x1 + m); y1 = Math.min(h, y1 + m);
      const out = document.createElement('canvas');
      const scale = Math.min(1, 900 / (x1 - x0), 260 / (y1 - y0));
      out.width = Math.max(1, Math.round((x1 - x0) * scale)); out.height = Math.max(1, Math.round((y1 - y0) * scale));
      out.getContext('2d').drawImage(canvas, x0, y0, x1 - x0, y1 - y0, 0, 0, out.width, out.height);
      input.value = out.toDataURL('image/png');
      preview.src = input.value; preview.hidden = false;
      openBtn.classList.add('has-sig'); openBtn.classList.remove('is-error');
      openTxt.textContent = openBtn.dataset.again || '✍️ Cambiar la firma';
      dlg.close();
    });
    form.addEventListener('submit', (e) => {
      if (input.value) return;
      e.preventDefault();
      openBtn.classList.add('is-error');
      open();
    });
  });
});

// Panel: al elegir una petición colectiva o una iniciativa se marca la firma dibujada
document.addEventListener('change', (e) => {
  if (e.target.name !== 'modalidad') return;
  const box = e.target.form && e.target.form.querySelector('input[name="drawn"]');
  if (box) box.checked = e.target.value !== 'apoyo';
});

// Reserva del local: aviso de disponibilidad al elegir el día
document.addEventListener('change', async (e) => {
  if (!e.target.matches('[data-res-date]')) return;
  const box = document.querySelector('[data-res-avail]');
  if (!box || !e.target.value) return;
  try {
    const d = await (await fetch('/local/disponibilidad?fecha=' + encodeURIComponent(e.target.value))).json();
    box.hidden = false;
    if (d.busy && d.busy.length) {
      box.className = 'res-avail is-busy';
      box.textContent = 'Ese día el local ya está reservado de ' + d.busy.map((b) => b.start_time + ' a ' + b.end_time).join(' y de ') + '. Elige otro horario.';
    } else {
      box.className = 'res-avail is-free';
      box.textContent = '¡El local está libre ese día!';
    }
  } catch { box.hidden = true; }
});

// Agenda: cambiar de mes sin recargar la página ni desplazarla (las flechas se quedan en su sitio)
document.addEventListener('click', async (e) => {
  const a = e.target.closest('#calendario .cal-nav, #calendario .cal-today');
  if (!a || e.ctrlKey || e.metaKey || e.shiftKey) return;
  e.preventDefault();
  const sec = document.getElementById('calendario');
  sec.classList.add('is-loading');
  try {
    const html = await (await fetch(a.href, { credentials: 'same-origin' })).text();
    const fresh = new DOMParser().parseFromString(html, 'text/html').getElementById('calendario');
    if (!fresh) throw new Error('sin calendario');
    sec.replaceWith(fresh);
    history.replaceState(null, '', a.href.replace(/#.*$/, ''));
    const nav = fresh.querySelector(a.classList.contains('cal-today') ? '.cal-nav' : (a.getAttribute('aria-label') === 'Mes anterior' ? '.cal-nav[aria-label="Mes anterior"]' : '.cal-nav[aria-label="Mes siguiente"]'));
    if (nav) nav.focus({ preventScroll: true });
  } catch {
    location.href = a.href;
  }
});

// Formulario de colaboración: logotipo → data URL (con vista previa y límite de tamaño)
document.addEventListener('change', (e) => {
  const inp = e.target;
  if (!inp.matches('[data-logo-file]')) return;
  const box = inp.closest('.field');
  const data = box.querySelector('[data-logo-data]');
  const prev = box.querySelector('[data-logo-prev]');
  const msg = box.querySelector('[data-logo-msg]');
  const f = inp.files && inp.files[0];
  data.value = ''; prev.hidden = true; msg.textContent = '';
  if (!f) return;
  if (!/^image\/(png|jpeg|webp)$/.test(f.type)) { msg.textContent = 'Formato no admitido: usa PNG, JPG o WebP.'; inp.value = ''; return; }
  if (f.size > Number(inp.dataset.max || 307200)) { msg.textContent = 'El logotipo ocupa ' + Math.round(f.size / 1024) + ' KB: el máximo es 300 KB.'; inp.value = ''; return; }
  const rd = new FileReader();
  rd.onload = () => { data.value = rd.result; prev.src = rd.result; prev.hidden = false; msg.textContent = f.name + ' · ' + Math.round(f.size / 1024) + ' KB'; const tx = box.querySelector('.colab-drop-txt'); if (tx) tx.hidden = true; };
  rd.readAsDataURL(f);
});

// Panel → Web: logotipos de colaboradores como rejilla de imágenes (quitar, mover, añadir)
document.addEventListener('DOMContentLoaded', () => {
  const grid = document.querySelector('[data-sponsor-grid]');
  if (!grid) return;
  const ta = grid.closest('.field').querySelector('[data-sponsors]');
  const list = () => ta.value.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  const save = (l) => { ta.value = l.join('\n'); render(); };
  const render = () => {
    const l = list();
    grid.textContent = '';
    if (!l.length) { const p = document.createElement('p'); p.className = 'small muted'; p.textContent = 'No hay logotipos. Sube el primero.'; grid.append(p); return; }
    l.forEach((url, i) => {
      const it = document.createElement('figure');
      it.className = 'sponsor-item';
      const img = document.createElement('img'); img.src = url; img.alt = 'Logotipo ' + (i + 1); img.loading = 'lazy';
      const bar = document.createElement('div'); bar.className = 'sponsor-bar';
      const b = (txt, title, fn, dis) => { const x = document.createElement('button'); x.type = 'button'; x.textContent = txt; x.title = title; x.setAttribute('aria-label', title); x.disabled = !!dis; x.addEventListener('click', fn); bar.append(x); };
      b('←', 'Mover a la izquierda', () => { const k = list(); [k[i - 1], k[i]] = [k[i], k[i - 1]]; save(k); }, i === 0);
      b('→', 'Mover a la derecha', () => { const k = list(); [k[i + 1], k[i]] = [k[i], k[i + 1]]; save(k); }, i === l.length - 1);
      b('✕', 'Quitar este logotipo', async () => { if (await window.cbConfirm('¿Quitar este logotipo de la web?')) save(list().filter((_, j) => j !== i)); });
      bar.lastChild.classList.add('sponsor-del');
      it.append(img, bar);
      grid.append(it);
    });
  };
  ta.addEventListener('input', render);
  const lib = document.querySelector('[data-sponsor-lib]');
  if (lib) lib.addEventListener('click', async () => {
    if (!window.CBB) return;
    const csrf = document.querySelector('[data-csrf]');
    if (csrf) window.CBB.setCsrf(csrf.dataset.csrf);
    const url = await window.CBB.pickMedia();
    if (url && !list().includes(url)) save([...list(), url]);
  });
  render();
});

// Aviso de cookies: aceptar todo, rechazar o personalizar (la elección se guarda 1 año en cb_cookies)
document.addEventListener('DOMContentLoaded', () => {
  const box = document.querySelector('[data-cookie-banner]');
  if (!box) return;
  const prefs = box.querySelector('[data-cookie-prefs]');
  const prefBox = box.querySelector('[data-cookie-pref]');
  const btn = (k) => box.querySelector(`[data-cookie="${k}"]`);
  const domain = document.body.dataset.cookieDomain || '';
  const store = (pref) => {
    const secure = location.protocol === 'https:' ? '; Secure' : '';
    const dom = domain && !/^\d+\.\d+\.\d+\.\d+$/.test(location.hostname) && location.hostname !== 'localhost' ? `; Domain=${domain}` : '';
    document.cookie = `cb_cookies=1.${pref ? 1 : 0}; Max-Age=${365 * 86400}; Path=/; SameSite=Lax${dom}${secure}`;
    box.hidden = true;
    document.body.classList.remove('cookie-open');
  };
  const open = (custom) => {
    box.hidden = false;
    document.body.classList.add('cookie-open');
    prefs.hidden = !custom;
    btn('custom').hidden = !!custom;
    btn('save').hidden = !custom;
    btn('custom').setAttribute('aria-expanded', String(!!custom));
    (custom ? prefBox : btn('accept')).focus();
  };
  btn('accept').addEventListener('click', () => store(true));
  btn('reject').addEventListener('click', () => store(false));
  btn('custom').addEventListener('click', () => open(true));
  btn('save').addEventListener('click', () => store(prefBox.checked));
  document.addEventListener('click', (e) => { if (e.target.closest('[data-cookie-open]')) { e.preventDefault(); open(true); } });
  if (!box.hidden) document.body.classList.add('cookie-open');
});

// Donaciones: los datos fiscales solo se piden si se quiere certificado
document.addEventListener('change', (e) => {
  if (!e.target.matches('[data-toggle-cert]')) return;
  const box = e.target.form.querySelector('[data-cert]');
  if (box) { box.hidden = !e.target.checked; box.querySelectorAll('input').forEach((i) => { i.required = e.target.checked && i.name !== 'town'; }); }
});

// Contabilidad: categorías según sea gasto o ingreso, y subida del justificante
document.addEventListener('change', (e) => {
  if (!e.target.matches('[data-acc-kind]')) return;
  const form = e.target.form; const kind = e.target.value;
  form.querySelectorAll('[data-acc-group]').forEach((g) => { const on = g.dataset.accGroup === kind; g.disabled = !on; g.hidden = !on; });
  const sel = form.querySelector('#category'); const first = sel.querySelector(`[data-acc-group="${kind}"] option`);
  if (first && sel.selectedOptions[0] && sel.selectedOptions[0].parentElement.dataset.accGroup !== kind) sel.value = first.value;
});
document.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-receipt-up]');
  if (!btn) return;
  const form = btn.closest('form');
  const pick = document.createElement('input'); pick.type = 'file'; pick.accept = 'application/pdf,image/png,image/jpeg,image/webp';
  pick.addEventListener('change', async () => {
    const f = pick.files && pick.files[0]; if (!f) return;
    const msg = form.querySelector('[data-receipt-msg]');
    if (f.size > 8 * 1024 * 1024) { msg.textContent = 'El archivo pesa más de 8 MB.'; return; }
    msg.textContent = 'Subiendo…';
    try {
      const r = await fetch('/admin/contabilidad/justificante', { method: 'POST', body: f, credentials: 'same-origin', headers: { 'Content-Type': f.type, 'X-CSRF-Token': form.dataset.csrf } });
      const d = await r.json();
      if (d.error) { msg.textContent = d.error; return; }
      form.querySelector('[data-receipt]').value = d.file;
      const a = form.querySelector('[data-receipt-link]'); a.href = '/admin/contabilidad/justificante/' + d.file; a.hidden = false;
      msg.textContent = f.name + ' subido.';
    } catch { msg.textContent = 'No se ha podido subir.'; }
  });
  pick.click();
});

// Panel → Nuevo socio/a: vecino existente o persona nueva, buscador y cuota pagada
document.addEventListener('DOMContentLoaded', () => {
  const f = document.querySelector('[data-member-new]');
  if (!f) return;
  const sync = () => {
    const mode = (f.querySelector('[data-mn-mode]:checked') || {}).value;
    f.querySelectorAll('[data-mn]').forEach((b) => { b.hidden = b.dataset.mn !== mode; });
    ['name', 'email', 'address'].forEach((n) => { const i = f.querySelector(`[name="${n}"]`); if (i) i.required = mode === 'nuevo'; });
    const first = f.querySelector('[data-mn-select] input');
    if (first) first.required = mode !== 'nuevo';
    f.querySelector('[data-mn-paybox]').hidden = !f.querySelector('[data-mn-pay]').checked;
  };
  f.addEventListener('change', sync);
  const search = f.querySelector('[data-mn-search]');
  const items = [...f.querySelectorAll('.mn-item')];
  const count = f.querySelector('[data-mn-count]');
  const empty = f.querySelector('[data-mn-empty]');
  const filter = () => {
    const q = search.value.trim().toLowerCase();
    let n = 0;
    items.forEach((it) => { const on = !q || it.dataset.text.includes(q); it.hidden = !on; if (on) n++; });
    count.textContent = q ? n + ' de ' + items.length : '';
    empty.hidden = n > 0;
  };
  search.addEventListener('input', filter);
  search.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const it = items.find((x) => !x.hidden);
    if (it) { it.querySelector('input').checked = true; it.scrollIntoView({ block: 'nearest' }); }
  });
  const sel = f.querySelector('.mn-item input:checked');
  if (sel) sel.closest('.mn-item').scrollIntoView({ block: 'nearest' });
  sync();
});

// Zona de arrastre del logotipo (colaboradores)
document.addEventListener('dragover', (e) => { const d = e.target.closest && e.target.closest('.colab-drop'); if (d) { e.preventDefault(); d.classList.add('is-drag'); } });
document.addEventListener('dragleave', (e) => { const d = e.target.closest && e.target.closest('.colab-drop'); if (d) d.classList.remove('is-drag'); });
document.addEventListener('drop', (e) => {
  const d = e.target.closest && e.target.closest('.colab-drop');
  if (!d) return;
  e.preventDefault(); d.classList.remove('is-drag');
  const inp = d.querySelector('[data-logo-file]');
  if (e.dataTransfer.files.length) { inp.files = e.dataTransfer.files; inp.dispatchEvent(new Event('change', { bubbles: true })); }
});

// Ajustes → Colores y marca: vista previa al momento
document.addEventListener('DOMContentLoaded', () => {
  const f = document.querySelector('[data-brand-form]');
  if (!f) return;
  const pv = f.querySelector('[data-brand-preview]');
  const custom = f.querySelector('[data-brand-custom]');
  const inp = (n) => f.querySelector(`[name="${n}"]`);
  const sync = () => {
    const sel = f.querySelector('[name=preset]:checked');
    if (sel && sel.value !== 'custom') { inp('primary').value = sel.dataset.p; inp('dark').value = sel.dataset.d; inp('accent').value = sel.dataset.a; }
    custom.classList.toggle('is-dim', sel && sel.value !== 'custom');
    pv.style.setProperty('--bp', inp('primary').value); pv.style.setProperty('--bd', inp('dark').value); pv.style.setProperty('--ba', inp('accent').value);
    pv.querySelector('[data-bp-l1]').textContent = inp('line1').value; pv.querySelector('[data-bp-l2]').textContent = inp('line2').value;
    pv.querySelector('[data-bp-logo]').src = inp('logo').value || '/static/img/logo-escudo.png';
  };
  f.addEventListener('input', (e) => { if (['primary', 'dark', 'accent'].includes(e.target.name)) { const c = f.querySelector('[name=preset][value=custom]'); if (c) c.checked = true; } sync(); });
  f.addEventListener('change', sync);
  sync();
});

// Reserva del local: socio/a o no (cambia los datos que se piden)
document.addEventListener('change', (e) => {
  if (!e.target.matches('[data-res-member]')) return;
  const f = e.target.form; const member = e.target.value === '1';
  const fam = f.querySelector('[data-res-family]'); if (fam) { fam.hidden = !member; fam.querySelector('input').required = member; }
  const hint = f.querySelector('[data-res-nonmember]'); if (hint) hint.hidden = member;
});

// Barra de edición rápida: se puede ocultar durante la visita
document.addEventListener('click', (e) => {
  if (!e.target.closest('[data-adm-bar-hide]')) return;
  const b = e.target.closest('.adm-bar'); if (b) b.hidden = true;
  try { sessionStorage.setItem('admBarHidden', '1'); } catch { /* sin almacenamiento */ }
});
document.addEventListener('DOMContentLoaded', () => { try { if (sessionStorage.getItem('admBarHidden') === '1') document.querySelectorAll('.adm-bar').forEach((b) => { b.hidden = true; }); } catch { /* */ } });


// Foto de perfil: se recorta en cuadrado (400×400) en el navegador y se envía como JPG ligero
document.addEventListener('change', (e) => {
  const inp = e.target;
  if (!inp.matches || !inp.matches('[data-photo-file]')) return;
  const box = inp.closest('[data-photo-box]');
  const msg = box.querySelector('[data-photo-msg]');
  const f = inp.files && inp.files[0];
  if (!f) return;
  if (!/^image\/(jpeg|png|webp)$/.test(f.type)) { msg.textContent = 'Elige una imagen JPG, PNG o WebP.'; return; }
  if (f.size > 15 * 1024 * 1024) { msg.textContent = 'La imagen es demasiado grande (máximo 15 MB).'; return; }
  const img = new Image();
  const src = URL.createObjectURL(f);
  img.onload = () => {
    const S = 400; const side = Math.min(img.naturalWidth, img.naturalHeight);
    const c = document.createElement('canvas'); c.width = S; c.height = S;
    c.getContext('2d').drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, S, S);
    URL.revokeObjectURL(src);
    const data = c.toDataURL('image/jpeg', 0.85);
    box.querySelector('[data-photo-data]').value = data;
    const prev = box.querySelector('[data-photo-prev]'); prev.src = data; prev.hidden = false;
    const ini = box.querySelector('[data-photo-ini]'); if (ini) ini.hidden = true;
    box.querySelector('[data-photo-save]').hidden = false;
    msg.textContent = 'Así quedará. Pulsa «Guardar foto».';
  };
  img.onerror = () => { msg.textContent = 'No se ha podido leer la imagen.'; URL.revokeObjectURL(src); };
  img.src = src;
});

// Panel en escritorio: el menú lateral se pliega a solo iconos (y se recuerda)
(() => {
  const btn = document.querySelector('[data-side-collapse]');
  if (!btn) return;
  const root = document.documentElement;
  const sync = () => {
    const mini = root.classList.contains('side-mini');
    btn.setAttribute('aria-pressed', String(mini));
    btn.setAttribute('aria-label', mini ? 'Desplegar el menú' : 'Plegar el menú');
    btn.title = mini ? 'Desplegar el menú' : 'Plegar el menú';
  };
  sync();
  btn.addEventListener('click', () => {
    root.classList.add('side-anim');
    const mini = root.classList.toggle('side-mini');
    try { localStorage.setItem('cb:side', mini ? 'mini' : 'full'); } catch (e) { /* sin almacenamiento */ }
    sync();
    // los mapas y carruseles se recolocan al cambiar el ancho
    setTimeout(() => { window.dispatchEvent(new Event('resize')); root.classList.remove('side-anim'); }, 260);
  });
})();

// Submenús del lateral: se despliegan y pliegan sin recargar (en el menú plegado salen como ventanita al lado)
(() => {
  const side = document.querySelector('.side');
  if (!side) return;
  const mini = () => document.documentElement.classList.contains('side-mini') && window.matchMedia('(min-width: 901px)').matches;
  const closeFly = (except) => side.querySelectorAll('.side-sub.fly').forEach((s) => {
    if (s === except) return;
    s.classList.remove('fly'); s.style.top = ''; s.style.left = '';
    const b = side.querySelector('[aria-controls="' + s.id + '"]'); if (b) b.classList.remove('fly-on');
  });
  side.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-sub-toggle]');
    if (!btn) return;
    e.preventDefault();
    const sub = document.getElementById(btn.getAttribute('aria-controls'));
    if (!sub) return;
    if (mini()) {
      // menú plegado: ventanita flotante a la derecha del icono
      const showing = sub.classList.contains('fly');
      closeFly();
      if (showing) return;
      const r = btn.getBoundingClientRect();
      sub.hidden = false; sub.classList.add('fly'); btn.classList.add('fly-on');
      sub.style.left = (side.getBoundingClientRect().right + 6) + 'px';
      sub.style.top = Math.max(8, Math.min(r.top, window.innerHeight - sub.offsetHeight - 8)) + 'px';
      return;
    }
    const open = sub.hidden;
    sub.hidden = !open;
    btn.classList.toggle('open', open);
    btn.setAttribute('aria-expanded', String(open));
  });
  document.addEventListener('click', (e) => { if (!e.target.closest('.side-sub.fly, [data-sub-toggle]')) closeFly(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeFly(); });
  window.addEventListener('resize', () => closeFly());
  side.addEventListener('scroll', () => closeFly(), { passive: true });
  // al plegar/desplegar el menú se restablece el estado normal de cada submenú
  new MutationObserver(() => {
    closeFly();
    side.querySelectorAll('[data-sub-toggle]').forEach((b) => { const s = document.getElementById(b.getAttribute('aria-controls')); if (s) s.hidden = b.getAttribute('aria-expanded') !== 'true'; });
  }).observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
})();

// Panel en móvil: el menú lateral se abre con el botón ☰ (y se cierra al elegir una opción o con Esc)
document.addEventListener('click', (e) => {
  const t = e.target.closest && e.target.closest('[data-side-toggle]');
  const side = document.querySelector('.side');
  if (!side) return;
  if (t) { const open = side.classList.toggle('open'); t.setAttribute('aria-expanded', String(open)); return; }
  if (side.classList.contains('open') && e.target.closest('.side-menu a')) side.classList.remove('open');
});
document.addEventListener('keydown', (e) => {
  const side = document.querySelector('.side.open');
  if (e.key === 'Escape' && side) { side.classList.remove('open'); const b = side.querySelector('[data-side-toggle]'); if (b) { b.setAttribute('aria-expanded', 'false'); b.focus(); } }
});

// Cifras animadas (elemento «Cifra» con «contar al aparecer»)
(() => {
  const els = document.querySelectorAll('[data-count]');
  if (!els.length || !('IntersectionObserver' in window)) return;
  if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const run = (el) => {
    const raw = el.getAttribute('data-count');
    const m = raw.match(/^(\D*)([\d.,]+)(.*)$/);
    if (!m) return;
    const target = parseFloat(m[2].replace(/\./g, '').replace(',', '.'));
    if (!Number.isFinite(target)) return;
    const dec = (m[2].split(',')[1] || '').length;
    const t0 = performance.now(); const dur = 1400;
    const step = (t) => {
      const k = Math.min(1, (t - t0) / dur); const e = 1 - Math.pow(1 - k, 3);
      el.textContent = m[1] + (target * e).toLocaleString('es-ES', { minimumFractionDigits: dec, maximumFractionDigits: dec }) + m[3];
      if (k < 1) requestAnimationFrame(step); else el.textContent = raw;
    };
    requestAnimationFrame(step);
  };
  const io = new IntersectionObserver((entries) => entries.forEach((e) => { if (e.isIntersecting) { run(e.target); io.unobserve(e.target); } }), { threshold: 0.4 });
  els.forEach((el) => io.observe(el));
})();
