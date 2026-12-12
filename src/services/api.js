// API de administración de productos (solo rol "admin"). Responde con fragmentos HTML para htmx.
// Cada escritura en Firebase dispara automáticamente la actualización en vivo del catálogo (live.js).
const auth = require('./auth');
const datos = require('./datos');
const vistas = require('../core/vistas');
const { responder, escapar } = require('../core/util');

async function crear(req, res) {
  if (req.method !== 'POST') return responder(res, 405, '', { Allow: 'POST' });
  if (!auth.peticionValida(req)) return responder(res, 403, '<p class="error">Petición no válida.</p>');
  if (!(await auth.requerirAdmin(req, res))) return;
  let f;
  try { f = Object.fromEntries(new URLSearchParams(await auth.leerCuerpo(req))); }
  catch { return responder(res, 413, '<p class="error">Datos demasiado grandes.</p>'); }

  const v = datos.validarProducto(f);
  if (v.error) return responder(res, 422, `<p class="error">${escapar(v.error)}</p>`);
  await datos.crearProducto(v.valor);
  // Mensaje en #admin-msg y lista renovada por intercambio "fuera de banda" (hx-swap-oob)
  responder(res, 200,
    `<p class="ok">Producto agregado.</p><div id="admin-lista" hx-swap-oob="innerHTML">${vistas.listaAdmin(await datos.listarProductos())}</div>`);
}

async function borrar(req, res, id) {
  if (req.method !== 'DELETE') return responder(res, 405, '', { Allow: 'DELETE' });
  if (!auth.peticionValida(req)) return responder(res, 403, '<p class="error">Petición no válida.</p>');
  if (!(await auth.requerirAdmin(req, res))) return;
  if (!/^[-A-Za-z0-9_]{1,128}$/.test(id)) return responder(res, 400, '<p class="error">Identificador no válido.</p>');
  await datos.borrarProducto(id);
  responder(res, 200, vistas.listaAdmin(await datos.listarProductos()));
}

module.exports = { crear, borrar };
