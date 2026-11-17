// Pequeñas mejoras de interfaz (todo funciona también sin JavaScript)
document.addEventListener('DOMContentLoaded', () => {
  // Confirmaciones antes de enviar formularios delicados
  document.querySelectorAll('form[data-confirm]').forEach((form) => {
    form.addEventListener('submit', (e) => {
      if (!window.confirm(form.dataset.confirm)) e.preventDefault();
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
      try {
        await navigator.clipboard.writeText(btn.dataset.copy);
        const t = btn.textContent;
        btn.textContent = 'Copiado';
        setTimeout(() => { btn.textContent = t; }, 1500);
      } catch { /* sin portapapeles */ }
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
