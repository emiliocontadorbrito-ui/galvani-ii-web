// Guarda de la web: los archivos están cifrados en el servidor y aquí se abren según los pide la página. Sin la contraseña no hay llave.
const BASE = new URL('./', self.location).href, RAIZ = new URL(BASE).pathname, TROZO = 262144, SELLO = 16, CABEZA = 8;
const LIBRES = new Set(['sw.js', 'llave.json', 'icono.svg', 'icono.png', 'fuentes/galvani-serif.woff2', 'fuentes/OFL.txt']);
const TIPOS = { html: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8', js: 'text/javascript; charset=utf-8', json: 'application/json', webp: 'image/webp', jpg: 'image/jpeg', png: 'image/png', svg: 'image/svg+xml', woff2: 'font/woff2', mp4: 'video/mp4', txt: 'text/plain; charset=utf-8' };
const T = new TextEncoder(), nombres = new Map();
let llave = null;

const almacen = () => new Promise((si, no) => { const p = indexedDB.open('galvani-ii-puerta', 1); p.onupgradeneeded = () => p.result.createObjectStore('llaves'); p.onsuccess = () => si(p.result); p.onerror = () => no(p.error); });
const pide = async (modo, f) => { const b = await almacen(); try { return await new Promise((si, no) => { const t = b.transaction('llaves', modo), r = f(t.objectStore('llaves')); t.oncomplete = () => si(r.result); t.onerror = t.onabort = () => no(t.error); }); } finally { b.close(); } };
async function busca() {
  if (!llave) { llave = await pide('readonly', (s) => s.get('llave')).catch(() => null) ?? null; nombres.clear(); }
  if (llave && llave.hasta < Date.now()) await olvida();
  return llave;
}
async function olvida() { llave = null; nombres.clear(); await pide('readwrite', (s) => s.delete('llave')).catch(() => {}); }
async function sigue(id) {                                                                        // si se cambia la contraseña, hay que volver a escribirla. Sin red se da por buena
  try { const r = await fetch(BASE + 'llave.json', { cache: 'no-cache', signal: AbortSignal.timeout ? AbortSignal.timeout(4000) : undefined }); return !r.ok || (await r.json()).id === id; } catch { return true; }
}

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => {
  const p = e.request, u = new URL(p.url);
  if (p.method !== 'GET' || !u.href.startsWith(BASE)) return;
  let n; try { n = decodeURIComponent(u.pathname.slice(RAIZ.length)) || 'index.html'; } catch { return; }
  if (!LIBRES.has(n)) e.respondWith(responde(p, u, n));
});

const ruta = async (n, k) => { let id = nombres.get(n); if (!id) { id = [...new Uint8Array(await crypto.subtle.sign('HMAC', k.nombres, T.encode(n)))].slice(0, 16).map((x) => x.toString(16).padStart(2, '0')).join(''); nombres.set(n, id); } return `${BASE}d/${id.slice(0, 2)}/${id.slice(2)}`; };
const TEXTO = /\.(js|css|json)$/;

async function responde(p, u, n) {
  const entra = p.mode === 'navigate'; let k = await busca();
  if (entra && k && !(await sigue(k.id))) { await olvida(); k = null; }
  if (!k) return entra ? fetch(p) : new Response(null, { status: 401 });
  const v = u.searchParams.get('v'), cache = p.cache === 'reload' || p.cache === 'no-store' ? p.cache : v ? 'force-cache' : 'no-cache';      // lo que lleva versión no cambia nunca
  const q = { cache, signal: entra ? undefined : p.signal }, con = v ? '?v=' + encodeURIComponent(v) : '';
  if (TEXTO.test(n)) try {                                                                         // los textos están también comprimidos: llegan en la cuarta parte de tiempo
    const r = await fetch(await ruta(n + '.z', k) + con, q);
    if (r.ok) return new Response(await infla(await junta(r, k, T.encode(n + '.z\0'))), { headers: { 'Content-Type': TIPOS[n.split('.').pop()], 'Cache-Control': v ? 'private, max-age=31536000, immutable' : 'no-cache', 'X-Content-Type-Options': 'nosniff' } });
  } catch (e) { if (q.signal?.aborted) throw e; }
  const r = await trae(await ruta(n, k) + con, q);
  if (!r.ok) return new Response(null, { status: r.status });
  const largo = r.headers.get('Content-Encoding') ? 0 : +(r.headers.get('Content-Length') || 0), cola = T.encode(n + '\0'), H = { 'Content-Type': TIPOS[n.split('.').pop()] || 'application/octet-stream', 'Cache-Control': v ? 'private, max-age=31536000, immutable' : 'no-cache', 'X-Content-Type-Options': 'nosniff' };
  if (largo > CABEZA + TROZO + SELLO && r.body) { H['Content-Length'] = largo - CABEZA - SELLO * Math.ceil((largo - CABEZA) / (TROZO + SELLO)); return new Response(segunLlega(r.body, largo, k, cola), { headers: H }); }
  return new Response(await junta(r, k, cola), { headers: H });
}
async function junta(r, k, cola) {
  const b = new Uint8Array(await r.arrayBuffer()), partes = [];
  for (let i = 0, a = CABEZA; a < b.length; i++, a += TROZO + SELLO) partes.push(await abre(b, a, i, k, cola));
  if (!partes.length) throw new Error('vacío');
  return partes.length > 1 ? new Blob(partes) : partes[0];
}

