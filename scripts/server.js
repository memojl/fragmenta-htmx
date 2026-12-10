#!/usr/bin/env node
// Servidor de desarrollo de Fragmenta: estáticos + fallback SPA + autenticación + Firebase Realtime Database.
// Sin dependencias (Node 18+). Todo lo público vive en app/; la configuración, package.json y este archivo
// quedan FUERA de app/, así que nunca son accesibles desde el navegador.
// Ubicación: scripts/server.js · configuración: config/fragmenta.config.json
const http = require('http');
const fs = require('fs');
const path = require('path');
const { crearDb, ErrorDatos } = require('../app/server/db');
const datos = require('../app/server/datos');
const vistas = require('../app/server/vistas');
const auth = require('../app/server/auth');
const api = require('../app/server/api');
const live = require('../app/server/live');
const { render, responder } = require('../app/server/util');

const RAIZ = path.join(__dirname, '..'); // raíz del proyecto (package.json, config/, scripts/, app/)
const APP = path.join(RAIZ, 'app');     // raíz pública: index.html, css, pages, components…
const CARPETAS_INTERNAS = new Set(['private', 'server', 'node_modules']); // nunca se sirven como estáticas
const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8',
};

// ---------- Configuración: --port > PORT > config/fragmenta.config.json > 3000 ----------
function leerConfig() {
  try { return JSON.parse(fs.readFileSync(path.join(RAIZ, 'config', 'fragmenta.config.json'), 'utf8')); }
  catch { return {}; }
}
function leerArgs(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--port' || a === '-p') o.port = argv[++i];
    else if (a.startsWith('--port=')) o.port = a.slice(7);
    else if (a === '--host') o.host = argv[++i];
    else if (a.startsWith('--host=')) o.host = a.slice(7);
    else if (a === '--auto') o.auto = true;
    else if (a === '--help' || a === '-h') o.help = true;
  }
  return o;
}
const args = leerArgs(process.argv.slice(2));
if (args.help) {
  console.log(`Uso: npm run dev -- [opciones]

  -p, --port <n>   Puerto (1-65535). También: PORT=<n> o config/fragmenta.config.json
      --host <h>   Host (por defecto: localhost)
      --auto       Si el puerto está ocupado, prueba los siguientes
  -h, --help       Muestra esta ayuda

Datos: sin "firebase.databaseURL" usa memoria local. Con Firebase: ver README (sección Firebase).`);
  process.exit(0);
}
const cfg = leerConfig();
const puertoBruto = args.port ?? process.env.PORT ?? cfg.port ?? 3000;
const puerto = Number(puertoBruto);
if (!Number.isInteger(puerto) || puerto < 1 || puerto > 65535) {
  console.error(`✗ Puerto no válido: "${puertoBruto}". Usa un número entre 1 y 65535.`);
  process.exit(1);
}
const host = args.host ?? cfg.host ?? 'localhost';
const auto = Boolean(args.auto ?? cfg.auto);

const privadas = new Set(cfg.privadas ?? ['cuenta', 'biblioteca', 'panel']);
const soloAdmin = new Set(cfg.admin ?? ['panel']);

