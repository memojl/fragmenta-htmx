// Capa de datos con la forma de Firebase Realtime Database.
// Un solo contrato (get/set/update/push/remove/crearSiNoExiste/escuchar) y tres modos:
//   · firebase  → API REST de Realtime Database con una cuenta de servicio (token OAuth2 firmado aquí, sin SDK)
//   · emulador  → el mismo REST contra el Emulator Suite (FIREBASE_DATABASE_EMULATOR_HOST)
//   · memoria   → para desarrollar sin Firebase (los datos se pierden al reiniciar)
// El navegador NUNCA habla con Firebase: no hay claves en el cliente y las reglas pueden ir cerradas.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');

class ErrorDatos extends Error {}

// Rutas: solo segmentos [-A-Za-z0-9_] (evita inyectar "../", ".json" o "?" desde datos del usuario).
const segmentos = (p) => String(p).split('/').filter(Boolean);
function validarRuta(p) {
  const seg = segmentos(p);
  for (const s of seg) if (!/^[-A-Za-z0-9_]{1,128}$/.test(s)) throw new ErrorDatos('Ruta no válida: ' + p);
  return seg;
}
const clavePush = () => '-' + Date.now().toString(36).padStart(9, '0') + crypto.randomBytes(6).toString('base64url');
const relacionadas = (a, b) => { const n = Math.min(a.length, b.length); return a.slice(0, n).every((s, i) => s === b[i]); };

// ---------------------------------------------------------------- memoria
function crearMemoria() {
  let datos = {};
  const bus = new EventEmitter(); bus.setMaxListeners(0);
  const clonar = (v) => (v === undefined || v === null ? null : JSON.parse(JSON.stringify(v)));
  const leer = (seg) => {
    let n = datos;
    for (const s of seg) { if (n === null || typeof n !== 'object' || !(s in n)) return null; n = n[s]; }
    return n;
  };
  function escribir(seg, valor) {
    if (!seg.length) { datos = valor && typeof valor === 'object' ? clonar(valor) : {}; return; }
    let n = datos;
    for (const s of seg.slice(0, -1)) { if (n[s] === null || typeof n[s] !== 'object') n[s] = {}; n = n[s]; }
    const k = seg[seg.length - 1];
    if (valor === null || valor === undefined) delete n[k]; else n[k] = clonar(valor);
    podar(seg.slice(0, -1));
  }
  // Como Firebase, no se conservan objetos vacíos: se eliminan los ancestros que quedaron sin hijos.
  function podar(seg) {
    for (let i = seg.length; i > 0; i--) {
      const nodo = leer(seg.slice(0, i));
      if (nodo && typeof nodo === 'object' && !Object.keys(nodo).length) {
        const padre = i > 1 ? leer(seg.slice(0, i - 1)) : datos;
        delete padre[seg[i - 1]];
      } else break;
    }
  }
  const avisar = (seg) => bus.emit('cambio', seg);
  return {
    tipo: 'memoria',
    descripcion: 'memoria local (sin Firebase; los datos se pierden al reiniciar)',
    async get(p) { return clonar(leer(validarRuta(p))); },
    async set(p, v) { const s = validarRuta(p); escribir(s, v); avisar(s); },
    async update(p, obj) {
      const base = validarRuta(p);
      for (const [k, v] of Object.entries(obj)) escribir([...base, ...validarRuta(k)], v);
      avisar(base);
    },
    async push(p, v) { const s = validarRuta(p); const k = clavePush(); escribir([...s, k], v); avisar(s); return k; },
    async remove(p) { const s = validarRuta(p); escribir(s, null); avisar(s); },
    async crearSiNoExiste(p, v) {
      const s = validarRuta(p);
      if (leer(s) !== null) return false;
      escribir(s, v); avisar(s); return true;
    },
    escuchar(p, cb) {
      const s = validarRuta(p);
      const f = (cambio) => { if (relacionadas(s, cambio)) cb(); };
      bus.on('cambio', f);
      return () => bus.off('cambio', f);
    },
  };
}

