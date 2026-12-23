/* Captura local de expedientes — reglas de lectura sin IA.
 * Todo es código: no se manda nada a ningún servicio y no hay límite de documentos.
 * Funciona igual en el navegador y en Node (para las pruebas). */
(function (raiz) {
"use strict";
const R = {};

/* ============================================================
   Texto
   ============================================================ */
const plano = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase();
R.plano = plano;
const limpio = (s) => String(s || "").replace(/\s+/g, " ").trim();
R.limpio = limpio;

/* ============================================================
   Renglones con posición (de pdf.js o del OCR)
   ============================================================ */
/** Caracteres que se ven igual pero no son iguales: ligaduras (ﬁ), espacios duros, guiones y signos menos tipográficos,
 *  números de ancho completo, comillas curvas. */
const normalizar = (s) => String(s || "").normalize("NFKC")
  .replace(/[\u00a0\u2000-\u200b\u202f\u205f\u3000]/g, " ").replace(/[\u2010-\u2015\u2212\ufe58\ufe63\uff0d]/g, "-")
  .replace(/[\u2018\u2019\u201a\u2032]/g, "'").replace(/[\u201c\u201d\u201e\u2033]/g, '"').replace(/[\u200c\u200d\u2060\ufeff\u00ad]/g, "");
R.normalizar = normalizar;
/** "S a l d o   A n t e r i o r" → "Saldo Anterior" (algunos PDF separan cada letra con un espacio). */
const letrasSueltas = (s, min) => { const w = s.trim().split(/\s+/).filter(Boolean); return w.length >= min && w.every((x) => x.length === 1); };
const juntarLetras = (s) => s.split(/\s{2,}/).map((p) => p.replace(/(?<=\S) (?=\S)/g, "")).join(" ");
R.juntarLetras = juntarLetras;
/** Multiplica dos matrices de PDF [a b c d e f]. */
const porMatriz = (m, n) => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
/** items de pdf.js ({str, transform, width}) → renglones de arriba a abajo: {t, P, x0, x1, y, h, segs, mapa}.
 *  vista: la matriz de la página tal como se ve (getViewport().transform); así una hoja marcada "girar 90°" se lee derecha.
 *  Sin vista, se usa el alto de la hoja (como antes). */
R.renglones = function (items, alto, vista) {
  const ps = [], V = vista || [1, 0, 0, -1, 0, alto];
  const strs = items.map((it) => normalizar(it.str));
  const largos = strs.filter((s) => s.trim().split(/\s+/).length >= 3);
  const espaciada = largos.length >= 4 && largos.filter((s) => letrasSueltas(s, 3)).length >= largos.length * 0.5;   // toda la hoja viene así
  items.forEach((it, q) => {
    let s = strs[q];
    if (letrasSueltas(s, espaciada ? 2 : 4)) s = juntarLetras(s);
    if (!s.trim()) return;
    const tr = porMatriz(V, it.transform || [1, 0, 0, 1, 0, 0]);      // en la hoja como se ve: y crece hacia abajo
    if (Math.abs(tr[1]) > Math.abs(tr[0]) * 0.5 || tr[0] < 0) return;        // texto girado (marcas de agua, textos verticales)
    const h = Math.max(4, Math.hypot(tr[2], tr[3]) || it.height || 10);
    ps.push({ t: s, x0: tr[4], x1: tr[4] + (it.width || s.length * h * 0.5) * (tr[0] / Math.hypot(tr[0], tr[1]) || 1), y: tr[5], h });
  });
  return R.armarRenglones(ps);
};
/* ---------- Formularios XFA (Adobe LiveCycle): el PDF solo muestra "Please wait…" y los datos van en un XML adentro ---------- */
const XFA_ESPERA = /PLEASE\s+WAIT|IF\s+THIS\s+MESSAGE\s+IS\s+NOT\s+EVENTUALLY\s+REPLACED|POR\s+FAVOR\s+ESPERE|ESPERE\s+POR\s+FAVOR|SU\s+VISOR\s+DE\s+PDF\s+NO\s+PUEDE|TO\s+VIEW\s+THE\s+FULL\s+CONTENTS\s+OF\s+THIS\s+DOCUMENT/;
R.pareceXfa = (paginas) => paginas.length <= 3 && paginas.every((p) => p.lineas.length < 25) && paginas.some((p) => p.lineas.some((l) => XFA_ESPERA.test(l.P)));
/** Busca el XML de datos del formulario (xfa:datasets) dentro del PDF. inflar(bytes) descomprime un flujo /FlateDecode. */
R.xfaDeBytes = function (bytes, inflar) {
  let s = ""; for (let i = 0; i < bytes.length; i += 65536) s += String.fromCharCode.apply(null, bytes.subarray(i, Math.min(bytes.length, i + 65536)));
  const re = /(?<!end)stream\r?\n/g; let m, intentos = 0;
  while ((m = re.exec(s)) && intentos < 400) {
    const ini = m.index + m[0].length, fin0 = s.indexOf("endstream", ini);
    if (fin0 < 0) break;
    const dic = s.slice(Math.max(0, m.index - 400), m.index);
    const largo = /\/Length\s+(\d+)(?!\s+\d+\s+R)/.exec(dic.slice(dic.lastIndexOf("<<")));
    let fin = fin0;                                    // el salto de línea antes de "endstream" no es del flujo
    if (largo && ini + +largo[1] <= fin0) fin = ini + +largo[1];
    else while (fin > ini && (s[fin - 1] === "\n" || s[fin - 1] === "\r") && fin0 - fin < 2) fin--;
    re.lastIndex = fin0 + 9;
    if (fin - ini > 8e6 || /\/(Image|XObject|Font|FontFile)/.test(dic.slice(dic.lastIndexOf("<<")))) continue;
    intentos++;
    let txt = s.slice(ini, fin);
    if (/FlateDecode/.test(dic.slice(dic.lastIndexOf("<<")))) { try { const d = inflar(bytes.subarray(ini, fin)); if (!d) continue; txt = new TextDecoder("utf-8").decode(d); } catch { continue; } }
    if (/<xfa:datasets|<xfa:data\b/.test(txt)) return txt;
  }
  return null;
};
/** XML de datos XFA → renglones "Etiqueta: valor" (los nombres de campo se vuelven etiquetas: txtCorreoElectronico → Correo Electronico). */
R.lineasXfa = function (xml) {
  const cuerpo = (/<xfa:data\b[^>]*>([\s\S]*?)<\/xfa:data>/.exec(xml) || [, xml])[1];
  const ent = (t) => t.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n)).replace(/&amp;/g, "&");
  const nombre = (n) => n.replace(/^[a-z]+:/, "").replace(/^(txt|fld|tf|dt|cb|chk|dd|ddl|num|dec|rb|cmb|lbl|campo|field)(?=[A-Z_\d])/, "").replace(/[_.\-]+/g, " ")
    .replace(/([a-záéíóúñ])([A-ZÁÉÍÓÚÑ])/g, "$1 $2").replace(/([A-ZÁÉÍÓÚÑ]+)([A-ZÁÉÍÓÚÑ][a-záéíóúñ])/g, "$1 $2").replace(/(\D)(\d+)$/, "$1 $2").trim();
  const out = [], tagRe = /<(\/?)([A-Za-z_][\w.\-:]*)([^>]*?)(\/?)>|([^<]+)/g; let m, pila = [], texto = "";
  while ((m = tagRe.exec(cuerpo))) {
    if (m[5] != null) { texto += m[5]; continue; }
    const [, cierra, tag, , sola] = m;
    if (sola) { pila.push(tag); pila.pop(); continue; }
    if (!cierra) { if (pila.length && texto.trim() === "") texto = ""; pila.push(tag); const n = nombre(tag); if (pila.length > 1 && n.split(" ").length >= 1) out.push({ grupo: n, nivel: pila.length }); texto = ""; continue; }
    const v = limpio(ent(texto)); texto = "";
    const n = nombre(pila.pop() || tag);
    const prev = out[out.length - 1];
    if (prev && prev.grupo === n) out.pop();           // era hoja, no grupo
    if (v) out.push({ etq: n, v });
  }
  return R.lineasDeTexto(out.map((x) => (x.grupo ? x.grupo.toUpperCase() : `${x.etq}: ${x.v}`)).join("\n"));
};
/** Si el PDF es un formulario XFA, sus datos como una página de texto (o null). */
R.paginaXfa = function (bytes, inflar) {
  const xml = R.xfaDeBytes(bytes, inflar);
  if (!xml) return null;
  const lineas = R.lineasXfa(xml);
  return lineas.filter((l) => /:/.test(l.t)).length ? { etiqueta: "datos del formulario XFA", n: 1, lineas, campos: [], ocr: false, xfa: true } : null;
};
/** Una página de pdf.js → {lineas, campos}. Es lo mismo en la página web y en las pruebas. */
R.paginaPDF = async function (page, n) {
  const vp = page.getViewport({ scale: 1 });
  const tc = await page.getTextContent();
  const items = tc.items.filter((it) => typeof it.str === "string");
  const lineas = R.renglones(items, vp.height, vp.transform);
  const vistaH = page.getViewport({ scale: 1, rotation: 0 }).height;
  const campos = R.camposFormulario(await page.getAnnotations().catch(() => []), items, vistaH);
  return { etiqueta: `página ${n}`, n, lineas, campos, ocr: false, ancho: vp.width, alto: vp.height };
};
/** Agrupa piezas {t, x0, x1, y, h} en renglones. También lo usa el OCR (palabras con su caja). */
R.armarRenglones = function (ps) {
  ps.sort((a, b) => a.y - b.y || a.x0 - b.x0);
  const lineas = [];
  for (const p of ps) {
    let l = null;
    for (let k = lineas.length - 1; k >= 0 && k >= lineas.length - 4; k--) {
      const c = lineas[k];
      if (Math.abs(c.y - p.y) <= Math.max(2, 0.45 * Math.min(c.h, p.h))) { l = c; break; }
    }
    if (!l) { l = { y: p.y, h: p.h, ps: [] }; lineas.push(l); }
    l.ps.push(p); l.y = (l.y * (l.ps.length - 1) + p.y) / l.ps.length; l.h = Math.max(l.h, p.h);
  }
  return lineas.map((l) => {
    l.ps.sort((a, b) => a.x0 - b.x0);
    let t = "", mapa = [], segs = [], prev = null;
    for (const p of l.ps) {
      if (prev) {
        const gap = p.x0 - prev.x1;
        const sep = gap > 0.9 * l.h ? "   " : gap > 0.15 * l.h && !/\s$/.test(t) && !/^\s/.test(p.t) ? " " : "";
        if (sep === "   " || !segs.length) segs.push({ t: "", x0: p.x0, x1: p.x1 });
        t += sep;
      } else segs.push({ t: "", x0: p.x0, x1: p.x1 });
      const sg = segs[segs.length - 1];
      mapa.push([t.length, t.length + p.t.length, p.x0, p.x1]);
      t += p.t; sg.t += (sg.t && !/\s$/.test(sg.t) && p.x0 - (sg.x1) > 0.15 * l.h ? " " : "") + p.t; sg.x1 = Math.max(sg.x1, p.x1);
      prev = p;
    }
    segs.forEach((s) => (s.t = limpio(s.t)));
    return { t, P: plano(t), x0: l.ps[0].x0, x1: Math.max(...l.ps.map((p) => p.x1)), y: l.y, h: l.h, segs, mapa };
  });
};
/** Texto sin posiciones (Word, Excel, .txt) → renglones; las celdas o columnas separadas con | , tabulador o 3 espacios son segmentos. */
R.lineasDeTexto = function (texto) {
  return String(texto || "").split(/\r?\n/).map((t, k) => {
    const partes = t.split(/\t|\s\|\s|\s{3,}/).map(limpio).filter(Boolean);
    let x = 0, tt = ""; const segs = [], mapa = [];
    for (const q of partes) { if (tt) tt += "   "; mapa.push([tt.length, tt.length + q.length, x, x + q.length * 6]); segs.push({ t: q, x0: x, x1: x + q.length * 6 }); tt += q; x += q.length * 6 + 30; }
    return { t: tt, P: plano(tt), x0: 0, x1: x, y: k * 14, h: 10, segs, mapa };
  }).filter((l) => l.t);
};
/** Posición x de un carácter del renglón. */
R.xDe = function (l, i) {
  let ant = null;
  for (const [a, b, x0, x1] of l.mapa) {
    if (i >= a && i <= b) return x0 + (b > a ? (x1 - x0) * (i - a) / (b - a) : 0);
    if (i < a) return ant ? (ant[3] + x0) / 2 : x0;        // en el hueco entre dos piezas
    ant = [a, b, x0, x1];
  }
  return l.x1;
};

/* ============================================================
   Montos y fechas
   ============================================================ */
/** Montos con centavos: 17,024.65  $ 1,200.00  (500.00)  300.00-  1234.56 */
const MONTO_RE = /(?<![\d.,/])(\(?)\s?(-?)\s?\$?\s?(\d{1,3}(?:,\d{3})+|\d{1,9})\.(\d{2})(?![.\d])(?!\s?%)(\)?)(\s?-(?!\d)|\s?(?:CR|DB|DR)\b)?/g;
R.montos = function (t) {
  const out = []; let m; MONTO_RE.lastIndex = 0;
  while ((m = MONTO_RE.exec(t))) {
    const neg = !!(m[2] || (m[1] && m[5]) || /^\s?-/.test(m[6] || "") || /DB|DR/.test(m[6] || ""));
    const v = parseFloat(m[3].replace(/,/g, "") + "." + m[4]);
    const lead = m[0].length - m[0].trimStart().length;
    out.push({ v: neg ? -v : v, i: m.index + lead, j: m.index + m[0].trimEnd().length, txt: m[0].trim() });
  }
  return out;
};
/** Precios que pueden venir sin centavos: $359,900  359,900.00  $ 412 */
R.precios = function (t) {
  const out = [], re = /(\$\s?)?(\d{1,3}(?:,\d{3})+|\d{3,9})(?:\.(\d{2}))?(?![\d.,])/g; let m;
  while ((m = re.exec(t))) {
    if (!m[1] && !m[3] && !/,/.test(m[2])) continue;            // sin $, sin centavos y sin comas: puede ser año, código, cantidad
    out.push({ v: parseFloat(m[2].replace(/,/g, "") + (m[3] ? "." + m[3] : "")), i: m.index, j: m.index + m[0].length, txt: m[0] });
  }
  return out;
};
const MESES = { ENE: 1, ENERO: 1, JAN: 1, FEB: 2, FEBRERO: 2, MAR: 3, MARZO: 3, ABR: 4, ABRIL: 4, APR: 4, MAY: 5, MAYO: 5, JUN: 6, JUNIO: 6,
  JUL: 7, JULIO: 7, AGO: 8, AGOSTO: 8, AUG: 8, SEP: 9, SEPT: 9, SET: 9, SEPTIEMBRE: 9, SETIEMBRE: 9, OCT: 10, OCTUBRE: 10, NOV: 11, NOVIEMBRE: 11,
  DIC: 12, DICIEMBRE: 12, DEC: 12 };
