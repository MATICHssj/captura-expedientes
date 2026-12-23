/* Mide las reglas de lectura contra documentos de prueba con respuesta conocida.
 *
 *   node probar.js <carpeta con PDFs y esperado.json> [--ver]
 *
 * Necesita pdf.js para Node:  npm install pdfjs-dist@3.11.174   (o la variable PDFJS con la ruta a legacy/build/pdf.js)
 * Lee el texto de cada PDF igual que la página (sin el lector de fotos) y compara campo por campo. */
"use strict";
const fs = require("fs"), path = require("path");
const Reglas = require("../js/reglas.js");
const pdfjs = require(process.env.PDFJS || "pdfjs-dist/legacy/build/pdf.js");

const dir = process.argv[2], ver = process.argv.includes("--ver");
if (!dir) { console.error("uso: node probar.js <carpeta> [--ver]"); process.exit(2); }
const esperado = JSON.parse(fs.readFileSync(path.join(dir, "esperado.json"), "utf8"));

async function paginas(file) {
  const pdf = await pdfjs.getDocument({ data: new Uint8Array(fs.readFileSync(file)), verbosity: 0, isEvalSupported: false }).promise;
  const out = [];
  for (let p = 1; p <= pdf.numPages; p++) {
    const page = await pdf.getPage(p);
    out.push(await Reglas.paginaPDF(page, p));
  }
  if (Reglas.pareceXfa(out)) { const x = Reglas.paginaXfa(new Uint8Array(fs.readFileSync(file)), (b) => require("zlib").inflateSync(b)); if (x) return { out: [x] }; }
  return { out };
}

const igual = (a, b) => {
  if (a == null && b == null) return true;
  if (typeof b === "number") return a != null && Math.abs(+a - b) < 0.006;
  return Reglas.plano(String(a ?? "")).replace(/[^A-Z0-9@.]/g, "") === Reglas.plano(String(b ?? "")).replace(/[^A-Z0-9@.]/g, "");
};

(async () => {
  let ok = 0, tot = 0;
  const fallas = [];
  const cuenta = (nombre, campo, v, e) => { tot++; if (igual(v, e)) ok++; else fallas.push(`${nombre} · ${campo}: leí ${JSON.stringify(v)} · esperaba ${JSON.stringify(e)}`); };
  for (const [nombre, esp] of Object.entries(esperado)) {
    const file = path.join(dir, nombre + ".pdf");
    const { out: pags } = await paginas(file);
    const docs = Reglas.leerDocumentos(pags);
    for (const d of docs) d.dudas = [...new Set([...(d.dudas || []), ...Reglas.validar(d)])];
    if (ver) console.log("\n#", nombre, JSON.stringify(docs.map((d) => ({ t: d.tipo, ...(d[d.tipo] || {}), dudas: d.dudas })), null, 1).slice(0, 2500));
    if (esp._tipo === "xfa") { tot++; if (docs.some((d) => d.xfa)) ok++; else fallas.push(`${nombre}: no se detectó que es un formulario XFA`); continue; }
    if (esp._tarjeta) {
      tot++;
      const ficha = Reglas.armarFicha(docs.map((d) => ({ ...d, archivo: nombre })));
      if (docs.some((d) => d.estado_cuenta?.tarjeta_credito) && !ficha.usados.length) ok++;
      else fallas.push(`${nombre}: la tarjeta de crédito no se marcó como tal o entró al promedio`);
      continue;
    }
    if (esp._tipo === "estado_cuenta") {
      const edos = docs.filter((d) => d.tipo === "estado_cuenta");
      tot++; if (edos.length === esp._docs.length) ok++; else fallas.push(`${nombre}: ${edos.length} estados de cuenta leídos, esperaba ${esp._docs.length} (tipos: ${docs.map((d) => d.tipo)})`);
      esp._docs.forEach((e, i) => { const s = edos[i]?.estado_cuenta || {}; for (const [k, v] of Object.entries(e)) cuenta(`${nombre}[${i}]`, k, s[k], v); tot++; if (edos[i]?.cuadra) ok++; else fallas.push(`${nombre}[${i}]: los saldos no cuadran`); });
      continue;
    }
    const d = docs.find((x) => x.tipo === esp._tipo);
    tot++; if (d) ok++; else { fallas.push(`${nombre}: se leyó como ${docs.map((x) => x.tipo)}; esperaba ${esp._tipo}`); continue; }
    for (const [k, v] of Object.entries(esp)) if (!k.startsWith("_")) cuenta(nombre, k, d[esp._tipo][k], v);
  }
  console.log(`\n${ok} de ${tot} correctos (${(100 * ok / tot).toFixed(1)}%)`);
  for (const f of fallas) console.log("  ✗ " + f);
  process.exit(fallas.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
