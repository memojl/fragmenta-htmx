// Rutas dinámicas de Fragmenta (autenticación, API, tiempo real, fragmentos privados y catálogo).
// Las comparten el servidor de desarrollo/preview de Vite (scripts/vite-plugin.js) y el servidor de
// producción (scripts/server.js): así hay UNA sola implementación y el comportamiento es idéntico.
const fs = require('fs');
const path = require('path');
const { crearDb, ErrorDatos } = require('./core/db');
const { render, responder } = require('./core/util');
const vistas = require('./core/vistas');
const datos = require('./services/datos');
const auth = require('./services/auth');
const api = require('./services/api');
const live = require('./services/live');

const SRC = __dirname;                    // src/ (fuente: plantillas privadas, login.html y 404.html)
const RAIZ = path.join(SRC, '..');        // raíz del proyecto (config/, scripts/, dist/)

function leerConfig() {
  try { return JSON.parse(fs.readFileSync(path.join(RAIZ, 'config', 'fragmenta.config.json'), 'utf8')); }
  catch { return {}; }
}

function crear(cfg = leerConfig()) {
  const privadas = new Set(cfg.privadas ?? ['cuenta', 'biblioteca', 'panel']);
  const soloAdmin = new Set(cfg.admin ?? ['panel']);
  const tipoValido = (t) => (datos.TIPOS.includes(t) ? t : '');

  // Pantalla 404 de la app (siempre desde src/pages: es la fuente, exista o no dist/).
  async function noEncontrado(res) {
    let html = '<p>No encontrado</p>';
    try { html = await fs.promises.readFile(path.join(SRC, 'pages', '404.html'), 'utf8'); } catch { /* usa el texto por defecto */ }
    responder(res, 404, html);
  }

  async function catalogo(req, res, url) {
    const tipo = tipoValido(url.searchParams.get('tipo'));
    responder(res, 200, vistas.catalogoEnVivo(await datos.listarProductos(tipo), tipo));
  }
  async function modalProducto(req, res, url) {
    const p = await datos.obtenerProducto(url.searchParams.get('id') || '');
    if (!p) return responder(res, 404, vistas.modalAviso('No disponible', 'Este producto ya no existe.'));
    responder(res, 200, vistas.modalProducto(p));
  }

  // Fragmento privado: solo se entrega con sesión válida (y rol, si la ruta es de administrador).
  async function servirPrivada(req, res, nombre) {
    const user = await auth.leerSesion(req);
    if (!user) return auth.loginRequerido(res, '/' + nombre);
    if (soloAdmin.has(nombre) && user.rol !== 'admin') {
      return responder(res, 403,
        '<title>Sin permiso · Fragmenta</title><div data-ruta="403" hx-history="false"><section><h1>Sin permiso</h1>' +
        '<p class="lead">Esta sección es solo para administradores.</p></section></div>');
    }
    let plantilla;
    try { plantilla = await fs.promises.readFile(path.join(SRC, 'pages', 'private', nombre + '.html'), 'utf8'); }
    catch { return noEncontrado(res); }
    const extra = nombre === 'panel'
      ? { lista: vistas.listaAdmin(await datos.listarProductos()), opciones: vistas.opcionesTipo(datos.TIPOS) } : {};
    responder(res, 200, render(plantilla, { nombre: user.nombre, email: user.email, ...extra }));
  }

  /** Atiende las rutas dinámicas. Devuelve true si la petición era suya; false para que siga el resto. */
  async function dinamica(req, res, url, ruta) {
    if (ruta === '/auth/login') { await auth.login(req, res); return true; }
    if (ruta === '/auth/registro') { await auth.registro(req, res); return true; }
    if (ruta === '/auth/logout') { await auth.logout(req, res); return true; }
    if (ruta === '/auth/sesion') { await auth.estado(req, res); return true; }
    if (ruta === '/components/catalogo.html') { await catalogo(req, res, url); return true; }
    if (ruta === '/components/modal-producto.html') { await modalProducto(req, res, url); return true; }
    if (ruta === '/live/productos') { await live.conectar(req, res, tipoValido(url.searchParams.get('tipo'))); return true; }
    if (ruta === '/api/productos') { await api.crear(req, res); return true; }
    const mp = ruta.match(/^\/api\/productos\/([^/]+)$/);
    if (mp) { await api.borrar(req, res, mp[1]); return true; }
    const m = ruta.match(/^\/pages\/([a-z0-9-]+)\.html$/);
    if (m && privadas.has(m[1])) { await servirPrivada(req, res, m[1]); return true; }
    if (m && m[1] === 'login') { await auth.paginaLogin(req, res, url); return true; }
    return false;
  }

  /** Conecta con la base de datos, siembra datos de demostración y configura las sesiones. */
  async function iniciar() {
    const db = crearDb(cfg, RAIZ);
    datos.iniciar(db);
    // Datos de demostración: por defecto solo en memoria o emulador; en una base REAL hay que pedirlos
    // explícitamente ("sembrarDemo": true), porque crean un administrador con contraseña conocida.
    const real = db.tipo === 'firebase';
    const demo = cfg.sembrarDemo ?? !real;
    if (demo && real) console.warn('! "sembrarDemo" está activo contra una base REAL: se creará demo@fragmenta.dev con contraseña pública. Desactívalo en producción.');
    await datos.sembrar({ demo });
    auth.configurar({ raiz: SRC, privadas, horas: cfg.sesionHoras, secureCookies: cfg.secureCookies, demo });
    return { datos: db.descripcion, demo };
  }

  /** Respuesta de error uniforme (datos caídos → 503, cualquier otro fallo → 500). */
  function error(req, res, err) {
    const caidos = err instanceof ErrorDatos;
    console.error(`! ${req.method} ${String(req.url).split('?')[0]} → ${err.message}`);
    if (res.headersSent) return res.end();
    responder(res, caidos ? 503 : 500,
      caidos ? '<p class="error">Los datos no están disponibles ahora mismo. Inténtalo de nuevo en unos segundos.</p>'
             : '<p class="error">Error del servidor.</p>');
  }

  return { dinamica, iniciar, error, noEncontrado, cfg };
}

module.exports = { crear, leerConfig, SRC, RAIZ };