const MES_RE = "(ENERO|FEBRERO|MARZO|ABRIL|MAYO|JUNIO|JULIO|AGOSTO|SEPTIEMBRE|SETIEMBRE|OCTUBRE|NOVIEMBRE|DICIEMBRE|ENE|FEB|MAR|ABR|MAY|JUN|JUL|AGO|SEPT|SEP|SET|OCT|NOV|DIC|JAN|APR|AUG|DEC)";
const anio = (y) => { if (y == null) return null; y = +y; if (y >= 100) return y; return y <= (new Date().getFullYear() + 5) % 100 ? 2000 + y : 1900 + y; };
const pad = (n) => String(n).padStart(2, "0");
const diasMes = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
R.iso = (y, m, d) => (y && m >= 1 && m <= 12 && d >= 1 && d <= diasMes(y, m)) ? `${y}-${pad(m)}-${pad(d)}` : null;
/** Fechas en el texto (ya en mayúsculas sin acentos). Año puede faltar (y = null). */
R.fechas = function (P0) {
  // confusiones del lector de fotos: "0CT" → "OCT", "1O/1O/2026" → "10/10/2026" (mismo largo, mismas posiciones)
  const P = String(P0).replace(/[A-Z0]{3,}/g, (w) => /[A-Z]{2}/.test(w) ? w.replace(/0/g, "O") : w)
    .replace(/\b[\dO]{1,2}[\/\-.][\dO]{1,2}[\/\-.][\dO]{2,4}\b/g, (w) => w.replace(/O/g, "0"));
  const out = [], push = (m, d, mes, y) => { d = +d; if (d < 1 || d > 31 || !mes) return; out.push({ d, m: mes, y: anio(y), i: m.index, j: m.index + m[0].length }); };
  let m;
  const re1 = /(?<!\d)(\d{1,2})\s?[\/\-.]\s?(\d{1,2})\s?[\/\-.]\s?(\d{4}|\d{2})(?!\d)/g;
  while ((m = re1.exec(P))) if (+m[2] >= 1 && +m[2] <= 12) push(m, m[1], +m[2], m[3]);
  const re2 = new RegExp(`(?<!\\d)(\\d{1,2})\\s?(?:[\\/\\-.]|\\s)?\\s?(?:DE\\s+)?${MES_RE}\\.?(?:\\s?(?:[\\/\\-.,]|\\s)?\\s?(?:DE(?:L)?\\s+)?(\\d{4}|\\d{2}(?![\\d:])))?(?![A-Z])`, "g");
  while ((m = re2.exec(P))) push(m, m[1], MESES[m[2]], m[3]);
  const re4 = new RegExp(`(?<![A-Z])${MES_RE}\\.?\\s?(\\d{1,2})(?:\\s?,\\s?|\\s+DE(?:L)?\\s+|\\s+)(\\d{4})(?!\\d)`, "g");
  while ((m = re4.exec(P))) push(m, m[2], MESES[m[1]], m[3]);
  const re3 = /(?<!\d)(\d{4})-(\d{2})-(\d{2})(?!\d)/g;
  while ((m = re3.exec(P))) out.push({ d: +m[3], m: +m[2], y: +m[1], i: m.index, j: m.index + m[0].length });
  // quitar las que se encimen (se queda la más larga)
  out.sort((a, b) => a.i - b.i || (b.j - b.i) - (a.j - a.i));
  return out.filter((f, k) => !out.some((g, q) => q < k && g.i <= f.i && g.j >= f.j));
};
const ahora = () => new Date();
const isoHoy = () => { const d = ahora(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };

/* ============================================================
   Validaciones (CURP, RFC, CLABE, CP, correo, celular)
   ============================================================ */
const CURP_RE = /^[A-Z]{4}\d{6}[HMX][A-Z]{5}[A-Z0-9]\d$/;
const CURP_DIC = "0123456789ABCDEFGHIJKLMNÑOPQRSTUVWXYZ";
const CURP_EDOS = new Set("AS BC BS CC CL CM CS CH DF DG GT GR HG JC MC MN MS NT NL OC PL QT QR SP SL SR TC TS TL VZ YN ZS NE".split(" "));
const digitoCurp = (c) => { let s = 0; for (let i = 0; i < 17; i++) s += CURP_DIC.indexOf(c[i]) * (18 - i); return (10 - (s % 10)) % 10; };
const curpValida = (c) => CURP_RE.test(c || "") && CURP_EDOS.has(c.slice(11, 13)) && +c[17] === digitoCurp(c);
const A_LETRA = { 0: "O", 1: "I", 2: "Z", 4: "A", 5: "S", 6: "G", 7: "T", 8: "B" }, A_DIGITO = { O: "0", D: "0", Q: "0", U: "0", I: "1", L: "1", Z: "2", S: "5", B: "8", G: "6", T: "7", A: "4" };
/* Confusiones típicas del lector de fotos y de la letra a mano, por tipo de posición */
const ALT_DIG = { O: "0", D: "0", Q: "09", U: "0", C: "0", I: "1", L: "1", J: "1", Z: "27", S: "589", B: "83", G: "690", T: "7", A: "4", E: "83", Y: "4" };
const ALT_LET = { 0: "OD", 1: "IL", 2: "Z", 3: "B", 4: "A", 5: "S", 6: "G", 7: "T", 8: "B", 9: "G" };
function repararCurp(c) {
  const r = [...c].map((ch, i) => (i <= 3 || (i >= 10 && i <= 15)) ? (A_LETRA[ch] ?? ch) : ((i >= 4 && i <= 9) || i === 17) ? (A_DIGITO[ch] ?? ch) : ch);
  if (/[A-Z]/.test(r[16]) && +r.slice(4, 6).join("") > ahora().getFullYear() % 100 && A_DIGITO[r[16]]) r[16] = A_DIGITO[r[16]];
  const simple = r.join("");
  if (c.length !== 18 || curpValida(simple)) return simple;
  // Probar las sustituciones dudosas: se acepta solo si UNA combinación pasa el dígito verificador
  const opciones = [...c].map((ch, i) => {
    const dig = (i >= 4 && i <= 9) || i === 17, let_ = i <= 3 || (i >= 10 && i <= 15);
    if (dig) return /\d/.test(ch) ? [ch] : [...new Set((ALT_DIG[ch] || "").split(""))];
    if (let_) return /[A-Z]/.test(ch) ? [ch] : [...new Set((ALT_LET[ch] || "").split(""))];
    return [...new Set([ch, ...(ALT_DIG[ch] || "").split("")])];
  });
  if (opciones.some((o) => !o.length)) return simple;
  let total = 1; for (const o of opciones) total *= o.length;
  if (total > 512) return simple;
  const validas = [];
  // posición 17: número si nació antes de 2000, letra si nació de 2000 en adelante (regla de RENAPO)
  const sigloOk = (x) => (+x.slice(4, 6) > ahora().getFullYear() % 100) === /\d/.test(x[16]);
  const prueba = (i, acc) => { if (i === 18) { if (curpValida(acc) && sigloOk(acc)) validas.push(acc); return; } for (const o of opciones[i]) prueba(i + 1, acc + o); };
  prueba(0, "");
  return validas.length === 1 ? validas[0] : simple;
}
const fechaDeCurp = (c) => CURP_RE.test(c || "") ? R.iso(+((/\d/.test(c[16]) ? "19" : "20") + c.slice(4, 6)), +c.slice(6, 8), +c.slice(8, 10)) : null;
/** Busca una CURP en un texto (tolera espacios y confusiones letra/número del OCR). */
R.buscarCurp = function (P) {
  const t = P.replace(/[^A-Z0-9Ñ]/g, (c) => (c === " " ? " " : " "));
  const pegado = t.replace(/\s+/g, "");
  const cand = new Set();
  for (const m of t.matchAll(/[A-Z0-9]{4}\s?[0-9OILSBZGTAQDU]{6}\s?[HMX][A-Z0-9]{5}[A-Z0-9]{2}/g)) cand.add(m[0].replace(/\s/g, ""));
  for (let i = 0; i + 18 <= pegado.length; i++) {
    const s = pegado.slice(i, i + 18);
    if (/^[A-Z]{4}/.test(repararCurp(s)) && /^[HMX]$/.test(s[10]) && /^[0-9OILSBZGTAQDU]{6}$/.test(s.slice(4, 10))) cand.add(s);
  }
  let mejor = null;
  for (const c of cand) {
    const r = repararCurp(c);
    if (curpValida(r)) return { curp: r, valida: true, leida: c };
    if (!mejor && CURP_RE.test(r)) mejor = { curp: r, valida: false, leida: c };
  }
  return mejor;
};
const RFC_RE = /^[A-ZÑ&]{4}\d{6}([A-Z0-9]{3})?$/;
const fechaDeRfc = (r) => /^[A-ZÑ&]{4}\d{6}/.test(r || "") ? R.iso(anio(+r.slice(4, 6) > ahora().getFullYear() % 100 ? 1900 + +r.slice(4, 6) : 2000 + +r.slice(4, 6)), +r.slice(6, 8), +r.slice(8, 10)) : null;
/** CLABE: 18 dígitos, el último es verificador (pesos 3, 7, 1). */
const clabeValida = (c) => { if (!/^\d{18}$/.test(c)) return false; const w = [3, 7, 1]; let s = 0; for (let i = 0; i < 17; i++) s += (+c[i] * w[i % 3]) % 10; return (10 - (s % 10)) % 10 === +c[17]; };
const BANCO_CLABE = { "002": "Banamex", "012": "BBVA", "014": "Santander", "021": "HSBC", "030": "BanBajío", "036": "Inbursa", "042": "Mifel", "044": "Scotiabank",
  "058": "Banregio", "059": "Invex", "060": "Bansi", "062": "Afirme", "072": "Banorte", "127": "Banco Azteca", "130": "Compartamos", "132": "Multiva", "136": "Intercam",
  "137": "BanCoppel", "143": "CIBanco", "156": "Sabadell", "166": "Banco del Bienestar", "638": "Nu", "646": "STP", "699": "Fondeadora", "710": "NVIO", "721": "albo",
  "722": "Mercado Pago", "728": "Spin by OXXO" };
const EMAIL_RE = /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/;
const TYPOS = { "gmial.com": "gmail.com", "gamil.com": "gmail.com", "gmail.con": "gmail.com", "gmai.com": "gmail.com", "gmail.com.mx": "gmail.com", "gmal.com": "gmail.com",
  "gmil.com": "gmail.com", "gmaill.com": "gmail.com", "gnail.com": "gmail.com", "gmail.co": "gmail.com", "gmail.cm": "gmail.com", "gmail.om": "gmail.com", "gmail": "gmail.com",
  "hotmial.com": "hotmail.com", "hotmail.con": "hotmail.com", "hotmal.com": "hotmail.com", "hotmai.com": "hotmail.com", "hotmaill.com": "hotmail.com", "hotmil.com": "hotmail.com",
  "homail.com": "hotmail.com", "hotmail.co": "hotmail.com", "hotmail.cm": "hotmail.com", "hotmail": "hotmail.com", "outlok.com": "outlook.com", "outlook.con": "outlook.com",
  "outlook.co": "outlook.com", "outlook": "outlook.com", "yaho.com": "yahoo.com", "yahoo.con": "yahoo.com", "yahoo.com.m": "yahoo.com.mx", "iclod.com": "icloud.com",
  "icloud.con": "icloud.com", "live.con": "live.com", "prodigy.net.m": "prodigy.net.mx" };
const CP_EDO = [[1, 16, "CDMX"], [20, 20, "AGS"], [21, 22, "BC"], [23, 23, "BCS"], [24, 24, "CAMP"], [25, 27, "COAH"], [28, 28, "COL"], [29, 30, "CHIS"], [31, 33, "CHIH"],
  [34, 35, "DGO"], [36, 38, "GTO"], [39, 41, "GRO"], [42, 43, "HGO"], [44, 49, "JAL"], [50, 57, "MEX"], [58, 61, "MICH"], [62, 62, "MOR"], [63, 63, "NAY"], [64, 67, "NL"],
  [68, 71, "OAX"], [72, 75, "PUE"], [76, 76, "QRO"], [77, 77, "QROO"], [78, 79, "SLP"], [80, 82, "SIN"], [83, 85, "SON"], [86, 86, "TAB"], [87, 89, "TAMPS"], [90, 90, "TLAX"],
  [91, 96, "VER"], [97, 97, "YUC"], [98, 99, "ZAC"]];
const NOMBRE_EDO = { CDMX: "Ciudad de México", AGS: "Aguascalientes", BC: "Baja California", BCS: "Baja California Sur", CAMP: "Campeche", COAH: "Coahuila", COL: "Colima",
  CHIS: "Chiapas", CHIH: "Chihuahua", DGO: "Durango", GTO: "Guanajuato", GRO: "Guerrero", HGO: "Hidalgo", JAL: "Jalisco", MEX: "Estado de México", MICH: "Michoacán",
  MOR: "Morelos", NAY: "Nayarit", NL: "Nuevo León", OAX: "Oaxaca", PUE: "Puebla", QRO: "Querétaro", QROO: "Quintana Roo", SLP: "San Luis Potosí", SIN: "Sinaloa",
  SON: "Sonora", TAB: "Tabasco", TAMPS: "Tamaulipas", TLAX: "Tlaxcala", VER: "Veracruz", YUC: "Yucatán", ZAC: "Zacatecas" };
const EDO_RE = [["AGS", /\bAGUASCALIENTES\b|\bAGS\b/], ["BCS", /\bBAJA CALIFORNIA SUR\b|\bB\.? ?C\.? ?S\b/], ["BC", /\bBAJA CALIFORNIA\b(?! SUR)/], ["CAMP", /\bCAMPECHE\b|\bCAMP\b/],
  ["COAH", /\bCOAHUILA\b|\bCOAH\b/], ["COL", /\bCOLIMA\b/], ["CHIS", /\bCHIAPAS\b|\bCHIS\b/], ["CHIH", /\bCHIHUAHUA\b|\bCHIH\b/], ["DGO", /\bDURANGO\b|\bDGO\b/],
  ["GTO", /\bGUANAJUATO\b|\bGTO\b/], ["GRO", /\bGUERRERO\b|\bGRO\b/], ["HGO", /\bHIDALGO\b|\bHGO\b/], ["JAL", /\bJALISCO\b|\bJAL\b/], ["MICH", /\bMICHOACAN\b|\bMICH\b/],
  ["MOR", /\bMORELOS\b|\bMOR\b/], ["NAY", /\bNAYARIT\b|\bNAY\b/], ["NL", /\bNUEVO LEON\b|\bN\.? ?L\b/], ["OAX", /\bOAXACA\b|\bOAX\b/], ["PUE", /\bPUEBLA\b|\bPUE\b/],
  ["QROO", /\bQUINTANA ROO\b|\bQ\.? ?ROO\b/], ["QRO", /\bQUERETARO\b|\bQRO\b/], ["SLP", /\bSAN LUIS POTOSI\b|\bS\.? ?L\.? ?P\b/], ["SIN", /\bSINALOA\b/], ["SON", /\bSONORA\b/],
  ["TAB", /\bTABASCO\b|\bTAB\b/], ["TAMPS", /\bTAMAULIPAS\b|\bTAMPS\b/], ["TLAX", /\bTLAXCALA\b|\bTLAX\b/], ["VER", /\bVERACRUZ\b|\bVER\b/], ["YUC", /\bYUCATAN\b|\bYUC\b/],
  ["ZAC", /\bZACATECAS\b|\bZAC\b/]];
const ALCALDIAS = /\b(IZTAPALAPA|COYOACAN|TLALPAN|GUSTAVO A\.? MADERO|AZCAPOTZALCO|IZTACALCO|TLAHUAC|XOCHIMILCO|MILPA ALTA|MAGDALENA CONTRERAS|CUAJIMALPA|CUAUHTEMOC|BENITO JUAREZ|VENUSTIANO CARRANZA|ALVARO OBREGON|MIGUEL HIDALGO)\b/;
const estadoDeCp = (cp) => { const n = +String(cp).slice(0, 2); return CP_EDO.find(([a, b]) => n >= a && n <= b)?.[2] || null; };
function estadoDeTexto(t) {
  let s = plano(t);
  const cdmx = /\bCDMX\b|\bC\.D\.M\.X\b|CIUDAD DE MEXICO|\bCD\.? DE MEXICO|\bD\.? ?F\b|DISTRITO FEDERAL/.test(s);
  s = s.replace(/CIUDAD DE MEXICO|\bCD\.? DE MEXICO|MEXICO,? D\.? ?F/g, " ")
    .replace(/MIGUEL HIDALGO|DOLORES HIDALGO|HIDALGO DEL PARRAL|CIUDAD HIDALGO|VICENTE GUERRERO|JOSE MARIA MORELOS|MORELOS Y PAVON|VALLE DE GUADALUPE/g, " ");
  const hallados = new Set(EDO_RE.filter(([, re]) => re.test(s)).map(([e]) => e));
  if (cdmx) hallados.add("CDMX");
  if (/\bESTADO DE MEXICO\b|\bEDO\.? ?(DE )?MEX|\bEDOMEX\b|\bMEX\b|\bMEXICO\b/.test(s)) hallados.add("MEX");
  if (!hallados.size && ALCALDIAS.test(plano(t))) hallados.add("CDMX");
  return hallados.size === 1 ? [...hallados][0] : null;
}
function cpNoCuadra(cp, muni) {
  if (!/^\d{5}$/.test(cp || "")) return null;
  const e1 = estadoDeCp(cp); if (!e1) return `el CP ${cp} no existe (ningún CP de México empieza con ${cp.slice(0, 2)})`;
  const e2 = estadoDeTexto(muni);
  return e2 && e2 !== e1 ? `el CP ${cp} es de ${NOMBRE_EDO[e1]}, pero el domicilio dice "${muni}" (${NOMBRE_EDO[e2]}); revisa el CP y el estado` : null;
}
const fechaValida = (s) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || ""); return !!m && +m[1] > 1900 && +m[1] <= ahora().getFullYear() + 1 && !!R.iso(+m[1], +m[2], +m[3]); };
const sinAcentos = (s) => plano(s).replace(/[^A-ZÑ ]/g, " ").split(/\s+/).filter(Boolean);
const mismoNombre = (a, b) => { const A = new Set(sinAcentos(a)), B = sinAcentos(b); if (!A.size || !B.length) return true; return B.filter((x) => A.has(x)).length >= Math.min(2, B.length); };
const curpVsNombre = (curp, nombre) => { const ini = new Set(sinAcentos(nombre).map((w) => w[0])); return [curp[0], curp[2], curp[3]].every((c) => c === "X" || ini.has(c)); };
const montoEnTexto = (monto, texto) => R.montos(texto || "").some((m) => Math.abs(Math.abs(m.v) - monto) < 0.005);
Object.assign(R, { curpValida, repararCurp, fechaDeCurp, digitoCurp, fechaDeRfc, clabeValida, estadoDeCp, estadoDeTexto, cpNoCuadra, mismoNombre, curpVsNombre, fechaValida, NOMBRE_EDO, BANCO_CLABE });

/* ============================================================
   Qué tipo de documento es
   ============================================================ */
