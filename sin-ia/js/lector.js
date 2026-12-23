/* Captura local de expedientes — lector de archivos: PDF (texto, campos y escaneos), fotos con OCR local,
 * TIFF, HEIC, Word, Excel y ZIP. Todo corre en este navegador; no se manda nada a internet. */
"use strict";

/* ============================================================
   Archivos locales de la página (nada se baja de internet al leer)
   ============================================================ */
const MAX_SIDE = 3000;
const BASE = (() => { try { const s = document.currentScript?.src; return s ? new URL("../", s).href : new URL("./", location.href).href; } catch { return "./"; } })();
const LIBS = {
  jszip: [BASE + "lib/jszip.min.js", () => window.JSZip],
  pako: [BASE + "lib/pako.min.js", () => window.pako],
  utif: [BASE + "lib/UTIF.js", () => window.UTIF],
  heic2any: [BASE + "lib/heic2any.min.js", () => window.heic2any],
  tesseract: [BASE + "lib/tesseract.min.js", () => window.Tesseract],
};
const libsCargando = {};
if (window.pdfjsLib) pdfjsLib.GlobalWorkerOptions.workerSrc = BASE + "lib/pdf.worker.min.js";
const plano = Reglas.plano;

/* ============================================================
   Imagen y formatos (mismas funciones que la versión anterior)
   ============================================================ */
function lienzo(w, h) { const c = document.createElement("canvas"); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; }

function escalado(src, maxSide) {
  const sw = src.naturalWidth || src.width, sh = src.naturalHeight || src.height;
  const s = Math.min(1, maxSide / Math.max(sw, sh));
  const c = lienzo(sw * s, sh * s), x = c.getContext("2d");
  x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, c.height);
  x.imageSmoothingQuality = "high"; x.drawImage(src, 0, 0, c.width, c.height);
  return c;
}

/** Amplía una imagen chica para que las letras no lleguen diminutas. */
function ampliar(src, lado) {
  const sw = src.naturalWidth || src.width, sh = src.naturalHeight || src.height, s = lado / Math.max(sw, sh);
  const c = lienzo(sw * s, sh * s), x = c.getContext("2d");
  x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, c.height);
  x.imageSmoothingEnabled = true; x.imageSmoothingQuality = "high"; x.drawImage(src, 0, 0, c.width, c.height);
  return c;
}

/** Giro de 90/180/270 grados en sentido horario. */
function girar90(src, deg) {
  if (!deg) return src;
  const w = src.width, h = src.height, swap = deg % 180 !== 0;
  const c = lienzo(swap ? h : w, swap ? w : h), x = c.getContext("2d");
  x.translate(c.width / 2, c.height / 2); x.rotate(deg * Math.PI / 180); x.drawImage(src, -w / 2, -h / 2);
  return c;
}

/** Giro libre (grados, horario positivo) con fondo blanco. */
function girarLibre(src, deg) {
  const r = deg * Math.PI / 180, w = src.width, h = src.height, cs = Math.abs(Math.cos(r)), sn = Math.abs(Math.sin(r));
  const c = lienzo(w * cs + h * sn, w * sn + h * cs), x = c.getContext("2d");
  x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, c.height);
  x.translate(c.width / 2, c.height / 2); x.rotate(r); x.imageSmoothingQuality = "high"; x.drawImage(src, -w / 2, -h / 2);
  return c;
}

function grises(src, maxSide) {
  const c = escalado(src, maxSide), d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
  const g = new Float32Array(c.width * c.height);
  for (let i = 0, j = 0; j < g.length; i += 4, j++) g[j] = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
  return { g, w: c.width, h: c.height };
}

/** Nitidez de los bordes más marcados (no se engaña con hojas de poca letra). Menos de 18 = borrosa. */
function nitidez(src) {
  const { g, w, h } = grises(src, 800), hist = new Uint32Array(1021); let n = 0;
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x; hist[Math.min(1020, Math.abs(4 * g[i] - g[i - 1] - g[i + 1] - g[i - w] - g[i + w]) | 0)]++; n++;
  }
  let acc = 0; for (let v = 1020; v >= 0; v--) { acc += hist[v]; if (acc >= n * 0.002) return v; }
  return 0;
}

/** Página en blanco (o solo con una marca de agua clara): lo más oscuro sigue siendo casi blanco. */
function enBlanco(src) {
  const { g } = grises(src, 400), hist = new Uint32Array(256);
  for (const v of g) hist[v | 0]++;
  let acc = 0; for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= g.length * 0.005) return v > 205; }
  return true;
}

/** Umbral de Otsu sobre un arreglo de grises. */
function otsu(g) {
  const hist = new Uint32Array(256), tot = g.length;
  for (let j = 0; j < tot; j++) hist[g[j] | 0]++;
  let suma = 0; for (let i = 0; i < 256; i++) suma += i * hist[i];
  let sB = 0, wB = 0, mejor = -1, th = 128;
  for (let t = 0; t < 256; t++) {
    wB += hist[t]; if (!wB) continue; const wF = tot - wB; if (!wF) break;
    sB += t * hist[t]; const v = wB * wF * (sB / wB - (suma - sB) / wF) ** 2;
    if (v > mejor) { mejor = v; th = t; }
  }
  return th;
}

/** Resuelve la homografía que lleva los puntos a[i] a b[i] (4 pares). */
function homografia(a, b) {
  const M = [], v = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = a[i], [X, Y] = b[i];
    M.push([x, y, 1, 0, 0, 0, -x * X, -y * X]); v.push(X);
    M.push([0, 0, 0, x, y, 1, -x * Y, -y * Y]); v.push(Y);
  }
  for (let c = 0; c < 8; c++) {                    // eliminación gaussiana con pivoteo
    let p = c; for (let r = c + 1; r < 8; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]]; [v[c], v[p]] = [v[p], v[c]];
    if (Math.abs(M[c][c]) < 1e-12) return null;
    for (let r = 0; r < 8; r++) if (r !== c) { const f = M[r][c] / M[c][c]; for (let k = c; k < 8; k++) M[r][k] -= f * M[c][k]; v[r] -= f * v[c]; }
  }
  return v.map((x, i) => x / M[i][i]).concat(1);
}

