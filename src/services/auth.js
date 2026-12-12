// Sesiones por cookie + rutas de autenticación. Los usuarios y las sesiones viven en Realtime Database
// (ver datos.js), así que sobreviven a reinicios y funcionan con varias instancias del servidor.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { render, responder, escapar } = require('../core/util');
const datos = require('./datos');

const COOKIE = '__session'; // nombre obligatorio si usas Firebase Hosting + Functions
const CACHE_MS = 10 * 1000; // caché corta de sesiones para no leer la base de datos en cada petición
const cache = new Map();    // token -> { user, hasta }
const cfg = { raiz: process.cwd(), privadas: new Set(), ttl: 2 * 3600 * 1000, secure: false, demo: false };

function crearLimitador(max, ventanaMs) {
  const m = new Map();
  return {
    bloqueado(ip) { const r = m.get(ip); return Boolean(r && r.reset > Date.now() && r.n >= max); },
    anotar(ip) {
      const ahora = Date.now(); let r = m.get(ip);
      if (!r || r.reset <= ahora) { r = { n: 0, reset: ahora + ventanaMs }; m.set(ip, r); }
      r.n++;
    },
    limpiar(ip) { m.delete(ip); },
    purgar() { const a = Date.now(); for (const [ip, r] of m) if (r.reset < a) m.delete(ip); },
  };
}
const limLogin = crearLimitador(5, 5 * 60 * 1000);          // 5 fallos / 5 min por IP
const limRegistro = crearLimitador(10, 60 * 60 * 1000);     // 10 registros / hora por IP

function configurar({ raiz, privadas, horas, secureCookies, demo }) {
  cfg.raiz = raiz; cfg.privadas = new Set(privadas); cfg.ttl = (horas || 2) * 3600 * 1000;
  cfg.secure = Boolean(secureCookies); cfg.demo = Boolean(demo);
  setInterval(() => {
    const ahora = Date.now();
    for (const [t, c] of cache) if (c.hasta < ahora) cache.delete(t);
    limLogin.purgar(); limRegistro.purgar();
  }, 60 * 1000).unref();
}

// ---------- cookies y sesión ----------
function leerCookies(req) {
  const out = {};
  for (const par of (req.headers.cookie || '').split(';')) {
    const i = par.indexOf('=');
    if (i < 0) continue;
    try { out[par.slice(0, i).trim()] = decodeURIComponent(par.slice(i + 1).trim()); } catch { /* ignora */ }
  }
  return out;
}
async function leerSesion(req) {
  const token = leerCookies(req)[COOKIE];
  if (!token || token.length > 100) return null;
  const c = cache.get(token);
  if (c && c.hasta > Date.now()) return c.user;
  const user = await datos.leerSesion(token);
  if (user) cache.set(token, { user, hasta: Date.now() + CACHE_MS }); else cache.delete(token);
  return user;
}
function cookie(req, token, segundos) {
  const https = cfg.secure || req.socket.encrypted || req.headers['x-forwarded-proto'] === 'https';
  return `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${segundos}${https ? '; Secure' : ''}`;
}
async function abrirSesion(req, user) {
  const token = crypto.randomBytes(32).toString('base64url'); // token nuevo en cada login (evita fijación de sesión)
  await datos.guardarSesion(token, user, Date.now() + cfg.ttl);
  return cookie(req, token, cfg.ttl / 1000);
}

// ---------- defensas ----------
// CSRF: exige la cabecera HX-Request (un <form> de otro sitio no puede enviarla sin permiso CORS) y,
// si el navegador manda Origin, que sea el mismo host. Además la cookie es SameSite=Lax.
function peticionValida(req) {
  if (req.headers['hx-request'] !== 'true') return false;
  const origen = req.headers.origin;
  if (origen) {
    try { if (new URL(origen).host !== req.headers.host) return false; } catch { return false; }
  }
  return true;
}
const ipDe = (req) => req.socket.remoteAddress || 'desconocida';
// Open redirect: "volver" solo puede ser una ruta conocida de la app.
function volverSeguro(v) {
  const validas = new Set(['/', '/catalogo', '/guia', ...[...cfg.privadas].map((n) => '/' + n)]);
  return validas.has(v) ? v : '/cuenta';
}
function leerCuerpo(req, max = 4096) {
  return new Promise((ok, fallo) => {
    let n = 0; const partes = [];
    req.on('data', (c) => { n += c.length; if (n > max) { fallo(new Error('grande')); req.destroy(); } else partes.push(c); });
    req.on('end', () => ok(Buffer.concat(partes).toString('utf8')));
    req.on('error', fallo);
  });
}

// ---------- plantilla de login ----------
const AYUDA_DEMO = '<p class="lead">Cuenta de demostración: <code>demo@fragmenta.dev</code> · <code>demo1234</code></p>';
const renderLogin = (volver) =>
  render(fs.readFileSync(path.join(cfg.raiz, 'pages', 'login.html'), 'utf8'), { volver, ayuda: cfg.demo ? AYUDA_DEMO : '' });

