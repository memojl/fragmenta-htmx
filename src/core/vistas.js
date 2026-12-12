// Fragmentos HTML que genera el servidor a partir de los datos. TODO valor dinámico se escapa.
const { escapar: e } = require('./util');

const precioTxt = (n) => '$' + (Number.isInteger(Number(n)) ? Number(n) : Number(n).toFixed(2));

function tarjeta(p) {
  return `<article class="card"><span class="tipo">${e(p.tipo)}</span><h3>${e(p.nombre)}</h3>` +
    `<p>${e(p.descripcion || '')}</p><span class="precio">${precioTxt(p.precio)}</span>` +
    `<button class="btn ghost" hx-get="/components/modal-producto.html?id=${encodeURIComponent(p.id)}" ` +
    `hx-target="#modal" hx-swap="innerHTML" hx-disinherit="*">Ver detalle</button></article>`;
}
const rejilla = (lista) =>
  lista.length ? `<div class="grid">${lista.map(tarjeta).join('')}</div>` : '<p class="vacio">Aún no hay productos.</p>';

// Contenedor con conexión SSE: el servidor empuja la lista nueva cada vez que cambia la base de datos.
const catalogoEnVivo = (lista, tipo) =>
  `<p class="en-vivo">● Actualización en vivo</p>` +
  `<div hx-ext="sse" sse-connect="/live/productos${tipo ? '?tipo=' + encodeURIComponent(tipo) : ''}" ` +
  `sse-swap="productos" hx-target="this" hx-swap="innerHTML">${rejilla(lista)}</div>`;

// Modal: se cierra con Escape, clic fuera o el botón (reemplazando #modal por un fragmento vacío).
const modal = (interior) =>
  `<div class="modal" role="dialog" aria-modal="true" aria-labelledby="m-t" hx-get="/components/vacio.html" hx-target="#modal" ` +
  `hx-swap="innerHTML" hx-trigger="keyup[key=='Escape'] from:body, click target:.modal"><div hx-disinherit="*">${interior}` +
  `<button class="btn" hx-get="/components/vacio.html" hx-target="#modal" hx-swap="innerHTML">Cerrar</button></div></div>`;

const modalProducto = (p) => modal(
  `<span class="tipo">${e(p.tipo)}</span><h2 id="m-t">${e(p.nombre)}</h2><p>${e(p.descripcion || '')}</p>` +
  `<p class="precio">${precioTxt(p.precio)}</p>`);
const modalAviso = (titulo, texto) => modal(`<h2 id="m-t">${e(titulo)}</h2><p>${e(texto)}</p>`);

const listaAdmin = (lista) => !lista.length ? '<p class="vacio">Sin productos todavía.</p>' :
  `<ul class="admin-lista">${lista.map((p) =>
    `<li><span><strong>${e(p.nombre)}</strong> · ${e(p.tipo)} · ${precioTxt(p.precio)}</span>` +
    `<button class="btn ghost" hx-delete="/api/productos/${encodeURIComponent(p.id)}" hx-target="#admin-lista" ` +
    `hx-swap="innerHTML" hx-confirm="¿Eliminar este producto?" hx-disinherit="*">Eliminar</button></li>`).join('')}</ul>`;

const opcionesTipo = (tipos) => tipos.map((t) => `<option>${e(t)}</option>`).join('');

module.exports = { rejilla, catalogoEnVivo, modalProducto, modalAviso, listaAdmin, opcionesTipo };
