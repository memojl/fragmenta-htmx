#!/usr/bin/env node
// Servidor de desarrollo de fragmenta: archivos estáticos + fallback de SPA. Sin dependencias.
const http = require('http');
const fs = require('fs');
const path = require('path');

const RAIZ = __dirname;
const PRIVADOS = new Set(['server.js', 'package.json', 'package-lock.json', 'fragmenta.config.json', 'firebase.json', 'serve.json', 'README.md']);
const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8',
};

// ---------- Configuración: --port > PORT > fragmenta.config.json > 3000 ----------
function leerConfig() {
  try { return JSON.parse(fs.readFileSync(path.join(RAIZ, 'fragmenta.config.json'), 'utf8')); }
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

  -p, --port <n>   Puerto (1-65535). También: PORT=<n> o fragmenta.config.json
      --host <h>   Host (por defecto: localhost)
      --auto       Si el puerto está ocupado, prueba los siguientes
  -h, --help       Muestra esta ayuda`);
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

// ---------- Respuestas ----------
function enviar(res, estado, archivo) {
  fs.readFile(archivo, (err, datos) => {
    if (err) { res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Error interno'); }
    res.writeHead(estado, {
      'Content-Type': MIME[path.extname(archivo).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': 'no-store', // en desarrollo nunca cachear
    });
    res.end(datos);
  });
}
function texto(res, estado, msg) {
  res.writeHead(estado, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end(msg);
}

const servidor = http.createServer((req, res) => {
  let ruta;
  try { ruta = decodeURIComponent(new URL(req.url, 'http://x').pathname); }
  catch { return texto(res, 400, 'Petición no válida'); }

  res.on('finish', () => console.log(`${res.statusCode} ${req.method} ${ruta}`));

  const archivo = path.join(RAIZ, path.normalize(ruta));
  if (archivo !== RAIZ && !archivo.startsWith(RAIZ + path.sep)) return texto(res, 403, 'Prohibido');

  const nombre = path.basename(archivo);
  const oculto = nombre.startsWith('.') || archivo.includes(path.sep + 'node_modules' + path.sep);
  const privado = path.dirname(archivo) === RAIZ && PRIVADOS.has(nombre);
  if (oculto || privado) return texto(res, 404, 'No encontrado');

  fs.stat(archivo, (err, st) => {
    if (!err && st.isFile()) return enviar(res, 200, archivo);

    const ext = path.extname(ruta);
    // Fragmento inexistente → pantalla 404 dentro de la app
    if (ext === '.html' || ruta.startsWith('/pages/')) {
      return enviar(res, 404, path.join(RAIZ, 'pages', '404.html'));
    }
    // Otro recurso con extensión que no existe (css, js, imágenes…)
    if (ext) return texto(res, 404, 'No encontrado');
    // Ruta de la SPA (/catalogo, /guia…) → shell
    return enviar(res, 200, path.join(RAIZ, 'index.html'));
  });
});

// ---------- Arranque con control de puerto ----------
function escuchar(p, intentos) {
  servidor.once('error', (e) => {
    servidor.removeAllListeners('listening'); // el intento fallido dejó su callback registrado
    if (e.code === 'EADDRINUSE') {
      if (auto && intentos > 0 && p < 65535) {
        console.log(`! Puerto ${p} ocupado, probando ${p + 1}…`);
        return escuchar(p + 1, intentos - 1);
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
    console.log(`\n  fragmenta en  http://${host}:${p}\n  Ctrl+C para detener\n`);
  });
}
escuchar(puerto, 20);
