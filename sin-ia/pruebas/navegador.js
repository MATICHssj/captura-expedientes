/* Prueba de la app completa en Chromium (Playwright):
 *   1. lee en la página todos los PDF de prueba y compara con esperado.json;
 *   2. revisa que quede guardada para usarse sin internet;
 *   3. apaga el servidor y vuelve a abrirla y a leer (PDF y foto) sin conexión;
 *   4. simula «Compartir → Expedientes» (Android) con un archivo.
 *
 *   node navegador.js <carpeta con PDFs y esperado.json> [foto.png]                                    */
"use strict";
const http = require("http"), fs = require("fs"), path = require("path");
const { chromium } = require("playwright");
const RAIZ = path.resolve(__dirname, ".."), dir = process.argv[2], foto = process.argv[3];
const esperado = JSON.parse(fs.readFileSync(path.join(dir, "esperado.json"), "utf8"));
const TIPOS = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".webmanifest": "application/manifest+json",
  ".png": "image/png", ".woff2": "font/woff2", ".txt": "text/plain; charset=utf-8", ".svg": "image/svg+xml" };

function servidor() {
  return new Promise((ok) => {
    const s = http.createServer((req, res) => {
      const u = decodeURIComponent(new URL(req.url, "http://x").pathname);
      if (req.method === "POST") { res.writeHead(404); res.end("sin trabajador"); return; }
      let f = path.join(RAIZ, u); if (!f.startsWith(RAIZ)) { res.writeHead(403); res.end(); return; }
      if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, "index.html");
      if (!fs.existsSync(f)) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { "content-type": TIPOS[path.extname(f)] || "application/octet-stream", "cache-control": "no-cache" });
      fs.createReadStream(f).pipe(res);
    });
    s.listen(0, "127.0.0.1", () => ok(s));
  });
}
const plano = (s) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().replace(/[^A-Z0-9@.]/g, "");
const igual = (a, b) => (typeof b === "number" ? a != null && Math.abs(+a - b) < 0.006 : (a == null && b == null) || plano(a) === plano(b));

async function esperarCola(page, ms = 600000) {
  await page.waitForFunction(() => document.querySelectorAll(".file").length > 0 && !document.querySelector(".stamp.wait, .stamp.run"), null, { timeout: ms, polling: 250 });
}
// Lee lo que la página guardó de cada archivo (los datos del renglón "Ver datos leídos")
const leidos = (page) => page.evaluate(() => [...document.querySelectorAll(".file")].map((li) => ({
  nombre: li.querySelector(".fname").textContent,
  tipos: [...li.querySelectorAll(".stamp.doc")].map((x) => x.textContent),
  error: li.querySelector(".notes .err")?.textContent || null,
  notas: [...li.querySelectorAll(".notes li")].map((x) => x.textContent),
  docs: [...li.querySelectorAll(".leidos")].map((d) => Object.fromEntries([...d.querySelectorAll(".leido")].map((x) => [x.querySelector(".k").textContent, x.querySelector(".v").textContent]))),
})));

