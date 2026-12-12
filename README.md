# Fragmenta

SPA con **HTML + htmx**, empaquetada con **Vite**. Tú escribes HTML: el único JavaScript propio son dos archivos de arranque
(`src/assets/js/`) que cargan htmx y su extensión SSE desde npm. Cada pantalla es un fragmento HTML; htmx lo carga,
actualiza la URL y mantiene Atrás/Adelante. Vite aporta recarga en caliente al desarrollar y un build con CSS/JS minificados y con hash.

## Estructura

    fragmenta/
    ├─ index.html                shell: único documento completo (menú + #app)
    ├─ package.json              (en la raíz: npm lo exige)
    ├─ vite.config.mjs           Vite: salida dist/ (en la raíz, donde Vite la busca)
    ├─ README.md
    ├─ dist/                     el build de Vite (se genera con `npm run build`; no se edita)
    ├─ config/                   toda la configuración
    │  ├─ fragmenta.config.json  puerto, rutas privadas, sesión, Firebase
    │  ├─ firebase.json          hosting · reglas · emulador
    │  ├─ database.rules.json    reglas cerradas (el servidor usa credenciales de administrador)
    │  ├─ serve.json             solo si usas «npx serve»
    │  └─ firebase-key.json      tu clave de cuenta de servicio (la pones tú; git la ignora)
    ├─ scripts/
    │  ├─ vite-plugin.js         conecta Vite con src/ (auth, API, tiempo real) y copia los fragmentos al build
    │  ├─ server.js              servidor de PRODUCCIÓN: sirve dist/ + rutas dinámicas (Node 18+, sin dependencias)
    │  └─ crear-admin.js         crea el primer administrador
    └─ src/                      todo el código de la aplicación
       ├─ rutas.js               rutas dinámicas: /auth/*, /api/*, /live/*, fragmentos privados y catálogo
       ├─ assets/
       │  ├─ css/styles.css
       │  ├─ js/                 main.js (entrada de Vite) · htmx.js
       │  └─ img/
       ├─ pages/                 pantallas (fragmentos)
       │  └─ private/            cuenta · biblioteca · panel (nunca se sirven como estáticas)
       ├─ components/            piezas reutilizables (fragmentos)
       ├─ core/                  base: util.js · db.js · vistas.js
       └─ services/              lógica: datos.js · auth.js · api.js · live.js · usuarios.js

`core/` no depende de nada del proyecto; `services/` usa `core/`; `rutas.js` une todo. Lo que queda fuera de `src/` e `index.html`
(`config/`, `scripts/`, `package.json`) no es accesible desde el navegador. En desarrollo, como la raíz de Vite es el proyecto entero,
el plugin solo entrega `index.html`, `src/assets/`, los módulos de Vite y `node_modules`; oculta `src/pages/private/`, `src/core/`,
`src/services/` y `src/rutas.js`, y `server.fs.deny` bloquea además la clave de Firebase y `config/`.

## Desarrollo, build y producción

    npm install                      # una vez (Vite + htmx + extensión SSE)
    npm run dev                      # Vite con recarga en caliente (script: puerto 4000 y abre el navegador)
    npm run dev -- --port 5000       # eliges el puerto
    PORT=5000 npm run dev            # variable de entorno (la CLI tiene prioridad)
    npm run build                    # genera dist/ (CSS y JS minificados con hash)
    npm run preview                  # prueba dist/ con Vite (incluye login, API y tiempo real)
    npm start                        # PRODUCCIÓN: node scripts/server.js sirve dist/ + rutas dinámicas

Prioridad del puerto: `--port` > `PORT` > `config/fragmenta.config.json` > 3000. Con `"auto": true` en esa configuración,
si el puerto está ocupado Vite prueba el siguiente. Ayuda del servidor de producción: `node scripts/server.js --help`.

**Cómo se integra Vite.** `vite.config.mjs` (en la raíz del proyecto, junto a `index.html`) fija la salida en `dist/`. El plugin `scripts/vite-plugin.js`
monta, *antes* que Vite, las mismas rutas dinámicas que usa producción (`src/rutas.js`: `/auth/*, `/api/*`, `/live/*`,
fragmentos privados y catálogo), entrega los fragmentos de `pages/` y `components/` sin transformarlos (Vite inyectaría su cliente
HMR en cualquier `.html`) reinicia el servidor si editas `src/core`, `src/services` o `src/rutas.js`, y recarga el navegador si editas un fragmento. Al hacer `build`, Vite empaqueta `index.html`, el CSS y
htmx; el plugin copia `pages/` y `components/` a `dist/`. **`pages/private/` y el código de `core/` y `services/` nunca van al build**: el servidor los lee desde `src/`.

**Qué desplegar.** `dist/` solo no basta (el login y la API necesitan Node): sube el proyecto con `dist/`, `src/rutas.js`, `src/core/`, `src/services/`,
`src/pages/private/`, `src/pages/login.html`, `src/pages/404.html`, `config/` y `scripts/`, y arranca con `npm start`. Tras `npm run build` ya no necesitas
instalar Vite en el servidor (`npm install --omit=dev` es suficiente: el servidor de producción no tiene dependencias).

## Rutas
`/catalogo` ⇄ `src/pages/catalogo.html`. Para añadir una:
1. Crea `src/pages/contacto.html` (empieza con `<title>` y un `<div data-ruta="contacto">`).
2. Añade en `index.html`:
   `<a href="/contacto" hx-get="/pages/contacto.html" hx-push-url="/contacto">Contacto</a>`
3. Para resaltar el menú, añade la regla `body:has([data-ruta="contacto"]) ...` en `src/assets/css/styles.css`.

## Firebase Realtime Database
Fragmenta habla con Firebase **solo desde el servidor** (API REST + cuenta de servicio; el token OAuth2 se firma con
`crypto` de Node, sin SDK). El navegador nunca ve claves ni accede a la base de datos, así que las reglas van cerradas.

1. Firebase Console → Realtime Database → crear la base de datos (modo bloqueado).
2. Configuración del proyecto → Cuentas de servicio → *Generar nueva clave privada*. Guárdala como `config/firebase-key.json`
    (ya está en `.gitignore`; **nunca la subas a git, ni la compartas ni la adjuntes a un zip**: si se filtró, revócala en
    Cuentas de servicio y genera otra).
3. En `config/fragmenta.config.json`:

       "firebase": { "databaseURL": "https://TU-BASE-default-rtdb.firebaseio.com", "credenciales": "config/firebase-key.json" }

4. Pega `config/database.rules.json` en la pestaña *Reglas* (todo cerrado).
5. Crea el primer administrador: `npm run crear-admin -- tu@correo.com "Tu nombre"` (pide la contraseña oculta;
   también acepta `ADMIN_PASSWORD`). Si el correo ya existe, lo promueve a administrador.
6. `npm run dev` (o `npm run build` y `npm start`). El arranque indica el modo: `Datos: Firebase Realtime Database (tu-proyecto)`. Si algo falla
   (URL, clave, permisos) el servidor se detiene con un mensaje claro y sin mostrar el token.

Modos (misma interfaz en `src/core/db.js`):
- **Sin `databaseURL`** → memoria local: ideal para empezar; los datos se pierden al reiniciar.
- **Firebase real** → configuración de arriba. También: `FIREBASE_DATABASE_URL` y `GOOGLE_APPLICATION_CREDENTIALS`.
- **Emulador** → `firebase emulators:start --only database` y `FIREBASE_DATABASE_EMULATOR_HOST=localhost:9000 npm run dev`
  (no necesita credenciales).

Datos de demostración (`"sembrarDemo"`): por defecto solo en memoria y emulador. En una base **real** no se crean
a menos que lo actives, porque añaden `demo@fragmenta.dev` (admin) con contraseña pública.

Estructura de datos:

    /usuarios/{uid}            email, nombre, rol, sal, hash (scrypt)
    /emails/{sha256(correo)}   uid        índice único; el correo se reserva con escritura condicional (if-match: null_etag)
    /sesiones/{sha256(token)}  uid, exp   el token real solo está en la cookie
    /productos/{id}            nombre, tipo, precio, descripcion, creado

**Tiempo real.** El catálogo abre una conexión SSE (`/live/productos`). El servidor mantiene UNA suscripción a
Firebase compartida por todos los navegadores y, ante cualquier cambio, vuelve a leer la lista y empuja el HTML ya
renderizado (extensión SSE de htmx). Al conectar o reconectar recibe el estado actual. Probar: dos ventanas en `/catalogo`
y agregar un producto en `/panel`. Los cambios hechos directamente en la consola de Firebase también llegan.

Notas de producción: las sesiones expiradas se eliminan al leerlas (limpieza periódica pendiente: programa una tarea
que borre `/sesiones` con `exp` vencido); añade un tipo de producto en `TIPOS` (`datos.js`) y su pestaña en
`src/pages/catalogo.html`; el registro permite 10 altas/hora por IP.

## Rutas privadas (login por cookie)
El servidor entrega los fragmentos privados solo con sesión válida; lo demás es comodidad de interfaz.

- Rutas privadas: `"privadas"` en `config/fragmenta.config.json`; sus fragmentos van en `src/pages/private/`.
  Las de `"admin"` (el Panel) exigen rol administrador (403 si no lo es).
- Sin sesión → `401` + pantalla de login + `HX-Push-Url`. Tras entrar vuelve a la ruta pedida (`/login?volver=/cuenta`).
- Menú dinámico: `/auth/sesion` devuelve «Entrar» o «Biblioteca · Nombre · Salir»; se refresca solo si caduca la sesión.
- Usuarios y sesiones están en Firebase (`src/services/datos.js`): sobreviven a reinicios. Registro en `/registro`.
  En modo demo (memoria/emulador): `demo@fragmenta.dev` / `demo1234` (administrador).
- Defensas: cookie `__session` `HttpOnly` + `SameSite=Lax` (+ `Secure` en HTTPS), anti-CSRF (cabecera `HX-Request` + `Origin`),
  máx. 5 fallos de login por IP cada 5 min, scrypt con sal por usuario, tiempo de respuesta igual exista o no el correo, token nuevo por login, `volver` solo a rutas conocidas, `Cache-Control: no-store`.
- Historial de htmx: los fragmentos privados llevan `hx-history="false"` y «Salir» borra `htmx-history-cache`.
- Producción: `"secureCookies": true` (o HTTPS). En Firebase Hosting + Functions la cookie debe llamarse `__session`.
- Si añades PWA, que el service worker no cachee `/pages/*` privadas ni `/auth/*`.

## Regla de oro: hx-target
El `<body>` define `hx-target="#app"` y todo lo hereda. Un elemento que cargue contenido **en su sitio**
(`hx-trigger="load"`, `revealed`, pestañas, modales) debe llevar su propio `hx-target` (`this` o `#id`), y el elemento
que hace la petición no debe ser el contenedor de enlaces que se cargan dentro (heredarían su destino).

## Cómo funciona
- `index.html` (en la raíz) es el único documento completo (shell). Config global en `<body>`.
- El servidor devuelve el shell para cualquier ruta sin extensión; el shell pide el fragmento que corresponde a `location.pathname`.
- Fragmentos inexistentes devuelven `src/pages/404.html` con estado 404 (el `<meta name="htmx-config">` permite mostrarlo).

## Solución de problemas
**Se ve la página dentro de la página, una y otra vez (shells anidados).**
Una petición de fragmento (`/pages/*.html`, `/components/*.html`) recibió `index.html`. Pasa con servidores que
devuelven `index.html` para *cualquier* ruta que no encuentran (por ejemplo `serve -s`) o si falta un archivo.
El shell trae un freno que lo detiene y escribe en la consola qué URL falló y cuál fue la URL final.
Usa `npm run dev` (o `npm start`) y revisa que existan todos los archivos de `src/pages/` y `src/components/`.

Si usas `npx serve`: por defecto activa `cleanUrls` y redirige `/pages/guia.html` a `/pages/guia`.
Por eso `config/serve.json` incluye `{ "cleanUrls": false }`; úsalo así: `npx serve -s dist -c ../config/serve.json`
(la ruta de `-c` es relativa a la carpeta `dist`; primero `npm run build`). Las rutas privadas y el login **no** funcionan con `serve`
(no ejecuta código de servidor): usa `npm run dev`.

**Sigue fallando después de corregir el servidor.** Chrome guarda en caché las redirecciones 301 recibidas antes.
Soluciones: DevTools → Network → *Disable cache* y recargar; borrar «Imágenes y archivos en caché» de localhost;
ventana de incógnito; o cambiar de puerto (`npm run dev -- --port 4000`), porque la caché es por origen.

Si ya viste el bucle, borra el historial que guardó htmx: en la consola, `localStorage.clear()`, y recarga.

## Publicar
`config/firebase.json` publica solo el build, `dist/` (`"public": "../dist"`: las rutas son relativas a `config/`), y reescribe todo a
`/index.html`, así que las rutas profundas funcionan al recargar. Primero genera el build y, como el archivo no está en la raíz,
indica su ruta y tu proyecto:

    npm run build
    firebase deploy --only hosting --config config/firebase.json --project TU-PROYECTO

`dist/` no contiene `pages/private/` ni el código de `core/` y `services/` (el build no los copia).
Las rutas privadas, el login, Firebase y el tiempo real necesitan servidor (Node, Cloud Functions o Cloud Run);
Hosting solo no basta.
Limitación: en Firebase, un fragmento inexistente (`/pages/x.html`) devolvería el shell en lugar de 404.

## Notas
- htmx y su extensión SSE se instalan desde npm (versiones fijas 2.0.4 y 2.2.3) y se empaquetan: ya no hay scripts de CDN en `index.html`
  (solo las fuentes de Google Fonts, que puedes autoalojar si quieres cero dependencias externas).
- Pestañas: marcan la activa con `hx-on::after-request` (una línea inline). Alternativa: que el servidor devuelva el botón ya marcado.
- Formularios y búsqueda en vivo requieren un backend que responda con HTML.
