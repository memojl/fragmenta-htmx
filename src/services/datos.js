// Lógica de datos de Fragmenta sobre Realtime Database (o memoria). Estructura:
//   /usuarios/{uid}          { email, nombre, rol, sal, hash, creado }
//   /emails/{sha256(correo)} uid                      (índice único; clave opaca: no expone el correo)
//   /sesiones/{sha256(token)} { uid, exp }            (el token real solo existe en la cookie)
//   /productos/{id}          { nombre, tipo, precio, descripcion, creado }
const crypto = require('crypto');
const { validarRuta } = require('../core/db');

let db = null;
const iniciar = (instancia) => { db = instancia; };
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

const TIPOS = ['Plantilla', 'Curso']; // si añades uno, añade también su pestaña en src/pages/catalogo.html
const normalizarEmail = (e) => String(e).trim().toLowerCase().slice(0, 200);
const hashClave = (clave, sal) => new Promise((ok, fallo) =>
  crypto.scrypt(String(clave).slice(0, 200), sal, 64, (e, k) => (e ? fallo(e) : ok(k))));
const publico = (uid, u) => ({ id: uid, email: u.email, nombre: u.nombre, rol: u.rol || 'usuario' });

// ---------------- usuarios ----------------
async function crearUsuario({ nombre, email, password, rol = 'usuario' }) {
  const correo = normalizarEmail(email);
  const uid = crypto.randomBytes(12).toString('base64url');
  // Reserva el correo de forma atómica: si dos registros llegan a la vez, solo uno gana.
  if (!(await db.crearSiNoExiste('emails/' + sha(correo), uid))) return null;
  try {
    const sal = crypto.randomBytes(16);
    const hash = await hashClave(password, sal);
    const u = { email: correo, nombre, rol, sal: sal.toString('hex'), hash: hash.toString('hex'), creado: Date.now() };
    await db.set('usuarios/' + uid, u);
    return publico(uid, u);
  } catch (e) {
    await db.remove('emails/' + sha(correo)).catch(() => {}); // no dejar el correo reservado
    throw e;
  }
}

async function verificar(email, password) {
  const uid = await db.get('emails/' + sha(normalizarEmail(email)));
  const u = typeof uid === 'string' ? await db.get('usuarios/' + uid) : null;
  // Misma carga de trabajo exista o no el usuario (evita adivinar correos por el tiempo de respuesta).
  const candidato = await hashClave(password, Buffer.from(u ? u.sal : '00'.repeat(16), 'hex'));
  const esperado = Buffer.from(u ? u.hash : '00'.repeat(64), 'hex');
  const ok = Boolean(u) && candidato.length === esperado.length && crypto.timingSafeEqual(candidato, esperado);
  return ok ? publico(uid, u) : null;
}

async function ponerRol(email, rol) {
  const uid = await db.get('emails/' + sha(normalizarEmail(email)));
  if (typeof uid !== 'string') return false;
  await db.update('usuarios/' + uid, { rol });
  return true;
}

// ---------------- sesiones ----------------
async function guardarSesion(token, user, exp) { await db.set('sesiones/' + sha(token), { uid: user.id, exp }); }
async function leerSesion(token) {
  const s = await db.get('sesiones/' + sha(token));
  if (!s) return null;
  if (s.exp < Date.now()) { await db.remove('sesiones/' + sha(token)).catch(() => {}); return null; }
  const u = typeof s.uid === 'string' ? await db.get('usuarios/' + s.uid) : null;
  return u ? publico(s.uid, u) : null;
}
async function borrarSesion(token) { await db.remove('sesiones/' + sha(token)); }

// ---------------- productos ----------------
async function listarProductos(tipo) {
  const todos = (await db.get('productos')) || {};
  let lista = Object.entries(todos).map(([id, p]) => ({ id, ...p }));
  if (tipo) lista = lista.filter((p) => p.tipo === tipo);
  return lista.sort((a, b) => (a.creado || 0) - (b.creado || 0) || String(a.nombre).localeCompare(String(b.nombre)));
}
async function obtenerProducto(id) {
  try { validarRuta('productos/' + id); } catch { return null; }
  const p = await db.get('productos/' + id);
  return p ? { id, ...p } : null;
}
function validarProducto(f) {
  const nombre = String(f.nombre ?? '').trim();
  const tipo = String(f.tipo ?? '');
  const descripcion = String(f.descripcion ?? '').trim();
  const precio = Number(f.precio);
  if (!nombre || nombre.length > 80) return { error: 'El nombre es obligatorio (máximo 80 caracteres).' };
  if (!TIPOS.includes(tipo)) return { error: 'Elige un tipo válido.' };
  if (!Number.isFinite(precio) || precio < 0 || precio > 9999.99) return { error: 'El precio debe estar entre 0 y 9999.99.' };
  if (descripcion.length > 200) return { error: 'La descripción admite hasta 200 caracteres.' };
  return { valor: { nombre, tipo, descripcion, precio: Math.round(precio * 100) / 100 } };
}
async function crearProducto(valor) { return db.push('productos', { ...valor, creado: Date.now() }); }
async function borrarProducto(id) { validarRuta('productos/' + id); await db.remove('productos/' + id); }
const escucharProductos = (cb) => db.escuchar('productos', cb);

// ---------------- datos de demostración ----------------
async function sembrar({ demo }) {
  const informe = [];
  if (!demo) return informe;
  if (!(await db.get('productos'))) {
    const base = Date.now();
    const lote = [
      ['Landing para creadores', 'Plantilla', 29, 'Página de ventas lista para personalizar.'],
      ['Panel de ingresos', 'Plantilla', 39, 'Tablero simple para seguir tus ventas.'],
      ['Frontend desde cero', 'Curso', 79, 'De HTML a una app completa, paso a paso.'],
      ['Backend con Firebase', 'Curso', 89, 'Autenticación y base de datos sin servidor.'],
    ];
    for (const [i, [nombre, tipo, precio, descripcion]] of lote.entries()) {
      await db.push('productos', { nombre, tipo, precio, descripcion, creado: base + i });
    }
    informe.push('productos de ejemplo');
  }
  if (!(await db.get('emails/' + sha('demo@fragmenta.dev')))) {
    await crearUsuario({ nombre: 'Demo', email: 'demo@fragmenta.dev', password: 'demo1234', rol: 'admin' });
    informe.push('usuario demo@fragmenta.dev (admin)');
  }
  return informe;
}

module.exports = {
  iniciar, TIPOS, normalizarEmail, crearUsuario, verificar, ponerRol,
  guardarSesion, leerSesion, borrarSesion,
  listarProductos, obtenerProducto, validarProducto, crearProducto, borrarProducto, escucharProductos, sembrar,
};