function aplanarHoja(c, fuente = c) {
  const { g: g0, w, h } = grises(c, 220), tot = w * h, g = new Float32Array(tot);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {       // suavizado 3x3: borra letras y renglones, deja la orilla de la hoja
    let s = 0, n = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const yy = y + dy, xx = x + dx; if (yy >= 0 && yy < h && xx >= 0 && xx < w) { s += g0[yy * w + xx]; n++; } }
    g[y * w + x] = s / n;
  }
  // Fondo = lo que se alcanza desde las orillas de la foto sin cruzar un borde marcado (la orilla de la hoja)
  const grad = new Float32Array(tot);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) { const j = y * w + x; grad[j] = Math.hypot(g[j + 1] - g[j - 1], g[j + w] - g[j - w]) / 2; }
  const fondo = new Uint8Array(tot), pila = [];
  const sembrar = (j) => { if (!fondo[j] && grad[j] < 10) { fondo[j] = 1; pila.push(j); } };
  for (let x = 0; x < w; x++) { sembrar(x); sembrar((h - 1) * w + x); }
  for (let y = 0; y < h; y++) { sembrar(y * w); sembrar(y * w + w - 1); }
  while (pila.length) {
    const j = pila.pop(), x = j % w, y = (j / w) | 0;
    for (const k of [x > 0 ? j - 1 : -1, x < w - 1 ? j + 1 : -1, y > 0 ? j - w : -1, y < h - 1 ? j + w : -1])
      if (k >= 0 && !fondo[k] && grad[k] < 10 && Math.abs(g[k] - g[j]) < 7) { fondo[k] = 1; pila.push(k); }
  }
  // Hoja = la parte que no es fondo, conectada con el centro
  let sx = -1, sy = -1, mejorD = Infinity;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (!fondo[y * w + x]) { const d = (x - w / 2) ** 2 + (y - h / 2) ** 2; if (d < mejorD) { mejorD = d; sx = x; sy = y; } }
  if (sx < 0) return null;
  const reg = new Uint8Array(tot); reg[sy * w + sx] = 1; pila.push(sy * w + sx); let n = 1;
  while (pila.length) {
    const j = pila.pop(), x = j % w, y = (j / w) | 0;
    for (const k of [x > 0 ? j - 1 : -1, x < w - 1 ? j + 1 : -1, y > 0 ? j - w : -1, y < h - 1 ? j + w : -1])
      if (k >= 0 && !reg[k] && !fondo[k]) { reg[k] = 1; n++; pila.push(k); }
  }
  if (n < tot * 0.05 || n > tot * 0.93) return null;
  let tl = null, tr = null, br = null, bl = null, toca = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!reg[y * w + x]) continue;
    if (x === 0 || y === 0 || x === w - 1 || y === h - 1) toca++;
    const s = x + y, d = x - y;
    if (!tl || s < tl[0] + tl[1]) tl = [x, y]; if (!br || s > br[0] + br[1]) br = [x, y];
    if (!tr || d > tr[0] - tr[1]) tr = [x, y]; if (!bl || d < bl[0] - bl[1]) bl = [x, y];
  }
  if (toca > 2 * (w + h) * 0.25) return null;                      // la hoja se sale de la foto por todos lados: no hay fondo que quitar
  const q = [tl, tr, br, bl];
  let area = 0; for (let i = 0; i < 4; i++) { const [x1, y1] = q[i], [x2, y2] = q[(i + 1) % 4]; area += x1 * y2 - x2 * y1; }
  area = Math.abs(area) / 2;
  if (area < tot * 0.05 || area > tot * 0.92 || n / area < 0.8 || n / area > 1.15) return null;   // no parece un cuadrilátero lleno
  for (let i = 0; i < 4; i++) {                                     // ángulos razonables (rectángulo visto de lado)
    const [ax, ay] = q[(i + 3) % 4], [bx, by] = q[i], [cx, cy] = q[(i + 1) % 4];
    const u = [ax - bx, ay - by], v = [cx - bx, cy - by], cos = (u[0] * v[0] + u[1] * v[1]) / (Math.hypot(...u) * Math.hypot(...v) || 1);
    if (Math.abs(cos) > 0.5) return null;
  }
  let si = 0, so = 0; for (let j = 0; j < tot; j++) reg[j] ? si += g[j] : so += g[j];
  if (si / n - so / Math.max(1, tot - n) < 25) return null;          // la hoja debe ser más clara que el fondo
  const k = fuente.width / w, cx = q.reduce((s, p) => s + p[0], 0) / 4, cy = q.reduce((s, p) => s + p[1], 0) / 4;
  const Q = q.map(([x, y]) => [Math.min(fuente.width - 1, Math.max(0, (cx + (x + 0.5 - cx) * 1.02) * k)), Math.min(fuente.height - 1, Math.max(0, (cy + (y + 0.5 - cy) * 1.02) * k))]);
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  let OW = Math.max(dist(Q[0], Q[1]), dist(Q[3], Q[2])), OH = Math.max(dist(Q[0], Q[3]), dist(Q[1], Q[2]));
  const esc = Math.min(1, MAX_SIDE / Math.max(OW, OH)); OW = Math.round(OW * esc); OH = Math.round(OH * esc);
  const H = homografia([[0, 0], [OW, 0], [OW, OH], [0, OH]], Q); if (!H) return null;
  const SW = fuente.width, SH = fuente.height, sd = fuente.getContext("2d").getImageData(0, 0, SW, SH).data;
  const out = lienzo(OW, OH), od = out.getContext("2d").createImageData(OW, OH), o = od.data;
  for (let v = 0; v < OH; v++) for (let u = 0; u < OW; u++) {
    const z = H[6] * u + H[7] * v + 1, x = (H[0] * u + H[1] * v + H[2]) / z, y = (H[3] * u + H[4] * v + H[5]) / z;
    const x0 = Math.min(SW - 2, Math.max(0, x | 0)), y0 = Math.min(SH - 2, Math.max(0, y | 0)), fx = Math.min(1, Math.max(0, x - x0)), fy = Math.min(1, Math.max(0, y - y0));
    const i00 = (y0 * SW + x0) * 4, i10 = i00 + 4, i01 = i00 + SW * 4, i11 = i01 + 4, j = (v * OW + u) * 4;
    for (let ch = 0; ch < 3; ch++) o[j + ch] = (sd[i00 + ch] * (1 - fx) + sd[i10 + ch] * fx) * (1 - fy) + (sd[i01 + ch] * (1 - fx) + sd[i11 + ch] * fx) * fy;
    o[j + 3] = 255;
  }
  out.getContext("2d").putImageData(od, 0, 0);
  return out;
}

