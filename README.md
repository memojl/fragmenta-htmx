# Fragmenta

SPA con **solo HTML + htmx**: sin JavaScript propio, sin bundler, sin build.
Cada pantalla es un fragmento HTML; htmx lo carga, actualiza la URL y mantiene Atrás/Adelante.

## Estructura

    fragmenta/
    ├─ package.json              (en la raíz: npm lo exige)
    ├─ README.md
    ├─ config/                   toda la configuración
    │  ├─ fragmenta.config.json  puerto, rutas privadas, sesión, Firebase
    │  ├─ firebase.json          hosting · reglas · emulador
    │  ├─ database.rules.json    reglas cerradas (el servidor usa credenciales de administrador)
    │  ├─ serve.json             solo si usas «npx serve»
    │  └─ firebase-key.json      tu clave de cuenta de servicio (la pones tú; git la ignora)
    ├─ scripts/
    │  ├─ server.js              servidor de desarrollo (Node 18+, sin dependencias)
    │  └─ crear-admin.js         crea el primer administrador
    └─ app/                      todo lo de la aplicación (es la raíz que se sirve)
       ├─ index.html             shell: único documento completo
       ├─ assets/
       │  ├─ css/styles.css
       │  ├─ js/
       │  └─ img/
       ├─ pages/                 pantallas públicas (fragmentos)
       ├─ components/            piezas reutilizables (fragmentos)
       ├─ private/pages/         cuenta · biblioteca · panel (nunca se sirven como estáticas)
       └─ server/                db.js · datos.js · auth.js · api.js · live.js · vistas.js · util.js

Lo que queda fuera de `app/` (`config/`, `scripts/`, `package.json`) no es accesible desde el navegador.

## Desarrollo

    npm run dev                      # puerto de config/fragmenta.config.json (3000 por defecto)
    npm run dev -- --port 4000       # eliges el puerto
    npm run dev -- -p 4000 --auto    # si está ocupado, prueba 4001, 4002…
    PORT=5000 npm run dev            # variable de entorno

Prioridad: `--port` > `PORT` > `config/fragmenta.config.json` > 3000.
Sin npm: `node scripts/server.js --port 4000`. Ayuda: `node scripts/server.js --help`.

## Rutas
`/catalogo` ⇄ `app/pages/catalogo.html`. Para añadir una:
1. Crea `app/pages/contacto.html` (empieza con `<title>` y un `<div data-ruta="contacto">`).
2. Añade en `app/index.html`:
   `<a href="/contacto" hx-get="/pages/contacto.html" hx-push-url="/contacto">Contacto</a>`
3. Para resaltar el menú, añade la regla `body:has([data-ruta="contacto"]) ...` en `app/assets/css/styles.css`.

## Firebase Realtime Database
Fragmenta habla con Firebase **solo desde el servidor** (API REST + cuenta de servicio; el token OAuth2 se firma con
`crypto` de Node, sin SDK). El navegador nunca ve claves ni accede a la base de datos, así que las reglas van cerradas.

1. Firebase Console → Realtime Database → crear la base de datos (modo bloqueado).
2. Configuración del proyecto → Cuentas de servicio → *Generar nueva clave privada*. Guárdala como `config/firebase-key.json`
    (ya está en `.gitignore`; **nunca la subas a git**).
3. En `config/fragmenta.config.json`:

       "firebase": { "databaseURL": "https://TU-BASE-default-rtdb.firebaseio.com", "credenciales": "config/firebase-key.json" }

4. Pega `config/database.rules.json` en la pestaña *Reglas* (todo cerrado).
5. Crea el primer administrador: `npm run crear-admin -- tu@correo.com "Tu nombre"` (pide la contraseña oculta;
   también acepta `ADMIN_PASSWORD`). Si el correo ya existe, lo promueve a administrador.
6. `npm run dev`. El arranque indica el modo: `Datos: Firebase Realtime Database (tu-proyecto)`. Si algo falla
   (URL, clave, permisos) el servidor se detiene con un mensaje claro y sin mostrar el token.

