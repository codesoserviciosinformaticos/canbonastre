'use strict';
// Uso: npm run create-admin -- email@dominio.org "Nombre" [contraseña]
// Crea un administrador o convierte en administrador a un usuario existente.
const { get, run, now } = require('../src/db');
const { hashPassword } = require('../src/auth');
const { randomPassword, isEmail } = require('../src/util');

const [email, name = 'Administración', pw] = process.argv.slice(2);
if (!email || !isEmail(email)) {
  console.error('Uso: npm run create-admin -- email@dominio.org "Nombre" [contraseña]');
  process.exit(1);
}
const password = pw || randomPassword(14);
const existing = get('SELECT id FROM users WHERE email = ?', email.toLowerCase());
if (existing) {
  run("UPDATE users SET role = 'admin', status = 'activo', password_hash = ? WHERE id = ?", hashPassword(password), existing.id);
  console.log(`Usuario ${email} convertido en administrador.`);
} else {
  run(`INSERT INTO users (email, name, password_hash, role, status, created_at) VALUES (?, ?, ?, 'admin', 'activo', ?)`,
    email.toLowerCase(), name, hashPassword(password), now());
  console.log(`Administrador ${email} creado.`);
}
console.log(`Contraseña: ${password}`);
process.exit(0);