/** Si la foto trae mesa o fondo alrededor de la hoja, recorta a la hoja (más resolución para la letra). Conservador: si duda, no recorta. */
function recortarPapel(src) {
  const { g, w, h } = grises(src, 400), tot = w * h, th = otsu(g);
  const filas = new Float32Array(h), cols = new Float32Array(w);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (g[y * w + x] > th) { filas[y]++; cols[x]++; }
  const rango = (a, n) => { let i = 0, j = a.length - 1; while (i < j && a[i] < n * 0.3) i++; while (j > i && a[j] < n * 0.3) j--; return [i, j]; };
  const [y0, y1] = rango(filas, w), [x0, x1] = rango(cols, h);
  const area = (x1 - x0 + 1) * (y1 - y0 + 1);
  if (area > tot * 0.88 || area < tot * 0.2) return null;
  let dentro = 0, nd = 0, fuera = 0, claros = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const v = g[y * w + x];
    if (x >= x0 && x <= x1 && y >= y0 && y <= y1) { dentro += v; nd++; if (v > th) claros++; } else fuera += v;
  }
  if (dentro / nd - fuera / (tot - nd) < 45 || claros / nd < 0.6) return null;
  const sw = src.width, sh = src.height, k = sw / w, m = 0.025;
  const X0 = Math.max(0, (x0 - w * m) * k), Y0 = Math.max(0, (y0 - h * m) * k), X1 = Math.min(sw, (x1 + 1 + w * m) * k), Y1 = Math.min(sh, (y1 + 1 + h * m) * k);
  const c = lienzo(X1 - X0, Y1 - Y0); c.getContext("2d").drawImage(src, X0, Y0, X1 - X0, Y1 - Y0, 0, 0, c.width, c.height);
  return c;
}

/** Inclinación del texto en grados (horario positivo). Para enderezar: girarLibre(c, -angulo). */
function inclinacion(src) {
  const { g, w, h } = grises(src, 800);
  const W = w + 1, I = new Float64Array(W * (h + 1));
  for (let y = 0; y < h; y++) { let fila = 0; for (let x = 0; x < w; x++) { fila += g[y * w + x]; I[(y + 1) * W + x + 1] = I[y * W + x + 1] + fila; } }
  const r = 12, pts = [];
  const x0 = Math.floor(w * .12), x1 = Math.ceil(w * .88), y0 = Math.floor(h * .12), y1 = Math.ceil(h * .88); // solo el centro
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const xa = Math.max(0, x - r), xb = Math.min(w, x + r + 1), ya = Math.max(0, y - r), yb = Math.min(h, y + r + 1);
    const media = (I[yb * W + xb] - I[ya * W + xb] - I[yb * W + xa] + I[ya * W + xa]) / ((xb - xa) * (yb - ya));
    if (g[y * w + x] < media - 15) pts.push(x - w / 2, y - h / 2);
  }
  if (pts.length < 800) return 0;
  const tam = Math.ceil(Math.hypot(w, h)) + 4, bins = new Float32Array(tam), n = pts.length / 2;
  const puntaje = (deg) => {
    const t = deg * Math.PI / 180, c = Math.cos(t), s = Math.sin(t);
    bins.fill(0);
    for (let i = 0; i < pts.length; i += 2) bins[(pts[i + 1] * c - pts[i] * s + tam / 2) | 0]++;
    const m = n / tam; let v = 0;
    for (let k = 0; k < tam; k++) { const d = bins[k] - m; v += d * d; }
    return v;
  };
  let mejor = 0, mp = -1;
  for (let a = -10; a <= 10.001; a += 0.5) { const p = puntaje(a); if (p > mp) { mp = p; mejor = a; } }
  let fino = mejor;
  for (let a = mejor - 0.5; a <= mejor + 0.501; a += 0.1) { const p = puntaje(a); if (p > mp) { mp = p; fino = a; } }
  return Math.round(fino * 10) / 10;
}

