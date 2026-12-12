// Tiempo real: UNA suscripción a Firebase (/productos) compartida por todos los navegadores conectados.
// Cuando algo cambia, se vuelve a leer la lista y se empuja HTML ya renderizado por Server-Sent Events.
const datos = require('./datos');
const vistas = require('../core/vistas');

const MAX_CLIENTES = 200;
const clientes = new Set(); // { res, tipo }
let detener = null;
let temporizador = null;

function enviar(c, todos) {
  const lista = c.tipo ? todos.filter((p) => p.tipo === c.tipo) : todos;
  const html = vistas.rejilla(lista);
  c.res.write('event: productos\n' + html.split('\n').map((l) => 'data: ' + l).join('\n') + '\n\n');
}
async function emitir() {
  let todos;
  try { todos = await datos.listarProductos(); } catch (err) { console.error('! live: ' + err.message); return; }
  for (const c of clientes) enviar(c, todos);
}
function arrancar() {
  detener = datos.escucharProductos(() => { clearTimeout(temporizador); temporizador = setTimeout(emitir, 100); });
}
function parar() {
  clearTimeout(temporizador);
  if (detener) { detener(); detener = null; }
}

async function conectar(req, res, tipo) {
  if (clientes.size >= MAX_CLIENTES) { res.writeHead(503, { 'Retry-After': '10' }); return res.end(); }
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store, no-transform',
    Connection: 'keep-alive', 'X-Accel-Buffering': 'no',
  });
  res.write('retry: 3000\n\n');
  const c = { res, tipo };
  clientes.add(c);
  const latido = setInterval(() => res.write(': ping\n\n'), 25000);
  req.on('close', () => { clearInterval(latido); clientes.delete(c); if (!clientes.size) parar(); });
  if (!detener) arrancar();
  // Estado actual al conectar: así, tras una reconexión, nadie se queda con datos viejos.
  try { enviar(c, await datos.listarProductos()); } catch (err) { console.error('! live: ' + err.message); }
}

module.exports = { conectar };
