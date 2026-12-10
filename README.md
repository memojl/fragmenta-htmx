# fragmenta 0.0 (SPA)

SPA con **solo HTML + htmx**: sin JS propio, sin build.

## Desarrollo (Node 18+)

    npm run dev                      # puerto de fragmenta.config.json (3000 por defecto)
    npm run dev -- --port 4000       # eliges el puerto
    npm run dev -- -p 4000 --auto    # si está ocupado, prueba 4001, 4002…
    PORT=5000 npm run dev            # variable de entorno

Prioridad: `--port` > `PORT` > `fragmenta.config.json` > 3000.
Sin npm: `node server.js --port 4000`. Ayuda: `node server.js --help`.

## Rutas
`/catalogo` ⇄ `pages/catalogo.html`. Para añadir una:
1. Crea `pages/contacto.html` (empieza con `<title>` y un `<div data-ruta="contacto">`).
2. Añade en `index.html`:
   `<a href="/contacto" hx-get="/pages/contacto.html" hx-push-url="/contacto">Contacto</a>`
3. Para resaltar el menú, añade la regla `body:has([data-ruta="contacto"]) ...` en `css/kit.css`.

## Regla de oro: hx-target
El `<body>` define `hx-target="#app"` y todo lo hereda. Un elemento que cargue contenido **en su sitio**
(`hx-trigger="load"`, `revealed`, pestañas, modales) debe llevar su propio `hx-target` (`this` o `#id`).
Sin eso, reemplazaría toda la página. Lo mismo para el bloque de arranque con `hx-swap="outerHTML"`.

## Cómo funciona
- `index.html` es el único documento completo (shell). Config global en `<body>`.
- El servidor devuelve el shell para cualquier ruta sin extensión; el shell pide el fragmento que corresponde a `location.pathname`.
- Fragmentos inexistentes devuelven `pages/404.html` con estado 404 (el `<meta name="htmx-config">` permite mostrarlo).

## Solución de problemas
**Se ve la página dentro de la página, una y otra vez (shells anidados).**
Una petición de fragmento (`/pages/*.html`, `/components/*.html`) recibió `index.html`. Pasa con servidores que
devuelven `index.html` para *cualquier* ruta que no encuentran (por ejemplo `serve -s`) cuando falta un archivo,
o si la carpeta quedó con archivos mezclados de versiones distintas. El shell trae un freno que lo detiene y
escribe en la consola qué URL falló. Usa `npm run dev` (solo devuelve el shell para rutas sin extensión) y
revisa que existan todos los archivos de `pages/` y `components/`.

Si usas `npx serve -s`: por defecto activa `cleanUrls` y redirige `/pages/guia.html` a `/pages/guia`, que no existe y cae
al fallback (index.html). Por eso el proyecto incluye `serve.json` con `{ "cleanUrls": false }`. Recomendado: `npm run dev`.

**Sigue fallando después de corregir el servidor.** Chrome guarda en caché las redirecciones 301 que recibió antes
(por ejemplo de `serve` con `cleanUrls`). Soluciones: DevTools → Network → marcar *Disable cache* y recargar;
borrar «Imágenes y archivos en caché» de localhost; abrir en ventana de incógnito; o cambiar de puerto
(`npm run dev -- --port 4000`), porque la caché es por origen y el puerto nuevo parte de cero.

Si ya llegaste a ver el bucle, borra el historial que guardó htmx: DevTools → Application → Local Storage →
`localStorage.clear()` en la consola, y recarga.

## Publicar
`firebase.json` incluye el rewrite a `/index.html`. Con `firebase deploy` las rutas profundas funcionan al recargar.
Limitación: en Firebase, un fragmento inexistente (`/pages/x.html`) devolvería el shell en lugar de 404.

## Notas
- Pestañas: marcan la activa con `hx-on::after-request` (una línea inline). Alternativa: que el servidor devuelva el botón ya marcado.
- Formularios y búsqueda en vivo requieren un backend que responda con HTML.