/** Quita sombras / luz dispareja y sube contraste y nitidez. Devuelve un lienzo en grises. */
function realzar(src) {
  const w = src.width, h = src.height;
  const datos = src.getContext("2d").getImageData(0, 0, w, h), p = datos.data;
  const g = new Float32Array(w * h);
  // Canal más oscuro en vez de luminancia: la tinta azul o roja clara no se pierde al pasar a grises
  for (let i = 0, j = 0; j < g.length; i += 4, j++) g[j] = 0.5 * (0.299 * p[i] + 0.587 * p[i + 1] + 0.114 * p[i + 2]) + 0.5 * Math.min(p[i], p[i + 1], p[i + 2]);
  // Fondo = el papel: máximo por bloques, suavizado y estirado al tamaño completo
  const b = Math.max(8, Math.round(Math.max(w, h) / 48)), bw = Math.ceil(w / b), bh = Math.ceil(h / b);
  const mx = new Float32Array(bw * bh);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const k = ((y / b) | 0) * bw + ((x / b) | 0); const v = g[y * w + x]; if (v > mx[k]) mx[k] = v; }
  const chico = lienzo(bw, bh), cd = chico.getContext("2d").createImageData(bw, bh);
  for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
    let s = 0, n = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const yy = y + dy, xx = x + dx; if (yy >= 0 && yy < bh && xx >= 0 && xx < bw) { s += mx[yy * bw + xx]; n++; } }
    const v = s / n, k = (y * bw + x) * 4; cd.data[k] = cd.data[k + 1] = cd.data[k + 2] = v; cd.data[k + 3] = 255;
  }
  chico.getContext("2d").putImageData(cd, 0, 0);
  const grande = lienzo(w, h), gx = grande.getContext("2d");
  gx.imageSmoothingEnabled = true; gx.imageSmoothingQuality = "high"; gx.drawImage(chico, 0, 0, w, h);
  const B = gx.getImageData(0, 0, w, h).data;
  const plano = new Float32Array(w * h), hist = new Uint32Array(256);
  for (let j = 0; j < plano.length; j++) { const v = Math.min(255, g[j] / Math.max(B[j * 4], 1) * 255); plano[j] = v; hist[v | 0]++; }
  // Estirar contraste entre el 1% y el 99%
  let acc = 0, lo = 0, hi = 255; const tot = plano.length;
  for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= tot * .01) { lo = v; break; } }
  acc = 0; for (let v = 255; v >= 0; v--) { acc += hist[v]; if (acc >= tot * .01) { hi = v; break; } }
  const esc = 255 / Math.max(1, hi - lo);
  for (let j = 0; j < plano.length; j++) plano[j] = Math.max(0, Math.min(255, (plano[j] - lo) * esc));
  // Nitidez (máscara de enfoque 3x3)
  const out = src.getContext("2d").createImageData(w, h), o = out.data;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const j = y * w + x; let v = plano[j];
    if (x > 0 && y > 0 && x < w - 1 && y < h - 1) {
      const m = (plano[j - 1] + plano[j + 1] + plano[j - w] + plano[j + w] + v) / 5;
      v = v * 1.6 - m * 0.6;
    }
    v = v < 0 ? 0 : v > 255 ? 255 : v;
    o[j * 4] = o[j * 4 + 1] = o[j * 4 + 2] = v; o[j * 4 + 3] = 255;
  }
  const c = lienzo(w, h); c.getContext("2d").putImageData(out, 0, 0);
  return c;
}

function recorte(c, x0, y0, x1, y1) {
  const t = lienzo(x1 - x0, y1 - y0); t.getContext("2d").drawImage(c, x0, y0, x1 - x0, y1 - y0, 0, 0, t.width, t.height); return t;
}

const aBlob = (c, q = 0.9) => new Promise((ok, mal) => c.toBlob((b) => b ? ok(b) : mal(new Error("blob")), "image/jpeg", q));

async function cargarImagen(file) {
  const url = URL.createObjectURL(file);
  try { const img = new Image(); img.src = url; await img.decode(); return img; }  // el navegador aplica la orientación EXIF
  finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
}

/** Carga una librería solo cuando hace falta (la mayoría de los archivos no la necesita). */
function libreria(n) {
  return libsCargando[n] ||= new Promise((ok, mal) => {
    const [url, get] = LIBS[n]; if (get()) return ok(get());
    const s = document.createElement("script"); s.src = url; s.async = true;
    s.onload = () => get() ? ok(get()) : mal(new Error(n));
    s.onerror = () => { delete libsCargando[n]; mal(new Error(n)); };
    document.head.append(s);
  });
}

const extension = (n) => (/\.([a-z0-9]{1,5})$/i.exec(n || "")?.[1] || "").toLowerCase();

const natural = (a, b) => a.localeCompare(b, undefined, { numeric: true });

const sinReintento = (m) => Object.assign(new Error(m), { sinReintento: true });

function tipoPorNombre(file) {
  const e = extension(file.name), t = (file.type || "").toLowerCase();
  if (e === "pdf" || t === "application/pdf") return "pdf";
  if (/^(docx?|odt|rtf)$/.test(e) || /word/.test(t)) return "doc";
  if (/^(xlsx?|ods|csv)$/.test(e) || /sheet|excel/.test(t)) return "xls";
  if (e === "zip" || /zip/.test(t)) return "zip";
  return "img";
}

