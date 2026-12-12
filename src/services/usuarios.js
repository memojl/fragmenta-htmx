// ⚠ SOLO DEMO. Este es el ÚNICO archivo que debes reemplazar para usar usuarios reales:
// una base de datos, Firebase Auth (REST), etc. Debe devolver {id, email, nombre} o null.
const crypto = require('crypto');

const SAL = crypto.randomBytes(16);
const hash = (pass) => crypto.scryptSync(pass, SAL, 64);

const USUARIOS = [
  { id: 'u1', email: 'demo@fragmenta.dev', nombre: 'Demo', hash: hash('demo1234') },
];
const HASH_FALSO = hash('relleno'); // misma carga de trabajo aunque el correo no exista

async function verificar(email, password) {
  const correo = String(email).trim().toLowerCase().slice(0, 200);
  const usuario = USUARIOS.find((u) => u.email === correo);
  const candidato = hash(String(password).slice(0, 200));
  const coincide = crypto.timingSafeEqual(candidato, usuario ? usuario.hash : HASH_FALSO);
  return usuario && coincide ? { id: usuario.id, email: usuario.email, nombre: usuario.nombre } : null;
}

module.exports = { verificar };
