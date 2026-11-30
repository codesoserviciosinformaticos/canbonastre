'use strict';
/*
 * Idiomas de la web: castellano (es, por defecto) y catalán (ca).
 *  - El idioma se elige con el selector ES/CA (cookie «idioma») o con ?lang=ca|es.
 *  - Contenido: cada sección y evento puede tener su versión en catalán (columnas *_ca);
 *    si no la tiene, se muestra en castellano.
 *  - Textos fijos de las plantillas: t('texto en castellano') → traducción del diccionario.
 * El idioma de la petición en curso se guarda en AsyncLocalStorage para que menu(), home()…
 * lo usen sin tener que pasarlo por todas partes.
 */
const { AsyncLocalStorage } = require('async_hooks');

const LANGS = { es: 'Castellano', ca: 'Català' };
const COOKIE = 'idioma';
const als = new AsyncLocalStorage();

const current = () => (als.getStore() && als.getStore().lang) || 'es';

function langOf(req) {
  const q = String((req.query && req.query.lang) || '');
  if (LANGS[q]) return q;
  const c = req.cookies && req.cookies[COOKIE];
  if (LANGS[c]) return c;
  return 'es';
}

/* Diccionario castellano → catalán de los textos fijos de la web */
const CA = {
  // Cabecera y menú
  'Saltar al contenido': 'Salta al contingut',
  'Inicio': 'Inici',
  'Panel': 'Panell',
  'Salir': 'Surt',
  'Entrar': 'Entra',
  'Regístrate': "Registra't",
  'Versión anterior': 'Versió anterior',
  'Volver a la versión anterior: solo el portal vecinal': 'Torna a la versió anterior: només el portal veïnal',
  'Hazte socio/a': "Fes-te'n soci/sòcia",
  'Acciones vecinos Can Bonastre': 'Accions veïns Can Bonastre',
  'Menú': 'Menú',
  'Menú principal': 'Menú principal',
  'Votaciones': 'Votacions',
  'Firmas': 'Signatures',
  'Recogida de firmas': 'Recollida de signatures',
  'Sugerencias': 'Suggeriments',
  'Votación': 'Votació',
  'Grupo de WhatsApp de la urbanización': "Grup de WhatsApp de la urbanització",
  'Únete al grupo de WhatsApp de la urbanización': "Uneix-te al grup de WhatsApp de la urbanització",
  'Únete al grupo de WhatsApp': "Uneix-te al grup de WhatsApp",
  'Facebook de la asociación': "Facebook de l'associació",
  'Idioma': 'Idioma',
  // Pie
  'Gracias a quienes nos apoyan': 'Gràcies a qui ens dona suport',
  'Logotipo de colaborador': 'Logotip de col·laborador',
  'Trabajamos para que nuestro barrio sea, día a día, un lugar mejor: actividades para todas las edades, fiestas, local social y la voz del barrio ante el Ayuntamiento de Piera.':
    "Treballem perquè el nostre barri sigui, dia a dia, un lloc millor: activitats per a totes les edats, festes, local social i la veu del barri davant l'Ajuntament de Piera.",
  'Síguenos en Facebook': 'Segueix-nos a Facebook',
  'La asociación': "L'associació",
  'Participa': 'Participa',
  'Portal vecinal': 'Portal veïnal',
  'Registro de vecinos': 'Registre de veïns',
  'Mi cuenta': 'El meu compte',
  'Contacto': 'Contacte',
  'Aviso legal': 'Avís legal',
  'Privacidad': 'Privacitat',
  'Cookies': 'Galetes',
  'Configurar cookies': 'Configura les galetes',
  // Portada
  'Asociación de Vecinos': 'Associació de Veïns',
  'Próximos eventos': 'Propers esdeveniments',
  'Ver toda la agenda': "Veure tota l'agenda",
  'Ver la agenda': "Veure l'agenda",
  'Leer más': 'Llegeix més',
  'Más información': 'Més informació',
  'Participa en tu barrio': 'Participa en el teu barri',
  'Contacta con nosotros': 'Contacta amb nosaltres',
  'Anterior': 'Anterior',
  'Siguiente': 'Següent',
  // Secciones
  'Esta sección todavía no tiene contenido.': 'Aquesta secció encara no té contingut.',
  'En esta sección': 'En aquesta secció',
  'Borrador: esta sección no está publicada.': 'Esborrany: aquesta secció no està publicada.',
  'Editar esta sección': 'Edita aquesta secció',
  'Página no encontrada': 'Pàgina no trobada',
  // Agenda
  'Agenda': 'Agenda',
  'Hoy': 'Avui',
  'Mes anterior': 'Mes anterior',
  'Mes siguiente': 'Mes següent',
  'Todo el día': 'Tot el dia',
  'Cómo llegar ↗': 'Com arribar-hi ↗',
  '🗺 Cómo llegar (Google Maps)': '🗺 Com arribar-hi (Google Maps)',
  'No hay eventos este mes.': 'No hi ha esdeveniments aquest mes.',
  'No hay próximos eventos.': 'No hi ha propers esdeveniments.',
  'Próximos': 'Propers',
  'Eventos pasados': 'Esdeveniments passats',
  'Suscríbete al calendario': "Subscriu-te al calendari",
  'Cuándo y dónde': 'Quan i on',
  'Añadir a mi calendario': 'Afegeix al meu calendari',
  'Este evento ya se ha celebrado.': "Aquest esdeveniment ja s'ha celebrat.",
  '← Toda la agenda': "← Tota l'agenda",
  'Lun': 'Dl', 'Mar': 'Dt', 'Mié': 'Dc', 'Jue': 'Dj', 'Vie': 'Dv', 'Sáb': 'Ds', 'Dom': 'Dg',
  // Formularios comunes
  'Enviar solicitud': 'Envia la sol·licitud',
  'Email': 'Correu electrònic',
  'Teléfono': 'Telèfon',
  '(opcional)': '(opcional)',
  'Tu nombre y apellidos': 'El teu nom i cognoms',
  // Cookies
  'Usamos cookies': 'Fem servir galetes',
  'Rechazar': 'Rebutja',
  'Personalizar': 'Personalitza',
  'Guardar selección': 'Desa la selecció',
  'Aceptar todo': 'Accepta-ho tot',
  'Personalizar cookies': 'Personalitza les galetes',
  'Política de cookies': 'Política de galetes',
};

