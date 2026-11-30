'use strict';
/*
 * Marca de la web y del panel: colores, logotipo y nombre de la cabecera (Panel → Ajustes → Colores y marca).
 * Genera las variables CSS que usan web.css y style.css; si no se ha cambiado nada, queda el rojo y oro de Can Bonastre.
 */
const { getSetting, setSetting } = require('./db');

const PRESETS = {
  canbonastre: { label: 'Can Bonastre (rojo y oro)', primary: '#a3141b', dark: '#6f0d12', accent: '#d4a84f' },
  mar: { label: 'Mediterráneo (azul)', primary: '#14529c', dark: '#0b2f5c', accent: '#f2b84b' },
  bosque: { label: 'Bosque (verde)', primary: '#1f6f4a', dark: '#103c28', accent: '#d9b44a' },
  vina: { label: 'Viña (granate)', primary: '#7a1f4b', dark: '#46102a', accent: '#e0a458' },
  tierra: { label: 'Tierra (terracota)', primary: '#b4472a', dark: '#6b2614', accent: '#e8c06a' },
  pizarra: { label: 'Pizarra (gris azulado)', primary: '#334a5e', dark: '#1c2a36', accent: '#e3a93b' },
  lavanda: { label: 'Lavanda (morado)', primary: '#5b3f9e', dark: '#33215e', accent: '#f0b84d' },
};
const HEX = /^#[0-9a-f]{6}$/i;
const hexToRgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const rgbToHex = (r) => '#' + r.map((x) => Math.max(0, Math.min(255, Math.round(x))).toString(16).padStart(2, '0')).join('');
const mix = (a, b, t) => rgbToHex(hexToRgb(a).map((x, i) => x + (hexToRgb(b)[i] - x) * t));
function luminance(h) {
  const c = hexToRgb(h).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
const contrast = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

function current() {
  const p = PRESETS.canbonastre;
  const pick = (k, d) => (HEX.test(getSetting(k) || '') ? getSetting(k) : d);
  const primary = pick('brand_primary', p.primary);
  return {
    preset: getSetting('brand_preset') || 'canbonastre',
    primary, dark: pick('brand_dark', p.dark), accent: pick('brand_accent', p.accent),
    logo: getSetting('brand_logo') || '/static/img/logo-escudo.png',
    line1: getSetting('brand_line1') || 'Associació de Veïns',
    line2: getSetting('brand_line2') || 'Can Bonastre',
  };
}

/** Bloque <style> con las variables de color (web y panel) */
function css(b = current()) {
  const soft = mix(b.primary, '#ffffff', 0.92);
  const accentDark = mix(b.accent, '#000000', 0.3);
  return `:root,body,.theme-web{--w-red:${b.primary};--w-red-dark:${b.dark};--w-red-soft:${soft};--w-gold:${b.accent};--w-gold-dark:${accentDark};` +
    `--accent:${b.primary};--accent-dark:${b.dark};--accent-soft:${soft};--gold:${b.accent};--brand-dark:${b.dark}}`;
}

/** Guarda la marca. Devuelve una lista de avisos (contraste). */
function save(body) {
  const warnings = [];
  const preset = PRESETS[body.preset] ? body.preset : 'custom';
  const base = PRESETS[preset] || {};
  const col = (k, d) => (HEX.test(String(body[k] || '')) ? String(body[k]).toLowerCase() : d);
  const primary = preset === 'custom' ? col('primary', PRESETS.canbonastre.primary) : base.primary;
  const dark = preset === 'custom' ? col('dark', mix(primary, '#000000', 0.35)) : base.dark;
  const accent = preset === 'custom' ? col('accent', PRESETS.canbonastre.accent) : base.accent;
  if (contrast(primary, '#ffffff') < 4.5) warnings.push(`El color principal (${primary}) es demasiado claro: el texto blanco de los botones se leerá mal. Elige uno más oscuro.`);
  if (contrast(dark, '#ffffff') < 7) warnings.push(`El color oscuro (${dark}) debería ser más oscuro para que la barra superior se lea bien.`);
  if (contrast(accent, '#2b1d05') < 4.5) warnings.push(`El color de acento (${accent}) es demasiado oscuro para el texto de los botones dorados.`);
  if (warnings.length && !body.force) return { saved: false, warnings };
  setSetting('brand_preset', preset);
  setSetting('brand_primary', primary); setSetting('brand_dark', dark); setSetting('brand_accent', accent);
  const logo = String(body.logo || '').trim();
  setSetting('brand_logo', /^(\/static\/img\/[\w./-]+|\/media\/[\w.-]+|https:\/\/[^\s"'<>]+)$/i.test(logo) && !logo.includes('..') ? logo : '');
  setSetting('brand_line1', String(body.line1 || '').trim().slice(0, 60));
  setSetting('brand_line2', String(body.line2 || '').trim().slice(0, 60));
  return { saved: true, warnings };
}

module.exports = { PRESETS, current, css, save, contrast };
