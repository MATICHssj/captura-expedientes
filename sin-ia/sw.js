/* Captura de Expedientes — trabajador de la app instalada.
 * Guarda una copia de la app en el dispositivo para que abra y lea documentos sin internet,
 * y recibe los archivos que se comparten desde WhatsApp, Archivos o la galería (Android).
 * Los documentos nunca se mandan a ningún servidor: solo se pasan a la página. */
"use strict";
const VERSION = "2026-12-23.1";
const APP = "expedientes-app-" + VERSION;
const COMPARTIDOS = "expedientes-compartidos";

// Lo indispensable para abrir y leer PDFs (si algo falla, se reintenta en la siguiente visita)
const ESENCIAL = [
  "./", "./index.html", "./manifest.webmanifest", "./js/reglas.js", "./js/lector.js", "./lib/pdf.min.js", "./lib/pdf.worker.min.js",
  "./fuentes/fuentes.css",
  "./fuentes/ibm-plex-sans-latin-400-normal.woff2", "./fuentes/ibm-plex-sans-latin-500-normal.woff2", "./fuentes/ibm-plex-sans-latin-600-normal.woff2",
  "./fuentes/ibm-plex-sans-latin-ext-400-normal.woff2", "./fuentes/ibm-plex-sans-latin-ext-500-normal.woff2", "./fuentes/ibm-plex-sans-latin-ext-600-normal.woff2",
  "./fuentes/ibm-plex-sans-condensed-latin-500-normal.woff2", "./fuentes/ibm-plex-sans-condensed-latin-600-normal.woff2",
  "./fuentes/ibm-plex-sans-condensed-latin-ext-500-normal.woff2", "./fuentes/ibm-plex-sans-condensed-latin-ext-600-normal.woff2",
  "./fuentes/ibm-plex-mono-latin-400-normal.woff2", "./fuentes/ibm-plex-mono-latin-500-normal.woff2",
  "./fuentes/ibm-plex-mono-latin-ext-400-normal.woff2", "./fuentes/ibm-plex-mono-latin-ext-500-normal.woff2",
  "./iconos/icono-192.png", "./iconos/icono-512.png", "./iconos/icono-maskable-512.png", "./iconos/apple-touch-icon.png", "./iconos/favicon-32.png",
];
// Lector de fotos, Word/Excel/ZIP, TIFF y HEIC (pesan ~12 MB; se bajan una vez, sin detener la instalación)
const PESADO = [
  "./lib/tesseract.min.js", "./lib/tesseract-worker.min.js", "./lib/core/tesseract-core-simd-lstm.wasm.js", "./lib/core/tesseract-core-lstm.wasm.js",
  "./lib/spa.traineddata.txt", "./lib/jszip.min.js", "./lib/pako.min.js", "./lib/UTIF.js", "./lib/heic2any.min.js",
];

self.addEventListener("install", (e) => {
  e.waitUntil((async () => {
    const c = await caches.open(APP);
    await c.addAll(ESENCIAL.map((u) => new Request(u, { cache: "reload" })));
    await Promise.all(PESADO.map(async (u) => { try { const r = await fetch(new Request(u, { cache: "reload" })); if (r.ok) await c.put(u, r); } catch {} }));
  })());
});

self.addEventListener("activate", (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith("expedientes-app-") && k !== APP) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener("message", (e) => {
  if (e.data === "activar") self.skipWaiting();
  if (e.data === "estado") e.waitUntil((async () => {
    const c = await caches.open(APP), faltan = [];
    for (const u of [...ESENCIAL, ...PESADO]) if (!(await c.match(u))) faltan.push(u);
    e.source?.postMessage({ tipo: "estado", version: VERSION, faltan });
  })());
});

/** Archivos compartidos con la app (menú Compartir de Android): se guardan un momento y la página los toma. */
async function recibirCompartidos(req) {
  const destino = new URL("./?compartido=1", self.registration.scope).href;
  try {
    const datos = await req.formData();
    const archivos = datos.getAll("archivos").filter((f) => f && typeof f === "object" && f.size);
    const c = await caches.open(COMPARTIDOS);
    for (const k of await c.keys()) await c.delete(k);
    let i = 0;
    for (const f of archivos) {
      await c.put(new URL(`./compartido/${Date.now()}-${i++}`, self.registration.scope).href,
        new Response(f, { headers: { "content-type": f.type || "application/octet-stream", "x-nombre": encodeURIComponent(f.name || `archivo-${i}`) } }));
    }
  } catch {}
  return Response.redirect(destino, 303);
}

self.addEventListener("fetch", (e) => {
  const req = e.request, url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (req.method === "POST" && url.pathname.endsWith("/compartir")) { e.respondWith(recibirCompartidos(req)); return; }
  if (req.method !== "GET") return;
  e.respondWith((async () => {
    const c = await caches.open(APP);
    const guardado = req.mode === "navigate" ? (await c.match("./index.html")) || (await c.match("./")) : await c.match(req, { ignoreSearch: true });
    if (guardado) return guardado;
    try {
      const r = await fetch(req);
      if (r.ok && url.pathname.startsWith(new URL("./", self.registration.scope).pathname) && !url.pathname.includes("/compartido/")) c.put(req, r.clone()).catch(() => {});
      return r;
    } catch (err) {
      if (req.mode === "navigate") return new Response("<!doctype html><meta charset=utf-8><title>Sin conexión</title><p style='font-family:system-ui;padding:24px'>Sin conexión. Abre la app una vez con internet para que se guarde en este dispositivo.</p>", { headers: { "content-type": "text/html; charset=utf-8" } });
      throw err;
    }
  })());
});