const BANCOS = [
  ["BBVA", /\bBBVA\b|\bBANCOMER\b/], ["Santander", /\bSANTANDER\b/], ["Banorte", /\bBANORTE\b/], ["Banamex", /\bBANAMEX\b|\bCITIBANAMEX\b/], ["HSBC", /\bHSBC\b/],
  ["Scotiabank", /\bSCOTIABANK\b|\bSCOTIA\b/], ["Inbursa", /\bINBURSA\b/], ["Banco Azteca", /\bBANCO AZTECA\b|\bAZTECA\b/], ["BanCoppel", /\bBANCOPPEL\b|\bCOPPEL\b/],
  ["Nu", /\bNU MEXICO\b|\bNU BANK\b|\bNUBANK\b|\bCUENTA NU\b|\bNU FINANCIERA\b|\bNU\b(?= ?MEXICO)/], ["Hey Banco", /\bHEY BANCO\b|\bHEY,? BANCO\b/],
  ["Mercado Pago", /\bMERCADO PAGO\b|\bMERCADOPAGO\b/], ["Banregio", /\bBANREGIO\b/], ["Afirme", /\bAFIRME\b/], ["BanBajío", /\bBANBAJIO\b|\bBANCO DEL BAJIO\b/],
  ["Mifel", /\bMIFEL\b/], ["Multiva", /\bMULTIVA\b/], ["Banco del Bienestar", /\bBANCO DEL BIENESTAR\b/], ["Spin by OXXO", /\bSPIN BY OXXO\b|\bSPIN\b/],
  ["Klar", /\bKLAR\b/], ["Ualá", /\bUALA\b/], ["albo", /\bALBO\b/], ["Openbank", /\bOPENBANK\b/], ["Compartamos", /\bCOMPARTAMOS\b/], ["Banco Famsa", /\bFAMSA\b/],
  ["Bansefi", /\bBANSEFI\b/], ["CIBanco", /\bCIBANCO\b/], ["Banca Mifel", /\bBANCA MIFEL\b/], ["Sabadell", /\bSABADELL\b/], ["Intercam", /\bINTERCAM\b/],
  ["Bansí", /\bBANSI\b/], ["Stori", /\bSTORI\b/], ["Revolut", /\bREVOLUT\b/], ["Fondeadora", /\bFONDEADORA\b/], ["Cuenca", /\bCUENCA\b(?= ?(?:TECNOLOGIA|APP|\n|$))/],
  ["Banco Base", /\bBANCO BASE\b/], ["Monex", /\bMONEX\b/], ["Invex", /\bINVEX\b/], ["Ve por Más", /\bVE POR MAS\b|\bBX\+/], ["Banjército", /\bBANJERCITO\b/],
  ["Consubanco", /\bCONSUBANCO\b/], ["Bancrea", /\bBANCREA\b/], ["Actinver", /\bACTINVER\b/], ["Vexi", /\bVEXI\b/],
];
const MARCAS = ["Nissan", "Volkswagen", "VW", "Chevrolet", "Toyota", "Kia", "Hyundai", "Mazda", "Honda", "Ford", "MG", "Chirey", "JAC", "BYD", "Renault", "Peugeot", "SEAT",
  "Cupra", "Suzuki", "Mitsubishi", "Jeep", "RAM", "Dodge", "Chrysler", "Fiat", "BMW", "Audi", "Mercedes-Benz", "Mercedes Benz", "Mercedes", "Mini", "Volvo", "Subaru",
  "GMC", "Buick", "Cadillac", "Lincoln", "Infiniti", "Acura", "Lexus", "Porsche", "Land Rover", "Jaguar", "GWM", "Haval", "Changan", "Omoda", "Jaecoo", "Jetour", "Geely",
  "Great Wall", "Foton", "Isuzu", "Hino", "Tesla", "SEV", "Motornation", "Baic", "Dongfeng", "Exeed", "Zeekr", "Lynk", "Kaiyi", "Soueast"];
const MARCA_RE = new RegExp("\\b(" + MARCAS.map((m) => plano(m).replace(/[-\s]/g, "[-\\s]?")).join("|") + ")\\b");
const PISTAS = {
  ine: [[/INSTITUTO NACIONAL ELECTORAL/, 6], [/INSTITUTO FEDERAL ELECTORAL/, 6], [/CREDENCIAL PARA VOTAR/, 6], [/CLAVE DE ELECTOR/, 4], [/IDMEX/, 6], [/\bSECCION\b/, 1], [/\bVIGENCIA\b/, 1],
    [/ANO DE REGISTRO/, 2], [/\bESTADOS UNIDOS MEXICANOS\b/, 1]],
  estado_cuenta: [[/ESTADO DE CUENTA/, 3], [/SALDO ANTERIOR|SALDO INICIAL|SALDO AL INICIO/, 3], [/DINERO QUE (ENTRO|SALIO)|\bENTRADAS\b.*|SALDO AL FINAL/, 1.5], [/DEPOSITOS|ABONOS/, 1.5], [/RETIROS|CARGOS/, 1.5], [/SALDO FINAL|SALDO AL CORTE|SALDO ACTUAL/, 2],
    [/\bCLABE\b/, 1.5], [/MOVIMIENTOS|DETALLE DE (TUS )?MOVIMIENTOS/, 1.5], [/SALDO PROMEDIO/, 1.5], [/GAT (NOMINAL|REAL)/, 2]],
  solicitud: [[/SOLICITUD/, 3], [/DATOS (GENERALES )?DEL SOLICITANTE|DATOS PERSONALES/, 4], [/REFERENCIAS (PERSONALES|FAMILIARES)/, 3], [/OBLIGADO SOLIDARIO|AVAL|COACREDITADO/, 1.5],
    [/INGRESO (NETO|MENSUAL)/, 1.5], [/ESTADO CIVIL/, 1.5], [/DEPENDIENTES ECONOMICOS|NO\.? DE DEPENDIENTES/, 1.5], [/ANTIGUEDAD/, 1], [/APELLIDO PATERNO/, 2], [/LUGAR DE NACIMIENTO/, 1]],
  cotizacion: [[/COTIZACION|CORRIDA FINANCIERA|PLAN DE FINANCIAMIENTO|PROPUESTA DE COMPRA/, 4], [/ENGANCHE/, 2], [/MENSUALIDAD|PAGO MENSUAL/, 2], [/\bPLAZO\b/, 1],
    [/PRECIO (TOTAL|DE LISTA|CONTADO|DEL VEHICULO|DE LA UNIDAD)|VALOR FACTURA/, 3], [/\bVERSION\b|\bMODELO\b/, 1], [/\bAGENCIA\b|\bDISTRIBUIDOR\b|\bCONCESIONARIO\b/, 1]],
  comprobante_domicilio: [[/\bCFE\b|COMISION FEDERAL DE ELECTRICIDAD|SUMINISTRADOR DE SERVICIOS BASICOS/, 5], [/\bTELMEX\b|TELEFONOS DE MEXICO/, 5], [/\bIZZI\b|\bTOTALPLAY\b|\bMEGACABLE\b|\bAXTEL\b|\bSKY\b/, 4],
    [/\bKWH\b|CONSUMO|LECTURA ACTUAL|MEDIDOR/, 2], [/LIMITE DE PAGO|PAGAR ANTES DE|FECHA LIMITE/, 2], [/PERIODO FACTURADO|PERIODO DE CONSUMO/, 2], [/\bAGUA\b|SACMEX|PREDIAL|NATURGY|GAS NATURAL/, 2],
    [/TOTAL A PAGAR/, 1.5], [/NUMERO DE SERVICIO|NO\.? DE SERVICIO|RMU/, 2], [/CONSTANCIA DE DOMICILIO|COMPROBANTE DE DOMICILIO/, 3]],
};
R.clasificar = function (P, encabezado = "") {
  const pts = {};
  for (const [tipo, reglas] of Object.entries(PISTAS)) pts[tipo] = reglas.reduce((s, [re, p]) => s + (re.test(P) ? p : 0) + (encabezado && re.test(encabezado) ? p * 0.5 : 0), 0);
  if (BANCOS.some(([, re]) => re.test(P))) pts.estado_cuenta += 1.5;
  if (MARCA_RE.test(P)) pts.cotizacion += 1.5;
  if (/\b[A-Z]{4}\d{6}[HM][A-Z]{5}[A-Z0-9]\d\b/.test(P.replace(/\s/g, ""))) pts.ine += 0.5, pts.solicitud += 0.5;
  const [tipo, p] = Object.entries(pts).sort((a, b) => b[1] - a[1])[0];
  return { tipo: p >= 4 ? tipo : "otro", puntos: pts };
};

/* ============================================================
   Utilidades sobre renglones
   ============================================================ */
/** Busca la primera etiqueta de la lista en el renglón; regresa {i, j} o null. */
const buscarEtiqueta = (P, res) => { for (const re of res) { re.lastIndex = 0; const m = re.exec(P); if (m) return { i: m.index, j: m.index + m[0].length, txt: m[0] }; } return null; };
const empiezaConFecha = (P) => /^\s*\d{1,2}\s?[\/\-.\s]\s?(\d{1,2}|[A-Z]{3})\b/.test(P);
const evid = (l) => limpio(l.t).slice(0, 160);

/* ============================================================
   Estado de cuenta
   ============================================================ */
const ETQ_EDO = {
  saldo_inicial: [/SALDO\s+(?:DEL\s+PERIODO\s+)?ANTERIOR/g, /SALDO\s+INICIAL(?:\s+DEL\s+PERIODO)?/g, /SALDO\s+AL\s+INICIO(?:\s+DEL\s+PERIODO)?/g, /SALDO\s+(?:DEL\s+)?MES\s+ANTERIOR/g],
  total_depositos_abonos: [/TOTAL\s+(?:DE\s+)?(?:DEPOSITOS|ABONOS)(?:\s*\/\s*(?:DEPOSITOS|ABONOS))?/g, /(?:\(\s*\+\s*\)\s*)?DEPOSITOS\s*(?:\/|Y)\s*ABONOS(?:\s*\(\s*\+\s*\))?/g,
    /(?:\(\s*\+\s*\)\s*|\+\s*)?(?:DEPOSITOS|ABONOS)(?:\s*\(\s*\+\s*\))?(?!\s*(?:EN\s+EFECTIVO|POR|DE\s+NOMINA))/g, /(?:\(\s*\+\s*\)\s*)?CREDITOS\b/g, /\bENTRADAS\b/g, /DINERO\s+QUE\s+(?:ENTRO|RECIBISTE)/g,
    /(?:TOTAL\s+DE\s+)?\bINGRESOS\b(?!\s+(?:MENSUALES|BRUTOS|NETOS|ANUALES))/g],
  total_retiros_cargos: [/TOTAL\s+(?:DE\s+)?(?:RETIROS|CARGOS)(?:\s*\/\s*(?:RETIROS|CARGOS))?/g, /(?:\(\s*-\s*\)\s*)?RETIROS\s*(?:\/|Y)\s*CARGOS(?:\s*\(\s*-\s*\))?/g,
    /(?:\(\s*-\s*\)\s*|-\s*)?(?:RETIROS|CARGOS)(?:\s*\(\s*-\s*\))?(?!\s*(?:EN\s+EFECTIVO|POR|DE\s+NOMINA|OBJETADOS))/g, /(?:\(\s*-\s*\)\s*)?DEBITOS\b/g, /\bSALIDAS\b/g, /DINERO\s+QUE\s+(?:SALIO|GASTASTE|ENVIASTE)/g,
    /(?:TOTAL\s+DE\s+)?\bEGRESOS\b/g, /(?:TOTAL\s+DE\s+)?\bGASTOS\b(?!\s+DE\s+COBRANZA)/g],
  saldo_final: [/SALDO\s+FINAL(?:\s+DEL\s+PERIODO)?/g, /SALDO\s+AL\s+FINAL(?:\s+DEL\s+PERIODO)?/g, /SALDO\s+AL\s+CORTE/g, /SALDO\s+(?:A\s+LA\s+)?FECHA\s+DE\s+CORTE/g, /SALDO\s+ACTUAL/g, /SALDO\s+NUEVO/g, /NUEVO\s+SALDO/g,
    /SALDO\s+AL\s+(?=\d)/g, /SALDO\s+(?:TOTAL\s+)?(?:AL\s+)?CIERRE/g],
};
const TODAS_EDO = Object.values(ETQ_EDO).flat().map((r) => new RegExp(r.source, "g"));   // copias: no comparten lastIndex con las de arriba
const NO_TOTAL = /PROMEDIO|MINIMO|MAXIMO|BLOQUEADO|RETENIDO|PENDIENTE|COMISION|INTERES|\bISR\b|\bIVA\b|OBJETAD|EN\s+TRANSITO|SBC|SALDO\s+DISPONIBLE\s+PARA|LIMITE/;
/** Candidatos de un campo en una página: monto en el mismo renglón, abajo (columna) o arriba (tarjeta). */
function candidatosEdo(lineas, campo, pag) {
  const out = [];
  const todas = TODAS_EDO;
  lineas.forEach((l, k) => {
    for (const re0 of ETQ_EDO[campo]) {
      const re = new RegExp(re0.source, "g"); let m;
      while ((m = re.exec(l.P))) {
        if (!m[0]) { re.lastIndex++; continue; }
        const i = m.index, j = i + m[0].length;
        const cerca = l.P.slice(Math.max(0, i - 14), Math.min(l.P.length, j + 18));
        let base = 0;
        if (NO_TOTAL.test(cerca)) base -= 3;
        if (empiezaConFecha(l.P)) base -= 3;                          // renglón de movimiento, no resumen
        if (/\bFECHA\b/.test(l.P) && /DESCRIPCION|CONCEPTO|REFERENCIA|DETALLE/.test(l.P)) base -= 2.5;   // encabezado de la tabla de movimientos
        if (/TOTAL/.test(m[0])) base += 0.6;
        if (pag === 0) base += 0.8;
        // siguiente etiqueta en el mismo renglón: el monto debe quedar antes de ella
        let fin = l.P.length;
        for (const r2 of todas) { r2.lastIndex = j; const m2 = r2.exec(l.P); if (m2 && m2.index >= j + 1 && m2.index < fin) fin = m2.index; }
        const mismos = R.montos(l.P).filter((x) => x.i >= j && x.i < fin);
        if (mismos.length) {
          const x = mismos[0];
          out.push({ v: Math.abs(x.v), neg: x.v < 0, s: base + 3 - (mismos.length > 2 ? 0.5 : 0), ev: evid(l), pag, k, loc: `${pag}:${k}:${x.i}` });
        } else {
          const x0 = R.xDe(l, i), x1 = R.xDe(l, j), xc = (x0 + x1) / 2;
          for (const [dk, s0] of [[1, 2.2], [2, 1.2], [-1, 1.5]]) {
            const l2 = lineas[k + dk];
            if (!l2 || Math.abs(l2.y - l.y) > 4 * Math.max(l.h, l2.h)) continue;
            const ms = R.montos(l2.P);
            if (!ms.length || ms.length > 8) continue;
            let mejor = null, md = Infinity;
            for (const x of ms) {
              const a = R.xDe(l2, x.i), b = R.xDe(l2, x.j), c = (a + b) / 2;
              const solapa = b >= x0 - 60 && a <= x1 + 80;
              const d = Math.abs(c - xc);
              if (solapa && d < md) { md = d; mejor = x; }
            }
            if (mejor) { out.push({ v: Math.abs(mejor.v), neg: mejor.v < 0, s: base + s0 - (empiezaConFecha(l2.P) ? 2 : 0), ev: evid(l) + " → " + evid(l2), pag, k, loc: `${pag}:${k + dk}:${mejor.i}` }); break; }
          }
        }
      }
    }
  });
  return out;
}
const cuadran = (a, b, c, d) => Math.abs(a + b - c - d) <= Math.max(1, 0.005 * Math.max(Math.abs(d), 1));
/** Montos que algunos bancos ponen aparte en el resumen y también mueven el saldo. signo: −1 se resta, +1 se suma. */
const ETQ_EXTRA = [["comisiones", -1, /(?:TOTAL\s+(?:DE\s+)?)?COMISIONES?(?:\s+(?:COBRADAS|DEL\s+PERIODO))?/], ["IVA", -1, /\bI\.?\s?V\.?\s?A\.?(?![A-Z])(?:\s+(?:DE|SOBRE)\s+COMISIONES)?/],
  ["ISR retenido", -1, /\bI\.?S\.?R\.?(?![A-Z])(?:\s+RETENIDO)?/], ["intereses", 1, /INTERESES\s+(?:GANADOS|A\s+FAVOR|PAGADOS|NETOS|DEL\s+PERIODO)|RENDIMIENTOS?\s+(?:GANADOS|PAGADOS|DEL\s+PERIODO)/]];
function extrasEdo(paginas) {
  const out = [];
  paginas.forEach((p, pag) => p.lineas.slice(0, 90).forEach((l, k) => {
    if (empiezaConFecha(l.P)) return;
    for (const [nombre, signo, re] of ETQ_EXTRA) {
      const m = re.exec(l.P); if (!m) continue;
      const x = R.montos(l.P).find((y) => y.i >= m.index + m[0].length && y.i - (m.index + m[0].length) < 90);
      if (x && Math.abs(x.v) >= 0.01 && !out.some((o) => o.nombre === nombre && Math.abs(o.v - Math.abs(x.v)) < 0.005)) out.push({ nombre, signo, v: Math.abs(x.v), ev: evid(l), loc: `${pag}:${k}:${x.i}` });
    }
  }));
  return out.slice(0, 6);
}
/** Todos los montos del resumen (renglones que no son movimientos), para encontrar uno calculado. */
function montosResumen(paginas) {
  const out = [];
  paginas.forEach((p, pag) => p.lineas.slice(0, 90).forEach((l, k) => { if (!empiezaConFecha(l.P)) for (const x of R.montos(l.P)) out.push({ v: x.v, ev: evid(l), loc: `${pag}:${k}:${x.i}` }); }));
  return out;
}
/** Elige los cuatro montos del resumen: la combinación que cuadra y tiene más puntos.
 *  Si no cuadra, prueba contando comisiones, IVA, ISR o intereses que vengan aparte; y si falta un monto, lo calcula
 *  con los otros tres y solo lo acepta si ese monto exacto aparece impreso en el resumen. */