(async () => {
  let srv = await servidor();
  const base = `http://127.0.0.1:${srv.address().port}/`;
  const b = await chromium.launch(), ctx = await b.newContext({ acceptDownloads: true }), page = await ctx.newPage();
  const errores = [];
  page.on("pageerror", (e) => errores.push(String(e)));
  page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource|net::ERR/.test(m.text())) errores.push(m.text()); });
  let fallas = 0;
  const mal = (t) => { fallas++; console.log("  ✗ " + t); };

  // 1. leer todos los PDF
  await page.goto(base);
  const archivos = Object.keys(esperado).map((n) => path.join(dir, n + ".pdf"));
  const t0 = Date.now();
  await page.setInputFiles("#file", archivos);
  await esperarCola(page);
  const seg = ((Date.now() - t0) / 1000).toFixed(1);
  const res = await leidos(page);
  const K = { nombre_completo: "Nombre", fecha_nacimiento: "Nacimiento", curp: "CURP", rfc: "RFC", correo: "Correo", telefono_celular: "Celular", calle_numero: "Calle y número",
    colonia: "Colonia", cp: "CP", municipio_estado: "Municipio / estado", banco: "Banco", titular: "Titular", cuenta_terminacion: "Cuenta", periodo_inicio: "Del", periodo_fin: "Al",
    marca: "Marca", modelo: "Modelo", anio: "Año", cliente_nombre: "Cliente", emisor: "Emisor", fecha_emision: "Fecha" };
  let ok = 0, tot = 0;
  for (const [n, esp] of Object.entries(esperado)) {
    const r = res.find((x) => x.nombre === n + ".pdf");
    if (!r) { mal(`${n}: no aparece en la lista`); continue; }
    if (r.error) { mal(`${n}: ${r.error}`); continue; }
    const docs = esp._docs || (esp._tipo === "xfa" || esp._tarjeta ? [] : [esp]);
    docs.forEach((e, i) => {
      for (const [k, v] of Object.entries(e)) {
        if (k.startsWith("_") || !K[k]) continue;
        tot++;
        if (igual(r.docs[i]?.[K[k]] ?? null, v)) ok++; else mal(`${n}[${i}] · ${k}: en la página dice ${JSON.stringify(r.docs[i]?.[K[k]])}, esperaba ${JSON.stringify(v)}`);
      }
    });
    if (esp._tipo === "xfa") { tot++; if (r.notas.some((x) => /XFA/.test(x))) ok++; else mal(`${n}: no avisó que es XFA`); }
    if (esp._tarjeta) { tot++; if (r.notas.some((x) => /TARJETA DE CR/.test(x))) ok++; else mal(`${n}: no avisó que es tarjeta de crédito`); }
  }
  console.log(`1. En la página: ${ok} de ${tot} datos correctos; ${archivos.length} PDF en ${seg} s`);
  const ficha = await page.evaluate(() => ({ campos: document.querySelectorAll("#fields .field").length, promedio: document.querySelector("#f-promedio_abonos")?.value }));
  console.log(`   ficha con ${ficha.campos} campos; promedio de abonos ${ficha.promedio}`);

  // 2. ¿quedó guardada para usarse sin internet?
  await page.waitForFunction(() => /sin internet/i.test(document.getElementById("estado-app")?.textContent || "") && document.getElementById("estado-app").classList.contains("ok"), null, { timeout: 120000 })
    .then(() => console.log("2. Guardada en el dispositivo: «" + "Lista para usarse sin internet»"))
    .catch(async () => mal("no terminó de guardarse para usarse sin internet: " + await page.textContent("#estado-app")));
  const manifiesto = await page.evaluate(async () => { const r = await fetch(document.querySelector('link[rel=manifest]').href); return r.ok ? (await r.json()).name : null; });
  if (manifiesto !== "Captura de Expedientes") mal("no se pudo leer el manifiesto");

  // 3. sin internet: se apaga el servidor
  await new Promise((r) => srv.close(r)); srv.closeAllConnections?.();
  await ctx.setOffline(true);
  await page.reload();
  await page.waitForSelector("#file", { state: "attached", timeout: 15000 });
  const fuente = await page.evaluate(async () => { await document.fonts.ready; return document.fonts.check("600 16px 'IBM Plex Sans Condensed'"); });
  console.log(`3. Sin internet: la app abrió${fuente ? " (con sus tipografías)" : " (sin tipografías)"}`);
  if (!fuente) mal("sin internet no cargaron las tipografías");
  await page.setInputFiles("#file", [path.join(dir, "com_cfe.pdf")].concat(foto ? [foto] : []));
  await esperarCola(page, 240000);
  const sin = await leidos(page);
  for (const r of sin) {
    if (r.error || !r.tipos.length) mal(`sin internet no se leyó ${r.nombre}: ${r.error || r.notas.join(" / ")}`);
    else console.log(`   ${r.nombre}: ${r.tipos.join(", ")} · ${Object.entries(r.docs[0] || {}).slice(0, 4).map(([k, v]) => `${k}: ${v}`).join(" · ")}`);
  }

  // 4. Compartir → Expedientes (el sistema manda un POST con los archivos a ./compartir)
  await page.evaluate(() => {
    const f = document.createElement("form"); f.method = "POST"; f.action = "compartir"; f.enctype = "multipart/form-data"; f.id = "prueba-compartir";
    const i = document.createElement("input"); i.type = "file"; i.name = "archivos"; i.multiple = true; f.append(i); document.body.append(f);
  });
  await page.setInputFiles("#prueba-compartir input", [path.join(dir, "cot_vw.pdf")]);
  await Promise.all([page.waitForURL(/compartido=1|sin-ia\/?$|\/$/, { timeout: 15000 }).catch(() => {}), page.evaluate(() => document.getElementById("prueba-compartir").submit())]);
  await page.waitForFunction(() => document.querySelectorAll(".file").length > 0, null, { timeout: 15000 }).catch(() => {});
  await esperarCola(page, 60000).catch(() => {});
  const comp = await leidos(page);
  if (comp.some((r) => r.nombre === "cot_vw.pdf" && r.tipos.includes("Cotización"))) console.log("4. Compartir → Expedientes: llegó cot_vw.pdf y se leyó como Cotización");
  else mal("el archivo compartido no llegó a la lista: " + JSON.stringify(comp.map((r) => r.nombre)));

  if (errores.length) { for (const e of [...new Set(errores)]) mal("error en la página: " + e); }
  await b.close();
  console.log(fallas ? `\n${fallas} problema(s)` : "\nTodo bien");
  process.exit(fallas ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