// ---------------------------------------------------------------- firebase (REST)
async function pedirToken(cred) {
  const b64 = (o) => Buffer.from(typeof o === 'string' ? o : JSON.stringify(o)).toString('base64url');
  const destino = cred.token_uri || 'https://oauth2.googleapis.com/token';
  const ahora = Math.floor(Date.now() / 1000);
  const cabecera = b64({ alg: 'RS256', typ: 'JWT' });
  const reclamos = b64({
    iss: cred.client_email,
    scope: 'https://www.googleapis.com/auth/firebase.database https://www.googleapis.com/auth/userinfo.email',
    aud: destino, iat: ahora, exp: ahora + 3600,
  });
  let firma;
  try { firma = crypto.createSign('RSA-SHA256').update(`${cabecera}.${reclamos}`).sign(cred.private_key).toString('base64url'); }
  catch { throw new ErrorDatos('La clave privada de la cuenta de servicio no es válida (private_key).'); }
  let r;
  try {
    r = await fetch(destino, {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${cabecera}.${reclamos}.${firma}` }),
      signal: AbortSignal.timeout(10000),
    });
  } catch (e) { throw new ErrorDatos('No se pudo contactar con Google para obtener el token: ' + (e.cause?.code || e.message)); }
  if (!r.ok) throw new ErrorDatos(`Google rechazó la cuenta de servicio (${r.status}). ¿Es la clave correcta y sigue activa?`);
  const j = await r.json();
  return { token: j.access_token, expira: j.expires_in || 3600 };
}

function crearFirebase({ base, namespace, credenciales, descripcion }) {
  const emulador = !credenciales;
  let token = null, expira = 0, pendiente = null;
  async function obtenerToken() {
    if (emulador) return 'owner';
    if (token && Date.now() < expira - 60000) return token;
    if (!pendiente) {
      pendiente = pedirToken(credenciales)
        .then((t) => { token = t.token; expira = Date.now() + t.expira * 1000; return token; })
        .finally(() => { pendiente = null; });
    }
    return pendiente;
  }
  // El token va en la URL (no en una cabecera) porque Firebase puede redirigir el stream a otro host
  // y fetch descarta Authorization en redirecciones entre orígenes. Nunca se incluye en mensajes de error.
  async function url(p, query = {}) {
    const seg = validarRuta(p);
    const q = new URLSearchParams(query);
    if (namespace) q.set('ns', namespace);
    q.set('access_token', await obtenerToken());
    return `${base}/${seg.join('/')}.json?${q}`;
  }
  async function pedir(metodo, p, cuerpo, headers = {}) {
    const u = await url(p);
    let r;
    try {
      r = await fetch(u, {
        method: metodo, headers: { 'Content-Type': 'application/json', ...headers },
        body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo), signal: AbortSignal.timeout(10000),
      });
    } catch (e) { throw new ErrorDatos('No se pudo conectar con Firebase: ' + (e.cause?.code || e.message)); }
    if (!r.ok && r.status !== 412) {
      const detalle = (await r.text().catch(() => '')).replace(/access_token=[^&\s"]+/g, 'access_token=…').slice(0, 160);
      throw new ErrorDatos(`Firebase respondió ${r.status}${detalle ? ': ' + detalle : ''}`);
    }
    return r;
  }
  return {
    tipo: emulador ? 'emulador' : 'firebase',
    descripcion,
    async get(p) { return (await pedir('GET', p)).json(); },
    async set(p, v) { await pedir('PUT', p, v); },
    async update(p, obj) { await pedir('PATCH', p, obj); },
    async push(p, v) { return (await (await pedir('POST', p, v)).json()).name; },
    async remove(p) { await pedir('DELETE', p); },
    // Escritura condicional atómica (ETag "null_etag" = "solo si no existe"). Evita carreras al registrar correos.
    async crearSiNoExiste(p, v) { return (await pedir('PUT', p, v, { 'if-match': 'null_etag' })).status !== 412; },
    // Stream de eventos del servidor (REST streaming). Reconecta solo, con espera creciente.
    escuchar(p, cb) {
      let activo = true, ctrl = null, esperar = 1000, vistaInicial = false;
      (async function bucle() {
        while (activo) {
          let inicial = true;
          try {
            ctrl = new AbortController();
            const r = await fetch(await url(p), { headers: { Accept: 'text/event-stream' }, signal: ctrl.signal });
            if (!r.ok) throw new ErrorDatos('el stream respondió ' + r.status);
            esperar = 1000;
            const dec = new TextDecoder(); let buf = '', evento = '';
            for await (const trozo of r.body) {
              buf += dec.decode(trozo, { stream: true });
              let i;
              while ((i = buf.indexOf('\n')) >= 0) {
                const linea = buf.slice(0, i).replace(/\r$/, ''); buf = buf.slice(i + 1);
                if (linea.startsWith('event:')) evento = linea.slice(6).trim();
                else if (linea === '') {
                  if (evento === 'put' || evento === 'patch') {
                    if (inicial) { inicial = false; if (vistaInicial) cb(); vistaInicial = true; } // el 1.er put es el estado actual
                    else cb();
                  } else if (evento === 'cancel' || evento === 'auth_revoked') ctrl.abort(); // reconecta con token nuevo
                  evento = '';
                }
              }
            }
          } catch (e) {
            if (!activo) return;
            if (e.name !== 'AbortError') console.error('! Firebase (stream): ' + (e.cause?.code || e.message));
          }
          if (!activo) return;
          await new Promise((ok) => setTimeout(ok, esperar));
          esperar = Math.min(esperar * 2, 30000);
        }
      })();
      return () => { activo = false; if (ctrl) ctrl.abort(); };
    },
  };
}

// ---------------------------------------------------------------- selección de modo
function crearDb(cfg = {}, raiz = process.cwd(), env = process.env) {
  const fb = cfg.firebase || {};
  const emu = env.FIREBASE_DATABASE_EMULATOR_HOST;
  const urlBase = (env.FIREBASE_DATABASE_URL || fb.databaseURL || '').trim();
  const rutaCred = env.GOOGLE_APPLICATION_CREDENTIALS || fb.credenciales;

  const subdominio = (u) => new URL(u).hostname.split('.')[0];
  if (emu) {
    const ns = urlBase ? subdominio(urlBase) : `${fb.projectId || env.GCLOUD_PROJECT || 'demo-fragmenta'}-default-rtdb`;
    return crearFirebase({ base: `http://${emu}`, namespace: ns, credenciales: null, descripcion: `emulador de Firebase en ${emu} (${ns})` });
  }
  if (!urlBase) return crearMemoria();

  let u;
  try { u = new URL(urlBase); } catch { throw new ErrorDatos(`databaseURL no es una URL válida: "${urlBase}"`); }
  const local = ['localhost', '127.0.0.1'].includes(u.hostname);
  const oficial = u.protocol === 'https:' && /\.(firebaseio\.com|firebasedatabase\.app)$/.test(u.hostname);
  if (!oficial && !local) throw new ErrorDatos('databaseURL debe ser https://<base>.firebaseio.com o https://<base>.<región>.firebasedatabase.app');
  if (!rutaCred) throw new ErrorDatos('Falta la clave de la cuenta de servicio. Pon su ruta en "firebase.credenciales" de config/fragmenta.config.json o en GOOGLE_APPLICATION_CREDENTIALS.');
  let cred;
  try { cred = JSON.parse(fs.readFileSync(path.resolve(raiz, rutaCred), 'utf8')); }
  catch { throw new ErrorDatos(`No se pudo leer la clave de la cuenta de servicio: ${rutaCred}`); }
  if (!cred.client_email || !cred.private_key) throw new ErrorDatos('El archivo de credenciales no parece una clave de cuenta de servicio (faltan client_email / private_key).');
  return crearFirebase({
    base: urlBase.replace(/\/+$/, ''), namespace: null, credenciales: cred,
    descripcion: `Firebase Realtime Database (${cred.project_id || subdominio(urlBase)})`,
  });
}

module.exports = { crearDb, ErrorDatos, validarRuta };