/** Detecta el formato real por los primeros bytes (no por la extensión, que a veces miente o no viene). */
async function detectarFormato(file) {
  const b = new Uint8Array(await file.slice(0, 1024).arrayBuffer()), a = String.fromCharCode(...b.subarray(0, 16)), ext = extension(file.name);
  const hay = (s) => { outer: for (let i = 0; i + s.length <= b.length; i++) { for (let j = 0; j < s.length; j++) if (b[i + j] !== s.charCodeAt(j)) continue outer; return true; } return false; };
  if (hay("%PDF")) return "pdf";
  if (b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF) return "img";
  if (a.startsWith("\x89PNG") || a.startsWith("GIF8") || (a.startsWith("RIFF") && a.slice(8, 12) === "WEBP") || (a.startsWith("BM") && /^(bmp|dib)$/.test(ext))) return "img";
  if (a.slice(4, 8) === "ftyp") { const marca = a.slice(8, 12); return /^avi[fs]$/.test(marca) ? "img" : /^(hei[cmsx]|hev[cmsx]|mif1|msf1)$/.test(marca) ? "heic" : "video"; }
  if (a.startsWith("II*\0") || a.startsWith("MM\0*")) return "tiff";
  if (a.startsWith("PK\x03\x04")) return "zip";       // docx, xlsx, pptx y zip: se distinguen al abrirlo
  if (b[0] === 0xD0 && b[1] === 0xCF && b[2] === 0x11 && b[3] === 0xE0) return "office_viejo";
  if (/^(heic|heif)$/.test(ext)) return "heic";
  if (/^(doc|xls|ppt)$/.test(ext)) return "office_viejo";
  if (/^(mp4|mov|avi|3gp|mkv)$/.test(ext) || /^video\//.test(file.type)) return "video";
  if (/^(txt|csv)$/.test(ext) || /^text\//.test(file.type)) return "texto";
  return "desconocido";
}

async function abrirImagen(file, fmt) {
  try { return await cargarImagen(file); } catch {}                       // JPG, PNG, WebP, GIF, BMP, AVIF (y HEIC en Safari)
  if (fmt === "heic") {
    let jpg;
    try { const h = await libreria("heic2any"); const r = await h({ blob: file, toType: "image/jpeg", quality: 0.92 }); jpg = Array.isArray(r) ? r[0] : r; }
    catch { throw sinReintento("Es una foto HEIC de iPhone y este navegador no la pudo convertir. En el iPhone compártela como JPG (por ejemplo por WhatsApp) o activa Ajustes › Cámara › Formatos › «Más compatible», y súbela de nuevo."); }
    return cargarImagen(jpg);
  }
  throw sinReintento(`No reconozco el formato de «${file.name}». Sube una foto (JPG, PNG, HEIC), un PDF, un Word (.docx), un Excel (.xlsx) o un ZIP con esos archivos.`);
}

async function abrirTIFF(file) {
  try { return [await cargarImagen(file)]; } catch {}                     // Safari sí abre TIFF
  let UTIF;
  try { await libreria("pako").catch(() => null); UTIF = await libreria("utif"); }
  catch { throw new Error("No se pudo cargar el lector de TIFF. Revisa tu conexión y toca Reintentar, o guarda el escaneo como PDF."); }
  const buf = await file.arrayBuffer(), out = [];
  let ifds; try { ifds = UTIF.decode(buf); } catch { throw sinReintento("El TIFF está dañado. Guárdalo como PDF o JPG y súbelo de nuevo."); }
  for (const ifd of ifds.slice(0, 30)) {
    try {
      UTIF.decodeImage(buf, ifd, ifds);
      if (!ifd.width || !ifd.height || Math.max(ifd.width, ifd.height) < 300) continue;   // miniaturas
      const rgba = UTIF.toRGBA8(ifd), c = lienzo(ifd.width, ifd.height);
      c.getContext("2d").putImageData(new ImageData(new Uint8ClampedArray(rgba.buffer, rgba.byteOffset, ifd.width * ifd.height * 4), ifd.width, ifd.height), 0, 0);
      out.push(c);
    } catch {}
  }
  if (!out.length) throw sinReintento("No pude leer las páginas del TIFF. Guárdalo como PDF o JPG y súbelo de nuevo.");
  return out;
}

const xml = (s) => new DOMParser().parseFromString(s, "application/xml");

/** Texto de un Word conservando renglones y tablas (celdas separadas con " | "). */
function textoWord(doc) {
  const out = [];
  const linea = (p) => { let s = ""; for (const n of p.getElementsByTagName("*")) { if (n.tagName === "w:t") s += n.textContent; else if (n.tagName === "w:tab") s += "\t"; else if (n.tagName === "w:br") s += "\n"; } return s; };
  const recorrer = (nodo) => {
    for (const n of nodo.children) {
      if (n.tagName === "w:p") out.push(linea(n));
      else if (n.tagName === "w:tbl") for (const tr of n.getElementsByTagName("w:tr")) out.push([...tr.getElementsByTagName("w:tc")].map((tc) => [...tc.getElementsByTagName("w:p")].map(linea).join(" ").trim()).join(" | "));
      else recorrer(n);
    }
  };
  recorrer(doc.documentElement);
  return out.filter((l) => l.trim()).join("\n");
}

async function textoExcel(zip) {
  const leer = async (n) => zip.file(n) ? xml(await zip.file(n).async("string")) : null;
  const ss = [...((await leer("xl/sharedStrings.xml"))?.getElementsByTagName("si") || [])].map((si) => [...si.getElementsByTagName("t")].map((t) => t.textContent).join(""));
  const nombres = [...((await leer("xl/workbook.xml"))?.getElementsByTagName("sheet") || [])].map((s) => s.getAttribute("name"));
  let out = "";
  for (const [i, n] of Object.keys(zip.files).filter((n) => /^xl\/worksheets\/sheet\d+\.xml$/.test(n)).sort(natural).entries()) {
    out += `--- Hoja ${nombres[i] || i + 1} ---\n`;
    for (const row of (await leer(n)).getElementsByTagName("row")) {
      const celdas = [];
      for (const c of row.getElementsByTagName("c")) {
        const t = c.getAttribute("t"), v = c.getElementsByTagName("v")[0]?.textContent;
        const val = t === "s" ? ss[+v] : t === "inlineStr" ? [...c.getElementsByTagName("t")].map((x) => x.textContent).join("") : v;
        if (val != null && String(val).trim() !== "") celdas.push(`${c.getAttribute("r")}: ${val}`);
      }
      if (celdas.length) out += celdas.join(" | ") + "\n";
      if (out.length > 100000) return out;
    }
  }
  return out;
}

/** Word, Excel, PowerPoint o ZIP: texto + imágenes pegadas adentro (INE escaneada en un Word, por ejemplo). */
async function abrirZip(item, notas) {
  let JSZip;
  try { JSZip = await libreria("jszip"); } catch { throw new Error("No se pudo cargar el lector de Word/Excel/ZIP. Revisa tu conexión y toca Reintentar."); }
  let zip; try { zip = await JSZip.loadAsync(await item.file.arrayBuffer()); } catch { throw sinReintento("El archivo está dañado o incompleto. Descárgalo de nuevo y vuelve a subirlo."); }
  const es = (p) => !!zip.file(p);
  const clase = es("word/document.xml") ? "docx" : es("xl/workbook.xml") ? "xlsx" : es("ppt/presentation.xml") ? "pptx" : "zip";
  if (clase === "zip") {
    const archivos = [];
    for (const e of Object.values(zip.files)) {
      if (e.dir || /(^|\/)(__MACOSX|\.)/.test(e.name)) continue;
      archivos.push(new File([await e.async("blob")], e.name.split("/").pop(), { type: "" }));
      if (archivos.length >= 40) break;
    }
    if (!archivos.length) throw sinReintento("El ZIP está vacío.");
    item.expandido = archivos;
    return [];
  }
  const nombres = (re) => Object.keys(zip.files).filter((n) => re.test(n)).sort(natural);
  let texto = "";
  if (clase === "docx") for (const n of nombres(/^word\/(header\d*|document|footer\d*)\.xml$/)) texto += textoWord(xml(await zip.file(n).async("string"))) + "\n";
  else if (clase === "xlsx") texto = await textoExcel(zip);
  else for (const n of nombres(/^ppt\/slides\/slide\d+\.xml$/)) texto += [...xml(await zip.file(n).async("string")).getElementsByTagName("a:t")].map((t) => t.textContent).join(" ") + "\n";
  const paginas = [];
  if (texto.replace(/\s/g, "").length) paginas.push({ etiqueta: { docx: "texto del Word", xlsx: "celdas del Excel", pptx: "texto de la presentación" }[clase], texto: texto.trim(), clase: "digital" });
  let i = 0, fallidas = 0;
  for (const n of nombres(/^(word|xl|ppt)\/media\/[^/]+$/)) {
    if (!/\.(png|jpe?g|jfif|gif|bmp|webp|tiff?)$/i.test(n)) { if (/\.(emf|wmf)$/i.test(n)) fallidas++; continue; }
    let img; const blob = await zip.file(n).async("blob");
    try { img = /\.tiff?$/i.test(n) ? (await abrirTIFF(new File([blob], n)))[0] : await cargarImagen(blob); } catch { fallidas++; continue; }
    if (Math.max(img.naturalWidth || img.width, img.naturalHeight || img.height) < 250) continue;   // logos e íconos
    paginas.push({ etiqueta: `imagen ${++i} que venía dentro del archivo`, img, clase: "foto" });
    if (i >= 12) break;
  }
  if (i) notas.push(`traía ${i} imagen(es) adentro; las leí también`);
  if (fallidas) notas.push(`${fallidas} imagen(es) en formato que no puedo abrir (EMF/WMF); si ahí viene un documento, guarda el archivo como PDF`);
  if (!paginas.length) throw sinReintento("El archivo no trae texto ni imágenes que leer.");
  return paginas;
}


/* ============================================================
   Lector de fotos local (Tesseract): se prepara una sola vez y se reusa
   ============================================================ */
const OCR = { w: null, cargando: null };
function motorOCR(aviso) {
  if (OCR.w) return Promise.resolve(OCR.w);
  return OCR.cargando ||= (async () => {
    aviso?.("Preparando el lector de fotos (solo la primera vez)…");
    const T = await libreria("tesseract");
    const r = await fetch(BASE + "lib/spa.traineddata.txt");
    if (!r.ok) throw new Error("No se pudo cargar el idioma del lector de fotos.");
    const bin = atob((await r.text()).trim()), data = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) data[i] = bin.charCodeAt(i);
    OCR.w = await T.createWorker([{ code: "spa", data }], 1, { workerPath: BASE + "lib/tesseract-worker.min.js", corePath: BASE + "lib/core/", cacheMethod: "none" });
    return OCR.w;
  })().catch((e) => { OCR.cargando = null; throw e; });
}
/** Palabras del resultado del OCR (Tesseract las da por bloques → párrafos → renglones → palabras). */
function palabrasOCR(data) {
  if (Array.isArray(data.words) && data.words.length) return data.words;
  const out = [];
  for (const b of data.blocks || []) for (const p of b.paragraphs || []) for (const l of p.lines || []) for (const w of l.words || []) out.push(w);
  return out;
}
/** OCR de un lienzo → renglones con posición (los mismos que da un PDF digital). */
async function ocr(c, { psm = "3", lista = "" } = {}) {
  const w = await motorOCR();
  await w.setParameters({ tessedit_pageseg_mode: psm, tessedit_char_whitelist: lista, preserve_interword_spaces: "1" });
  const { data } = await w.recognize(c, {}, { blocks: true, text: true });
  const ps = [], confs = [];
  for (const wd of palabrasOCR(data)) {
    const t = (wd.text || "").trim(); if (!t) continue;
    const b = wd.bbox;
    ps.push({ t, x0: b.x0, x1: b.x1, y: (b.y0 + b.y1) / 2, h: Math.max(6, b.y1 - b.y0) });
    if (t.length >= 2) confs.push(wd.confidence);
  }
  // "masa" de texto legible: letras y números de palabras leídas con seguridad (sirve para saber si la imagen está derecha)
  let masa = 0;
  for (const x of palabrasOCR(data)) { const n = (x.text || "").replace(/[^A-Za-z0-9ÁÉÍÓÚÑáéíóúñ]/g, "").length; if (n >= 2 && x.confidence >= 55) masa += n * x.confidence / 100; }
  // ¿las palabras van a lo ancho? (si el lector giró la página por su cuenta, las cajas salen verticales)
  const largas = palabrasOCR(data).filter((x) => (x.text || "").length >= 4 && x.bbox);
  const horiz = largas.length ? largas.filter((x) => x.bbox.x1 - x.bbox.x0 > x.bbox.y1 - x.bbox.y0).length / largas.length : 0;
  return { lineas: Reglas.armarRenglones(ps), texto: data.text || "", conf: confs.length ? confs.reduce((a, b) => a + b, 0) / confs.length : 0, masa, horiz };
}
/** ¿Derecha, de lado o de cabeza? Se lee una versión chica en los 4 giros y gana la que tiene más palabras claras. */
async function giroPorOCR(c) {
  const mini = escalado(c, 1300);
  const prueba = async (g) => { const r = await ocr(g ? girar90(mini, g) : mini); return { g, r, s: r.masa * (r.horiz >= 0.6 ? 1 : 0.25) }; };
  const r0 = await prueba(0);
  if (r0.r.masa >= 60 && r0.r.conf >= 75 && r0.r.horiz >= 0.8) return 0;      // se lee bien derecha: no se prueba más
  let mejor = r0;
  for (const g of [90, 270, 180]) { const x = await prueba(g); if (x.s > mejor.s * 1.15 + 5) mejor = x; }
  return mejor.g;
}
/** Foto o página escaneada → renglones. Recorta y aplana la hoja, la gira y endereza, la realza y la lee. */
async function leerImagen(src, { foto = true, notas, pref = "", aviso }) {
  await motorOCR(aviso);
  let c = escalado(src, MAX_SIDE);
  const w0 = src.naturalWidth || src.width, h0 = src.naturalHeight || src.height;
  if (Math.max(w0, h0) < 1200) { c = ampliar(src, 1800); notas.push(pref + "era de baja resolución; la amplié"); }
  if (foto) {
    const lado = Math.max(w0, h0);
    const r = aplanarHoja(c, lado > MAX_SIDE ? escalado(src, Math.min(lado, 4800)) : c);
    if (r) { c = r; notas.push(pref + "corregí la perspectiva y recorté el fondo"); }
    else { const r2 = recortarPapel(c); if (r2) { c = r2; notas.push(pref + "recorté el fondo alrededor del documento"); } }
  }
  aviso?.("Revisando la orientación…");
  const g = await giroPorOCR(c);
  if (g) { c = girar90(c, g); notas.push(pref + { 90: "estaba de lado (la giré a la derecha)", 180: "estaba de cabeza (la volteé)", 270: "estaba de lado (la giré a la izquierda)" }[g]); }
  const ang = inclinacion(c);
  if (Math.abs(ang) >= 0.5) { c = girarLibre(c, -ang); notas.push(pref + `la enderecé ${Math.abs(ang).toFixed(1)}°`); }
  if (Math.max(c.width, c.height) < 2000) c = ampliar(c, 2400);                 // letra de al menos ~25 px para el lector
  aviso?.("Leyendo el texto de la imagen…");
  const realz = realzar(c);
  let r = await ocr(realz);
  if (r.conf < 70) { const r2 = await ocr(c); if (r2.conf > r.conf + 5) r = r2; }      // a veces lee mejor a color
  const borrosa = nitidez(c) < 18;
  if (borrosa) notas.push(pref + "se ve borrosa; revisa los datos");
  return { lineas: r.lineas, texto: r.texto, conf: r.conf, vista: c, ocr: true, borrosa };
}
/** Reverso de la INE: los 3 renglones IDMEX se leen aparte, solo con letras, números y «<». */
async function leerMRZ(c) {
  const h = c.height, abajo = recorte(c, 0, Math.floor(h * 0.45), c.width, h);
  const r = await ocr(realzar(abajo), { psm: "6", lista: "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789<" });
  const w = await motorOCR(); await w.setParameters({ tessedit_char_whitelist: "" });
  return Reglas.leerMRZ(r.texto);
}

/* ============================================================
   PDF: texto con posición, campos de formulario y páginas escaneadas
   ============================================================ */
function textoBasura(t) {
  if (t.length < 40) return false;
  const buenos = (t.match(/[A-Za-z0-9ÁÉÍÓÚÜÑáéíóúüñ$.,:;/()\-%#@&*+'"]/g) || []).length;
  const letras = (t.match(/[A-Za-zÁÉÍÓÚÜÑáéíóúüñ]/g) || []).length, vocales = (t.match(/[AEIOUaeiouÁÉÍÓÚáéíóú]/g) || []).length;
  return buenos / t.length < 0.75 || (letras > 40 && vocales / letras < 0.18);
}
async function paginasPDF(item, notas, aviso) {
  if (!window.pdfjsLib) throw new Error("No se pudo cargar el lector de PDF. Recarga la página.");
  let pdf;
  try { pdf = await pdfjsLib.getDocument({ data: new Uint8Array(await item.file.arrayBuffer()), password: item.password || undefined }).promise; }
  catch (e) {
    if (e?.name === "PasswordException") throw Object.assign(new Error(item.password ? "Esa contraseña no abre el PDF." : "El PDF tiene contraseña."), { code: "pdf_password" });
    throw sinReintento("No se pudo abrir el PDF (puede estar dañado o incompleto). Descárgalo de nuevo y vuelve a subirlo.");
  }
  if (item.password) notas.push("lo abrí con la contraseña");
  const N = Math.min(pdf.numPages, 80), OPS = pdfjsLib.OPS, paginas = [];
  if (pdf.numPages > N) notas.push(`tiene ${pdf.numPages} páginas; leí las primeras ${N}`);
  let escaneadas = 0, formularios = 0;
  for (let p = 1; p <= N; p++) {
    aviso?.(N > 1 ? `Leyendo página ${p} de ${N}…` : "Leyendo el PDF…");
    const page = await pdf.getPage(p), vp = page.getViewport({ scale: 1 });
    const { lineas, campos } = await Reglas.paginaPDF(page, p);      // texto con posición (derecho aunque la hoja venga girada) y campos llenados
    let imgMax = 0;
    const ops = await page.getOperatorList().catch(() => null);
    if (ops) for (let i = 0; i < ops.fnArray.length; i++) {
      const fn = ops.fnArray[i], a = ops.argsArray[i];
      if (fn === OPS.paintImageXObject) imgMax = Math.max(imgMax, (a?.[1] || 0) * (a?.[2] || 0));
      else if (fn === OPS.paintInlineImageXObject || fn === OPS.paintImageMaskXObject) imgMax = Math.max(imgMax, (a?.[0]?.width || 0) * (a?.[0]?.height || 0));
    }
    const util = lineas.map((l) => l.t).join("").replace(/\s/g, "");
    const conTexto = util.length > 120 && !textoBasura(util);
    const render = async (lado) => {
      const s = Math.min(4, lado / Math.max(vp.width, vp.height)), v2 = page.getViewport({ scale: s });
      const c = lienzo(v2.width, v2.height), x = c.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, c.height);
      await page.render({ canvasContext: x, viewport: v2 }).promise; return c;
    };
    if (campos.length) formularios++;
    if (conTexto && !(imgMax >= 500000 && util.length < 1500)) {
      paginas.push({ etiqueta: `página ${p}`, lineas, campos, ocr: false, render, n: p });
      continue;
    }
    if (escaneadas >= 30) { notas.push(`página ${p} en adelante: solo se leen 30 páginas escaneadas por archivo`); break; }
    const img = await render(2600);
    if (enBlanco(img)) { notas.push(`página ${p} en blanco; la omití`); continue; }
    escaneadas++;
    const r = await leerImagen(img, { foto: false, notas, pref: N > 1 ? `página ${p}: ` : "", aviso: (t) => aviso?.(N > 1 ? `Página ${p} de ${N}: ${t.toLowerCase()}` : t) });
    paginas.push({ etiqueta: `página ${p}`, lineas: r.lineas, campos, ocr: true, conf: r.conf, vista: r.vista, borrosa: r.borrosa, n: p });
  }
  if (Reglas.pareceXfa(paginas)) {                // formulario XFA: la página solo dice "Please wait…"; los datos van en un XML adentro
    let x = null;
    try { const pako = await libreria("pako"); x = Reglas.paginaXfa(new Uint8Array(await item.file.arrayBuffer()), (b) => pako.inflate(b)); } catch { x = null; }
    if (x) { notas.push("formulario XFA (Adobe LiveCycle): leí los datos que trae adentro"); return [x]; }
  }
  if (formularios) notas.push(`formulario PDF: leí los campos llenados de ${formularios} página(s)`);
  if (escaneadas && escaneadas < paginas.length) notas.push(`${paginas.length - escaneadas} página(s) con texto exacto y ${escaneadas} escaneada(s) leídas con el lector de fotos`);
  else if (escaneadas) notas.push(`escaneado: leí ${escaneadas} página(s) con el lector de fotos`);
  else notas.push(`digital: leí el texto exacto de ${paginas.length} página(s)`);
  return paginas;
}

/* ============================================================
   Cualquier archivo → páginas con renglones
   ============================================================ */
async function paginasDeArchivo(item, notas, aviso) {
  const fmt = await detectarFormato(item.file);
  item.kind = fmt === "pdf" ? "pdf" : ["zip", "office_viejo", "texto"].includes(fmt) ? (tipoPorNombre(item.file) === "img" ? "zip" : tipoPorNombre(item.file)) : "img";
  if (fmt === "pdf") return paginasPDF(item, notas, aviso);
  if (fmt === "office_viejo") throw sinReintento("Es un Word, Excel o PowerPoint antiguo (.doc, .xls o .ppt). Guárdalo como PDF o como .docx / .xlsx y súbelo de nuevo.");
  if (fmt === "video") throw sinReintento("Es un video. Sube una foto, captura de pantalla o PDF del documento.");
  if (fmt === "texto") return [{ etiqueta: "texto", lineas: Reglas.lineasDeTexto((await item.file.text()).slice(0, 200000)), campos: [], ocr: false }];
  if (fmt === "zip") {
    const ps = await abrirZip(item, notas);
    if (item.expandido) return [];
    const out = [];
    for (const p of ps) {
      if (p.texto) out.push({ etiqueta: p.etiqueta, lineas: Reglas.lineasDeTexto(p.texto), campos: [], ocr: false });
      else if (p.img) { const r = await leerImagen(p.img, { notas, pref: `${p.etiqueta}: `, aviso }); out.push({ etiqueta: p.etiqueta, lineas: r.lineas, campos: [], ocr: true, conf: r.conf, vista: r.vista, borrosa: r.borrosa }); }
    }
    return out;
  }
  const imgs = fmt === "tiff" ? await abrirTIFF(item.file) : [await abrirImagen(item.file, fmt)];
  const out = [];
  for (const [i, img] of imgs.entries()) {
    const et = imgs.length > 1 ? `página ${i + 1}` : "foto";
    const r = await leerImagen(img, { foto: fmt !== "tiff", notas, pref: imgs.length > 1 ? `${et}: ` : "", aviso });
    out.push({ etiqueta: et, lineas: r.lineas, campos: [], ocr: true, conf: r.conf, vista: r.vista, borrosa: r.borrosa });
  }
  return out;
}
/** Lee un archivo completo: páginas → documentos → verificaciones. Sin límite de archivos ni de páginas leídas por día. */
async function leerArchivo(item, aviso) {
  const notas = item.ajustes = [];
  aviso?.("Abriendo el archivo…");
  const paginas = await paginasDeArchivo(item, notas, aviso);
  if (item.expandido) return { docs: [], paginas: [] };
  if (!paginas.length) throw sinReintento("El archivo no trae páginas con texto que leer.");
  let docs = Reglas.leerDocumentos(paginas);
  // INE en foto: si no salió la CURP válida o el reverso, una lectura más enfocada
  for (const d of docs) {
    if (d.tipo !== "ine") continue;
    const pg = paginas.find((p) => p.ocr && p.vista);
    if (!pg) continue;
    if (!d.ine.nombre_completo || !d.ine.fecha_nacimiento || /reverso/i.test(d.descripcion) || !d.mrz) {
      aviso?.("Leyendo los renglones IDMEX…");
      const mrz = await leerMRZ(pg.vista).catch(() => null);
      if (mrz) {
        d.mrz = mrz;
        if (!d.ine.fecha_nacimiento && mrz.fecha_nacimiento && mrz.fechaVerificada) { d.ine.fecha_nacimiento = mrz.fecha_nacimiento; d.evidencia.fecha_nacimiento = "renglones IDMEX (dígito verificador correcto)"; d.confianza.fecha_nacimiento = "alta"; }
        if (!d.ine.nombre_completo && mrz.nombre) { d.ine.nombre_completo = mrz.nombre; d.evidencia.nombre_completo = "renglones IDMEX: " + mrz.ev; d.confianza.nombre_completo = "media"; }
        if (!d.ine.vigencia && mrz.vigencia) { d.ine.vigencia = mrz.vigencia; d.evidencia.vigencia = "renglones IDMEX"; d.confianza.vigencia = "media"; }
      }
    }
  }
  for (const d of docs) {
    const p = Reglas.validar(d);
    d.dudas = [...new Set([...(d.dudas || []), ...p])];
    if (paginas.some((x) => x.ocr) && d.tipo !== "otro") {
      d.leidoConFoto = true;
      if (paginas.some((x) => x.borrosa)) d.dudas.push("la imagen se ve borrosa: confirma los datos con el original");
    }
  }
  return { docs, paginas };
}