/** Descomprime (deflate sin cabecera). Los navegadores que no saben hacerlo solos (iPhone de antes de 2023), con las cuentas de abajo. */
async function infla(b) {
  const d = b instanceof Blob ? b : new Blob([b]);
  if (typeof DecompressionStream !== 'undefined') try { return await new Response(d.stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer(); } catch { /* a mano */ }
  return aMano(new Uint8Array(await d.arrayBuffer()));
}
function aMano(s) {
  let p = 0, bits = 0, n = 0, o = new Uint8Array(s.length * 5), w = 0;
  const cabe = (x) => { if (w + x > o.length) { const z = new Uint8Array(Math.max(o.length * 2, w + x)); z.set(o); o = z; } };
  const lee = (k) => { while (n < k) { if (p >= s.length) throw new Error('a medias'); bits |= s[p++] << n; n += 8; } const v = bits & ((1 << k) - 1); bits >>>= k; n -= k; return v; };
  const arbol = (L) => { const c = new Uint16Array(16), d = new Uint16Array(16), v = new Uint16Array(L.length); for (const l of L) c[l]++; c[0] = 0; for (let i = 1; i < 16; i++) d[i] = d[i - 1] + c[i - 1]; L.forEach((l, i) => { if (l) v[d[l]++] = i; }); return { c, v }; };
  const simbolo = ({ c, v }) => { let a = 0, f = 0, i = 0; for (let l = 1; l < 16; l++) { a |= lee(1); const k = c[l]; if (a - k < f) return v[i + a - f]; i += k; f = f + k << 1; a <<= 1; } throw new Error('roto'); };
  const LB = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258], LE = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
  const DB = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577], DE = DB.map((_, i) => (i < 4 ? 0 : (i >> 1) - 1));
  for (let fin = 0; !fin;) {
    fin = lee(1); const tipo = lee(2);
    if (!tipo) { bits = n = 0; const l = s[p] | s[p + 1] << 8; p += 4; cabe(l); o.set(s.subarray(p, p + l), w); p += l; w += l; continue; }
    let A, B; if (tipo === 1) { A = arbol(Array.from({ length: 288 }, (_, i) => (i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : 8))); B = arbol(new Array(30).fill(5)); } else {
      const a = lee(5) + 257, b = lee(5) + 1, c = lee(4) + 4, L = new Array(19).fill(0); for (let i = 0; i < c; i++) L[[16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15][i]] = lee(3);
      const C = arbol(L), M = []; while (M.length < a + b) { const x = simbolo(C); if (x < 16) M.push(x); else { const v = x === 16 ? M[M.length - 1] : 0; for (let r = x === 16 ? 3 + lee(2) : x === 17 ? 3 + lee(3) : 11 + lee(7); r--;) M.push(v); } } A = arbol(M.slice(0, a)); B = arbol(M.slice(a, a + b));
    }
    for (let x; (x = simbolo(A)) !== 256;) { if (x < 256) { cabe(1); o[w++] = x; continue; } const l = LB[x - 257] + lee(LE[x - 257]), y = simbolo(B), d = DB[y] + lee(DE[y]); cabe(l); for (let i = 0; i < l; i++, w++) o[w] = o[w - d]; }
  }
  return o.slice(0, w);
}

async function trae(u, q) {                                                                        // si el servidor frena (429) o falla, se espera un poco y se vuelve a pedir. Siempre de nuevo: el navegador guarda también los fallos y, si no, los repetiría
  for (let k = 0; ; k++) {
    const r = await fetch(u, k ? { ...q, cache: 'reload' } : q); if (r.ok || k === 5 || k && r.status === 404) return r;
    await new Promise((f) => setTimeout(f, r.status === 404 ? 0 : 250 * 2 ** k + Math.random() * 300)); if (q.signal?.aborted) throw new DOMException('', 'AbortError');
  }
}

function abre(b, a, i, k, cola) {                                                                 // cada trozo lleva su sello: si falta uno, sobra o está cambiado de sitio, no se abre
  const z = Math.min(b.length, a + TROZO + SELLO), iv = new Uint8Array(12), ad = new Uint8Array(cola.length + 1); iv.set(b.subarray(0, CABEZA)); new DataView(iv.buffer).setUint32(CABEZA, i); ad.set(cola); ad[cola.length] = +(z === b.length);
  return crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: ad }, k.datos, b.subarray(a, z));
}
function segunLlega(cuerpo, largo, k, cola) {                                                     // los archivos grandes se entregan por trozos, sin esperar al final
  const l = cuerpo.getReader(), b = new Uint8Array(largo); let n = 0, a = CABEZA, i = 0;
  return new ReadableStream({
    async pull(c) {
      const z = Math.min(largo, a + TROZO + SELLO);
      while (n < z) { const { done, value } = await l.read(); if (done || n + value.length > largo) throw new Error('a medias'); b.set(value, n); n += value.length; }
      c.enqueue(new Uint8Array(await abre(b, a, i++, k, cola))); a = z; if (a >= largo) c.close();
    },
    cancel(x) { return l.cancel(x); }
  }, { highWaterMark: 2 });
}