// Diccionarios en archivos (se amplían sin tocar el código). i18n-es.json: textos largos con clave (COOKIE_TEXT…)
const load = (f) => { try { return require(f); } catch { return {}; } };
Object.assign(CA, load('./i18n-ca.json'));
const ES = load('./i18n-es.json');
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

/** Traduce un texto fijo al idioma en curso (si no hay traducción, se queda en castellano) */
function t(es, lang = current()) {
  if (lang === 'ca' && has(CA, es)) return CA[es];
  return has(ES, es) ? ES[es] : es;
}

/** Versión de una sección en el idioma en curso (cae en castellano si falta la traducción) */
function page(p, lang = current()) {
  if (!p || lang !== 'ca') return p;
  return {
    ...p,
    title: p.title_ca || p.title,
    summary: p.summary_ca || p.summary,
    lead: p.lead_ca || p.lead,
    content: p.content_ca || p.content,
    // Bloques en catalán si los hay; si solo hay texto catalán, se muestra ese texto (no los bloques en castellano)
    blocks: p.blocks_ca || (p.content_ca ? null : p.blocks),
    url: p.url_ca || p.url,
    translated: !!(p.title_ca || p.content_ca || p.blocks_ca),
  };
}

/** Versión de un evento en el idioma en curso */
function event(e, lang = current()) {
  if (!e || lang !== 'ca') return e;
  return { ...e, title: e.title_ca || e.title, description: e.description_ca || e.description, location: e.location_ca || e.location };
}

/** Espacio (votaciones, firmas…) en el idioma en curso */
function space(s, lang = current()) {
  if (!s || lang !== 'ca') return s;
  return { ...s, title: s.title_ca || s.title, description: s.description_ca || s.description };
}
/** Votación, petición o buzón en el idioma en curso */
function item(i, lang = current()) {
  if (!i || lang !== 'ca') return i;
  return { ...i, title: i.title_ca || i.title, summary: i.summary_ca || i.summary, body: i.body_ca || i.body };
}
const option = (o, lang = current()) => (o && lang === 'ca' && o.label_ca ? { ...o, label: o.label_ca } : o);

/** Fechas con el idioma en curso */
const locale = (lang = current()) => (lang === 'ca' ? 'ca-ES' : 'es-ES');

/** Middleware: idioma de la petición, t() en las vistas y <html lang> */
function middleware(req, res, next) {
  const lang = langOf(req);
  res.locals.lang = lang;
  res.locals.LANGS = LANGS;
  res.locals.t = (s) => t(s, lang);
  res.locals.dateLocale = locale(lang);
  als.run({ lang }, next);
}

module.exports = { LANGS, COOKIE, middleware, current, t, page, event, space, item, option, locale, langOf, CA };
