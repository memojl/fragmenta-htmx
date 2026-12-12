// Plugin de Vite para Fragmenta (CommonJS, para poder reutilizar src/ tal cual).
//
//  · dev / preview: monta ANTES que Vite las rutas dinámicas (auth, API, SSE, fragmentos privados),
//    sirve los fragmentos públicos (pages/, components/) sin transformarlos y oculta pages/private/.
//  · dev: la raíz de Vite es el proyecto entero (index.html está en la raíz), así que solo se entregan
//    los archivos de la lista permitida (src/assets/, módulos de Vite y node_modules): nada de config/,
//    scripts/, src/core/, src/services/, package.json, etc.
//  · build: copia pages/ y components/ a dist/ (sin pages/private/).
//  · dev: si editas src/core, src/services o src/rutas.js reinicia el servidor (como `node --watch`);
//    si editas un fragmento HTML recarga el navegador.
const fs = require('fs');
const path = require('path');
const rutas = require('../src/rutas');

const SRC = rutas.SRC;
const FRAGMENTOS = ['pages', 'components'];            // públicos: se copian al build
const PRIVADO = '/pages/private/';                     // plantillas privadas: jamás como archivo
const CODIGO = [path.join(SRC, 'core'), path.join(SRC, 'services')];
const CODIGO_SUELTO = path.join(SRC, 'rutas.js');
// Archivos que Vite sí puede entregar en desarrollo (rutas en minúsculas):
const PERMITIDOS = ['/index.html', '/src/assets/', '/node_modules/', '/@', '/__'];

function archivosHtml(dir, excluir = []) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    if (e.isDirectory()) return excluir.includes(e.name) ? [] : archivosHtml(path.join(dir, e.name), excluir);
    return e.name.endsWith('.html') ? [path.join(dir, e.name)] : [];
  });
}

const esCodigo = (archivo) => {
  const f = path.resolve(archivo);
  return f === CODIGO_SUELTO || CODIGO.some((d) => f.startsWith(d + path.sep));
};

module.exports = function fragmenta() {
  const cfg = rutas.leerConfig();

  /**
   * Middleware común a dev (estáticos en src/) y preview (estáticos en dist/).
   * `dev` activa la lista de archivos permitidos, porque Vite sirve todo lo que cuelga de su raíz.
   */
  function montar(server, raizEstaticos, { dev }) {
    const logger = server.config.logger;
    const app = rutas.crear(cfg);
    const listo = app.iniciar().then((estado) => {
      logger.info(`  Datos: ${estado.datos}${estado.demo ? '\n  Cuenta demo: demo@fragmenta.dev / demo1234 (admin)' : ''}`);
    }, (e) => {
      logger.error('✗ No se pudo usar la base de datos: ' + e.message);
      process.exit(1);
    });

    server.middlewares.use(async (req, res, next) => {
      try {
        let url, ruta;
        try { url = new URL(req.url, 'http://x'); ruta = decodeURIComponent(url.pathname); }
        catch { res.statusCode = 400; return res.end('Petición no válida'); }

        // Para decisiones de seguridad: ruta normalizada (sin ../, sin \) y en minúsculas.
        const segura = path.posix.normalize(ruta.replace(/\\/g, '/')).toLowerCase();

        // Plantillas privadas: solo las entrega la ruta dinámica /pages/<nombre>.html, con sesión.
        if (segura.startsWith(PRIVADO) || segura === PRIVADO.slice(0, -1)) {
          res.statusCode = 404; return res.end('No encontrado');
        }

        await listo;
        if (await app.dinamica(req, res, url, ruta)) {
          res.on('finish', () => logger.info(`  ${res.statusCode} ${req.method} ${ruta}`));
          return;
        }

        // Fragmentos públicos: se entregan crudos (Vite inyectaría su cliente HMR en los .html).
        if ((req.method === 'GET' || req.method === 'HEAD') && /^\/(pages|components)\//.test(segura)) {
          const archivo = path.join(raizEstaticos, path.normalize(segura));
          const dentro = archivo.startsWith(path.join(raizEstaticos, path.sep));
          if (dentro && segura.endsWith('.html') && fs.existsSync(archivo) && fs.statSync(archivo).isFile()) {
            res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
            return res.end(req.method === 'HEAD' ? undefined : fs.readFileSync(archivo));
          }
          return app.noEncontrado(res); // fragmento inexistente → 404 dentro de la app
        }

        // Solo en dev: cualquier otro archivo con extensión debe estar en la lista permitida.
        if (dev && path.posix.extname(segura) && !PERMITIDOS.some((p) => segura === p || segura.startsWith(p))) {
          res.statusCode = 404; return res.end('No encontrado');
        }
        next();
      } catch (err) {
        app.error(req, res, err);
      }
    });
  }

  return {
    name: 'fragmenta',

    configureServer(server) {
      montar(server, SRC, { dev: true });

      server.watcher.on('change', (archivo) => {
        const f = path.resolve(archivo);
        // Código del servidor: limpia la caché de require y reinicia (equivale a `node --watch`).
        if (esCodigo(f)) {
          for (const k of Object.keys(require.cache)) {
            if (k === CODIGO_SUELTO || CODIGO.some((d) => k.startsWith(d + path.sep))) delete require.cache[k];
          }
          server.config.logger.info(`  ${path.relative(SRC, f)} cambió: reiniciando…`);
          return server.restart();
        }
        // Fragmentos HTML: htmx los pide en cada navegación, así que basta con recargar el navegador.
        if (f.endsWith('.html') && FRAGMENTOS.some((c) => f.startsWith(path.join(SRC, c) + path.sep))) {
          server.ws.send({ type: 'full-reload', path: '*' });
        }
      });
    },

    configurePreviewServer(server) {
      const dist = path.resolve(server.config.root, server.config.build.outDir);
      montar(server, dist, { dev: false });
    },

    // Copia los fragmentos públicos al build: dist/pages/** y dist/components/** (sin pages/private)
    generateBundle() {
      for (const carpeta of FRAGMENTOS) {
        const base = path.join(SRC, carpeta);
        for (const archivo of archivosHtml(base, ['private'])) {
          this.emitFile({
            type: 'asset',
            fileName: `${carpeta}/${path.relative(base, archivo).split(path.sep).join('/')}`,
            source: fs.readFileSync(archivo),
          });
        }
      }
    },
  };
};