// ---------- Respuestas ----------
function enviar(res, estado, archivo) {
  fs.readFile(archivo, (err, contenido) => {
    if (err) { res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Error interno'); }
    res.writeHead(estado, {
      'Content-Type': MIME[path.extname(archivo).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': 'no-store', // en desarrollo nunca cachear
    });
    res.end(contenido);
  });
}
function texto(res, estado, msg) {
  res.writeHead(estado, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end(msg);
}
const tipoValido = (t) => (datos.TIPOS.includes(t) ? t : '');

// ---------- Fragmentos dinámicos ----------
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
  try { plantilla = await fs.promises.readFile(path.join(APP, 'private', 'pages', nombre + '.html'), 'utf8'); }
  catch { return enviar(res, 404, path.join(APP, 'pages', '404.html')); }
  const extra = nombre === 'panel'
    ? { lista: vistas.listaAdmin(await datos.listarProductos()), opciones: vistas.opcionesTipo(datos.TIPOS) } : {};
  responder(res, 200, render(plantilla, { nombre: user.nombre, email: user.email, ...extra }));
}

async function manejar(req, res) {
  let url;
  try { url = new URL(req.url, 'http://x'); } catch { return texto(res, 400, 'Petición no válida'); }
  let ruta;
  try { ruta = decodeURIComponent(url.pathname); } catch { return texto(res, 400, 'Petición no válida'); }

  res.on('finish', () => console.log(`${res.statusCode} ${req.method} ${ruta}`));

  // --- Autenticación, datos y fragmentos dinámicos (van ANTES de los estáticos) ---
  if (ruta === '/auth/login') return auth.login(req, res);
  if (ruta === '/auth/registro') return auth.registro(req, res);
  if (ruta === '/auth/logout') return auth.logout(req, res);
  if (ruta === '/auth/sesion') return auth.estado(req, res);
  if (ruta === '/components/catalogo.html') return catalogo(req, res, url);
  if (ruta === '/components/modal-producto.html') return modalProducto(req, res, url);
  if (ruta === '/live/productos') return live.conectar(req, res, tipoValido(url.searchParams.get('tipo')));
  if (ruta === '/api/productos') return api.crear(req, res);
  const mp = ruta.match(/^\/api\/productos\/([^/]+)$/);
  if (mp) return api.borrar(req, res, mp[1]);
  const m = ruta.match(/^\/pages\/([a-z0-9-]+)\.html$/);
  if (m && privadas.has(m[1])) return servirPrivada(req, res, m[1]);
  if (m && m[1] === 'login') return auth.paginaLogin(req, res, url);

  // --- Estáticos y fallback SPA (solo lectura) ---
  if (req.method !== 'GET' && req.method !== 'HEAD') return texto(res, 405, 'Método no permitido');
  const archivo = path.join(APP, path.normalize(ruta));
  if (archivo !== APP && !archivo.startsWith(APP + path.sep)) return texto(res, 403, 'Prohibido');

  const primera = path.relative(APP, archivo).split(path.sep)[0].toLowerCase();
  const nombre = path.basename(archivo);
  const oculto = nombre.startsWith('.') || CARPETAS_INTERNAS.has(primera);
  if (oculto) return texto(res, 404, 'No encontrado');

  fs.stat(archivo, (err, st) => {
    if (!err && st.isFile()) return enviar(res, 200, archivo);

    const ext = path.extname(ruta);
    // Fragmento inexistente → pantalla 404 dentro de la app
    if (ext === '.html' || ruta.startsWith('/pages/')) return enviar(res, 404, path.join(APP, 'pages', '404.html'));
    // Otro recurso con extensión que no existe (css, js, imágenes…)
    if (ext) return texto(res, 404, 'No encontrado');
    // Ruta de la SPA (/catalogo, /guia, /cuenta…) → shell
    return enviar(res, 200, path.join(APP, 'index.html'));
  });
}

const servidor = http.createServer((req, res) => {
  manejar(req, res).catch((err) => {
    const datosCaidos = err instanceof ErrorDatos;
    console.error(`! ${req.method} ${req.url.split('?')[0]} → ${err.message}`);
    if (res.headersSent) return res.end();
    responder(res, datosCaidos ? 503 : 500,
      datosCaidos ? '<p class="error">Los datos no están disponibles ahora mismo. Inténtalo de nuevo en unos segundos.</p>'
                  : '<p class="error">Error del servidor.</p>');
  });
});

// ---------- Arranque con control de puerto ----------
function escuchar(p, intentos, resumen) {
  servidor.once('error', (e) => {
    servidor.removeAllListeners('listening'); // el intento fallido dejó su callback registrado
    if (e.code === 'EADDRINUSE') {
      if (auto && intentos > 0 && p < 65535) {
        console.log(`! Puerto ${p} ocupado, probando ${p + 1}…`);
        return escuchar(p + 1, intentos - 1, resumen);
      }
      console.error(`✗ El puerto ${p} está ocupado.\n  Prueba otro: npm run dev -- --port ${p + 1}\n  O deja que busque uno libre: npm run dev -- --auto`);
    } else if (e.code === 'EACCES') {
      console.error(`✗ Sin permiso para usar el puerto ${p}. Los puertos menores a 1024 suelen requerir privilegios; usa uno mayor.`);
    } else {
      console.error(`✗ No se pudo iniciar el servidor: ${e.message}`);
    }
    process.exit(1);
  });
  servidor.listen(p, host, () => {
    servidor.removeAllListeners('error');
    console.log(`\n  Fragmenta en  http://${host}:${p}\n  Datos: ${resumen.datos}${resumen.demo}\n  Ctrl+C para detener\n`);
  });
}

async function main() {
  let db;
  try { db = crearDb(cfg, RAIZ); } catch (e) { console.error('✗ ' + e.message); process.exit(1); }
  datos.iniciar(db);

  // Datos de demostración: por defecto solo en memoria o emulador; en una base REAL hay que pedirlos
  // explícitamente ("sembrarDemo": true), porque crean un administrador con contraseña conocida.
  const real = db.tipo === 'firebase';
  const demo = cfg.sembrarDemo ?? !real;
  if (demo && real) console.warn('! "sembrarDemo" está activo contra una base REAL: se creará demo@fragmenta.dev con contraseña pública. Desactívalo en producción.');
  try { await datos.sembrar({ demo }); }
  catch (e) { console.error('✗ No se pudo usar la base de datos: ' + e.message); process.exit(1); }

  auth.configurar({ raiz: APP, privadas, horas: cfg.sesionHoras, secureCookies: cfg.secureCookies, demo });
  escuchar(puerto, 20, {
    datos: db.descripcion,
    demo: demo ? '\n  Cuenta demo: demo@fragmenta.dev / demo1234 (admin)' : '',
  });
}
main();