function elegirSaldos(cands, extras = [], resumen = []) {
  const top = {};
  for (const k of Object.keys(ETQ_EDO)) {
    const vistos = new Map();
    for (const c of cands[k].sort((a, b) => b.s - a.s)) { const key = c.v.toFixed(2); if (!vistos.has(key)) vistos.set(key, c); }
    top[k] = [...vistos.values()].slice(0, 5);
  }
  const [SI, AB, CA, SF] = ["saldo_inicial", "total_depositos_abonos", "total_retiros_cargos", "saldo_final"].map((k) => top[k]);
  let mejor = null;
  for (const a of SI) for (const b of AB) for (const c of CA) for (const d of SF) {
    if (new Set([a.loc, b.loc, c.loc, d.loc]).size < 4) continue;
    const va = a.neg ? -a.v : a.v, vd = d.neg ? -d.v : d.v;
    if (!cuadran(va, b.v, c.v, vd)) continue;
    const s = a.s + b.s + c.s + d.s;
    if (!mejor || s > mejor.s) mejor = { s, sel: [a, b, c, d] };
  }
  if (mejor) return { cuadra: true, sel: mejor.sel };
  // con comisiones / IVA / ISR / intereses aparte
  const subconjuntos = [];
  for (let mask = 1; mask < 1 << extras.length; mask++) subconjuntos.push(extras.filter((_, i) => mask & (1 << i)));
  for (const a of SI) for (const b of AB) for (const c of CA) for (const d of SF) {
    if (new Set([a.loc, b.loc, c.loc, d.loc]).size < 4) continue;
    const va = a.neg ? -a.v : a.v, vd = d.neg ? -d.v : d.v;
    for (const xs of subconjuntos) {
      if (xs.some((x) => [a.loc, b.loc, c.loc, d.loc].includes(x.loc))) continue;
      const ajuste = xs.reduce((t, x) => t + x.signo * x.v, 0);
      if (!cuadran(va + ajuste, b.v, c.v, vd)) continue;
      const s = a.s + b.s + c.s + d.s - 0.5 * xs.length;
      if (!mejor || s > mejor.s) mejor = { s, sel: [a, b, c, d], extras: xs };
    }
  }
  if (mejor) return { cuadra: true, sel: mejor.sel, extras: mejor.extras };
  // falta uno: calcularlo con los otros tres y buscarlo impreso
  const listas = [SI, AB, CA, SF];
  for (let f = 0; f < 4; f++) {
    const otras = listas.map((l, i) => (i === f ? [null] : l.slice(0, 3)));
    for (const a of otras[0]) for (const b of otras[1]) for (const c of otras[2]) for (const d of otras[3]) {
      const sel = [a, b, c, d], usadas = sel.filter(Boolean);
      if (usadas.length < 3 || new Set(usadas.map((x) => x.loc)).size < 3) continue;
      const v = (x) => (x.neg ? -x.v : x.v);
      const objetivo = [() => v(d) + c.v - b.v, () => v(d) - v(a) + c.v, () => v(a) + b.v - v(d), () => v(a) + b.v - c.v][f]();
      const hallado = resumen.find((x) => Math.abs(Math.abs(x.v) - Math.abs(objetivo)) < 0.005 && !usadas.some((u) => u.loc === x.loc) && Math.abs(objetivo) >= 0.01);
      if (!hallado) continue;
      const s = usadas.reduce((t, x) => t + x.s, 0);
      if (!mejor || s > mejor.s) { const n = { v: Math.abs(objetivo), neg: objetivo < 0, s: 0, ev: `calculado con los otros tres montos; aparece impreso en: ${hallado.ev}`, loc: hallado.loc, calculado: true }; sel[f] = n; mejor = { s, sel: [...sel] }; }
    }
  }
  if (mejor) return { cuadra: true, sel: mejor.sel, calculado: true };
  return { cuadra: false, sel: [SI[0], AB[0], CA[0], SF[0]] };
}
/** Suma de los abonos y cargos de la tabla de movimientos (columnas CARGOS / ABONOS bajo su encabezado). */
const COL_AB = /\b(ABONOS?|DEPOSITOS?|CREDITOS?|ENTRADAS|INGRESOS)\b/, COL_CA = /\b(CARGOS?|RETIROS?|DEBITOS?|SALIDAS|EGRESOS)\b/;
function sumaMovimientos(paginas) {
  let cols = null, ab = 0, ca = 0, nAb = 0, nCa = 0;
  for (const p of paginas) for (const l of p.lineas) {
    const sAb = l.segs.find((sg) => COL_AB.test(plano(sg.t)) && plano(sg.t).length < 25), sCa = l.segs.find((sg) => COL_CA.test(plano(sg.t)) && plano(sg.t).length < 25);
    if (sAb && sCa && sAb !== sCa && /FECHA|SALDO|CONCEPTO|DESCRIPCION|DETALLE|REFERENCIA/.test(l.P)) {
      const sSal = l.segs.find((sg) => /^SALDO(\s+(FINAL|DISPONIBLE|ACTUAL))?$/.test(plano(sg.t)));
      cols = [["ab", sAb], ["ca", sCa], ...(sSal ? [["saldo", sSal]] : [])].map(([k, sg]) => ({ k, x0: sg.x0, x1: sg.x1, xc: (sg.x0 + sg.x1) / 2 }));
      continue;
    }
    if (!cols || !empiezaConFecha(l.P) || /SALDO\s+(ANTERIOR|INICIAL|FINAL|AL\s+CORTE)/.test(l.P)) continue;
    for (const x of R.montos(l.P)) {
      const a = R.xDe(l, x.i), b = R.xDe(l, x.j), c = (a + b) / 2;
      let mejor = null, md = Infinity;
      for (const col of cols) { const d = Math.min(Math.abs(b - col.x1), Math.abs(c - col.xc), Math.abs(a - col.x0)); if (d < md) { md = d; mejor = col; } }
      if (!mejor || md > 45) continue;
      if (mejor.k === "ab") { ab += Math.abs(x.v); nAb++; } else if (mejor.k === "ca") { ca += Math.abs(x.v); nCa++; }
    }
  }
  return cols && nAb + nCa ? { ab: Math.round(ab * 100) / 100, ca: Math.round(ca * 100) / 100, nAb, nCa } : null;
}
const TARJETA = [/TARJETA\s+DE\s+CREDITO/, /LIMITE\s+DE\s+CREDITO/, /PAGO\s+MINIMO/, /PAGO\s+PARA\s+NO\s+GENERAR\s+INTERESES/, /CREDITO\s+DISPONIBLE/, /FECHA\s+LIMITE\s+DE\s+PAGO/];
/** Período del estado de cuenta. */
function periodoEdo(lineas) {
  const L = lineas.slice(0, 80);
  for (const l of L) {                                       // "del 1 al 30 de septiembre de 2026"
    const m = new RegExp(`\\bDEL\\s+(\\d{1,2})\\s+AL\\s+(\\d{1,2})\\s+DE\\s+${MES_RE}\\s+(?:DE(?:L)?\\s+)?(\\d{4})`).exec(l.P);
    if (m) { const mm = MESES[m[3]], y = +m[4], ini = R.iso(y, mm, +m[1]), fin = R.iso(y, mm, +m[2]); if (ini && fin && ini <= fin) return { inicio: ini, fin, ev: evid(l) }; }
  }
  for (let k = 0; k < L.length; k++) {
    const P = L[k].P + (L[k + 1] && /PERIODO|DEL\s*$|AL\s*$/.test(L[k].P) ? "   " + L[k + 1].P : "");
    const clave = /PERIODO|\bDEL\b|\bCORTE\b|\bAL\b|COMPRENDIDO/.test(P);
    if (!clave && k > 40) continue;
    const fs = R.fechas(P);
    for (let q = 0; q + 1 < fs.length; q++) {
      const entre = P.slice(fs[q].j, fs[q + 1].i);
      if (!/^\s*(AL|A|-|–|—|HASTA|Y)\s*$/.test(entre)) continue;
      const a = { ...fs[q] }, b = { ...fs[q + 1] };
      if (!b.y && a.y) b.y = a.y;
      if (!a.y && b.y) a.y = a.m > b.m ? b.y - 1 : b.y;
      const ini = R.iso(a.y, a.m, a.d), fin = R.iso(b.y, b.m, b.d);
      const dias = ini && fin ? (Date.parse(fin) - Date.parse(ini)) / 86400000 : -1;
      if (ini && fin && dias >= 0 && (clave || (dias >= 20 && dias <= 40))) return { inicio: ini, fin, ev: evid(L[k]) };
    }
  }
  for (const l of L) {
    if (!/FECHA\s+DE\s+CORTE|CORTE\s+AL|SALDO\s+AL\s+CORTE|AL\s+DIA/.test(l.P)) continue;
    const f = R.fechas(l.P).find((x) => x.y);
    if (f) { const fin = R.iso(f.y, f.m, f.d); if (fin) return { inicio: null, fin, ev: evid(l) }; }
  }
  for (const l of L) {
    const m = new RegExp(`PERIODO[^A-Z0-9]{0,6}${MES_RE}\\s*(?:DE\\s+|DEL\\s+)?(\\d{4})`).exec(l.P);
    if (m) { const mm = MESES[m[1]], y = +m[2]; return { inicio: R.iso(y, mm, 1), fin: R.iso(y, mm, diasMes(y, mm)), ev: evid(l) }; }
  }
  return null;
}
function bancoEdo(lineas, todo) {
  const cuenta = {};
  lineas.forEach((l, k) => {
    for (const [b, re] of BANCOS) if (re.test(l.P) && !empiezaConFecha(l.P) && !/SPEI|TRANSFERENCIA|TRASPASO|ENVIADO|RECIBIDO|PAGO\s+A/.test(l.P)) cuenta[b] = (cuenta[b] || 0) + (k < 25 ? 3 : 1);
  });
  const clabe = clabeEdo(lineas);
  if (clabe && BANCO_CLABE[clabe.slice(0, 3)]) { const b = BANCO_CLABE[clabe.slice(0, 3)]; cuenta[b] = (cuenta[b] || 0) + 4; }
  const orden = Object.entries(cuenta).sort((a, b) => b[1] - a[1]);
  if (!orden.length) {          // sin nombre en el encabezado: el que más aparezca fuera de los movimientos (un SPEI de otro banco no cuenta)
    const fuera = todo.split("\n").filter((t) => !empiezaConFecha(t) && !/SPEI|TRANSFERENCIA|TRASPASO|ENVIADO|RECIBIDO|PAGO\s+A|\bREF\b/.test(t)).join("\n");
    for (const [b, re] of BANCOS) if (re.test(fuera)) return b;
    return null;
  }
  return orden[0][0];
}
function clabeEdo(lineas) {
  for (const l of lineas.slice(0, 120)) {
    if (!/CLABE/.test(l.P)) continue;
    const d = l.P.slice(l.P.indexOf("CLABE")).replace(/[^\d]/g, "");
    for (let i = 0; i + 18 <= d.length; i++) if (clabeValida(d.slice(i, i + 18))) return d.slice(i, i + 18);
  }
  return null;
}
function cuentaEdo(lineas) {
  const re = /(?:NO\.?|NUM\.?|NUMERO|N°|#)\s*(?:DE\s+)?(?:CUENTA|CONTRATO|TARJETA)\s*[:#.]?\s*([*X\d][\d\s*X-]{2,26}\d)|\bCUENTA\s*(?:NO\.?|NUM\.?)?\s*[:#]?\s*([*X\d][\d\s*X-]{2,26}\d)/;
  for (const l of lineas.slice(0, 120)) {
    if (/CLABE/.test(l.P) && !/CUENTA/.test(l.P.replace(/CLABE.*$/, ""))) continue;
    const m = re.exec(l.P);
    if (m) { const d = (m[1] || m[2]).replace(/[^\d]/g, ""); if (d.length >= 4) return { v: d.slice(-4), ev: evid(l) }; }
  }
  const c = clabeEdo(lineas);
  if (c) return { v: c.slice(13, 17), ev: "CLABE " + c, deClabe: true };
  return null;
}
const NO_NOMBRE = /\b(ESTADO|CUENTA|BANCO|BANCA|BBVA|BANCOMER|SANTANDER|BANORTE|BANAMEX|HSBC|SCOTIA\w*|INBURSA|AZTECA|COPPEL|BANCOPPEL|MERCADO|HEY|NU|BANREGIO|AFIRME|PERIODO|FECHA|CORTE|PAGINA|HOJA|SUCURSAL|CLIENTE|NUMERO|RFC|CLABE|MONEDA|NACIONAL|PESOS|RESUMEN|SALDO|SALDOS|DEPOSITOS|RETIROS|ABONOS|CARGOS|TOTAL|MOVIMIENTOS|DETALLE|INFORMACION|COMISIONES|AHORRO|NOMINA|DEBITO|CREDITO|TARJETA|PRODUCTO|CONTRATO|GRUPO|FINANCIERO|FINANCIERA|INSTITUCION|MULTIPLE|S\.?A\.?|C\.?V\.?|MEXICO|DOMICILIO|COLONIA|COL|CALLE|AV|AVENIDA|CP|DELEGACION|MUNICIPIO|ALCALDIA|CDMX|LIBRETON|BASICA|PLUS|CLASICA|EFECTIVO|INVERSION|GAT|CAT|IVA|ISR|TASA|CONSULTA|CONSULTAS|SERVICIO|SERVICIOS|ATENCION|UNIDAD|ESPECIALIZADA|LINEA|INTERNET|APP|PERSONA|FISICA|MORAL|ACTIVIDAD|EMPRESARIAL|CUENTAHABIENTE|TITULAR|NOMBRE|OPERACION|DESCRIPCION|CONCEPTO|REFERENCIA|LIQUIDACION|DIVISA|ENVIO|PROMEDIO|MINIMO|CREDITOS|DISPOSICIONES|INTERESES|PAGOS|BENEFICIARIO|ORDENANTE|CODIGO|POSTAL|TELEFONO|LADA|CIUDAD|ESTADOS|UNIDOS|MEXICANOS|REPUBLICA|ENTIDAD|CONDUSEF|IPAB|UNE|DATOS|GENERALES|OTROS|PRODUCTOS|VISTA|CHEQUES|DOLARES|NIVEL|PREMIER|PREFERENTE|SELECT|PRIORITY|ADVANCE|SUPER|DIGITAL|CUENTAS|ENLACE|TRANSFERENCIAS|NETKEY|PORTAL|CERRADA|PRIVADA|PRIV|ANDADOR|CALZADA|BOULEVARD|BLVD|PROLONGACION|CAMINO|CARRETERA|MANZANA|LOTE|EDIFICIO|DEPTO|INTERIOR|EXTERIOR|NORTE|SUR|ORIENTE|PONIENTE|CENTRO|SECTOR|UNIDAD|HABITACIONAL|FRACCIONAMIENTO|RESIDENCIAL|PUEBLO|BARRIO|EJIDO|RANCHO|SAN|SANTA|SANTO)\b/;
function nombrePersona(P) {
  if (/\d/.test(P)) return null;                                     // un nombre no lleva números (un domicilio sí)
  const t = limpio(P.replace(/[^A-ZÑ.' ]/g, " "));
  if (!t) return null;
  const w = t.split(" ").filter(Boolean);
  if (w.length < 2 || w.length > 7) return null;
  if (w.some((x) => x.replace(/[.']/g, "").length < 2 && !/^(Y|E)$/.test(x))) return null;
  if (NO_NOMBRE.test(t)) return null;
  if (w.filter((x) => !/^(DE|DEL|LA|LAS|LOS|Y|E|VDA\.?|MC)$/.test(x)).length < 2) return null;
  return t.replace(/\.$/, "");
}
/** ¿Estos renglones (los primeros segmentos) parecen un domicilio? */
const DOM_RE = /\bCOL\b|COLONIA|CALLE|\bAV\b|AVENIDA|#|\bNO\.?\s*\d|\bC\.?\s?P\.?\s*\d{5}|\b\d{5}\b|\bMZ\b|\bLT\b|PRIV|CERRADA|ANDADOR|FRACC|DEPTO|\bINT\b|\bEXT\b|\bBARRIO\b|\bU\.?\s?H\b/;
function pareceDomicilio(ls) {
  const t = ls.map((l) => plano(l.segs[0]?.t || l.t));
  return t.some((x) => DOM_RE.test(x) && /\d/.test(x)) || (t.filter((x) => DOM_RE.test(x)).length >= 1 && t.some((x) => /^[A-Z].*\b\d{1,5}\b/.test(x)));
}
/** Titular: etiqueta "Nombre/Titular/Cliente" o el renglón de nombre que va arriba del domicilio. */
function titularEdo(lineas) {
  const top = lineas.slice(0, Math.min(lineas.length, 45));
  for (let k = 0; k < top.length; k++) {
    const m = /(?:NOMBRE\s+DEL\s+(?:CLIENTE|TITULAR|CUENTAHABIENTE)|TITULAR(?:\s+DE\s+LA\s+CUENTA)?|CLIENTE|NOMBRE)\s*[:]\s*(.+)$/.exec(top[k].P);
    if (m) { const n = nombrePersona(m[1].split(/\s{3,}/)[0]); if (n) return { v: n, ev: evid(top[k]), s: 5 }; }
    if (/^(NOMBRE|TITULAR|CLIENTE)(\s+DEL\s+CLIENTE)?\s*:?\s*$/.test(top[k].P.trim()) && top[k + 1]) { const n = nombrePersona(top[k + 1].P); if (n) return { v: n, ev: evid(top[k]) + " → " + evid(top[k + 1]), s: 5 }; }
  }
  let mejor = null;
  top.forEach((l, k) => {
    for (const sg of l.segs) {
      const n = nombrePersona(plano(sg.t));
      if (!n) continue;
      let s = 1 - k * 0.02;
      if (pareceDomicilio(top.slice(k + 1, k + 4))) s += 2.5;
      if (/^[A-ZÑ .']+$/.test(sg.t)) s += 0.5;
      if (!mejor || s > mejor.s) mejor = { v: n, ev: evid(l), s };
    }
  });
  return mejor && mejor.s >= 2 ? mejor : null;
}
/** Parte un PDF en estados de cuenta (uno por período). */
function partirEstados(paginas) {
  const grupos = [];
  for (const pg of paginas) {
    const per = periodoEdo(pg.lineas);
    const tieneResumen = pg.lineas.slice(0, 60).some((l) => /SALDO\s+(ANTERIOR|INICIAL)/.test(l.P));
    const ult = grupos[grupos.length - 1];
    if (!ult || (per && ult.per && per.fin !== ult.per.fin && tieneResumen) || (per && !ult.per && tieneResumen && ult.paginas.length > 1)) grupos.push({ per, paginas: [pg] });
    else { ult.paginas.push(pg); if (!ult.per && per) ult.per = per; }
  }
  return grupos;
}
R.leerEstados = function (paginas) {
  const todo = paginas.map((p) => p.lineas.map((l) => l.P).join("\n")).join("\n");
  return partirEstados(paginas).map((g) => {
    const lineas = g.paginas.flatMap((p) => p.lineas);
    const cands = {};
    for (const k of Object.keys(ETQ_EDO)) cands[k] = g.paginas.flatMap((p, i) => candidatosEdo(p.lineas, k, i));
    const el = elegirSaldos(cands, extrasEdo(g.paginas), montosResumen(g.paginas));
    let [si, ab, ca, sf] = el.sel;
    const mov = sumaMovimientos(g.paginas);
    const cerca = (a, b) => Math.abs(a - b) <= Math.max(1, 0.002 * Math.abs(b));
    // sin total de abonos en el resumen (o no cuadra): se usa la suma de la tabla de movimientos si con ella cuadran los saldos
    let deMovs = false;
    if ((!el.cuadra || !ab) && mov?.nAb && si && sf) {
      const vSi = si.neg ? -si.v : si.v, vSf = sf.neg ? -sf.v : sf.v, vCa = ca && el.cuadra ? ca.v : mov.ca;
      if (cuadran(vSi, mov.ab, vCa, vSf)) { ab = { v: mov.ab, s: 0, ev: `suma de ${mov.nAb} abono(s) de la tabla de movimientos (el resumen no trae el total)` }; if (!ca || !el.cuadra) ca = { v: mov.ca, s: 0, ev: `suma de ${mov.nCa} cargo(s) de la tabla de movimientos` }; deMovs = true; }
    }
    const top = g.paginas[0].lineas.slice(0, 70).map((l) => l.P).join("\n");
    const tarjeta = TARJETA.filter((re) => re.test(top)).length >= 2;
    const per = g.per || periodoEdo(lineas);
    const tit = titularEdo(g.paginas[0].lineas), cta = cuentaEdo(lineas);
    const banco = bancoEdo(g.paginas[0].lineas, todo);
    const sec = {
      banco, titular: tit?.v || null, cuenta_terminacion: cta?.v || null,
      periodo_inicio: per?.inicio || null, periodo_fin: per?.fin || null,
      saldo_inicial: si ? (si.neg ? -si.v : si.v) : null, total_depositos_abonos: ab ? ab.v : null,
      total_retiros_cargos: ca ? ca.v : null, saldo_final: sf ? (sf.neg ? -sf.v : sf.v) : null,
      evidencia_total: ab?.ev || null, suma_abonos_movimientos: mov?.nAb ? mov.ab : null,
      tarjeta_credito: tarjeta || undefined,
    };
    const ev = { banco: banco ? "nombre del banco en el encabezado" : null, titular: tit?.ev, cuenta_terminacion: cta?.ev, periodo_fin: per?.ev, saldo_inicial: si?.ev,
      total_depositos_abonos: ab?.ev, total_retiros_cargos: ca?.ev, saldo_final: sf?.ev };
    const conf = {};
    const cuadra = el.cuadra || deMovs;
    for (const [k, x] of [["saldo_inicial", si], ["total_depositos_abonos", ab], ["total_retiros_cargos", ca], ["saldo_final", sf]]) conf[k] = sec[k] == null ? null : cuadra && !x?.calculado && !(deMovs && x === ab) ? "alta" : "media";
    conf.titular = tit ? (tit.s >= 4 ? "alta" : "media") : null;
    conf.periodo_fin = per ? "alta" : null;
    const dudas = [];
    if (!cuadra && [si, ab, ca, sf].every(Boolean)) dudas.push("los cuatro montos del resumen no cuadran (inicial + abonos − cargos ≠ final); revisa el resumen del estado de cuenta");
    if (el.extras?.length) dudas.push(`los saldos cuadran contando aparte: ${el.extras.map((x) => `${x.nombre} ${MXN.format(x.v)}`).join(", ")}`);
    if (deMovs) dudas.push(`el resumen no trae el total de abonos: se sumaron los ${mov.nAb} abonos de la tabla de movimientos (con eso los saldos cuadran)`);
    const calc = [["saldo inicial", si], ["total de abonos", ab], ["total de cargos", ca], ["saldo final", sf]].find(([, x]) => x?.calculado);
    if (calc) dudas.push(`el ${calc[0]} no tenía etiqueta clara: se calculó con los otros tres montos y ese monto aparece impreso en el resumen`);
    if (cuadra && !deMovs && mov && ab && ca && mov.nAb >= 3 && cerca(mov.ca, ca.v) && !cerca(mov.ab, ab.v))
      dudas.push(`la suma de los abonos de la tabla de movimientos (${MXN.format(mov.ab)}) no es igual al total del resumen (${MXN.format(ab.v)}); compara el resumen con los movimientos`);
    if (tarjeta) dudas.push("es estado de cuenta de TARJETA DE CRÉDITO: sus pagos y abonos no son ingresos del cliente; no entra al promedio");
    if (cta?.deClabe) dudas.push("la terminación de la cuenta salió de la CLABE");
    const n = g.paginas.length;
    const abVerificado = cuadra && !deMovs && mov && ab && mov.nAb >= 1 && cerca(mov.ab, ab.v);
    return { tipo: "estado_cuenta", descripcion: `Estado de cuenta ${tarjeta ? "de tarjeta de crédito " : ""}${banco || ""} ${per?.fin ? per.fin.slice(0, 7) : ""}`.replace(/\s+/g, " ").trim() + (n > 1 ? ` (${n} páginas)` : ""),
      legible: true, estado_cuenta: sec, dudas, evidencia: ev, confianza: conf, cuadra, abVerificado };
  });
};

/* ============================================================
   Pares etiqueta → valor (formularios y documentos con etiquetas)
   ============================================================ */
/** Campos llenados de un formulario PDF (anotaciones de pdf.js), con la etiqueta impresa más cercana,
 *  el texto de arriba (para saber si es "lugar de nacimiento", "referencias"…) y en orden de lectura.
 *  Descarta valores dañados (miles de caracteres de basura) y casillas de marcar. */
R.camposFormulario = function (anots, items, alto) {
  const et = items.filter((it) => (it.str || "").trim().length > 1 && it.transform && Math.abs(it.transform[1]) < 0.5 * Math.abs(it.transform[0]))
    .map((it) => ({ s: limpio(it.str), x: it.transform[4], y: it.transform[5], w: it.width || 0 }));
  const generico = (n) => !n || /^(text|texto|campo|field|check ?box|dropdown|combo|list|radio|undefined)[\s_-]*\d*$/i.test(n.trim());
  const cercana = (r) => {
    let arriba = null, ma = Infinity, izq = null, mi = Infinity;
    for (const e of et) if (e.x < r[2] && e.x + e.w > r[0] - 2 && e.y >= r[1] - 2 && e.y <= r[3] + 16) { const d = Math.abs(e.y - r[3]) + Math.abs(e.x - r[0]) * 0.3; if (d < ma) { ma = d; arriba = e; } }
    for (const e of et) { const d = r[0] - (e.x + e.w); if (e.y >= r[1] - 3 && e.y <= r[3] + 3 && d >= -2 && d < 160 && d < mi) { mi = d; izq = e; } }
    if (izq && (!arriba || arriba.y - r[3] > 6)) return izq;       // etiqueta a la izquierda en el mismo renglón gana a un título lejano de arriba
    return arriba || izq;
  };
  const out = [];
  for (const a of anots || []) {
    if (a.subtype !== "Widget" || a.fieldType === "Btn" || a.fieldType === "Sig" || !Array.isArray(a.rect)) continue;
    let v = Array.isArray(a.fieldValue) ? a.fieldValue.join(", ") : a.fieldValue;
    v = v == null ? "" : limpio(String(v));
    if (!v || v === "Off" || /^selecciona/i.test(v) || v.length > 300 || /Ã.|Â./.test(v)) continue;
    const r = a.rect, c = cercana(r), etiqueta = limpio(a.alternativeText || c?.s || (generico(a.fieldName) ? "" : a.fieldName) || "campo sin etiqueta");
    const arriba = et.filter((e) => e !== c && e.y > r[3] && e.y <= r[3] + 34 && e.x < r[2] - 4 && e.x + e.w > r[0] + 4).map((e) => e.s).join(" ");
    out.push({ etiqueta, nombre: a.fieldName || "", valor: v, x: r[0], y: alto - r[3], arriba });
  }
  return out.sort((a, b) => Math.abs(a.y - b.y) > 4 ? a.y - b.y : a.x - b.x);
};
/** De los renglones: "Etiqueta: valor" en el mismo renglón, o la etiqueta arriba y el valor abajo (casillas). */
R.paresTexto = function (lineas) {
  const out = [];
  lineas.forEach((l, k) => {
    for (const sg of l.segs) {
      const m = /^([A-ZÁÉÍÓÚÑa-záéíóúñ.()/ #°-]{2,60}?)\s*:\s*(.+)$/.exec(sg.t);
      if (m) out.push({ etiqueta: limpio(m[1]), valor: limpio(m[2]), x0: sg.x0, x1: sg.x1, y: l.y, k, ev: evid(l) });
    }
  });
  return out;
};
/** Valor debajo de una etiqueta (la casilla de abajo), usando columnas. */
R.valorDebajo = function (lineas, k, x0, x1) {
  for (const dk of [1, 2]) {
    const l2 = lineas[k + dk];
    if (!l2 || l2.y - lineas[k].y > 3.5 * Math.max(lineas[k].h, l2.h)) break;
    const sg = l2.segs.filter((s) => s.x1 >= x0 - 8 && s.x0 <= x1 + Math.max(40, (x1 - x0)));
    if (sg.length) return { valor: limpio(sg.map((s) => s.t).join(" ")), ev: evid(lineas[k]) + " → " + evid(l2) };
  }
  return null;
};

/* ============================================================
   Solicitud de crédito
   ============================================================ */
const SECCIONES = [["solicitante", /DATOS\s+(?:GENERALES\s+)?DEL\s+SOLICITANTE|DATOS\s+PERSONALES|DATOS\s+DEL\s+CLIENTE|\bSOLICITANTE\b|DATOS\s+GENERALES/],
  ["empleo", /EMPLEO|PROFESION\s+O\s+NEGOCIO|DATOS\s+LABORALES|INFORMACION\s+LABORAL|ACTIVIDAD\s+ECONOMICA|DATOS\s+DEL\s+TRABAJO|DATOS\s+DE\s+SU\s+EMPLEO/],
  ["referencias", /\bREFERENCIAS?\b/], ["conyuge", /CONYUGE|ESPOSO\(?A\)?\s+DEL\s+SOLICITANTE/],
  ["otro", /OBLIGADO\s+SOLIDARIO|\bAVAL\b|COACREDITADO|CO-?SOLICITANTE|APODERADO|BENEFICIARIO|PERSONA\s+MORAL|CARGO\s+DIRECTO|DATOS\s+DEL\s+VEHICULO|DATOS\s+DEL\s+CREDITO|AUTORIZACION|DECLARACIONES|CONSULTA\s+DE/]];
const ETQ_SOL = {
  primer_nombre: /^(PRIMER\s+)?NOMBRE\(?S?\)?(\s+DEL\s+SOLICITANTE)?$|^NOMBRES?$|^PRIMER\s+NOMBRE$/,
  segundo_nombre: /^SEGUNDO\s+NOMBRE/,
  apellido_paterno: /^(PRIMER\s+)?APELLIDO\s+PATERNO|^PRIMER\s+APELLIDO|^APELLIDO\s+1/,
  apellido_materno: /^(SEGUNDO\s+)?APELLIDO\s+MATERNO|^SEGUNDO\s+APELLIDO|^APELLIDO\s+2/,
  nombre_completo: /^NOMBRE\s+COMPLETO|^NOMBRE\s+DEL\s+(SOLICITANTE|CLIENTE|ACREDITADO)|^NOMBRE\s*\(?\s*(APELLIDO|NOMBRE)|^NOMBRE\(?S?\)?\s+Y\s+APELLIDOS|^APELLIDOS?\s+Y\s+NOMBRES?|^NOMBRE\s+Y\s+APELLIDOS?/,
  correo: /E-?\s?MAIL|CORREO(\s+ELECTRONICO)?/,
  celular: /CELULAR|MOVIL|WHATS\s?APP|\bCEL\b\.?/,
  telefono: /TELEFONO|\bTEL\b\.?|LADA/,
  calle_numero: /^(DIRECCION|DOMICILIO)(\s*\(?\s*CALLE\s+Y\s+N(UMERO|O\.?)\s*\)?)?$|CALLE\s+Y\s+N(UMERO|O)|^CALLE$|^DOMICILIO\s+PARTICULAR|^DIRECCION\s*\(|^CALLE\s*,/,
  num_ext: /^(NO\.?|NUM\.?|NUMERO)\s+(EXT|EXTERIOR)/, num_int: /^(NO\.?|NUM\.?|NUMERO)\s+(INT|INTERIOR)/,
  colonia: /^COLONIA|^COL\.?$|^FRACCIONAMIENTO|^COLONIA\s*\/\s*FRACC/,
  cp: /^C\.?\s?P\.?$|CODIGO\s+POSTAL/,
  municipio: /DELEGACION|MUNICIPIO|ALCALDIA/,
  ciudad: /^CIUDAD$|^POBLACION|^LOCALIDAD/,
  estado: /^ESTADO$|^ENTIDAD(\s+FEDERATIVA)?$/,
  curp: /^CURP/, rfc: /^R\.?\s?F\.?\s?C\.?/,
  fecha_nacimiento: /FECHA\s+(?:DE\s+)?NACIMIENTO|F\.?\s*NAC|^NACIMIENTO$/,
  dia: /^DIA$/, mes: /^MES$/, anio: /^ANO$/,
};
/** Para cada campo del formulario, su sección (solicitante, referencias…) según el título más cercano arriba. */
function seccionDe(titulos, pag, y) {
  let s = "solicitante";
  for (const t of titulos) if (t.pag < pag || (t.pag === pag && t.y <= y + 2)) s = t.sec;
  return s;
}
function titulosDe(paginas) {
  const t = [];
  paginas.forEach((p, pag) => p.lineas.forEach((l) => {
    for (const sg of l.segs) {
      const P = plano(sg.t);
      if (P.length > 70 || P.length < 5) continue;
      for (const [sec, re] of SECCIONES) if (re.test(P) && !/:/.test(P)) { t.push({ pag, y: l.y, sec, txt: P }); break; }
    }
  }));
  return t.sort((a, b) => a.pag - b.pag || a.y - b.y);
}
/** Todos los pares etiqueta→valor de la solicitud: campos del formulario PDF + texto. */
function paresSolicitud(paginas) {
  const titulos = titulosDe(paginas), pares = [];
  paginas.forEach((p, pag) => {
    for (const c of p.campos || []) pares.push({ etq: plano(c.etiqueta).replace(/[:*]+\s*$/, "").trim(), arriba: plano(c.arriba || ""), valor: c.valor, pag, y: c.y, x: c.x, ev: `campo «${c.etiqueta}»: ${c.valor}`, fuente: "campo", conf: "alta" });
    if (!(p.campos || []).length) {
      for (const q of R.paresTexto(p.lineas)) pares.push({ etq: plano(q.etiqueta).replace(/[:*]+\s*$/, "").trim(), arriba: "", valor: q.valor, pag, y: q.y, x: q.x0, ev: q.ev, fuente: "texto", conf: p.ocr ? "baja" : "alta" });
      // "Etiqueta      valor" en el mismo renglón, sin dos puntos (columnas, celdas de Excel o Word)
      p.lineas.forEach((l) => {
        l.segs.forEach((sg, i) => {
          const P = plano(sg.t).replace(/[:*]+$/, "").trim(), sig = l.segs[i + 1];
          if (!sig || /:/.test(sg.t) || P.length > 45 || !Object.values(ETQ_SOL).some((re) => re.test(P))) return;
          if (Object.values(ETQ_SOL).some((re) => re.test(plano(sig.t).replace(/[:*]+$/, "").trim()))) return;
          pares.push({ etq: P, arriba: "", valor: sig.t, pag, y: l.y, x: sg.x0, ev: evid(l), fuente: "texto", conf: p.ocr ? "baja" : "alta" });
        });
      });
      // etiqueta sola en su casilla y valor debajo
      p.lineas.forEach((l, k) => {
        for (const sg of l.segs) {
          const P = plano(sg.t).replace(/[:*]+$/, "").trim();
          if (P.length > 45 || !Object.values(ETQ_SOL).some((re) => re.test(P))) continue;
          const v = R.valorDebajo(p.lineas, k, sg.x0, sg.x1);
          if (v && !Object.values(ETQ_SOL).some((re) => re.test(plano(v.valor)))) pares.push({ etq: P, arriba: "", valor: v.valor, pag, y: l.y, x: sg.x0, ev: v.ev, fuente: "texto", conf: p.ocr ? "baja" : "media" });
        }
      });
    }
  });
  for (const q of pares) {
    q.sec = seccionDe(titulos, q.pag, q.y);
    if (/NACIMIENTO|NACIONALIDAD/.test(q.arriba) && /^(PAIS|ESTADO|CIUDAD|ENTIDAD|MUNICIPIO|LUGAR|DELEGACION)/.test(q.etq)) q.sec = "nacimiento";
  }
  return pares;
}
/** Correo dentro de un valor. Si el lector de fotos leyó la @ como 0, O, Q o ©, se reconstruye con los dominios conocidos. */
const DOMINIOS = "gmail|hotmail|outlook|yahoo|live|icloud|prodigy|msn|aol|protonmail|me|telmex|infinitum";
R.correoEn = function (v) {
  const t = String(v || "").replace(/\s+/g, "");
  const m = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.exec(t);
  if (m) return m[0];
  const k = new RegExp(`^([A-Za-z0-9._%+-]+?)[0OQ©ª&(eaoc]((?:${DOMINIOS})\\.[A-Za-z.]{2,8})$`).exec(t.replace(new RegExp(`^.*?([A-Za-z0-9._%+-]+[0OQ©ª&(eaoc](?:${DOMINIOS})\\.[A-Za-z.]{2,8}).*$`, "i"), "$1"));
  if (k) return Object.assign(new String(`${k[1]}@${k[2]}`), { reconstruido: t });
  const u = /^([a-z0-9._%+-]{2,})[0OQ©]([a-z][a-z0-9-]*(?:\.[a-z0-9-]+)*\.[a-z]{2,})$/.exec(t);
  if (u) return Object.assign(new String(`${u[1]}@${u[2]}`), { reconstruido: t });
  return null;
};
const valorUtil = (v) => { const P = plano(v).trim(); return P && !/^(N\/?A|NA|NINGUNO|NO APLICA|-+|\.+|_+|X)$/.test(P); };
R.leerSolicitud = function (paginas) {
  const pares = paresSolicitud(paginas).filter((q) => valorUtil(q.valor));
  const de = (campo, secs = ["solicitante"], extra) => pares.filter((q) => secs.includes(q.sec) && ETQ_SOL[campo].test(q.etq) && (!extra || extra(q)));
  const uno = (campo, secs, extra) => de(campo, secs, extra)[0] || null;
  const sec = {}, ev = {}, conf = {}, dudas = [];
  const poner = (k, q, v = q?.valor) => { if (q && v != null && v !== "") { sec[k] = v; ev[k] = q.ev; conf[k] = q.conf; } };
  // Nombre: completo o por partes
  const nc = uno("nombre_completo");
  const partes = ["primer_nombre", "segundo_nombre", "apellido_paterno", "apellido_materno"].map((c) => uno(c, ["solicitante"], c === "primer_nombre" ? (q) => !ETQ_SOL.segundo_nombre.test(q.etq) && !/APELLIDO/.test(q.etq) : null));
  if (partes[0] && (partes[2] || partes[3])) {
    sec.nombre_completo = limpio(partes.filter(Boolean).map((q) => q.valor).join(" ")).toUpperCase();
    ev.nombre_completo = partes.filter(Boolean).map((q) => q.ev).join(" · "); conf.nombre_completo = partes[0].conf;
  } else if (nc) poner("nombre_completo", nc, limpio(nc.valor));
  else if (partes[0]) poner("nombre_completo", partes[0], limpio(partes[0].valor));
  // Correo: personal; si no, del trabajo (marcado)
  const correoDe = (qs) => qs.map((q) => ({ q, c: R.correoEn(q.valor) })).find((x) => x.c);
  let cr = correoDe(de("correo", ["solicitante"], (q) => !/TRABAJO|EMPRESA|LABORAL|OFICINA/.test(q.etq)));
  if (!cr) { cr = correoDe(de("correo", ["solicitante", "empleo"])); if (cr) dudas.push("correo: es el del trabajo (no venía correo personal)"); }
  if (cr) { poner("correo", cr.q, String(cr.c).toLowerCase()); if (cr.c.reconstruido) { conf.correo = "baja"; dudas.push(`correo: el lector leyó «${cr.c.reconstruido}»; la @ se reconstruyó como ${String(cr.c).toLowerCase()} (revísalo)`); } }
  // Celular: móvil del solicitante; si no, teléfono particular (marcado)
  const telDe = (qs) => qs.map((q) => ({ q, d: q.valor.replace(/\D/g, "") })).find((x) => x.d.length >= 10);
  let cel = telDe(de("celular", ["solicitante"]));
  if (!cel) { cel = telDe(de("telefono", ["solicitante"], (q) => !/OFICINA|TRABAJO|EMPRESA|RECADOS/.test(q.etq))); if (cel) dudas.push("celular: se tomó el teléfono particular (no venía celular)"); }
  if (cel) poner("telefono_celular", cel.q, cel.d.slice(-10));
  // Domicilio
  const calle = uno("calle_numero", ["solicitante"], (q) => !/ANTERIOR|EMPRESA|TRABAJO/.test(q.etq));
  if (calle) {
    let v = limpio(calle.valor);
    const ne = uno("num_ext"), ni = uno("num_int");
    if (ne && !v.includes(ne.valor)) v += " " + ne.valor;
    if (ni) v += " INT " + ni.valor;
    poner("calle_numero", calle, v);
  }
  poner("colonia", uno("colonia"), uno("colonia") && limpio(uno("colonia").valor));
  const cp = de("cp").map((q) => ({ q, d: (/\b\d{5}\b/.exec(q.valor) || [])[0] })).find((x) => x.d);
  if (cp) poner("cp", cp.q, cp.d);
  const mun = uno("municipio"), edo = uno("estado", ["solicitante"], (q) => !/CIVIL/.test(q.etq)), ciu = uno("ciudad");
  const muni = [mun?.valor, ciu && ciu.valor !== mun?.valor ? ciu.valor : null, edo?.valor].filter(Boolean).map(limpio).join(", ");
  if (muni) { sec.municipio_estado = muni; ev.municipio_estado = [mun, ciu, edo].filter(Boolean).map((q) => q.ev).join(" · "); conf.municipio_estado = (mun || edo).conf; }
  // CURP y RFC (en sus campos o en cualquier valor del solicitante)
  const curpQ = uno("curp") || pares.find((q) => q.sec === "solicitante" && R.buscarCurp(plano(q.valor)));
  if (curpQ) { const c = R.buscarCurp(plano(curpQ.valor)); poner("curp", curpQ, c ? c.curp : plano(curpQ.valor).replace(/[^A-Z0-9]/g, "")); }
  const rfcQ = uno("rfc");
  if (rfcQ) poner("rfc", rfcQ, plano(rfcQ.valor).replace(/[^A-Z0-9Ñ&]/g, ""));
  // Fecha de nacimiento: completa o en casillas día / mes / año
  const fn = uno("fecha_nacimiento");
  if (fn) {
    const f = R.fechas(plano(fn.valor)).find((x) => x.y);
    if (f) poner("fecha_nacimiento", fn, R.iso(f.y, f.m, f.d));
    else {
      const dia = /^\d{1,2}$/.test(fn.valor.trim()) ? fn : uno("dia");
      const mes = pares.find((q) => q.sec !== "otro" && ETQ_SOL.mes.test(q.etq) && Math.abs(q.y - fn.y) < 25 && q.pag === fn.pag);
      const an = pares.find((q) => q.sec !== "otro" && ETQ_SOL.anio.test(q.etq) && Math.abs(q.y - fn.y) < 25 && q.pag === fn.pag);
      if (dia && mes && an) {
        const mm = /^\d+$/.test(mes.valor.trim()) ? +mes.valor : MESES[plano(mes.valor).trim().slice(0, 3)];
        const iso = R.iso(anio(an.valor.trim()), mm, +dia.valor);
        if (iso) { sec.fecha_nacimiento = iso; ev.fecha_nacimiento = [fn, mes, an].map((q) => q.ev).join(" · "); conf.fecha_nacimiento = fn.conf; }
      }
    }
  }
  if (!sec.fecha_nacimiento && sec.curp && curpValida(sec.curp)) { sec.fecha_nacimiento = fechaDeCurp(sec.curp); ev.fecha_nacimiento = "de la CURP"; conf.fecha_nacimiento = "media"; }
  return { tipo: "solicitud", descripcion: "Solicitud de crédito", legible: true, solicitud: sec, dudas, evidencia: ev, confianza: conf };
};

/* ============================================================
   INE (frente: texto del OCR; reverso: renglones de lectura mecánica IDMEX)
   ============================================================ */
const MRZ_PESOS = [7, 3, 1];
const mrzDigito = (s) => { let t = 0; for (let i = 0; i < s.length; i++) { const c = s[i]; const v = c === "<" ? 0 : /\d/.test(c) ? +c : c.charCodeAt(0) - 55; t += v * MRZ_PESOS[i % 3]; } return t % 10; };
/** Lee los 3 renglones del reverso (IDMEX…). */
R.leerMRZ = function (texto) {
  const L = plano(texto).split(/\n/).map((l) => l.replace(/\s+/g, "").replace(/[«‹(]/g, "<").replace(/[^A-Z0-9<]/g, "")).filter((l) => l.length >= 20 && /</.test(l));
  const i1 = L.findIndex((l) => /^I[DO0]MEX/.test(l) || /IDMEX/.test(l));
  if (i1 < 0 || !L[i1 + 1]) return null;
  const l2 = L[i1 + 1].replace(/O/g, "0"), l3 = L[i1 + 2] || "";
  const m = /^(\d{6})(\d)([MFH<])(\d{6})(\d)MEX/.exec(l2.replace(/^[^0-9]*/, ""));
  if (!m) return null;
  const nac = m[1], okNac = mrzDigito(nac) === +m[2];
  const y = anio(+nac.slice(0, 2) > ahora().getFullYear() % 100 ? 1900 + +nac.slice(0, 2) : 2000 + +nac.slice(0, 2));
  const fecha = R.iso(y, +nac.slice(2, 4), +nac.slice(4, 6));
  const vig = 2000 + +m[4].slice(0, 2);
  let nombre = null;
  const n3 = l3.replace(/0/g, "O").replace(/1/g, "I").replace(/5/g, "S").replace(/8/g, "B");
  const p = n3.split("<<");
  if (p.length >= 2) {
    const ap = p[0].split("<").filter(Boolean), nom = p.slice(1).join("<").split("<").filter(Boolean);
    if (ap.length && nom.length) nombre = [...nom, ...ap].join(" ");
  }
  return { fecha_nacimiento: fecha, fechaVerificada: okNac, vigencia: vig, sexo: m[3] === "<" ? null : m[3], nombre, ev: [L[i1], l2, l3].join(" / ") };
};
R.leerINE = function (paginas) {
  const lineas = paginas.flatMap((p) => p.lineas), todo = lineas.map((l) => l.t).join("\n"), P = plano(todo);
  const sec = {}, ev = {}, conf = {}, dudas = [];
  const mrz = R.leerMRZ(todo);
  const reverso = !!mrz || (/IDMEX/.test(P) && !/DOMICILIO/.test(P));
  // CURP
  const cu = R.buscarCurp(P);
  if (cu) { sec.curp = cu.curp; ev.curp = cu.leida === cu.curp ? `CURP ${cu.curp}` : `se leyó ${cu.leida}`; conf.curp = cu.valida ? "alta" : "baja";
    if (cu.leida !== cu.curp && cu.valida) dudas.push(`CURP: el lector leyó «${cu.leida}» y se corrigió a ${cu.curp} (así pasa el dígito verificador)`); }
  // Fecha de nacimiento
  const iF = lineas.findIndex((l) => /FECHA\s*DE\s*NACIMIENTO|NACIMIENTO/.test(l.P));
  if (iF >= 0) {
    const f = R.fechas([lineas[iF].P, lineas[iF + 1]?.P || ""].join("   ")).find((x) => x.y && x.y < ahora().getFullYear() - 10);
    if (f) { sec.fecha_nacimiento = R.iso(f.y, f.m, f.d); ev.fecha_nacimiento = evid(lineas[iF]); conf.fecha_nacimiento = "media"; }
  }
  if (cu?.valida) {
    const fc = fechaDeCurp(cu.curp);
    if (!sec.fecha_nacimiento) { sec.fecha_nacimiento = fc; ev.fecha_nacimiento = "de la CURP"; conf.fecha_nacimiento = "alta"; }
    else if (sec.fecha_nacimiento === fc) conf.fecha_nacimiento = "alta";
  }
  if (mrz?.fecha_nacimiento && mrz.fechaVerificada) {
    if (!sec.fecha_nacimiento) { sec.fecha_nacimiento = mrz.fecha_nacimiento; ev.fecha_nacimiento = "renglones IDMEX del reverso"; conf.fecha_nacimiento = "alta"; }
  }
  // Vigencia
  const vg = /VIGENCIA[^0-9]{0,12}((?:19|20)\d{2})\s*[-–]?\s*((?:20)\d{2})?/.exec(P) || /\b(20\d{2})\s*-\s*(20\d{2})\b/.exec(P);
  if (vg) { sec.vigencia = +(vg[2] || vg[1]); ev.vigencia = vg[0]; conf.vigencia = "media"; }
  else if (mrz?.vigencia) { sec.vigencia = mrz.vigencia; ev.vigencia = "renglones IDMEX del reverso"; conf.vigencia = "media"; }
  // Nombre: renglones entre NOMBRE y DOMICILIO (apellido paterno, materno, nombres)
  const iN = lineas.findIndex((l) => /\bNOMBRE\b/.test(l.P)), iD = lineas.findIndex((l) => /\bDOMICILIO\b/.test(l.P));
  if (iN >= 0) {
    const fin = iD > iN ? iD : iN + 4, partes = [];
    const enN = limpio(lineas[iN].P.replace(/.*\bNOMBRE\b/, ""));
    if (nombrePalabras(enN)) partes.push(nombrePalabras(enN));
    for (let k = iN + 1; k < fin && partes.length < 4; k++) { const n = nombrePalabras(lineas[k].P.replace(/\b(SEXO|EDAD)\b.*$/, "")); if (n) partes.push(n); }
    if (partes.length > 3 && cu?.valida) {               // sobra un renglón: quedarse con los 3 seguidos que cuadran con la CURP
      for (let q = 0; q + 3 <= partes.length; q++) { const [a, b, c] = partes.slice(q, q + 3); if (curpVsNombre(cu.curp, `${c} ${a} ${b}`) && cu.curp[0] === a[0] && cu.curp[2] === b[0]) { partes.splice(0, partes.length, a, b, c); break; } }
    }
    if (partes.length >= 2) {
      const [pat, mat, ...nom] = partes.length >= 3 ? partes : [partes[0], "", partes[1]];
      const nombre = limpio([nom.join(" "), pat, mat].join(" "));
      sec.nombre_completo = nombre; ev.nombre_completo = partes.join(" / "); conf.nombre_completo = "media";
      if (cu?.valida && curpVsNombre(cu.curp, nombre)) conf.nombre_completo = "alta";
    }
  }
  if (!sec.nombre_completo && mrz?.nombre) { sec.nombre_completo = mrz.nombre; ev.nombre_completo = "renglones IDMEX del reverso"; conf.nombre_completo = "media"; }
  // Domicilio: renglones después de DOMICILIO (calle, colonia y CP, municipio y estado)
  if (iD >= 0) {
    const dom = [];
    const enD = limpio(lineas[iD].t.replace(/.*DOMICILIO/i, ""));
    if (enD.length > 3) dom.push(enD);
    for (let k = iD + 1; k < lineas.length && dom.length < 3; k++) {
      if (/CLAVE\s*DE\s*ELECTOR|CURP|ANO\s*DE\s*REGISTRO|FECHA\s*DE\s*NAC|SECCION|VIGENCIA/.test(lineas[k].P)) break;
      const t = limpio(lineas[k].P.replace(/\b(SEXO|EDAD)\b.*$/, ""));
      if (t.length > 3) dom.push(t);
    }
    if (dom.length) {
      for (let q = 0; q < dom.length; q++) dom[q] = dom[q].replace(/\bC\s?D\s?[O0]\s?M\s?X\b/g, "CDMX");
      const cpL = dom.findIndex((x) => /\b\d{5}\b/.test(x));
      const cpv = cpL >= 0 ? /\b(\d{5})\b/.exec(dom[cpL])[1] : null;
      if (cpv) { sec.cp = cpv; conf.cp = "media"; }
      const tieneCalle = dom.length >= 3 || (cpL > 0);
      if (tieneCalle && cpL !== 0) { sec.calle_numero = dom[0]; conf.calle_numero = "media"; }
      const colL = cpL >= 0 ? cpL : tieneCalle ? 1 : 0;
      if (dom[colL]) { sec.colonia = limpio(dom[colL].replace(/\b\d{5}\b/, "")).replace(/^COL(ONIA)?\.?\s+/, "COL "); conf.colonia = "media"; }
      const mun = dom[colL + 1] || null;
      if (mun) { sec.municipio_estado = mun; conf.municipio_estado = "media"; }
      ev.calle_numero = ev.colonia = ev.cp = ev.municipio_estado = dom.join(" / ");
    }
  }
  const desc = reverso && !sec.nombre_completo ? "INE reverso" : reverso ? "INE (frente y reverso)" : "INE frente";
  if (!reverso && !cu) dudas.push("no se pudo leer la CURP; revisa la foto (que no tenga reflejo y esté de frente)");
  return { tipo: "ine", descripcion: desc, legible: true, ine: sec, dudas, evidencia: ev, confianza: conf, mrz };
};
function nombrePalabras(P) {
  const t = limpio(plano(P).replace(/[^A-ZÑ ]/g, " "));
  const w = t.split(" ").filter((x) => x.length >= 2 || /^(Y|E)$/.test(x));
  if (!w.some((x) => x.length >= 3)) return null;                  // restos sueltos del lector ("SA", "E")
  if (!w.length || w.length > 5 || /\b(NOMBRE|DOMICILIO|CLAVE|ELECTOR|CURP|SEXO|EDAD|FECHA|INSTITUTO|NACIONAL|ELECTORAL|CREDENCIAL|VOTAR|MEXICO)\b/.test(t)) return null;
  return w.join(" ");
}

/* ============================================================
   Cotización
   ============================================================ */
R.leerCotizacion = function (paginas) {
  const lineas = paginas.flatMap((p) => p.lineas);
  const sec = {}, ev = {}, conf = {}, dudas = [];
  // Marca y modelo
  let mm = null;
  for (const l of lineas) {
    const m = MARCA_RE.exec(l.P);
    if (!m) continue;
    const etq = /\b(VEHICULO|UNIDAD|AUTO|AUTOMOVIL|MODELO|VERSION|DESCRIPCION|MARCA)\b/.test(l.P);
    const s = (etq ? 3 : 1) - (/AGENCIA|DISTRIBUIDOR|FINANCIAL|FINANCE|CREDITO|S\.A\./.test(l.P) ? 2 : 0);
    if (!mm || s > mm.s) mm = { l, m, s };
  }
  if (mm) {
    const marca = MARCAS.find((x) => new RegExp("^" + plano(x).replace(/[-\s]/g, "[-\\s]?") + "$").test(mm.m[1])) || mm.m[1];
    sec.marca = marca === "VW" ? "Volkswagen" : marca;
    const sg = mm.l.segs.find((x) => MARCA_RE.test(plano(x.t))) || { t: mm.l.t };
    const mi = MARCA_RE.exec(plano(sg.t));
    let resto = limpio(sg.t.slice(mi.index + mi[0].length)).replace(/^[:\-–\s]+/, "");
    resto = resto.replace(/\b(MODELO|MOD\.?|A[NÑ]O|MY)\b\s*:?\s*((19|20)\d{2})?.*$/i, "").replace(/\$.*$/, "").trim();
    const yFin = /\s((?:19|20)\d{2})$/.exec(resto);
    if (yFin) { resto = resto.slice(0, yFin.index).trim(); if (!sec.anio) { sec.anio = +yFin[1]; ev.anio = evid(mm.l); conf.anio = "alta"; } }
    if (resto.length >= 2) { sec.modelo = resto; ev.modelo = evid(mm.l); conf.modelo = mm.s >= 3 ? "alta" : "media"; }
    ev.marca = evid(mm.l); conf.marca = "alta";
  }
  for (const l of lineas) {
    if (sec.modelo) break;
    for (const sg of l.segs) {
      const m = /^(?:MODELO|VERSION|SUBMARCA|LINEA)\s*:\s*(.+)$/.exec(plano(sg.t));
      if (m && !/^(19|20)\d{2}$/.test(m[1].trim())) { sec.modelo = limpio(sg.t.slice(sg.t.indexOf(":") + 1)); ev.modelo = evid(l); conf.modelo = "alta"; break; }
    }
  }
  // Año modelo
  const yMax = ahora().getFullYear() + 2;
  for (const l of lineas) {
    if (sec.anio && conf.anio === "alta") break;
    const m = /\b(?:ANO\s*(?:MODELO)?|MODELO|MY|MOD\.?)\s*:?\s*((?:19|20)\d{2})\b/.exec(l.P);
    if (m && +m[1] >= 2000 && +m[1] <= yMax) { sec.anio = +m[1]; ev.anio = evid(l); conf.anio = "alta"; break; }
  }
  if (!sec.anio && mm) { const m = /\b(20\d{2})\b/.exec(mm.l.P); if (m && +m[1] <= yMax) { sec.anio = +m[1]; ev.anio = evid(mm.l); conf.anio = "media"; } }
  // Precio del auto
  const ETQ_PRECIO = /PRECIO\s+(?:TOTAL|DE\s+LISTA|CONTADO|DE\s+CONTADO|DEL\s+VEHICULO|DE\s+LA\s+UNIDAD|DEL\s+AUTO|PUBLICO|UNITARIO|FINAL)|VALOR\s+(?:FACTURA|DE\s+LA\s+UNIDAD|DEL\s+VEHICULO|COMERCIAL)|^PRECIO\b|\bPRECIO\s*:/;
  const NO_PRECIO = /ENGANCHE|MENSUAL|PAGO|FINANCIAR|COMISION|SEGURO|INTERES|PLAZO|TASA|CAT\b|IVA\b|APERTURA|ACCESORIO|BONO|DESCUENTO|RESIDUAL|DEPOSITO/;
  let pr = null;
  lineas.forEach((l, k) => {
    const m = ETQ_PRECIO.exec(l.P);
    if (!m || NO_PRECIO.test(l.P.slice(0, m.index + m[0].length + 4))) return;
    let ps = R.precios(l.P.slice(m.index + m[0].length));
    if (!ps.length && lineas[k + 1]) ps = R.precios(lineas[k + 1].P);
    const v = ps.map((x) => x.v).find((v) => v >= 50000 && v <= 15000000);
    if (v) { const s = /TOTAL|FINAL/.test(m[0]) ? 3 : /FACTURA|CONTADO/.test(m[0]) ? 2.5 : /LISTA|PUBLICO/.test(m[0]) ? 2 : 1; if (!pr || s > pr.s) pr = { v, s, ev: evid(l) }; }
  });
  if (pr) { sec.precio = pr.v; ev.precio = pr.ev; conf.precio = pr.s >= 2 ? "alta" : "media"; }
  // Cliente
  const cl = lineas.find((l) => /\b(CLIENTE|NOMBRE DEL CLIENTE|ATENCION|ESTIMAD[OA]\(?A?\)?)\s*:?\s+[A-Z]/.test(l.P));
  if (cl) { const n = nombrePersona(cl.P.replace(/^.*?(CLIENTE|ATENCION|ESTIMAD[OA]\(?A?\)?)\s*:?\s*/, "").split(/\s{3,}/)[0]); if (n) { sec.cliente_nombre = n; ev.cliente_nombre = evid(cl); conf.cliente_nombre = "media"; } }
  if (!sec.precio) dudas.push("no se encontró el precio del auto (Precio total / de lista / valor factura)");
  return { tipo: "cotizacion", descripcion: `Cotización ${[sec.marca, sec.modelo].filter(Boolean).join(" ")}`.trim(), legible: true, cotizacion: sec, dudas, evidencia: ev, confianza: conf };
};

/* ============================================================
   Comprobante de domicilio
   ============================================================ */
const EMISORES = [["CFE", /\bCFE\b|COMISION FEDERAL DE ELECTRICIDAD|SUMINISTRADOR DE SERVICIOS BASICOS/], ["Telmex", /\bTELMEX\b|TELEFONOS DE MEXICO/], ["Izzi", /\bIZZI\b/],
  ["Totalplay", /\bTOTALPLAY\b/], ["Megacable", /\bMEGACABLE\b/], ["Axtel", /\bAXTEL\b/], ["Telcel", /\bTELCEL\b/], ["AT&T", /\bAT&T\b|\bAT ?& ?T\b/], ["Naturgy", /\bNATURGY\b|GAS NATURAL/],
  ["SACMEX (agua)", /SACMEX|SISTEMA DE AGUAS/], ["Agua", /\bAGUA\b/], ["Predial", /\bPREDIAL\b/], ["SKY", /\bSKY\b/]];
R.leerComprobante = function (paginas) {
  const lineas = paginas.flatMap((p) => p.lineas), P = lineas.map((l) => l.P).join("\n");
  const sec = {}, ev = {}, conf = {}, dudas = [];
  const em = EMISORES.find(([, re]) => re.test(P));
  if (em) { sec.emisor = em[0]; conf.emisor = "alta"; }
  // Titular: etiqueta o el primer nombre de persona arriba del domicilio
  let tit = null;
  for (let k = 0; k < Math.min(60, lineas.length); k++) {
    const m = /(?:NOMBRE|TITULAR|CLIENTE|USUARIO|SUSCRIPTOR)\s*:\s*(.+)$/.exec(lineas[k].P);
    if (m) { const n = nombrePersona(m[1].split(/\s{3,}/)[0]); if (n) { tit = { v: n, k, ev: evid(lineas[k]) }; break; } }
  }
  if (!tit) {
    for (let k = 0; k < Math.min(60, lineas.length); k++) {
      for (const sg of lineas[k].segs) {
        const n = nombrePersona(plano(sg.t));
        if (n && /\d/.test(lineas[k + 1]?.P || "")) { tit = { v: n, k, ev: evid(lineas[k]) }; break; }
      }
      if (tit) break;
    }
  }
  if (tit) { sec.titular = tit.v; ev.titular = tit.ev; conf.titular = "media"; }
  // Domicilio: renglones debajo del titular hasta el CP
  const ini = tit ? tit.k + 1 : 0;
  let cpK = -1;
  for (let k = ini; k < Math.min(ini + 8, lineas.length); k++) if (/\bC\.?\s?P\.?\s*\d{5}\b|\b\d{5}\b/.test(lineas[k].P)) { cpK = k; break; }
  if (cpK < 0) for (let k = 0; k < lineas.length; k++) if (/\bC\.?\s?P\.?\s*:?\s*\d{5}\b/.test(lineas[k].P)) { cpK = k; break; }
  if (cpK >= 0) {
    const cp = (/\bC\.?\s?P\.?\s*:?\s*(\d{5})\b/.exec(lineas[cpK].P) || /\b(\d{5})\b/.exec(lineas[cpK].P))[1];
    sec.cp = cp; conf.cp = "media"; ev.cp = evid(lineas[cpK]);
    const dom = lineas.slice(ini, cpK + 2).map((l) => limpio(l.segs[0]?.t || l.t)).filter((x) => x && !nombrePersona(plano(x)));
    if (tit && dom.length) {
      sec.calle_numero = dom[0].replace(/\bC\.?\s?P\.?.*$/i, "").trim() || null;
      const col = dom.find((x, i) => i > 0 && /\bCOL\b|COLONIA|FRACC|BARRIO|U\.?\s?H\b/i.test(plano(x))) || dom[1];
      if (col) sec.colonia = limpio(col.replace(/\bC\.?\s?P\.?\s*:?\s*\d{5}\b/i, "").replace(/\b\d{5}\b/, ""));
      const mun = dom.find((x) => estadoDeTexto(x) || ALCALDIAS.test(plano(x)));
      if (mun) sec.municipio_estado = limpio(mun.replace(/\bC\.?\s?P\.?\s*:?\s*\d{5}\b/i, ""));
      ev.calle_numero = ev.colonia = ev.municipio_estado = dom.join(" / ");
      conf.calle_numero = conf.colonia = conf.municipio_estado = "media";
    }
  }
  // Fecha: emisión; si no, fin del periodo facturado; si no, límite de pago
  const fechaEtq = (re) => { for (const l of lineas) { const m = re.exec(l.P); if (!m) continue; const fs = R.fechas(l.P.slice(m.index)).filter((x) => x.y); if (fs.length) return { f: fs, l }; } return null; };
  const emi = fechaEtq(/FECHA\s+DE\s+(EMISION|EXPEDICION|FACTURACION|CORTE)/), per = fechaEtq(/PERIODO\s+(FACTURADO|DE\s+CONSUMO|DE\s+FACTURACION)|PERIODO\s*:/),
    lim = fechaEtq(/LIMITE\s+DE\s+PAGO|PAGAR\s+ANTES\s+DE|FECHA\s+LIMITE|VENCIMIENTO/);
  const usa = emi ? [emi, emi.f[0]] : per ? [per, per.f[per.f.length - 1]] : lim ? [lim, lim.f[0]] : null;
  if (usa) { sec.fecha_emision = R.iso(usa[1].y, usa[1].m, usa[1].d); ev.fecha_emision = evid(usa[0].l); conf.fecha_emision = "alta";
    if (!emi && per) dudas.push("fecha: se usó el fin del periodo facturado"); else if (!emi && !per) dudas.push("fecha: se usó la fecha límite de pago"); }
  return { tipo: "comprobante_domicilio", descripcion: `Comprobante de domicilio${sec.emisor ? " " + sec.emisor : ""}`, legible: true, comprobante_domicilio: sec, dudas, evidencia: ev, confianza: conf };
};

/* ============================================================
   Leer un archivo: separar documentos y aplicar la regla de cada uno
   ============================================================ */
/** paginas: [{lineas, campos?, ocr?}] → documentos. Junta páginas seguidas del mismo tipo. */
R.leerDocumentos = function (paginas) {
  if (R.pareceXfa(paginas)) return [{ tipo: "otro", xfa: true, descripcion: "Formulario XFA (Adobe LiveCycle)", legible: true,
    dudas: ["es un formulario XFA y no trae datos que se puedan leer aquí. Ábrelo en Adobe Acrobat Reader, usa Imprimir → «Microsoft Print to PDF» (o «Guardar como PDF») y sube ese PDF nuevo"] }];
  const tipos = paginas.map((p) => {
    const sin = p.lineas.filter((l) => !empiezaConFecha(l.P));        // los movimientos («PAGO CFE», «TELMEX») no dicen qué documento es
    if (p.xfa) { const c = R.clasificar(sin.map((l) => l.P).join("\n")); return c.tipo === "otro" ? { tipo: "solicitud", puntos: c.puntos } : c; }   // los formularios XFA casi siempre son solicitudes
    return R.clasificar(sin.map((l) => l.P).join("\n") + "\n" + (p.campos || []).map((c) => plano(c.etiqueta)).join("\n"), sin.slice(0, 15).map((l) => l.P).join("\n"));
  });
  // páginas sin tipo claro siguen al documento anterior (anexos, movimientos, letra chica)
  const grupos = [];
  paginas.forEach((p, i) => {
    const t = tipos[i].tipo, ult = grupos[grupos.length - 1];
    if (ult && (t === "otro" || t === ult.tipo) && !(t === "ine" && ult.tipo === "ine" && ult.paginas.length >= 2)) ult.paginas.push(p);
    else if (t === "otro" && !ult) grupos.push({ tipo: "otro", paginas: [p] });
    else grupos.push({ tipo: t, paginas: [p] });
  });
  const docs = [];
  for (const g of grupos) {
    if (g.tipo === "estado_cuenta") docs.push(...R.leerEstados(g.paginas));
    else if (g.tipo === "solicitud") docs.push(R.leerSolicitud(g.paginas));
    else if (g.tipo === "ine") docs.push(R.leerINE(g.paginas));
    else if (g.tipo === "cotizacion") docs.push(R.leerCotizacion(g.paginas));
    else if (g.tipo === "comprobante_domicilio") docs.push(R.leerComprobante(g.paginas));
    else docs.push({ tipo: "otro", descripcion: "No reconocido", legible: true, dudas: [] });
  }
  return docs;
};

/* ============================================================
   Revisar cada documento (mismas verificaciones que la versión con IA)
   ============================================================ */
function revisarIdentidad(i, p) {
  if (i.curp) {
    i.curp = i.curp.replace(/[\s-]/g, "").toUpperCase();
    if (i.curp.length === 18 && !curpValida(i.curp)) { const r = repararCurp(i.curp); if (r !== i.curp && curpValida(r)) { p.push(`CURP: se leyó "${i.curp}" y se corrigió a ${r} (así pasa el dígito verificador)`); i.curp = r; } }
    if (!CURP_RE.test(i.curp)) p.push(`CURP "${i.curp}" no tiene formato válido (${i.curp.length} caracteres; deben ser 18: 4 letras, 6 números, H o M, 5 letras, 1 letra o número y 1 número)`);
    else {
      if (!CURP_EDOS.has(i.curp.slice(11, 13))) p.push(`CURP ${i.curp}: "${i.curp.slice(11, 13)}" no es una clave de estado válida`);
      else if (+i.curp[17] !== digitoCurp(i.curp)) p.push(`la CURP ${i.curp} no pasa el dígito verificador (con esos 17 caracteres terminaría en ${digitoCurp(i.curp)})`);
      const fc = fechaDeCurp(i.curp);
      if (i.fecha_nacimiento && fc !== i.fecha_nacimiento) p.push(`fecha de nacimiento ${i.fecha_nacimiento} no coincide con la CURP (${fc})`);
      else if (!i.fecha_nacimiento) i.fecha_nacimiento = fc;
      if (i.nombre_completo && !curpVsNombre(i.curp, i.nombre_completo)) p.push(`la CURP ${i.curp} no corresponde a las iniciales del nombre "${i.nombre_completo}"`);
    }
  }
  if (i.fecha_nacimiento && !fechaValida(i.fecha_nacimiento)) p.push(`fecha de nacimiento "${i.fecha_nacimiento}" no es válida`);
  else if (i.fecha_nacimiento) {
    const [y, m, d] = i.fecha_nacimiento.split("-").map(Number), hoy = ahora();
    const edad = hoy.getFullYear() - y - ((hoy.getMonth() + 1 < m || (hoy.getMonth() + 1 === m && hoy.getDate() < d)) ? 1 : 0);
    if (edad < 18 || edad > 85) p.push(`la edad calculada (${edad} años) es poco común; revisa la fecha de nacimiento`);
  }
  if (i.rfc) {
    i.rfc = i.rfc.replace(/[\s-]/g, "").toUpperCase();
    if (!RFC_RE.test(i.rfc)) p.push(`RFC "${i.rfc}" no tiene formato válido (4 letras, 6 números de la fecha y 3 de homoclave)`);
    else {
      const fr = fechaDeRfc(i.rfc);
      if (i.fecha_nacimiento && fechaValida(i.fecha_nacimiento) && fr !== i.fecha_nacimiento) p.push(`el RFC ${i.rfc} dice nacimiento ${fr}, pero la fecha de nacimiento es ${i.fecha_nacimiento}`);
      else if (!i.fecha_nacimiento && fechaValida(fr)) i.fecha_nacimiento = fr;
      if (i.curp && i.curp.length >= 10 && i.curp.slice(0, 10) !== i.rfc.slice(0, 10)) p.push(`el RFC ${i.rfc} y la CURP ${i.curp} no coinciden en los primeros 10 caracteres`);
    }
  }
}
R.validar = function (d) {
  const p = [];
  if (d.ine) {
    const i = d.ine;
    revisarIdentidad(i, p);
    if (i.vigencia && i.vigencia < ahora().getFullYear()) p.push(`la INE venció en ${i.vigencia}`);
    if (i.cp) { const x = cpNoCuadra(i.cp, i.municipio_estado); if (x) p.push(x); }
  }
  if (d.solicitud) {
    const s = d.solicitud;
    revisarIdentidad(s, p);
    if (s.correo) {
      s.correo = s.correo.replace(/\s/g, "").toLowerCase().replace(/,/g, ".").replace(/\.+$/, "").replace(/\.{2,}/g, ".");
      const at = s.correo.lastIndexOf("@");
      if (at > 0) { const dom = s.correo.slice(at + 1), a = TYPOS[dom] || (/\.con$/.test(dom) ? dom.replace(/\.con$/, ".com") : null); if (a) { p.push(`el correo decía "${dom}"; se cambió a ${a}`); s.correo = s.correo.slice(0, at + 1) + a; } }
      if (!EMAIL_RE.test(s.correo)) p.push(`correo "${s.correo}" no tiene formato válido`);
    }
    if (s.telefono_celular) {
      let dig = s.telefono_celular.replace(/\D/g, "");
      if (dig.length === 12 && dig.startsWith("52")) dig = dig.slice(2);
      if (dig.length === 13 && /^(521|044|045)/.test(dig)) dig = dig.slice(3);
      s.telefono_celular = dig;
      if (dig.length !== 10) p.push(`celular "${dig}" no tiene 10 dígitos`);
      else if (/^[01]/.test(dig)) p.push(`celular ${dig} empieza con ${dig[0]}; revisa el primer dígito`);
    }
    if (s.cp && !/^\d{5}$/.test(s.cp)) p.push(`CP "${s.cp}" no tiene 5 dígitos`);
    else if (s.cp) { const x = cpNoCuadra(s.cp, s.municipio_estado); if (x) p.push(x); }
  }
  if (d.cotizacion) {
    const c = d.cotizacion, y = ahora().getFullYear();
    if (c.anio != null && (c.anio < 2000 || c.anio > y + 2)) p.push(`año del auto ${c.anio} fuera de rango`);
  }
  if (d.comprobante_domicilio) {
    const c = d.comprobante_domicilio;
    if (c.cp) { const x = cpNoCuadra(c.cp, c.municipio_estado); if (x) p.push(x); }
  }
  if (d.estado_cuenta) {
    const e = d.estado_cuenta;
    if (e.total_depositos_abonos == null) p.push("no se encontró el total de depósitos/abonos del resumen");
    if (e.periodo_fin == null) p.push("no se encontró el periodo o la fecha de corte");
  }
  return p;
};

/* ============================================================
   Armar la ficha del cliente con todos los documentos
   ============================================================ */
const MXN = new Intl.NumberFormat("es-MX", { style: "currency", currency: "MXN" });
function fusionar(docs, tipo) {
  const out = {}, ev = {}, conf = {}; let hay = false;
  for (const d of docs) if (d.tipo === tipo && d[tipo]) { hay = true; for (const [k, v] of Object.entries(d[tipo])) if (out[k] == null && v != null) { out[k] = v; ev[k] = d.evidencia?.[k]; conf[k] = d.confianza?.[k]; } }
  return hay ? Object.assign(out, { _ev: ev, _conf: conf }) : null;
}
R.armarFicha = function (docs) {
  const ine = fusionar(docs, "ine"), sol = fusionar(docs, "solicitud"), cot = fusionar(docs, "cotizacion"), com = fusionar(docs, "comprobante_domicilio");
  const avisos = [], verificados = [];
  const vistos = new Set(), estados = [];
  for (const d of docs) if (d.tipo === "estado_cuenta" && d.estado_cuenta) {
    const e = d.estado_cuenta, k = `${(e.banco || "").toLowerCase()}|${e.cuenta_terminacion || ""}|${e.periodo_fin || ""}`;
    if (e.periodo_fin && vistos.has(k)) continue; vistos.add(k); estados.push(Object.assign({ _doc: d }, e));
  }
  estados.sort((a, b) => (b.periodo_fin || "").localeCompare(a.periodo_fin || ""));
  for (const e of estados) if (e.tarjeta_credito) avisos.push(`${e.banco || "Estado de cuenta"} ${e.periodo_fin || ""}: es de tarjeta de crédito; no entra al promedio de abonos.`);
  const conTotal = estados.filter((e) => e.total_depositos_abonos != null && !e.tarjeta_credito), usados = conTotal.slice(0, 3);
  for (const e of estados) if (e.total_depositos_abonos == null) avisos.push(`Estado de cuenta ${e.banco || ""} ${e.periodo_fin || ""}: no se encontró el total de abonos; no entra al promedio.`);
  if (usados.length && usados.length < 3) avisos.push(`Solo hay ${usados.length} estado(s) de cuenta con total; el promedio usa esos.`);
  const promedio = usados.length ? usados.reduce((s, e) => s + e.total_depositos_abonos, 0) / usados.length : null;
  // Dirección: INE; si no trae calle, la de la solicitud; luego el comprobante
  let D = null, dirSrc = null;
  if (ine?.calle_numero) { D = ine; dirSrc = "INE"; }
  else if (sol?.calle_numero) { D = sol; dirSrc = ine ? "Solicitud (la INE no trae calle)" : "Solicitud"; }
  else if (com?.calle_numero) { D = com; dirSrc = "Comprobante de domicilio"; }
  else if (ine) { D = ine; dirSrc = "INE (sin calle)"; }
  const direccion = D ? [D.calle_numero, D.colonia, D.cp ? `CP ${D.cp}` : null, D.municipio_estado].filter(Boolean).join(", ") : null;
  const titularEdo = estados.find((e) => e.titular)?.titular || null;
  const [nombre, nombreSrc] = [[ine?.nombre_completo, "INE"], [sol?.nombre_completo, "Solicitud"], [titularEdo, "Estado de cuenta"], [com?.titular, "Comprobante de domicilio"], [cot?.cliente_nombre, "Cotización"]].find(([v]) => v) || [null, null];
  if (nombre && nombreSrc !== "INE") avisos.push(`El nombre se tomó de: ${nombreSrc} (no se leyó en una INE). Confírmalo con la identificación.`);
  if (ine?.nombre_completo && sol?.nombre_completo) {
    if (!mismoNombre(ine.nombre_completo, sol.nombre_completo)) avisos.push(`El nombre de la solicitud (${sol.nombre_completo}) no coincide con el de la INE (${ine.nombre_completo}).`);
    else verificados.push("El nombre de la solicitud coincide con la INE.");
  }
  for (const e of usados) if (nombre && e.titular && !mismoNombre(nombre, e.titular)) avisos.push(`El titular del estado de cuenta ${e.banco || ""} ${e.periodo_fin || ""} (${e.titular}) no coincide con el cliente.`);
  if (nombre && usados.some((e) => e.titular) && usados.every((e) => !e.titular || mismoNombre(nombre, e.titular))) verificados.push("El titular de los estados de cuenta coincide con el cliente.");
  for (const d of docs) for (const x of d.dudas || []) avisos.push(`${ETIQ[d.tipo]} · ${x}`);
  // Saldos
  const cuadra = (e) => [e.saldo_inicial, e.total_depositos_abonos, e.total_retiros_cargos, e.saldo_final].every((x) => x != null) ? (e._doc?.cuadra ?? cuadran(e.saldo_inicial, e.total_depositos_abonos, e.total_retiros_cargos, e.saldo_final)) : null;
  const conSaldos = usados.filter((e) => cuadra(e) !== null);
  if (conSaldos.length && conSaldos.every((e) => cuadra(e))) verificados.push(conSaldos.length === usados.length ? (usados.length === 1 ? "Los saldos del estado de cuenta cuadran (inicial + abonos − cargos = final)." : `Los saldos cuadran en los ${usados.length} estados de cuenta (inicial + abonos − cargos = final).`) : `Los saldos cuadran en ${conSaldos.length} de los ${usados.length} estados de cuenta.`);
  const conMovs = usados.filter((e) => e._doc?.abVerificado);
  if (conMovs.length) verificados.push(conMovs.length === usados.length ? "El total de abonos coincide con la suma de los movimientos del estado de cuenta." : `En ${conMovs.length} de ${usados.length} estados de cuenta el total de abonos coincide con la suma de los movimientos.`);
  const grupos = {};
  for (const e of estados) if (e.periodo_fin) (grupos[`${(e.banco || "").toLowerCase()}|${e.cuenta_terminacion || ""}`] ||= []).push(e);
  let pares = 0, rotos = 0;
  for (const g of Object.values(grupos)) {
    g.sort((a, b) => a.periodo_fin.localeCompare(b.periodo_fin));
    for (let i = 1; i < g.length; i++) {
      const a = g[i - 1], b = g[i];
      if (a.saldo_final == null || b.saldo_inicial == null) continue;
      pares++;
      if (Math.abs(a.saldo_final - b.saldo_inicial) > Math.max(1, 0.005 * Math.abs(b.saldo_inicial))) { rotos++; avisos.push(`${b.banco || "Estado de cuenta"}: el saldo final de ${a.periodo_fin} (${MXN.format(a.saldo_final)}) no es igual al saldo inicial de ${b.periodo_fin} (${MXN.format(b.saldo_inicial)}). Puede faltar un estado de cuenta o ser de otra cuenta.`); }
    }
  }
  if (pares && !rotos) verificados.push(`Los saldos se encadenan de un mes al siguiente (${pares} ${pares === 1 ? "cambio de mes revisado" : "cambios de mes revisados"}).`);
  const mesN = (f) => { const m = /^(\d{4})-(\d{2})/.exec(f || ""); return m ? +m[1] * 12 + +m[2] : null; };
  if (usados.length >= 2) {
    const ms = usados.map((e) => mesN(e.periodo_fin)).filter((x) => x != null);
    if (new Set(ms).size < ms.length) avisos.push("Dos estados de cuenta tienen el mismo mes de corte; revisa que no sean de cuentas distintas del mismo mes.");
    else if (ms.slice(1).some((m, i) => ms[i] - m > 1)) avisos.push("Los estados de cuenta usados no son de meses seguidos; falta al menos un mes.");
    else if (ms.length === usados.length) verificados.push(`Son ${usados.length} meses seguidos.`);
  }
  if (usados[0]?.periodo_fin) {
    const dias = (Date.parse(isoHoy()) - Date.parse(usados[0].periodo_fin)) / 86400000;
    if (dias > 60) avisos.push(`El estado de cuenta más reciente corta el ${usados[0].periodo_fin}: tiene más de 2 meses.`);
    else if (dias >= 0) verificados.push("El estado de cuenta más reciente tiene menos de 2 meses.");
  }
  const cero = (x) => x != null && Math.abs(x) < 0.01;
  for (const e of estados) {
    const cual = `${e.banco || "Estado de cuenta"} ${e.periodo_fin || ""}`.trim();
    if (cero(e.total_depositos_abonos)) avisos.push(`${cual}: no tiene depósitos/abonos en el periodo ($0)${usados.includes(e) ? "; cuenta como $0 en el promedio" : ""}.`);
    if (cero(e.saldo_final)) avisos.push(`${cual}: termina el periodo con saldo $0.`);
  }
  // Identidad
  if (ine?.curp && curpValida(ine.curp) && ine.fecha_nacimiento && fechaDeCurp(ine.curp) === ine.fecha_nacimiento && (!ine.nombre_completo || curpVsNombre(ine.curp, ine.nombre_completo)))
    verificados.push(`La CURP de la INE es válida (dígito verificador correcto) y coincide con la fecha de nacimiento${ine.nombre_completo ? " y el nombre" : ""}.`);
  if (!ine?.curp && sol?.curp && curpValida(sol.curp) && sol.fecha_nacimiento && fechaDeCurp(sol.curp) === sol.fecha_nacimiento) verificados.push("La CURP de la solicitud es válida y coincide con la fecha de nacimiento.");
  if (sol?.rfc && sol?.fecha_nacimiento && fechaDeRfc(sol.rfc) === sol.fecha_nacimiento) verificados.push("El RFC de la solicitud coincide con la fecha de nacimiento.");
  if (ine?.fecha_nacimiento && sol?.fecha_nacimiento) {
    if (ine.fecha_nacimiento !== sol.fecha_nacimiento) avisos.push(`La fecha de nacimiento de la solicitud (${sol.fecha_nacimiento}) no coincide con la de la INE (${ine.fecha_nacimiento}).`);
    else verificados.push("La fecha de nacimiento de la solicitud coincide con la INE.");
  }
  if (ine?.curp && sol?.curp && ine.curp !== sol.curp) avisos.push(`La CURP de la solicitud (${sol.curp}) es distinta a la de la INE (${ine.curp}).`);
  if (ine?.vigencia && ine.vigencia >= ahora().getFullYear()) verificados.push(`La INE está vigente (hasta ${ine.vigencia}).`);
  if (D?.cp && estadoDeTexto(D.municipio_estado) && !cpNoCuadra(D.cp, D.municipio_estado)) verificados.push(`El código postal ${D.cp} corresponde al estado del domicilio (${NOMBRE_EDO[estadoDeCp(D.cp)]}).`);
  if (ine?.cp && sol?.cp) {
    if (ine.cp !== sol.cp) avisos.push(`El CP de la solicitud (${sol.cp}) es distinto al de la INE (${ine.cp}); el cliente pudo cambiar de domicilio.`);
    else verificados.push("El código postal de la solicitud coincide con la INE.");
  }
  if (com) {
    if (com.fecha_emision) {
      const dias = (Date.parse(isoHoy()) - Date.parse(com.fecha_emision)) / 86400000;
      if (dias > 90) avisos.push(`El comprobante de domicilio es del ${com.fecha_emision}: tiene más de 3 meses.`);
      else if (dias >= -45) verificados.push("El comprobante de domicilio tiene menos de 3 meses.");
    } else avisos.push("No se encontró la fecha del comprobante de domicilio; revisa que sea reciente.");
    const cpRef = D && D !== com ? D.cp : (ine?.cp || sol?.cp);
    if (com.cp && cpRef) { if (com.cp !== cpRef) avisos.push(`El CP del comprobante (${com.cp}) no coincide con el del cliente (${cpRef}).`); else verificados.push("El comprobante de domicilio coincide con el código postal del cliente."); }
    if (com.titular && nombre && nombreSrc !== "Comprobante de domicilio" && !mismoNombre(nombre, com.titular)) avisos.push(`El comprobante de domicilio está a nombre de ${com.titular}, no del cliente (puede ser de un familiar; confírmalo).`);
  }
  const de = (sec, k, src) => sec?.[k] != null ? { v: sec[k], src, ev: sec._ev?.[k] || null, conf: sec._conf?.[k] || null } : null;
  const vacio = { v: null, src: null, ev: null, conf: null };
  const campos = {
    nombre: nombre ? { v: nombre, src: nombreSrc, ev: (nombreSrc === "INE" ? ine : nombreSrc === "Solicitud" ? sol : null)?._ev?.nombre_completo || null, conf: (nombreSrc === "INE" ? ine : nombreSrc === "Solicitud" ? sol : null)?._conf?.nombre_completo || "media" } : vacio,
    fecha_nacimiento: de(ine, "fecha_nacimiento", "INE") || de(sol, "fecha_nacimiento", "Solicitud") || vacio,
    direccion: direccion ? { v: direccion, src: dirSrc, ev: D._ev?.calle_numero || D._ev?.colonia || null, conf: D._conf?.calle_numero || D._conf?.colonia || null } : vacio,
    correo: de(sol, "correo", "Solicitud") || vacio,
    celular: de(sol, "telefono_celular", "Solicitud") || vacio,
    promedio_abonos: promedio == null ? vacio : { v: MXN.format(promedio), src: `Promedio de ${usados.length} estado(s) de cuenta`, ev: usados.map((e) => `${e.banco || ""} ${e.periodo_fin || ""}: ${MXN.format(e.total_depositos_abonos)}`).join(" · "), conf: usados.every((e) => cuadra(e)) ? "alta" : "media" },
    auto_modelo: cot && (cot.marca || cot.modelo) ? { v: [cot.marca, cot.modelo].filter(Boolean).join(" "), src: "Cotización", ev: cot._ev?.modelo || cot._ev?.marca, conf: cot._conf?.modelo || "media" } : vacio,
    auto_anio: cot?.anio != null ? { v: String(cot.anio), src: "Cotización", ev: cot._ev?.anio, conf: cot._conf?.anio } : vacio,
    auto_precio: cot?.precio != null ? { v: MXN.format(cot.precio), src: "Cotización", ev: cot._ev?.precio, conf: cot._conf?.precio } : vacio,
  };
  return { campos, estados, usados, promedio, avisos: [...new Set(avisos)], verificados, tiene: { ine: !!ine, solicitud: !!sol, cotizacion: !!cot, comprobante: !!com, estados: conTotal.length } };
};
const ETIQ = { ine: "INE", estado_cuenta: "Estado de cuenta", solicitud: "Solicitud", cotizacion: "Cotización", comprobante_domicilio: "Comprobante de domicilio", otro: "No reconocido" };
R.ETIQ = ETIQ; R.MXN = MXN;

if (typeof module !== "undefined" && module.exports) module.exports = R; else raiz.Reglas = R;
})(typeof globalThis !== "undefined" ? globalThis : this);