// 401 + pantalla de login dentro de #app, y la barra de direcciones pasa a /login?volver=...
function loginRequerido(res, volver) {
  responder(res, 401, renderLogin(volver), {
    'HX-Push-Url': '/login?volver=' + encodeURIComponent(volver),
    'HX-Trigger': 'sesion-cambio', // refresca el menú (puede que la sesión haya caducado)
  });
}
async function paginaLogin(req, res, url) {
  const user = await leerSesion(req);
  if (user) {
    return responder(res, 200,
      `<title>Entrar · Fragmenta</title><div data-ruta="login" hx-history="false"><section><h1>Ya iniciaste sesión</h1>` +
      `<p class="lead">Hola, ${escapar(user.nombre)}.</p>` +
      `<a class="btn" href="/cuenta" hx-get="/pages/cuenta.html" hx-push-url="/cuenta">Ir a mi cuenta</a></section></div>`);
  }
  responder(res, 200, renderLogin(volverSeguro(url.searchParams.get('volver'))));
}

// Para endpoints de administración: devuelve el usuario admin o responde 401/403 y devuelve null.
async function requerirAdmin(req, res) {
  const user = await leerSesion(req);
  if (!user) {
    responder(res, 401, '<p class="error">Tu sesión caducó. Vuelve a entrar.</p>', { 'HX-Trigger': 'sesion-cambio' });
    return null;
  }
  if (user.rol !== 'admin') { responder(res, 403, '<p class="error">No tienes permiso para esto.</p>'); return null; }
  return user;
}

// ---------- endpoints ----------
async function login(req, res) {
  if (req.method !== 'POST') return responder(res, 405, '', { Allow: 'POST' });
  if (!peticionValida(req)) return responder(res, 403, '<p class="error">Petición no válida.</p>');
  const ip = ipDe(req);
  if (limLogin.bloqueado(ip)) return responder(res, 429, '<p class="error">Demasiados intentos. Espera unos minutos.</p>');
  let f;
  try { f = new URLSearchParams(await leerCuerpo(req)); }
  catch { return responder(res, 413, '<p class="error">Datos demasiado grandes.</p>'); }

  const user = await datos.verificar(f.get('email') || '', f.get('password') || '');
  if (!user) {
    limLogin.anotar(ip);
    return responder(res, 401, '<p class="error">Correo o contraseña incorrectos.</p>'); // mensaje genérico
  }
  limLogin.limpiar(ip);
  responder(res, 200, '', { 'Set-Cookie': await abrirSesion(req, user), 'HX-Redirect': volverSeguro(f.get('volver')) });
}

async function registro(req, res) {
  if (req.method !== 'POST') return responder(res, 405, '', { Allow: 'POST' });
  if (!peticionValida(req)) return responder(res, 403, '<p class="error">Petición no válida.</p>');
  const ip = ipDe(req);
  if (limRegistro.bloqueado(ip)) return responder(res, 429, '<p class="error">Demasiados registros desde tu conexión. Inténtalo más tarde.</p>');
  limRegistro.anotar(ip);
  let f;
  try { f = new URLSearchParams(await leerCuerpo(req)); }
  catch { return responder(res, 413, '<p class="error">Datos demasiado grandes.</p>'); }

  const nombre = (f.get('nombre') || '').trim();
  const email = datos.normalizarEmail(f.get('email') || '');
  const password = f.get('password') || '';
  const error =
    !nombre || nombre.length > 60 ? 'Escribe tu nombre (máximo 60 caracteres).' :
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? 'Escribe un correo válido.' :
    password.length < 8 || password.length > 200 ? 'La contraseña debe tener entre 8 y 200 caracteres.' : '';
  if (error) return responder(res, 422, `<p class="error">${escapar(error)}</p>`);

  const user = await datos.crearUsuario({ nombre, email, password });
  if (!user) return responder(res, 409, '<p class="error">Ese correo ya está registrado.</p>');
  responder(res, 200, '', { 'Set-Cookie': await abrirSesion(req, user), 'HX-Redirect': '/cuenta' });
}

async function logout(req, res) {
  if (req.method !== 'POST') return responder(res, 405, '', { Allow: 'POST' });
  if (!peticionValida(req)) return responder(res, 403, '');
  const token = leerCookies(req)[COOKIE];
  if (token) { cache.delete(token); await datos.borrarSesion(token); } // se invalida en el servidor, no solo en el navegador
  responder(res, 200, '', { 'Set-Cookie': cookie(req, '', 0), 'HX-Redirect': '/' });
}

// Fragmento del menú según la sesión (se carga en <span id="sesion">)
async function estado(req, res) {
  const user = await leerSesion(req);
  if (!user) {
    return responder(res, 200, '<a href="/login" hx-get="/pages/login.html" hx-push-url="/login">Entrar</a>');
  }
  const panel = user.rol === 'admin' ? '<a href="/panel" hx-get="/pages/panel.html" hx-push-url="/panel">Panel</a>' : '';
  responder(res, 200,
    `<a href="/biblioteca" hx-get="/pages/biblioteca.html" hx-push-url="/biblioteca">Biblioteca</a>${panel}` +
    `<a href="/cuenta" hx-get="/pages/cuenta.html" hx-push-url="/cuenta">${escapar(user.nombre)}</a>` +
    `<button class="salir" hx-post="/auth/logout" hx-target="this" hx-swap="none" ` +
    `hx-on::after-request="localStorage.removeItem('htmx-history-cache')">Salir</button>`);
}

module.exports = {
  configurar, leerSesion, loginRequerido, paginaLogin, requerirAdmin, peticionValida, leerCuerpo,
  login, registro, logout, estado,
};
