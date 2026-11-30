// Panel: piezas de formularios que usan la biblioteca de bloques (texto con formato, selector de imágenes, subidas)
document.addEventListener('DOMContentLoaded', () => {
  const C = window.CBB;
  if (!C) return;
  const csrfEl = document.querySelector('[data-csrf]');
  if (csrfEl) C.setCsrf(csrfEl.dataset.csrf);

  // Texto con formato que se guarda en un <textarea> oculto
  document.querySelectorAll('[data-rich-target]').forEach((host) => {
    const ta = document.querySelector(`[data-rich-source="${host.dataset.richTarget}"]`);
    if (!ta) return;
    const obj = { html: ta.value };
    host.appendChild(C.richField(obj, 'html', () => { ta.value = obj.html; }, null, host.hasAttribute('data-rich-full')));
  });

  // Botón «Biblioteca» junto a un campo de imagen
  document.querySelectorAll('[data-pick-media]').forEach((btn) => btn.addEventListener('click', async () => {
    const url = await C.pickMedia();
    if (!url) return;
    const box = btn.closest('.img-pick');
    const input = box.querySelector('input');
    input.value = url;
    input.dispatchEvent(new Event('input'));
  }));

  // Ubicación: «Buscar ↗» abre Google Maps con el lugar escrito
  const mapSearch = document.querySelector('[data-map-search]');
  if (mapSearch) {
    const place = document.getElementById('location');
    const upd = () => { mapSearch.href = 'https://www.google.com/maps/search/' + encodeURIComponent(((place && place.value) || 'Can Bonastre') + ', Piera'); };
    upd(); if (place) place.addEventListener('input', upd);
  }

  // Evento de todo el día: fechas sin hora
  const allDay = document.querySelector('[data-allday]');
  if (allDay) {
    const sync = () => {
      document.querySelector('[data-times]').hidden = allDay.checked;
      document.querySelector('[data-dates]').hidden = !allDay.checked;
    };
    allDay.addEventListener('change', sync);
  }

  // Biblioteca de medios: subir varias imágenes (botón o arrastrando)
  const uploadMany = async (files) => {
    const imgs = [...files].filter((f) => f.type.startsWith('image/'));
    if (!imgs.length) return;
    const drop = document.querySelector('[data-media-drop]');
    let n = 0;
    for (const f of imgs) {
      if (drop) drop.textContent = `Subiendo ${++n} de ${imgs.length}…`;
      await C.upload(f);
    }
    location.reload();
  };
  const libBtn = document.querySelector('[data-library-upload]');
  if (libBtn) libBtn.addEventListener('click', async () => uploadMany(await C.pickFiles(true)));
  const drop = document.querySelector('[data-media-drop]');
  if (drop) {
    document.addEventListener('dragover', (e) => { if ([...e.dataTransfer.types].includes('Files')) { e.preventDefault(); drop.classList.add('is-drag'); } });
    document.addEventListener('dragleave', (e) => { if (!e.relatedTarget) drop.classList.remove('is-drag'); });
    document.addEventListener('drop', (e) => { if (e.dataTransfer.files.length) { e.preventDefault(); drop.classList.remove('is-drag'); uploadMany(e.dataTransfer.files); } });
  }
  // Guardar la descripción de una imagen al salir del campo
  document.querySelectorAll('.media-title input').forEach((i) => i.addEventListener('change', () => i.form.submit()));
});

// Formularios largos (importar): bloquear el botón y avisar mientras trabaja
document.addEventListener('submit', (e) => {
  const f = e.target.closest('form[data-busy]');
  if (!f) return;
  const b = f.querySelector('button[type=submit]');
  if (b) { b.disabled = true; b.textContent = f.dataset.busy; }

  // Evento: aviso por correo
  const mailSec = document.querySelector('[data-event-mail]');
  if (mailSec) {
    const box = mailSec.querySelector('[data-mail-box]');
    const subj = mailSec.querySelector('[data-mail-subject]');
    const ta = mailSec.querySelector('[data-mail-body]');
    const host = mailSec.querySelector('[data-rich-target="mail_body"]');
    const f = mailSec.closest('form');
    const val = (n) => ((f.querySelector(`[name="${n}"]`) || {}).value || '').trim();
    const fmt = (iso, allDay) => { if (!iso) return ''; const d = new Date(iso); return d.toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long' }) + (allDay ? '' : ' a las ' + d.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })); };
    const euro = (x) => (x === '' ? null : (parseFloat(x.replace(',', '.')) || 0));
    const fill = () => {
      const allDay = (f.querySelector('[name="all_day"]') || {}).checked;
      const when = allDay ? fmt(val('start_date') + 'T12:00', true) : fmt(val('starts_at'), false);
      const pm = euro(val('price_member')); const pn = euro(val('price_neighbor'));
      const priceTxt = pm === null && pn === null ? '' : `<p><strong>Precio:</strong> ${pm === 0 && pn === 0 ? 'gratis' : [pm !== null ? 'socios ' + (pm ? pm.toFixed(2).replace('.', ',') + ' €' : 'gratis') : '', pn !== null ? 'vecinos ' + (pn ? pn.toFixed(2).replace('.', ',') + ' €' : 'gratis') : ''].filter(Boolean).join(' · ')}</p>`;
      const desc = val('description').replace(/<img[^>]*>/g, '');
      if (!subj.value) subj.value = val('title') + (when ? ' · ' + when : '');
      const html = `<p>Hola, {nombre}:</p><p>Te invitamos a <strong>${val('title')}</strong>${when ? ', el ' + when : ''}${val('location') ? ' en ' + val('location') : ''}.</p>${desc}${priceTxt}${val('map_url') ? `<p><a href="${val('map_url')}">Cómo llegar</a></p>` : ''}<p>¡Te esperamos!</p>`;
      ta.value = html;
      host.textContent = '';
      const obj = { html };
      host.appendChild(C.richField(obj, 'html', () => { ta.value = obj.html; }, null, true));
    };
    mailSec.addEventListener('change', (e) => {
      if (!e.target.matches('[data-mail-aud]')) return;
      box.hidden = !e.target.value;
      if (e.target.value && !ta.value) fill();
    });
    mailSec.querySelector('[data-mail-fill]').addEventListener('click', () => { subj.value = ''; fill(); });
  }
});