Modos (misma interfaz en `app/server/db.js`):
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
`app/pages/catalogo.html`; el registro permite 10 altas/hora por IP.

## Rutas privadas (login por cookie)
El servidor entrega los fragmentos privados solo con sesión válida; lo demás es comodidad de interfaz.

- Rutas privadas: `"privadas"` en `config/fragmenta.config.json`; sus fragmentos van en `app/private/pages/`.
  Las de `"admin"` (el Panel) exigen rol administrador (403 si no lo es).
- Sin sesión → `401` + pantalla de login + `HX-Push-Url`. Tras entrar vuelve a la ruta pedida (`/login?volver=/cuenta`).
- Menú dinámico: `/auth/sesion` devuelve «Entrar» o «Biblioteca · Nombre · Salir»; se refresca solo si caduca la sesión.
- Usuarios y sesiones están en Firebase (`app/server/datos.js`): sobreviven a reinicios. Registro en `/registro`.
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
- `app/index.html` es el único documento completo (shell). Config global en `<body>`.
- El servidor devuelve el shell para cualquier ruta sin extensión; el shell pide el fragmento que corresponde a `location.pathname`.
- Fragmentos inexistentes devuelven `app/pages/404.html` con estado 404 (el `<meta name="htmx-config">` permite mostrarlo).

## Solución de problemas
**Se ve la página dentro de la página, una y otra vez (shells anidados).**
Una petición de fragmento (`/pages/*.html`, `/components/*.html`) recibió `index.html`. Pasa con servidores que
devuelven `index.html` para *cualquier* ruta que no encuentran (por ejemplo `serve -s`) o si falta un archivo.
El shell trae un freno que lo detiene y escribe en la consola qué URL falló y cuál fue la URL final.
Usa `npm run dev` y revisa que existan todos los archivos de `app/pages/` y `app/components/`.

Si usas `npx serve`: por defecto activa `cleanUrls` y redirige `/pages/guia.html` a `/pages/guia`.
Por eso `config/serve.json` incluye `{ "cleanUrls": false }`; úsalo así: `npx serve -s app -c ../config/serve.json`
(la ruta de `-c` es relativa a la carpeta `app`). Las rutas privadas y el login **no** funcionan con `serve`
(no ejecuta código de servidor): usa `npm run dev`.

**Sigue fallando después de corregir el servidor.** Chrome guarda en caché las redirecciones 301 recibidas antes.
Soluciones: DevTools → Network → *Disable cache* y recargar; borrar «Imágenes y archivos en caché» de localhost;
ventana de incógnito; o cambiar de puerto (`npm run dev -- --port 4000`), porque la caché es por origen.

Si ya viste el bucle, borra el historial que guardó htmx: en la consola, `localStorage.clear()`, y recarga.

## Publicar
`config/firebase.json` publica solo `app/` (`"public": "../app"`: las rutas son relativas a `config/`) y reescribe todo a
`/index.html`, así que las rutas profundas funcionan al recargar. Como el archivo no está en la raíz, indica su ruta
y tu proyecto:

    firebase deploy --only hosting --config config/firebase.json --project TU-PROYECTO

`server/` y `private/` están en `ignore`: `firebase deploy` **no los sube** (comprobado con la lógica del CLI).
Ojo: el emulador local de Hosting no aplica `ignore` y sí los sirve; no es un problema de producción.
Las rutas privadas, el login, Firebase y el tiempo real necesitan servidor (Node, Cloud Functions o Cloud Run);
Hosting solo no basta.
Limitación: en Firebase, un fragmento inexistente (`/pages/x.html`) devolvería el shell en lugar de 404.

## Notas
- Pestañas: marcan la activa con `hx-on::after-request` (una línea inline). Alternativa: que el servidor devuelva el botón ya marcado.
- Formularios y búsqueda en vivo requieren un backend que responda con HTML.
