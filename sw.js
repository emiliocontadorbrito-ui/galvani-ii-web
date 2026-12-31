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

async function responde(p, u, n) {
  const entra = p.mode === 'navigate'; let k = await busca();
  if (entra && k && !(await sigue(k.id))) { await olvida(); k = null; }
  if (!k) return entra ? fetch(p) : new Response(null, { status: 401 });
  let id = nombres.get(n); if (!id) { id = [...new Uint8Array(await crypto.subtle.sign('HMAC', k.nombres, T.encode(n)))].slice(0, 16).map((x) => x.toString(16).padStart(2, '0')).join(''); nombres.set(n, id); }
  const v = u.searchParams.get('v'), cache = p.cache === 'reload' || p.cache === 'no-store' ? p.cache : v ? 'force-cache' : 'no-cache';      // lo que lleva versión no cambia nunca
  const r = await trae(`${BASE}d/${id.slice(0, 2)}/${id.slice(2)}${v ? '?v=' + encodeURIComponent(v) : ''}`, { cache, signal: entra ? undefined : p.signal });
  if (!r.ok) return new Response(null, { status: r.status });
  const largo = r.headers.get('Content-Encoding') ? 0 : +(r.headers.get('Content-Length') || 0), cola = T.encode(n + '\0'), H = { 'Content-Type': TIPOS[n.split('.').pop()] || 'application/octet-stream', 'Cache-Control': v ? 'private, max-age=31536000, immutable' : 'no-cache', 'X-Content-Type-Options': 'nosniff' };
  if (largo > CABEZA + TROZO + SELLO && r.body) { H['Content-Length'] = largo - CABEZA - SELLO * Math.ceil((largo - CABEZA) / (TROZO + SELLO)); return new Response(segunLlega(r.body, largo, k, cola), { headers: H }); }
  const b = new Uint8Array(await r.arrayBuffer()), partes = [];
  for (let i = 0, a = CABEZA; a < b.length; i++, a += TROZO + SELLO) partes.push(await abre(b, a, i, k, cola));
  if (!partes.length) throw new Error('vacío');
  return new Response(partes.length > 1 ? new Blob(partes) : partes[0], { headers: H });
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
