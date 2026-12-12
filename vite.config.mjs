// Configuración de Vite para Fragmenta (en la raíz: es donde Vite la busca).
// index.html está en la raíz; el código fuente vive en src/ y el build sale en dist/.
import { defineConfig } from 'vite';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const require = createRequire(import.meta.url);
const RAIZ = path.dirname(fileURLToPath(import.meta.url));
const raiz = RAIZ.split(path.sep).join('/'); // los patrones de fs.deny usan "/"
const cfg = require('./src/rutas.js').leerConfig();
const fragmenta = require('./scripts/vite-plugin.js');

export default defineConfig({
  root: RAIZ,
  publicDir: false,            // los fragmentos los copia el plugin; no hay carpeta "public"
  plugins: [fragmenta()],

  server: {
    // Prioridad: --port (CLI) > PORT > config/fragmenta.config.json > 3000
    port: Number(process.env.PORT ?? cfg.port ?? 3000),
    host: cfg.host ?? 'localhost',
    strictPort: !cfg.auto,     // "auto": true → si está ocupado, prueba el siguiente puerto
    fs: {
      // Además de lo que Vite ya protege (.env, .pem…): nada de secretos ni del código del servidor.
      // Patrones anclados a esta carpeta del proyecto (no afectan a node_modules ni a rutas ajenas).
      deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**',
        '**/firebase-key.json', '**/*-firebase-adminsdk-*.json',
        `${raiz}/config/**`, `${raiz}/scripts/**`, `${raiz}/dist/**`,
        `${raiz}/src/core/**`, `${raiz}/src/services/**`, `${raiz}/src/rutas.js`, `${raiz}/src/pages/private/**`],
    },
  },

  preview: {
    port: Number(process.env.PORT ?? cfg.port ?? 3000),
    host: cfg.host ?? 'localhost',
    strictPort: !cfg.auto,
  },

  build: {
    outDir: path.join(RAIZ, 'dist'),
    emptyOutDir: true,
    target: 'es2020',
    rollupOptions: {
      output: {
        // Mantiene la organización de src/assets/{js,css,img}
        entryFileNames: 'assets/js/[name]-[hash].js',
        chunkFileNames: 'assets/js/[name]-[hash].js',
        assetFileNames: ({ names }) => {
          const ext = path.extname(names?.[0] ?? '').toLowerCase();
          if (ext === '.css') return 'assets/css/[name]-[hash][extname]';
          if (['.woff', '.woff2', '.ttf', '.otf'].includes(ext)) return 'assets/fonts/[name]-[hash][extname]';
          return 'assets/img/[name]-[hash][extname]';
        },
      },
    },
  },
});
