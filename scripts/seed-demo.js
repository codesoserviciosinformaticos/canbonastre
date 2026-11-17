'use strict';
// Crea espacios y contenidos de ejemplo para ver el portal funcionando.
// Uso: npm run seed-demo   (no duplica si ya existen)
const { get, run, tx, now } = require('../src/db');
const { hashPassword } = require('../src/auth');

const inDays = (d) => new Date(Date.now() + d * 86400_000).toISOString();

function space(slug, type, title, description, color) {
  const ex = get('SELECT id FROM spaces WHERE slug = ?', slug);
  if (ex) return null;
  const r = run(`INSERT INTO spaces (slug, type, title, description, color, status, access, created_at, updated_at)
                 VALUES (?, ?, ?, ?, ?, 'activo', 'publico', ?, ?)`, slug, type, title, description, color, now(), now());
  return Number(r.lastInsertRowid);
}
function item(spaceId, title, summary, body, cfg, extra = {}) {
  const r = run(`INSERT INTO items (space_id, title, summary, body, status, opens_at, closes_at, config, created_at, updated_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  spaceId, title, summary, body, extra.status || 'abierto', extra.opens_at || null, extra.closes_at || null, JSON.stringify(cfg), now(), now());
  return Number(r.lastInsertRowid);
}

tx(() => {
  const firmas = space('firmas', 'peticion', 'Recogida de firmas',
    'Iniciativas vecinales que presentaremos ante el Ayuntamiento. Cuantas más firmas, más fuerza tiene la petición.', '#c2410c');
  if (firmas) {
    item(firmas, 'Paso de peatones elevado en la calle principal',
      'Pedimos un paso elevado frente a la parada del bus para reducir la velocidad de los coches.',
      'Cada día cruzan por este punto decenas de niños camino del autobús escolar y los coches pasan a mucha velocidad.\n\nPedimos al Ayuntamiento que instale un paso de peatones elevado y mejore la iluminación de la zona.',
      { goal: 150, require_login: false, require_dni: true, require_address: true, show_signers: true }, { closes_at: inDays(30) });
    item(firmas, 'Más frecuencia del autobús en fin de semana', 'Los sábados y domingos el bus pasa cada dos horas.',
      'Solicitamos al consorcio de transporte que aumente la frecuencia los fines de semana.',
      { goal: 300, require_login: false, require_dni: false, require_address: true, show_signers: true });
  }

  const votos = space('votos', 'votacion', 'Votaciones vecinales',
    'Consultas a los vecinos y vecinas de Can Bonastre. Voto secreto, un voto por vecino validado.', '#1d4ed8');
  if (votos) {
    const v1 = item(votos, '¿Qué uso le damos a la parcela municipal de la plaza?',
      'Consulta sobre la propuesta que la asociación llevará al pleno.',
      'El Ayuntamiento nos ha pedido la opinión del barrio sobre el uso de la parcela. Puedes elegir una opción.',
      { max_choices: 1, results: 'al_cerrar' }, { closes_at: inDays(14) });
    ['Parque infantil', 'Huerto urbano', 'Zona deportiva', 'Aparcamiento'].forEach((l, i) => run('INSERT INTO options (item_id, label, sort) VALUES (?, ?, ?)', v1, l, i));
    const v2 = item(votos, 'Fecha de la fiesta mayor', 'Elige los fines de semana que prefieras (hasta 2).', '',
      { max_choices: 2, results: 'siempre' }, { closes_at: inDays(7) });
    ['Último fin de semana de junio', 'Primer fin de semana de julio', 'Segundo fin de semana de julio'].forEach((l, i) => run('INSERT INTO options (item_id, label, sort) VALUES (?, ?, ?)', v2, l, i));
  }

  const sug = space('sugerencias', 'sugerencias', 'Buzón de sugerencias',
    'Cuéntale a la junta qué mejorarías del barrio. Leemos todas las sugerencias.', '#7c3aed');
  if (sug) {
    item(sug, 'Buzón de sugerencias', 'Envía tus propuestas, quejas o ideas a la junta.', '', { allow_anonymous: true });
  }

  if (!get('SELECT id FROM users WHERE email = ?', 'vecina@ejemplo.org')) {
    run(`INSERT INTO users (email, name, password_hash, address, role, status, created_at)
         VALUES ('vecina@ejemplo.org', 'Marta Vecina Demo', ?, 'Calle Mayor 12', 'vecino', 'activo', ?)`, hashPassword('vecina1234'), now());
    run(`INSERT INTO users (email, name, password_hash, address, role, status, created_at)
         VALUES ('nuevo@ejemplo.org', 'Jordi Pendiente Demo', ?, 'Calle del Pino 3', 'vecino', 'pendiente', ?)`, hashPassword('vecino1234'), now());
  }
});

console.log('Datos de ejemplo creados: espacios "firmas", "votos" y "sugerencias".');
console.log('Vecina de prueba: vecina@ejemplo.org / vecina1234 (validada)');
console.log('Vecino pendiente: nuevo@ejemplo.org / vecino1234');
process.exit(0);
