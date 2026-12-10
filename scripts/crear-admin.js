#!/usr/bin/env node
// Crea (o promueve) un administrador en la base de datos configurada.
//   npm run crear-admin -- correo@ejemplo.com "Tu nombre"
// La contraseña se pide por teclado (oculta) o se toma de la variable ADMIN_PASSWORD.
const fs = require('fs');
const path = require('path');
const { crearDb } = require('../app/server/db');
const datos = require('../app/server/datos');

const RAIZ = path.join(__dirname, '..');
const [correo, ...resto] = process.argv.slice(2);
const nombre = resto.join(' ').trim() || 'Administrador';

function pedirClave(pregunta) {
  return new Promise((ok) => {
    process.stdout.write(pregunta);
    if (!process.stdin.isTTY) { // entrada por tubería: lee una línea
      let buf = '';
      process.stdin.setEncoding('utf8');
      process.stdin.on('data', (d) => { buf += d; if (buf.includes('\n')) { process.stdin.pause(); ok(buf.split('\n')[0]); } });
      return;
    }
    let clave = '';
    process.stdin.setRawMode(true); process.stdin.resume(); process.stdin.setEncoding('utf8');
    const alTecla = (c) => {
      if (c === '\u0003') { process.stdout.write('\n'); process.exit(130); }
      if (c === '\r' || c === '\n') {
        process.stdin.setRawMode(false); process.stdin.pause(); process.stdin.off('data', alTecla);
        process.stdout.write('\n'); return ok(clave);
      }
      if (c === '\u007f' || c === '\b') clave = clave.slice(0, -1); else clave += c;
    };
    process.stdin.on('data', alTecla);
  });
}

(async () => {
  if (!correo || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo)) {
    console.error('Uso: npm run crear-admin -- correo@ejemplo.com "Tu nombre"');
    process.exit(1);
  }
  let cfg = {};
  try { cfg = JSON.parse(fs.readFileSync(path.join(RAIZ, 'config', 'fragmenta.config.json'), 'utf8')); } catch { /* usa valores por defecto */ }
  const db = crearDb(cfg, RAIZ);
  if (db.tipo === 'memoria') {
    console.error('✗ No hay Firebase configurado: un administrador creado en memoria se perdería al terminar este script.\n  Configura "firebase.databaseURL" y la clave de la cuenta de servicio (ver README).');
    process.exit(1);
  }
  datos.iniciar(db);
  console.log(`Base de datos: ${db.descripcion}`);

  if (await datos.ponerRol(correo, 'admin')) {
    console.log(`✓ ${correo} ya existía: ahora es administrador.`);
    return;
  }
  const clave = process.env.ADMIN_PASSWORD || (await pedirClave('Contraseña (mínimo 8 caracteres): '));
  if (clave.length < 8) { console.error('✗ La contraseña debe tener al menos 8 caracteres.'); process.exit(1); }
  const u = await datos.crearUsuario({ nombre, email: correo, password: clave, rol: 'admin' });
  console.log(u ? `✓ Administrador creado: ${u.email}` : '✗ Ese correo ya está registrado.');
})().catch((e) => { console.error('✗ ' + e.message); process.exit(1); });
