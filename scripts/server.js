#!/usr/bin/env node
// Servidor de PRODUCCIÓN de Fragmenta: sirve dist/ (el build de Vite) y las rutas dinámicas
// (autenticación, API, tiempo real, fragmentos privados). Sin dependencias (Node 18+).
// Para desarrollar usa `npm run dev` (Vite); este archivo es el que corres tras `npm run build`.
// Las rutas dinámicas son las mismas que en desarrollo: viven en src/rutas.js.
const http = require('http');
const fs = require('fs');
const path = require('path');
const rutas = require('../src/rutas');
const { responder } = require('../src/core/util');

const RAIZ = rutas.RAIZ;
const DIST = path.join(RAIZ, 'dist'); // lo que genera `npm run build`
const CARPETAS_INTERNAS = new Set(['private', 'core', 'services', 'node_modules']); // nunca se sirven como estáticas
const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8', '.map': 'application/json',
};

// ---------- Configuración: --port > PORT > config/fragmenta.config.json > 3000 ----------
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
  console.log(`Uso: npm start -- [opciones]      (antes: npm run build)

  -p, --port <n>   Puerto (1-65535). También: PORT=<n> o config/fragmenta.config.json
      --host <h>   Host (por defecto: localhost)
      --auto       Si el puerto está ocupado, prueba los siguientes
  -h, --help       Muestra esta ayuda

Sirve dist/ (build de Vite). Para desarrollar con recarga en caliente: npm run dev.
Datos: sin "firebase.databaseURL" usa memoria local. Con Firebase: ver README (sección Firebase).`);
  process.exit(0);
}
const cfg = rutas.leerConfig();
const puertoBruto = args.port ?? process.env.PORT ?? cfg.port ?? 3000;
const puerto = Number(puertoBruto);
if (!Number.isInteger(puerto) || puerto < 1 || puerto > 65535) {
  console.error(`✗ Puerto no válido: "${puertoBruto}". Usa un número entre 1 y 65535.`);
  process.exit(1);
}
const host = args.host ?? cfg.host ?? 'localhost';
const auto = Boolean(args.auto ?? cfg.auto);

if (!fs.existsSync(path.join(DIST, 'index.html'))) {
  console.error('✗ No existe dist/index.html. Genera el build primero:  npm run build');
  process.exit(1);
}
const app = rutas.crear(cfg);

// ---------- Respuestas ----------
function enviar(res, estado, archivo, ruta) {
  fs.readFile(archivo, (err, contenido) => {
    if (err) { res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Error interno'); }
    // Los archivos de /assets/ llevan hash en el nombre: se pueden cachear para siempre.
    // Todo lo demás (shell, fragmentos) se revalida siempre.
    const inmutable = estado === 200 && ruta.startsWith('/assets/');
    res.writeHead(estado, {
      'Content-Type': MIME[path.extname(archivo).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': inmutable ? 'public, max-age=31536000, immutable' : 'no-store',
    });
    res.end(contenido);
  });
}
function texto(res, estado, msg) {
  res.writeHead(estado, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end(msg);
}

async function manejar(req, res) {
  let url;
  try { url = new URL(req.url, 'http://x'); } catch { return texto(res, 400, 'Petición no válida'); }
  let ruta;
  try { ruta = decodeURIComponent(url.pathname); } catch { return texto(res, 400, 'Petición no válida'); }

  res.on('finish', () => console.log(`${res.statusCode} ${req.method} ${ruta}`));

  // --- Rutas dinámicas (van ANTES de los estáticos) ---
  if (await app.dinamica(req, res, url, ruta)) return;

  // --- Estáticos de dist/ y fallback SPA (solo lectura) ---
  if (req.method !== 'GET' && req.method !== 'HEAD') return texto(res, 405, 'Método no permitido');
  const archivo = path.join(DIST, path.normalize(ruta));
  if (archivo !== DIST && !archivo.startsWith(DIST + path.sep)) return texto(res, 403, 'Prohibido');

  const primera = path.relative(DIST, archivo).split(path.sep)[0].toLowerCase();
  const privado = ruta.toLowerCase().startsWith('/pages/private/'); // plantillas privadas: solo con sesión, por /pages/<nombre>.html
  const oculto = path.basename(archivo).startsWith('.') || CARPETAS_INTERNAS.has(primera) || privado;
  if (oculto) return texto(res, 404, 'No encontrado');

  fs.stat(archivo, (err, st) => {
    if (!err && st.isFile()) return enviar(res, 200, archivo, ruta);

    const ext = path.extname(ruta);
    // Fragmento inexistente → pantalla 404 dentro de la app
    if (ext === '.html' || ruta.startsWith('/pages/')) return app.noEncontrado(res);
    // Otro recurso con extensión que no existe (css, js, imágenes…)
    if (ext) return texto(res, 404, 'No encontrado');
    // Ruta de la SPA (/catalogo, /guia, /cuenta…) → shell
    return enviar(res, 200, path.join(DIST, 'index.html'), '/index.html');
  });
}

const servidor = http.createServer((req, res) => {
  manejar(req, res).catch((err) => app.error(req, res, err));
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
      console.error(`✗ El puerto ${p} está ocupado.\n  Prueba otro: npm start -- --port ${p + 1}\n  O deja que busque uno libre: npm start -- --auto`);
    } else if (e.code === 'EACCES') {
      console.error(`✗ Sin permiso para usar el puerto ${p}. Los puertos menores a 1024 suelen requerir privilegios; usa uno mayor.`);
    } else {
      console.error(`✗ No se pudo iniciar el servidor: ${e.message}`);
    }
    process.exit(1);
  });
  servidor.listen(p, host, () => {
    servidor.removeAllListeners('error');
    console.log(`\n  Fragmenta (producción) en  http://${host}:${p}\n  Datos: ${resumen.datos}${resumen.demo}\n  Ctrl+C para detener\n`);
  });
}

async function main() {
  let estado;
  try { estado = await app.iniciar(); }
  catch (e) { console.error('✗ No se pudo usar la base de datos: ' + e.message); process.exit(1); }
  escuchar(puerto, 20, {
    datos: estado.datos,
    demo: estado.demo ? '\n  Cuenta demo: demo@fragmenta.dev / demo1234 (admin)' : '',
  });
}
main();
