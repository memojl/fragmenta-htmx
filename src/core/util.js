// Utilidades compartidas del servidor.
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escapar = (s) => String(s).replace(/[&<>"']/g, (c) => ESC[c]);

// {{variable}} se inserta ESCAPADA (seguro para nombres, URLs, etc.).
// {{{variable}}} se inserta SIN escapar: solo para HTML que construyó el propio servidor.
const render = (plantilla, vars = {}) =>
  plantilla
    .replace(/\{\{\{(\w+)\}\}\}/g, (_, k) => String(vars[k] ?? ''))
    .replace(/\{\{(\w+)\}\}/g, (_, k) => escapar(vars[k] ?? ''));

// Respuesta HTML dinámica: nunca se cachea y varía según la cookie.
function responder(res, estado, cuerpo = '', extra = {}) {
  res.writeHead(estado, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    Vary: 'Cookie',
    ...extra,
  });
  res.end(cuerpo);
}

module.exports = { escapar, render, responder };
