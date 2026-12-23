"""Documentos de prueba (datos inventados) para medir las reglas de lectura.

Uso:  python3 generar.py <carpeta_salida> [semilla]

Escribe PDFs digitales de estados de cuenta (12 bancos, con su acomodo típico), solicitudes, cotizaciones y
comprobantes de domicilio, más casos difíciles, y un archivo esperado.json con lo que se debe leer de cada uno.
"""
import io, json, os, random, sys
from datetime import date, timedelta
from reportlab.pdfgen import canvas
from reportlab.lib.pagesizes import letter
from pypdf import PdfReader, PdfWriter

OUT = sys.argv[1]
os.makedirs(OUT, exist_ok=True)
random.seed(int(sys.argv[2]) if len(sys.argv) > 2 else 11)
W, H = letter
MES = ["", "ENE", "FEB", "MAR", "ABR", "MAY", "JUN", "JUL", "AGO", "SEP", "OCT", "NOV", "DIC"]
esperado = {}


def clabe(banco3, cuenta11):
    base = banco3 + "180" + cuenta11
    w = [3, 7, 1]
    s = sum((int(c) * w[i % 3]) % 10 for i, c in enumerate(base))
    return base + str((10 - s % 10) % 10)


def fmt(v):
    return f"{v:,.2f}"


def movimientos(abonos, cargos, n_ab, n_ca, y, m):
    """Reparte los totales en movimientos que suman exacto."""
    def partir(total, n):
        cortes = sorted(random.sample(range(1, int(total * 100)), n - 1))
        partes = [b - a for a, b in zip([0] + cortes, cortes + [int(round(total * 100))])]
        return [p / 100 for p in partes]
    movs = [("ab", v) for v in partir(abonos, n_ab)] + [("ca", v) for v in partir(cargos, n_ca)]
    random.shuffle(movs)
    dias = sorted(random.randint(1, 28) for _ in movs)
    descs_ab = ["SPEI RECIBIDO BANORTE", "SPEI RECIBIDO SANTANDER", "DEPOSITO EN EFECTIVO", "PAGO DE NOMINA", "TRASPASO DE CUENTA PROPIA", "SPEI RECIBIDO BANAMEX", "ABONO TRANSFERENCIA"]
    descs_ca = ["PAGO TARJETA OXXO", "COMPRA WALMART", "RETIRO CAJERO AUTOMATICO", "SPEI ENVIADO HSBC", "PAGO CFE", "DOMICILIACION TELMEX", "COMPRA AMAZON MX", "CARGO SPOTIFY"]
    return [(date(y, m, d), k, v, random.choice(descs_ab if k == "ab" else descs_ca)) for d, (k, v) in zip(dias, movs)]


class Doc:
    def __init__(self, path, espaciado=0.0, girada=False):
        self.c = canvas.Canvas(path, pagesize=(H, W) if girada else letter)   # reportlab invierte el tamaño al girar
        self.ancho, self.alto = (H, W) if girada else (W, H)
        self.y = self.alto - 50
        self.pag = 1
        self.espaciado = espaciado          # letras separadas (algunos PDF de bancos lo traen así)
        if girada:                          # hoja vertical marcada "girar 90°" con el texto dibujado de lado: se ve horizontal
            self.c.setPageRotation(90); self.c.translate(W, 0); self.c.rotate(90)

    def txt(self, x, t, size=9, bold=False, right=False):
        f = "Helvetica-Bold" if bold else "Helvetica"
        self.c.setFont(f, size)
        if self.espaciado:
            w = self.c.stringWidth(t, f, size) + self.espaciado * size * len(t)
            x0 = x - w if right else x
            o = self.c.beginText(x0, self.y); o.setFont(f, size); o.setCharSpace(self.espaciado * size); o.textLine(t); self.c.drawText(o)
            return
        (self.c.drawRightString if right else self.c.drawString)(x, self.y, t)

    def baja(self, n=13):
        self.y -= n

    def nueva(self, enc):
        self.c.showPage(); self.pag += 1; self.y = self.alto - 50
        self.txt(40, enc, 8); self.txt(self.ancho - 40, f"Página {self.pag}", 8, right=True); self.baja(20)

    def fin(self):
        self.c.showPage(); self.c.save()


def tabla_movs(d, movs, saldo0, enc, cols, fecha_fmt):
    xf, xd, xc, xa, xs = cols
    def cab():
        d.txt(xf, "FECHA", 8, True); d.txt(xd, "DESCRIPCIÓN", 8, True); d.txt(xc, "CARGOS", 8, True, right=True); d.txt(xa, "ABONOS", 8, True, right=True); d.txt(xs, "SALDO", 8, True, right=True); d.baja(14)
    cab()
    saldo = saldo0
    for f, k, v, desc in movs:
        if d.y < 70:
            d.nueva(enc); cab()
        saldo = saldo + v if k == "ab" else saldo - v
        d.txt(xf, fecha_fmt(f), 8); d.txt(xd, desc + f" REF {random.randint(100000, 999999)}", 8)
        d.txt(xc if k == "ca" else xa, fmt(v), 8, right=True); d.txt(xs, fmt(saldo), 8, right=True); d.baja(11)
    return saldo


TIT = [("MARIA GUADALUPE HERNANDEZ RUIZ", ["C ERMITA 214 INT 3", "COL SANTA MARTHA ACATITLA", "IZTAPALAPA CDMX C.P. 09510"]),
       ("JUAN CARLOS PEREZ LOPEZ", ["AV REVOLUCION 1520 DEPTO 4", "COL GUADALUPE INN", "ALVARO OBREGON, CDMX CP 01020"]),
       ("ERIKA LESLIE LEDESMA MARTINEZ", ["CERRADA DIVISION DEL NORTE 19", "COL SANTANA NORTE", "TLAHUAC CIUDAD DE MEXICO 13300"])]


def registrar(nombre, banco, tit, cta4, ini, fin, si, ab, ca, sf, **extra):
    esperado.setdefault(nombre, {"_tipo": "estado_cuenta", "_docs": []})["_docs"].append(
        {"banco": banco, "titular": tit, "cuenta_terminacion": cta4, "periodo_inicio": ini, "periodo_fin": fin,
         "saldo_inicial": si, "total_depositos_abonos": ab, "total_retiros_cargos": ca, "saldo_final": sf, **extra})


def montos():
    si = round(random.uniform(500, 40000), 2); ab = round(random.uniform(8000, 90000), 2); ca = round(random.uniform(5000, ab + si - 100), 2)
    return si, ab, ca, round(si + ab - ca, 2)


def bbva(nombre, meses, tit=0, **kw):
    d = Doc(f"{OUT}/{nombre}.pdf", **kw)
    t, dom = TIT[tit]
    cuenta = "01234548" + str(21 + tit)
    cl = clabe("012", "0" + cuenta)
    saldo = round(random.uniform(3000, 20000), 2)
    for idx, (y, m) in enumerate(meses):
        if idx: d.nueva("BBVA MÉXICO")
        ultimo = (date(y, m % 12 + 1, 1) - timedelta(days=1)).day if m < 12 else 31
        si = saldo; ab = round(random.uniform(15000, 60000), 2); ca = round(random.uniform(8000, ab + si - 200), 2); sf = round(si + ab - ca, 2)
        d.txt(40, "BBVA MÉXICO, S.A., INSTITUCIÓN DE BANCA MÚLTIPLE, GRUPO FINANCIERO BBVA MÉXICO", 7); d.baja(14)
        d.txt(40, "Estado de Cuenta", 14, True); d.txt(d.ancho - 40, "Libretón Básico Cuenta Digital", 9, right=True); d.baja(22)
        d.txt(40, t, 10, True); d.txt(330, f"Periodo DEL {1:02d}/{m:02d}/{y} AL {ultimo:02d}/{m:02d}/{y}", 9); d.baja(13)
        d.txt(40, dom[0], 9); d.txt(330, f"Fecha de Corte {ultimo:02d}/{m:02d}/{y}", 9); d.baja(13)
        d.txt(40, dom[1], 9); d.txt(330, f"No. de Cuenta {cuenta}", 9); d.baja(13)
        d.txt(40, dom[2], 9); d.txt(330, f"No. de Cliente {random.randint(10000000, 99999999)}", 9); d.baja(13)
        d.txt(330, f"Cuenta CLABE {cl}", 9); d.baja(13)
        d.txt(330, "R.F.C. HERG880714AB1", 9); d.baja(24)
        d.txt(40, "Información Financiera", 10, True); d.baja(14)
        d.txt(40, "Rendimiento", 9, True); d.txt(330, "Comportamiento", 9, True); d.baja(13)
        d.txt(40, "Saldo Promedio", 9); d.txt(240, fmt(round((si + sf) / 2 + 123.45, 2)), 9, right=True); d.txt(330, "Saldo Anterior", 9); d.txt(d.ancho - 40, fmt(si), 9, right=True); d.baja(13)
        d.txt(40, "Días del Periodo", 9); d.txt(240, str(ultimo), 9, right=True); d.txt(330, f"Depósitos / Abonos (+)        {random.randint(5, 20)}", 9); d.txt(d.ancho - 40, fmt(ab), 9, right=True); d.baja(13)
        d.txt(40, "Tasa Bruta Anual %", 9); d.txt(240, "0.00", 9, right=True); d.txt(330, f"Retiros / Cargos (-)        {random.randint(10, 40)}", 9); d.txt(d.ancho - 40, fmt(ca), 9, right=True); d.baja(13)
        d.txt(40, "Comisiones", 9); d.txt(240, "0.00", 9, right=True); d.txt(330, "Saldo Final", 9); d.txt(d.ancho - 40, fmt(sf), 9, right=True); d.baja(13)
        d.txt(330, "Saldo Promedio Mínimo Mensual", 9); d.txt(d.ancho - 40, fmt(1500.00), 9, right=True); d.baja(24)
        d.txt(40, "Detalle de Movimientos Realizados", 10, True); d.baja(16)
        movs = movimientos(ab, ca, random.randint(5, 12), random.randint(15, 35), y, m)
        tabla_movs(d, movs, si, "BBVA MÉXICO  Estado de Cuenta", (40, 100, 400, 480, d.ancho - 40), lambda f: f"{f.day:02d}/{MES[f.month]}")
        d.baja(8); d.txt(100, "Total de Movimientos", 8, True); d.baja(11)
        d.txt(100, "TOTAL IMPORTE CARGOS", 8); d.txt(400, fmt(ca), 8, right=True); d.baja(11)
        d.txt(100, "TOTAL IMPORTE ABONOS", 8); d.txt(480, fmt(ab), 8, right=True); d.baja(11)
        registrar(nombre, "BBVA", t, cuenta[-4:], f"{y}-{m:02d}-01", f"{y}-{m:02d}-{ultimo:02d}", si, ab, ca, sf)
        saldo = sf
    d.fin()


def santander(nombre):
    d = Doc(f"{OUT}/{nombre}.pdf"); t, dom = TIT[1]; si, ab, ca, sf = montos(); y, m = 2026, 11
    d.txt(40, "Santander", 16, True); d.txt(W - 40, "Banco Santander México, S.A., Institución de Banca Múltiple", 7, right=True); d.baja(24)
    d.txt(40, "ESTADO DE CUENTA  SUPER CUENTA", 11, True); d.baja(18)
    d.txt(40, t, 9, True); d.txt(360, "PERIODO: 01-NOV-2026 AL 30-NOV-2026", 9); d.baja(12)
    for k, l in enumerate(dom):
        d.txt(40, l, 9)
        if k == 0: d.txt(360, "CUENTA: 65-50123456-7", 9)
        if k == 1: d.txt(360, "FECHA DE CORTE: 30-NOV-2026", 9)
        d.baja(12)
    d.baja(16); d.txt(40, "RESUMEN DE MOVIMIENTOS", 10, True); d.baja(16)
    xs = [110, 250, 390, 530]
    for x, e in zip(xs, ["SALDO ANTERIOR", "DEPÓSITOS", "RETIROS", "SALDO FINAL"]): d.txt(x, e, 8, True, right=True)
    d.baja(12)
    for x, v in zip(xs, [si, ab, ca, sf]): d.txt(x, "$" + fmt(v), 9, right=True)
    d.baja(18); d.txt(40, "SALDO PROMEDIO DIARIO", 8); d.txt(250, "$" + fmt(round(si * 1.1, 2)), 8, right=True); d.baja(20)
    tabla_movs(d, movimientos(ab, ca, 8, 20, y, m), si, "ESTADO DE CUENTA SANTANDER", (40, 100, 400, 480, W - 40), lambda f: f"{f.day:02d}-{MES[f.month]}-{f.year}")
    d.fin()
    registrar(nombre, "Santander", t, "4567", "2026-11-01", "2026-11-30", si, ab, ca, sf)


def banorte(nombre):
    d = Doc(f"{OUT}/{nombre}.pdf"); t, dom = TIT[0]; si, ab, ca, sf = montos()
    d.txt(40, "BANORTE", 16, True); d.baja(16); d.txt(40, "Banco Mercantil del Norte, S.A., Institución de Banca Múltiple, Grupo Financiero Banorte", 7); d.baja(20)
    d.txt(40, "Estado de Cuenta / Enlace Personal", 11, True); d.baja(16)
    d.txt(40, "Nombre del Cliente: " + t, 9); d.baja(12)
    for l in dom: d.txt(40, l, 9); d.baja(12)
    d.baja(6); d.txt(40, "Periodo Del 01/Oct/2026 al 31/Oct/2026", 9); d.txt(360, "No. de cuenta: 0876543219", 9); d.baja(20)
    d.txt(40, "RESUMEN DEL PERIODO", 10, True); d.baja(14)
    for e, v in [("Saldo inicial del periodo", si), ("(+) Total de depósitos", ab), ("(-) Total de retiros", ca), ("Saldo al corte", sf), ("Saldo promedio del periodo", round(si + 1000.5, 2))]:
        d.txt(40, e + " " + "." * (60 - len(e)), 9); d.txt(400, "$" + fmt(v), 9, right=True); d.baja(13)
    d.baja(10)
    tabla_movs(d, movimientos(ab, ca, 6, 25, 2026, 10), si, "BANORTE Estado de Cuenta", (40, 100, 400, 480, W - 40), lambda f: f"{f.day:02d}-{MES[f.month].title()}-{str(f.year)[2:]}")
    d.fin()
    registrar(nombre, "Banorte", t, "3219", "2026-10-01", "2026-10-31", si, ab, ca, sf)


def banamex(nombre):
    d = Doc(f"{OUT}/{nombre}.pdf"); t, dom = TIT[1]; si, ab, ca, sf = montos()
    d.txt(40, "citibanamex", 15, True); d.baja(16); d.txt(40, "Banco Nacional de México, S.A., integrante del Grupo Financiero Banamex", 7); d.baja(20)
    d.txt(40, t, 9, True); d.baja(12)
    for l in dom: d.txt(40, l, 9); d.baja(12)
    d.baja(8); d.txt(40, "ESTADO DE CUENTA PERFILES DEL 1 AL 30 DE SEPTIEMBRE DE 2026", 9, True); d.baja(12)
    d.txt(40, "CUENTA 7001234 5678", 9); d.txt(300, "CLABE " + clabe("002", "70012345678"), 9); d.baja(20)
    d.txt(40, "Resumen del periodo", 10, True); d.baja(14)
    d.txt(40, "Saldo anterior", 9); d.txt(230, "$" + fmt(si), 9, right=True); d.txt(300, "Depósitos", 9); d.txt(W - 40, "$" + fmt(ab), 9, right=True); d.baja(13)
    d.txt(40, "Retiros", 9); d.txt(230, "$" + fmt(ca), 9, right=True); d.txt(300, "Saldo al corte", 9); d.txt(W - 40, "$" + fmt(sf), 9, right=True); d.baja(13)
    d.txt(40, "Comisiones cobradas", 9); d.txt(230, "$0.00", 9, right=True); d.txt(300, "GAT Nominal 0.00% GAT Real -3.85%", 8); d.baja(20)
    tabla_movs(d, movimientos(ab, ca, 5, 18, 2026, 9), si, "citibanamex", (40, 100, 400, 480, W - 40), lambda f: f"{f.day:02d} {MES[f.month]}")
    d.fin()
    registrar(nombre, "Banamex", t, "5678", "2026-09-01", "2026-09-30", si, ab, ca, sf)


def hsbc(nombre):
    d = Doc(f"{OUT}/{nombre}.pdf"); t, dom = TIT[2]; si, ab, ca, sf = montos()
    d.txt(40, "HSBC", 16, True); d.txt(W - 40, "HSBC México, S.A., Institución de Banca Múltiple, Grupo Financiero HSBC", 7, right=True); d.baja(24)
    d.txt(40, "Estado de cuenta  Cuenta Flexible", 11, True); d.baja(16)
    d.txt(40, t, 9); d.txt(360, "Periodo: 01/10/2026 - 31/10/2026", 9); d.baja(12)
    for k, l in enumerate(dom):
        d.txt(40, l, 9)
        if k == 0: d.txt(360, "Número de cuenta: 4012345678", 9)
        d.baja(12)
    d.baja(16); d.txt(40, "Concepto", 8, True); d.txt(250, "Número", 8, True, right=True); d.txt(380, "Importe", 8, True, right=True); d.baja(12)
    for e, n, v in [("Saldo inicial", "", si), ("Depósitos", "9", ab), ("Retiros", "27", ca), ("Saldo final", "", sf)]:
        d.txt(40, e, 9); d.txt(250, n, 9, right=True); d.txt(380, fmt(v), 9, right=True); d.baja(13)
    d.baja(14)
    tabla_movs(d, movimientos(ab, ca, 9, 27, 2026, 10), si, "HSBC Estado de cuenta", (40, 100, 400, 480, W - 40), lambda f: f"{f.day:02d}/{f.month:02d}/{f.year}")
    d.fin()
    registrar(nombre, "HSBC", t, "5678", "2026-10-01", "2026-10-31", si, ab, ca, sf)


def scotiabank(nombre):
    d = Doc(f"{OUT}/{nombre}.pdf"); t, dom = TIT[0]; si, ab, ca, sf = montos()
    d.txt(40, "Scotiabank", 16, True); d.txt(W - 40, "Scotiabank Inverlat, S.A.", 7, right=True); d.baja(24)
    d.txt(40, "ESTADO DE CUENTA ÚNICO", 11, True); d.txt(360, "Periodo 01OCT26 - 31OCT26", 9); d.baja(16)
    d.txt(40, "Cliente: " + t, 9); d.txt(360, "Cuenta No. 25601234567", 9); d.baja(12)
    for l in dom: d.txt(40, l, 9); d.baja(12)
    d.baja(16); d.txt(40, "Resumen", 10, True); d.baja(14)
    for e, v in [("Saldo inicial", si), ("(+) Depósitos", ab), ("(-) Retiros", ca), ("(=) Saldo final", sf)]:
        d.txt(60, e, 9); d.txt(300, "$ " + fmt(v), 9, right=True); d.baja(13)
    d.baja(14)
    tabla_movs(d, movimientos(ab, ca, 7, 22, 2026, 10), si, "Scotiabank", (40, 100, 400, 480, W - 40), lambda f: f"{f.day:02d}{MES[f.month]}{str(f.year)[2:]}")
    d.fin()
    registrar(nombre, "Scotiabank", t, "4567", "2026-10-01", "2026-10-31", si, ab, ca, sf)


def nu(nombre):
    d = Doc(f"{OUT}/{nombre}.pdf"); t, dom = TIT[2]; si, ab, ca, sf = montos()
    d.txt(40, "nu", 22, True); d.txt(W - 40, "Nu México Financiera, S.A. de C.V., S.F.P.", 7, right=True); d.baja(30)
    d.txt(40, "Estado de cuenta de tu Cuenta Nu", 12, True); d.baja(16)
    d.txt(40, t, 9); d.baja(12)
    for l in dom: d.txt(40, l, 9); d.baja(12)
    d.baja(6); d.txt(40, "Periodo: del 1 al 31 de octubre de 2026", 9); d.baja(12); d.txt(40, "Número de cuenta: **** 9087", 9); d.baja(24)
    d.txt(40, "Resumen de tu cuenta", 11, True); d.baja(22)
    xs = [40, 180, 320, 460]
    for x, v in zip(xs, [si, ab, ca, sf]): d.txt(x, "$" + fmt(v), 13, True)
    d.baja(14)
    for x, e in zip(xs, ["Saldo al inicio del periodo", "Dinero que entró", "Dinero que salió", "Saldo al final del periodo"]): d.txt(x, e, 8)
    d.baja(26)
    tabla_movs(d, movimientos(ab, ca, 6, 15, 2026, 10), si, "Cuenta Nu", (40, 100, 400, 480, W - 40), lambda f: f"{f.day:02d} {MES[f.month].lower()} {f.year}")
    d.fin()
    registrar(nombre, "Nu", t, "9087", "2026-10-01", "2026-10-31", si, ab, ca, sf)


def mercadopago(nombre):
    d = Doc(f"{OUT}/{nombre}.pdf"); t, dom = TIT[1]; si, ab, ca, sf = montos()
    d.txt(40, "mercado pago", 15, True); d.txt(W - 40, "MercadoLibre S de RL de CV / Mercado Pago", 7, right=True); d.baja(24)
    d.txt(40, "Resumen de tu cuenta", 11, True); d.baja(16)
    d.txt(40, "Titular: " + t, 9); d.baja(12); d.txt(40, "CVU / CLABE: " + clabe("722", "96912345678"), 9); d.baja(12)
    d.txt(40, "Periodo: Octubre 2026", 9); d.baja(20)
    for e, v in [("Saldo inicial", si), ("Entradas", ab), ("Salidas", ca), ("Saldo final", sf)]:
        d.txt(40, e, 10); d.txt(300, "$ " + fmt(v), 10, right=True); d.baja(14)
    d.baja(10)
    tabla_movs(d, movimientos(ab, ca, 6, 14, 2026, 10), si, "Mercado Pago", (40, 100, 400, 480, W - 40), lambda f: f"{f.day:02d}/{f.month:02d}/{f.year}")
    d.fin()
    registrar(nombre, "Mercado Pago", t, "5678", "2026-10-01", "2026-10-31", si, ab, ca, sf)


def hey(nombre):
    d = Doc(f"{OUT}/{nombre}.pdf"); t, dom = TIT[0]; si, ab, ca, sf = montos()
    d.txt(40, "hey, banco", 15, True); d.txt(W - 40, "Banco Regional, S.A., Institución de Banca Múltiple, Banregio Grupo Financiero", 6, right=True); d.baja(24)
    d.txt(40, "Estado de cuenta Cuenta Hey", 11, True); d.baja(16)
    d.txt(40, t, 9); d.txt(360, "01 oct 2026 - 31 oct 2026", 9); d.baja(12)
    for l in dom: d.txt(40, l, 9); d.baja(12)
    d.txt(360, "Cuenta: 123456789012", 9); d.baja(20)
    for e, v in [("Saldo anterior", si), ("Abonos", ab), ("Cargos", ca), ("Saldo al corte", sf)]:
        d.txt(40, e, 9); d.txt(250, fmt(v), 9, right=True); d.baja(13)
    d.baja(12)
    tabla_movs(d, movimientos(ab, ca, 5, 19, 2026, 10), si, "hey banco", (40, 100, 400, 480, W - 40), lambda f: f"{f.day:02d} {MES[f.month].lower()}")
    d.fin()
    registrar(nombre, "Hey Banco", t, "9012", "2026-10-01", "2026-10-31", si, ab, ca, sf)


def azteca(nombre):
    d = Doc(f"{OUT}/{nombre}.pdf"); t, dom = TIT[2]; si, ab, ca, sf = montos()
    d.txt(40, "Banco Azteca", 15, True); d.baja(22); d.txt(40, "ESTADO DE CUENTA GUARDADITO", 11, True); d.baja(16)
    d.txt(40, "CLIENTE: " + t, 9); d.baja(12)
    for l in dom: d.txt(40, l, 9); d.baja(12)
    d.txt(40, "PERIODO: 01/10/2026 - 31/10/2026", 9); d.txt(360, "NÚMERO DE CUENTA: 12345678901234", 9); d.baja(20)
    d.txt(40, "SALDO ANTERIOR: $" + fmt(si), 9); d.baja(13); d.txt(40, "DEPÓSITOS: $" + fmt(ab), 9); d.baja(13)
    d.txt(40, "RETIROS: $" + fmt(ca), 9); d.baja(13); d.txt(40, "SALDO ACTUAL: $" + fmt(sf), 9); d.baja(20)
    tabla_movs(d, movimientos(ab, ca, 4, 12, 2026, 10), si, "Banco Azteca", (40, 100, 400, 480, W - 40), lambda f: f"{f.day:02d}/{f.month:02d}/{f.year}")
    d.fin()
    registrar(nombre, "Banco Azteca", t, "1234", "2026-10-01", "2026-10-31", si, ab, ca, sf)


def bancoppel(nombre):
    d = Doc(f"{OUT}/{nombre}.pdf"); t, dom = TIT[0]; si, ab, ca, sf = montos()
    d.txt(40, "BanCoppel", 15, True); d.txt(W - 40, "BanCoppel, S.A., Institución de Banca Múltiple", 7, right=True); d.baja(24)
    d.txt(40, "Estado de Cuenta Efectiva", 11, True); d.txt(360, "Fecha de corte: 31/10/2026", 9); d.baja(16)
    d.txt(40, t, 9); d.txt(360, "Cuenta: 4169 1612 3456 7890", 9); d.baja(12)
    for l in dom: d.txt(40, l, 9); d.baja(12)
    d.baja(14)
    for e, v in [("Saldo anterior", si), ("Abonos", ab), ("Cargos", ca), ("Saldo actual", sf)]:
        d.txt(40, e, 9); d.txt(300, fmt(v), 9, right=True); d.baja(13)
    d.baja(10)
    tabla_movs(d, movimientos(ab, ca, 4, 16, 2026, 10), si, "BanCoppel", (40, 100, 400, 480, W - 40), lambda f: f"{f.day:02d}/{f.month:02d}")
    d.fin()
    registrar(nombre, "BanCoppel", t, "7890", None, "2026-10-31", si, ab, ca, sf)


def inbursa(nombre):
    d = Doc(f"{OUT}/{nombre}.pdf"); t, dom = TIT[1]; si, ab, ca, sf = montos()
    d.txt(40, "INBURSA", 15, True); d.txt(W - 40, "Banco Inbursa, S.A., Institución de Banca Múltiple, Grupo Financiero Inbursa", 6, right=True); d.baja(24)
    d.txt(40, "ESTADO DE CUENTA CT INBURSA", 11, True); d.baja(16)
    d.txt(40, t, 9); d.txt(330, "PERIODO DEL 1 OCT 2026 AL 31 OCT 2026", 9); d.baja(12)
    for l in dom: d.txt(40, l, 9); d.baja(12)
    d.txt(330, "CUENTA 50012345432", 9); d.baja(18)
    d.txt(40, "SALDO ANTERIOR", 8, True); d.txt(160, "ABONOS", 8, True); d.txt(280, "CARGOS", 8, True); d.txt(400, "SALDO ACTUAL", 8, True); d.baja(12)
    d.txt(40, fmt(si), 9); d.txt(160, fmt(ab), 9); d.txt(280, fmt(ca), 9); d.txt(400, fmt(sf), 9); d.baja(20)
    tabla_movs(d, movimientos(ab, ca, 5, 15, 2026, 10), si, "INBURSA", (40, 100, 400, 480, W - 40), lambda f: f"{MES[f.month]}. {f.day:02d}")
    d.fin()
    registrar(nombre, "Inbursa", t, "5432", "2026-10-01", "2026-10-31", si, ab, ca, sf)


# ---------- Casos difíciles nuevos ----------
def comisiones_aparte(nombre):
    """El resumen trae comisiones e IVA aparte: saldo final = inicial + depósitos − retiros − comisiones − IVA."""
    d = Doc(f"{OUT}/{nombre}.pdf"); t, dom = TIT[1]; si, ab, ca, _ = montos()
    com, iva = 150.00, 24.00
    sf = round(si + ab - ca - com - iva, 2)
    d.txt(40, "Banregio", 15, True); d.txt(W - 40, "Banco Regional, S.A., Institución de Banca Múltiple", 7, right=True); d.baja(24)
    d.txt(40, "ESTADO DE CUENTA", 11, True); d.txt(360, "Periodo del 01/09/2026 al 30/09/2026", 9); d.baja(16)
    d.txt(40, t, 9); d.txt(360, "Cuenta: 012345678901", 9); d.baja(12)
    for l in dom: d.txt(40, l, 9); d.baja(12)
    d.baja(14); d.txt(40, "Resumen", 10, True); d.baja(14)
    for e, v in [("Saldo anterior", si), ("Depósitos", ab), ("Retiros", ca), ("Comisiones", com), ("IVA", iva), ("Saldo final", sf)]:
        d.txt(40, e, 9); d.txt(300, fmt(v), 9, right=True); d.baja(13)
    d.baja(10)
    tabla_movs(d, movimientos(ab, ca, 5, 12, 2026, 9), si, "Banregio", (40, 100, 400, 480, W - 40), lambda f: f"{f.day:02d}/{f.month:02d}/{f.year}")
    d.fin()
    registrar(nombre, "Banregio", t, "8901", "2026-09-01", "2026-09-30", si, ab, ca, sf)


def letras_espaciadas(nombre):
    """PDF cuyo texto viene con letras separadas (pasa con algunos generadores de estados de cuenta)."""
    bbva(nombre, [(2026, 9)], tit=2, espaciado=0.18)


def pagina_girada(nombre):
    """Estado de cuenta horizontal: la página viene girada 90° dentro del PDF."""
    d = Doc(f"{OUT}/{nombre}.pdf", girada=True); t, dom = TIT[0]; si, ab, ca, sf = montos()
    d.txt(40, "Afirme", 15, True); d.txt(d.ancho - 40, "Banca Afirme, S.A., Institución de Banca Múltiple", 7, right=True); d.baja(24)
    d.txt(40, "ESTADO DE CUENTA", 11, True); d.txt(420, "Periodo: 01/08/2026 al 31/08/2026", 9); d.baja(16)
    d.txt(40, t, 9); d.txt(420, "Cuenta: 4455667788", 9); d.baja(12)
    for l in dom: d.txt(40, l, 9); d.baja(12)
    d.baja(14)
    for e, v in [("Saldo anterior", si), ("Depósitos", ab), ("Retiros", ca), ("Saldo final", sf)]:
        d.txt(40, e, 9); d.txt(300, fmt(v), 9, right=True); d.baja(13)
    d.fin()
    registrar(nombre, "Afirme", t, "7788", "2026-08-01", "2026-08-31", si, ab, ca, sf)


def tarjeta_credito(nombre):
    """Tarjeta de crédito: sus 'pagos y abonos' no son ingresos; no debe entrar al promedio."""
    d = Doc(f"{OUT}/{nombre}.pdf"); t, dom = TIT[0]
    d.txt(40, "BBVA MÉXICO", 15, True); d.baja(22); d.txt(40, "Estado de Cuenta Tarjeta de Crédito Azul", 11, True); d.baja(16)
    d.txt(40, t, 9); d.txt(360, "Periodo: 05/10/2026 al 04/11/2026", 9); d.baja(12)
    for l in dom: d.txt(40, l, 9); d.baja(12)
    d.txt(360, "Límite de crédito: $45,000.00", 9); d.baja(12); d.txt(360, "Pago mínimo: $1,250.00", 9); d.baja(12)
    d.txt(360, "Pago para no generar intereses: $9,870.50", 9); d.baja(20)
    for e, v in [("Saldo anterior", 8000.00), ("Pagos y abonos", 8000.00), ("Cargos regulares", 9870.50), ("Saldo al corte", 9870.50)]:
        d.txt(40, e, 9); d.txt(300, fmt(v), 9, right=True); d.baja(13)
    d.fin()
    esperado[nombre] = {"_tipo": "estado_cuenta", "_tarjeta": True}


def mes_primero(nombre):
    """Periodo escrito con el mes primero: 'Oct 01, 2026 - Oct 31, 2026'."""
    d = Doc(f"{OUT}/{nombre}.pdf"); t, dom = TIT[2]; si, ab, ca, sf = montos()
    d.txt(40, "Klar", 15, True); d.baja(22); d.txt(40, "Estado de cuenta Klar", 11, True); d.baja(16)
    d.txt(40, t, 9); d.txt(360, "Oct 01, 2026 - Oct 31, 2026", 9); d.baja(12)
    for l in dom: d.txt(40, l, 9); d.baja(12)
    d.txt(360, "Cuenta: 9988776655", 9); d.baja(20)
    for e, v in [("Saldo inicial", si), ("Ingresos", ab), ("Gastos", ca), ("Saldo final", sf)]:
        d.txt(40, e, 9); d.txt(300, fmt(v), 9, right=True); d.baja(13)
    d.fin()
    registrar(nombre, "Klar", t, "6655", "2026-10-01", "2026-10-31", si, ab, ca, sf)


def caracteres_raros(nombre):
    """Texto con espacios duros, signo menos tipográfico y ligaduras (fi): deben leerse igual."""
    d = Doc(f"{OUT}/{nombre}.pdf"); t, dom = TIT[1]; si, ab, ca, sf = montos()
    d.c.setFont("Helvetica", 9)
    d.txt(40, "HSBC", 15, True); d.baja(22); d.txt(40, "Estado de cuenta", 11, True); d.baja(16)
    d.txt(40, t, 9); d.txt(360, "Periodo:\u00a001/10/2026\u00a0–\u00a031/10/2026", 9); d.baja(12)
    for l in dom: d.txt(40, l, 9); d.baja(12)
    d.txt(360, "Número de cuenta:\u00a04012340000", 9); d.baja(20)
    for e, v in [("Saldo\u00a0inicial", si), ("Depósitos", ab), ("Retiros", ca), ("Saldo\u00a0ﬁnal", sf)]:
        d.txt(40, e, 9); d.txt(300, "$\u00a0" + fmt(v).replace(",", ","), 9, right=True); d.baja(13)
    d.fin()
    registrar(nombre, "HSBC", t, "0000", "2026-10-01", "2026-10-31", si, ab, ca, sf)


def sin_resumen(nombre):
    """Solo trae saldo anterior y final: el total de abonos sale de sumar la tabla de movimientos."""
    d = Doc(f"{OUT}/{nombre}.pdf"); t, dom = TIT[2]; si, ab, ca, sf = montos()
    d.txt(40, "Bansí", 15, True); d.txt(W - 40, "Bansí, S.A., Institución de Banca Múltiple", 7, right=True); d.baja(24)
    d.txt(40, "ESTADO DE CUENTA", 11, True); d.txt(360, "Periodo: 01/10/2026 al 31/10/2026", 9); d.baja(16)
    d.txt(40, t, 9); d.txt(360, "Cuenta: 3344556677", 9); d.baja(12)
    for l in dom: d.txt(40, l, 9); d.baja(12)
    d.baja(14); d.txt(40, "Saldo anterior", 9); d.txt(300, fmt(si), 9, right=True); d.baja(13)
    d.txt(40, "Saldo final", 9); d.txt(300, fmt(sf), 9, right=True); d.baja(20)
    tabla_movs(d, movimientos(ab, ca, 6, 14, 2026, 10), si, "Bansí", (40, 100, 400, 480, W - 40), lambda f: f"{f.day:02d}/{f.month:02d}/{f.year}")
    d.fin()
    registrar(nombre, "Bansí", t, "6677", "2026-10-01", "2026-10-31", si, ab, ca, sf)


bbva("bbva_octubre", [(2026, 10)])
bbva("bbva_tres_meses", [(2026, 8), (2026, 9), (2026, 10)], tit=1)
santander("santander_nov"); banorte("banorte_oct"); banamex("banamex_sep"); hsbc("hsbc_oct"); scotiabank("scotiabank_oct")
nu("nu_oct"); mercadopago("mercadopago_oct"); hey("hey_oct"); azteca("azteca_oct"); bancoppel("bancoppel_oct"); inbursa("inbursa_oct")
comisiones_aparte("dificil_comisiones"); letras_espaciadas("dificil_letras_espaciadas"); pagina_girada("dificil_pagina_girada")
tarjeta_credito("dificil_tarjeta_credito"); mes_primero("dificil_mes_primero"); caracteres_raros("dificil_caracteres"); sin_resumen("dificil_sin_resumen")


# ---------- Solicitudes ----------
def t_(c, x, y, s, size=9, bold=False):
    c.setFont("Helvetica-Bold" if bold else "Helvetica", size); c.drawString(x, y, s)


c = canvas.Canvas(f"{OUT}/sol_etiquetas.pdf", pagesize=letter); y = H - 50
t_(c, 40, y, "GM Financial de México", 12, True); y -= 18; t_(c, 40, y, "SOLICITUD DE CRÉDITO AUTOMOTRIZ PERSONA FÍSICA", 11, True); y -= 24
t_(c, 40, y, "DATOS DEL SOLICITANTE", 10, True); y -= 16
for a, b in [("Nombre(s): JUAN CARLOS", "Apellido paterno: PEREZ"), ("Apellido materno: LOPEZ", "Fecha de nacimiento: 03/02/1990"),
             ("CURP: PELJ900203HDFRPN08", "RFC: PELJ900203AB1"), ("Correo electrónico: juancarlos.perez90@gmail.com", "Teléfono celular: 55 4433 2211"),
             ("Teléfono de casa: 55 5555 1234", "Estado civil: CASADO"), ("Calle y número: AV REVOLUCION 1520 DEPTO 4", "Colonia: GUADALUPE INN"),
             ("C.P.: 01020", "Municipio: ALVARO OBREGON"), ("Estado: CIUDAD DE MEXICO", "Años en el domicilio: 6")]:
    t_(c, 40, y, a); t_(c, 320, y, b); y -= 15
y -= 10; t_(c, 40, y, "DATOS DEL EMPLEO", 10, True); y -= 16
t_(c, 40, y, "Empresa: CONSTRUCTORA DEL VALLE SA DE CV"); t_(c, 320, y, "Puesto: GERENTE"); y -= 15
t_(c, 40, y, "Correo del trabajo: jperez@constructoradelvalle.mx"); t_(c, 320, y, "Teléfono oficina: 55 2020 3030"); y -= 25
t_(c, 40, y, "REFERENCIAS PERSONALES", 10, True); y -= 16
t_(c, 40, y, "Nombre: ROSA MARIA LOPEZ GARCIA"); t_(c, 320, y, "Teléfono celular: 55 9988 7766"); y -= 15
t_(c, 40, y, "Nombre: PEDRO RAMIREZ SOTO"); t_(c, 320, y, "Correo electrónico: pedro.rs@hotmail.com"); y -= 15
c.showPage(); c.save()
esperado["sol_etiquetas"] = {"_tipo": "solicitud", "nombre_completo": "JUAN CARLOS PEREZ LOPEZ", "fecha_nacimiento": "1990-02-03", "curp": "PELJ900203HDFRPN08", "rfc": "PELJ900203AB1",
                             "correo": "juancarlos.perez90@gmail.com", "telefono_celular": "5544332211", "calle_numero": "AV REVOLUCION 1520 DEPTO 4", "colonia": "GUADALUPE INN",
                             "cp": "01020", "municipio_estado": "ALVARO OBREGON, CIUDAD DE MEXICO"}

c = canvas.Canvas(f"{OUT}/sol_casillas.pdf", pagesize=letter); y = H - 50
t_(c, 40, y, "NR FINANCE MÉXICO   Solicitud de Crédito", 12, True); y -= 26
t_(c, 40, y, "1. DATOS PERSONALES DEL SOLICITANTE", 10, True); y -= 18


def fila(etqs, vals, xs):
    global y
    for x, e in zip(xs, etqs): t_(c, x, y, e, 7)
    y -= 11
    for x, v in zip(xs, vals): t_(c, x, y, v, 10)
    y -= 6; c.line(40, y, W - 40, y); y -= 12


fila(["Apellido paterno", "Apellido materno", "Nombre(s)"], ["HERNANDEZ", "RUIZ", "MARIA GUADALUPE"], [40, 200, 360])
fila(["Fecha de nacimiento", "R.F.C.", "CURP"], ["14/07/1988", "HERG880714AB1", "HERG880714MDFRZD09"], [40, 200, 360])
fila(["Calle", "No. Ext.", "No. Int."], ["CALLE ERMITA", "214", "3"], [40, 300, 420])
fila(["Colonia", "C.P.", "Alcaldía / Municipio", "Estado"], ["SANTA MARTHA ACATITLA", "09510", "IZTAPALAPA", "CDMX"], [40, 230, 300, 460])
fila(["Teléfono celular", "Teléfono particular", "Correo electrónico"], ["5523418876", "5556781234", "lupita.hdz88@gmail.com"], [40, 180, 330])
y -= 6; t_(c, 40, y, "2. DATOS DEL CÓNYUGE", 10, True); y -= 18
fila(["Apellido paterno", "Apellido materno", "Nombre(s)"], ["RAMIREZ", "SOTO", "PEDRO"], [40, 200, 360])
fila(["Teléfono celular", "Correo electrónico"], ["5511112222", "pedro.ramirez@yahoo.com.mx"], [40, 200])
y -= 6; t_(c, 40, y, "3. REFERENCIAS", 10, True); y -= 18
fila(["Nombre", "Parentesco", "Teléfono celular"], ["JOSE LUIS RAMIREZ", "AMIGO", "5511223344"], [40, 260, 400])
c.showPage(); c.save()
esperado["sol_casillas"] = {"_tipo": "solicitud", "nombre_completo": "MARIA GUADALUPE HERNANDEZ RUIZ", "fecha_nacimiento": "1988-07-14", "curp": "HERG880714MDFRZD09", "rfc": "HERG880714AB1",
                            "correo": "lupita.hdz88@gmail.com", "telefono_celular": "5523418876", "calle_numero": "CALLE ERMITA 214 INT 3", "colonia": "SANTA MARTHA ACATITLA",
                            "cp": "09510", "municipio_estado": "IZTAPALAPA, CDMX"}

buf = io.BytesIO(); c = canvas.Canvas(buf, pagesize=letter); y = H - 50
t_(c, 40, y, "Toyota Financial Services   Solicitud de crédito", 12, True); y -= 30; t_(c, 40, y, "Datos generales del solicitante", 10, True); y -= 24
campos = [("Nombre completo", "ANA SOFIA TORRES MENDEZ"), ("Fecha de nacimiento", "21/03/1995"), ("Correo", "ana.torres95@outlook.com"), ("Celular", "8112345678"),
          ("Domicilio", "PRIV LAS PALMAS 45"), ("Colonia", "CUMBRES 2DO SECTOR"), ("Código postal", "64610"), ("Municipio y estado", "MONTERREY, NUEVO LEON")]
form = c.acroForm
for i, (e, v) in enumerate(campos):
    t_(c, 40, y, e + ":", 9); form.textfield(name=f"Text{i + 1}", x=170, y=y - 6, width=300, height=18, borderWidth=0.5, value=""); y -= 30
y -= 10; t_(c, 40, y, "Referencia personal", 10, True); y -= 24
t_(c, 40, y, "Nombre:", 9); form.textfield(name="Text20", x=170, y=y - 6, width=300, height=18, borderWidth=0.5, value=""); y -= 30
t_(c, 40, y, "Celular:", 9); form.textfield(name="Text21", x=170, y=y - 6, width=300, height=18, borderWidth=0.5, value=""); y -= 30
c.showPage(); c.save()
w = PdfWriter(clone_from=PdfReader(io.BytesIO(buf.getvalue())))
vals = {f"Text{i + 1}": v for i, (e, v) in enumerate(campos)}; vals.update({"Text20": "LUIS ALBERTO GARZA", "Text21": "8187654321"})
w.update_page_form_field_values(w.pages[0], vals, auto_regenerate=False); w.set_need_appearances_writer(True); w.write(f"{OUT}/sol_campos.pdf")
esperado["sol_campos"] = {"_tipo": "solicitud", "nombre_completo": "ANA SOFIA TORRES MENDEZ", "fecha_nacimiento": "1995-03-21", "correo": "ana.torres95@outlook.com", "telefono_celular": "8112345678",
                          "calle_numero": "PRIV LAS PALMAS 45", "colonia": "CUMBRES 2DO SECTOR", "cp": "64610", "municipio_estado": "MONTERREY, NUEVO LEON"}


# ---------- Cotizaciones y comprobantes ----------
class P:
    def __init__(self, nombre):
        self.c = canvas.Canvas(f"{OUT}/{nombre}.pdf", pagesize=letter); self.y = H - 50

    def t(self, x, s, size=9, bold=False, right=False):
        self.c.setFont("Helvetica-Bold" if bold else "Helvetica", size); (self.c.drawRightString if right else self.c.drawString)(x, self.y, s)

    def b(self, n=14):
        self.y -= n

    def fin(self):
        self.c.showPage(); self.c.save()


p = P("cot_nissan")
p.t(40, "NISSAN  Grupo Automotriz del Valle S.A. de C.V.", 11, True); p.b(18); p.t(40, "COTIZACIÓN", 14, True); p.t(W - 40, "Fecha: 02/12/2026", 9, right=True); p.b(22)
p.t(40, "Cliente: MARIA GUADALUPE HERNANDEZ RUIZ"); p.b(14); p.t(40, "Asesor: Roberto Díaz"); p.b(20)
p.t(40, "Vehículo: Nissan Versa Advance CVT"); p.t(360, "Año modelo: 2026"); p.b(14); p.t(40, "Color: Blanco perla"); p.b(20)
for e, v in [("Precio de lista", "$359,900.00"), ("Descuento", "$10,000.00"), ("Precio total", "$349,900.00"), ("Enganche (20%)", "$69,980.00"), ("Monto a financiar", "$279,920.00"),
             ("Plazo", "48 meses"), ("Mensualidad estimada", "$8,450.00"), ("Seguro anual", "$12,300.00")]:
    p.t(40, e); p.t(360, v, right=True); p.b(14)
p.fin()
esperado["cot_nissan"] = {"_tipo": "cotizacion", "marca": "Nissan", "modelo": "Versa Advance CVT", "anio": 2026, "precio": 349900, "cliente_nombre": "MARIA GUADALUPE HERNANDEZ RUIZ"}

p = P("cot_vw")
p.t(40, "Volkswagen Financial Services", 11, True); p.b(18); p.t(40, "CORRIDA FINANCIERA", 13, True); p.b(24)
p.t(40, "Nombre del cliente: JUAN CARLOS PEREZ LOPEZ"); p.b(16)
p.t(40, "Marca: Volkswagen"); p.t(250, "Modelo: Jetta Sportline"); p.t(450, "Año: 2027"); p.b(16)
p.t(40, "Valor factura"); p.t(300, "$ 589,990", right=True); p.b(14); p.t(40, "Enganche"); p.t(300, "$ 117,998", right=True); p.b(14)
p.t(40, "Pago mensual"); p.t(300, "$ 13,250", right=True); p.b(14); p.t(40, "Plazo"); p.t(300, "60", right=True); p.b(14)
p.fin()
esperado["cot_vw"] = {"_tipo": "cotizacion", "marca": "Volkswagen", "modelo": "Jetta Sportline", "anio": 2027, "precio": 589990, "cliente_nombre": "JUAN CARLOS PEREZ LOPEZ"}

p = P("cot_kia")
p.t(40, "KIA Motors  Distribuidor Kia Sur", 11, True); p.b(18); p.t(40, "Propuesta de compra", 13, True); p.b(24)
p.t(40, "Estimado(a): ERIKA LESLIE LEDESMA MARTINEZ"); p.b(18)
p.t(40, "Unidad: KIA K3 Sedán GT Line IVT 2026"); p.b(14)
p.t(40, "Precio contado: $412,900.00"); p.b(14); p.t(40, "Enganche mínimo: $41,290.00"); p.b(14); p.t(40, "Mensualidad a 36 meses: $12,950.00"); p.b(14)
p.fin()
esperado["cot_kia"] = {"_tipo": "cotizacion", "marca": "Kia", "modelo": "K3 Sedán GT Line IVT", "anio": 2026, "precio": 412900, "cliente_nombre": "ERIKA LESLIE LEDESMA MARTINEZ"}

p = P("com_cfe")
p.t(40, "CFE  Suministrador de Servicios Básicos", 11, True); p.b(26)
p.t(40, "MARIA GUADALUPE HERNANDEZ RUIZ", 10, True); p.t(360, "TOTAL A PAGAR: $412", 10, True); p.b(13)
p.t(40, "C ERMITA 214 INT 3"); p.t(360, "LÍMITE DE PAGO: 30 NOV 2026"); p.b(13)
p.t(40, "COL. SANTA MARTHA ACATITLA C.P. 09510"); p.t(360, "No. DE SERVICIO: 123456789012"); p.b(13)
p.t(40, "IZTAPALAPA, CDMX"); p.t(360, "TARIFA: 1"); p.b(22)
p.t(40, "PERIODO FACTURADO: 18 SEP 26 - 17 NOV 26"); p.b(14); p.t(40, "Lectura actual 12345   Lectura anterior 12100   Total kWh 245"); p.b(14)
p.fin()
esperado["com_cfe"] = {"_tipo": "comprobante_domicilio", "emisor": "CFE", "titular": "MARIA GUADALUPE HERNANDEZ RUIZ", "calle_numero": "C ERMITA 214 INT 3",
                       "colonia": "COL. SANTA MARTHA ACATITLA", "cp": "09510", "municipio_estado": "IZTAPALAPA, CDMX", "fecha_emision": "2026-11-17"}

p = P("com_telmex")
p.t(40, "TELMEX  Teléfonos de México, S.A.B. de C.V.", 11, True); p.b(20); p.t(360, "Fecha de emisión: 05/12/2026"); p.b(18)
p.t(40, "Nombre: JUAN CARLOS PEREZ LOPEZ"); p.b(13); p.t(40, "AV REVOLUCION 1520 DEPTO 4"); p.b(13); p.t(40, "COL GUADALUPE INN"); p.b(13)
p.t(40, "ALVARO OBREGON CDMX C.P. 01020"); p.b(20); p.t(40, "Teléfono: 55 5555 1234"); p.t(360, "Pagar antes de: 20/12/2026"); p.b(14); p.t(40, "Total a pagar: $599.00"); p.b(14)
p.fin()
esperado["com_telmex"] = {"_tipo": "comprobante_domicilio", "emisor": "Telmex", "titular": "JUAN CARLOS PEREZ LOPEZ", "calle_numero": "AV REVOLUCION 1520 DEPTO 4",
                          "cp": "01020", "fecha_emision": "2026-12-05"}

p = P("com_izzi")
p.t(40, "izzi  Estado de cuenta de servicios", 11, True); p.b(22)
p.t(40, "Titular: ERIKA LESLIE LEDESMA MARTINEZ"); p.b(13); p.t(40, "CERRADA DIVISION DEL NORTE 19"); p.b(13); p.t(40, "COL. SANTANA NORTE CP 13300"); p.b(13); p.t(40, "TLAHUAC, CIUDAD DE MEXICO"); p.b(20)
p.t(40, "Periodo: 01/11/2026 al 30/11/2026"); p.b(14); p.t(40, "Fecha límite de pago: 10/12/2026"); p.b(14); p.t(40, "Total a pagar $649.00"); p.b(14)
p.fin()
esperado["com_izzi"] = {"_tipo": "comprobante_domicilio", "emisor": "Izzi", "titular": "ERIKA LESLIE LEDESMA MARTINEZ", "calle_numero": "CERRADA DIVISION DEL NORTE 19",
                        "colonia": "COL. SANTANA NORTE", "cp": "13300", "municipio_estado": "TLAHUAC, CIUDAD DE MEXICO", "fecha_emision": "2026-11-30"}

# Formulario XFA (Adobe LiveCycle): la página solo dice "espere"; los datos van en el XML "datasets" dentro del PDF
from pypdf.generic import NameObject, ArrayObject, TextStringObject, DecodedStreamObject, DictionaryObject, BooleanObject
for nombre, con_datos in [("dificil_xfa", True), ("dificil_xfa_vacio", False)]:
    buf = io.BytesIO(); c = canvas.Canvas(buf, pagesize=letter)
    t_(c, 40, H - 60, "Please wait...", 14, True)
    t_(c, 40, H - 90, "If this message is not eventually replaced by the proper contents of the document, your PDF")
    t_(c, 40, H - 104, "viewer may not be able to display this type of document.")
    c.showPage(); c.save()
    w = PdfWriter(clone_from=PdfReader(io.BytesIO(buf.getvalue())))
    datos = """<xfa:datasets xmlns:xfa="http://www.xfa.org/schema/xfa-data/1.0/"><xfa:data><form1>
<DatosDelSolicitante><txtNombres>LUIS ALBERTO</txtNombres><txtApellidoPaterno>GARZA</txtApellidoPaterno><txtApellidoMaterno>VILLARREAL</txtApellidoMaterno>
<dtFechaNacimiento>1987-05-09</dtFechaNacimiento><txtCURP>GAVL870509HNLRLS02</txtCURP><txtCorreoElectronico>luis.garza87@hotmail.com</txtCorreoElectronico>
<txtTelefonoCelular>81 2233 4455</txtTelefonoCelular><txtCalle>AV CONSTITUCION 400 OTE</txtCalle><txtColonia>CENTRO</txtColonia><txtCodigoPostal>64000</txtCodigoPostal>
<txtMunicipio>MONTERREY</txtMunicipio><txtEstado>NUEVO LEON</txtEstado></DatosDelSolicitante>
<Referencias><txtNombre>MARTHA VILLARREAL</txtNombre><txtTelefonoCelular>8199887766</txtTelefonoCelular></Referencias>
</form1></xfa:data></xfa:datasets>""" if con_datos else """<xfa:datasets xmlns:xfa="http://www.xfa.org/schema/xfa-data/1.0/"><xfa:data><form1><txtNombres/></form1></xfa:data></xfa:datasets>"""
    st = DecodedStreamObject(); st.set_data(datos.encode()); st = st.flate_encode()
    tpl = DecodedStreamObject(); tpl.set_data(b'<template xmlns="http://www.xfa.org/schema/xfa-template/3.3/"><subform name="form1"/></template>'); tpl = tpl.flate_encode()
    af = DictionaryObject({NameObject("/Fields"): ArrayObject(), NameObject("/XFA"): ArrayObject([TextStringObject("template"), w._add_object(tpl), TextStringObject("datasets"), w._add_object(st)])})
    w._root_object[NameObject("/AcroForm")] = w._add_object(af)
    w._root_object[NameObject("/NeedsRendering")] = BooleanObject(True)
    w.write(f"{OUT}/{nombre}.pdf")
esperado["dificil_xfa"] = {"_tipo": "solicitud", "nombre_completo": "LUIS ALBERTO GARZA VILLARREAL", "fecha_nacimiento": "1987-05-09", "curp": "GAVL870509HNLRLS02",
                           "correo": "luis.garza87@hotmail.com", "telefono_celular": "8122334455", "calle_numero": "AV CONSTITUCION 400 OTE", "colonia": "CENTRO",
                           "cp": "64000", "municipio_estado": "MONTERREY, NUEVO LEON"}
esperado["dificil_xfa_vacio"] = {"_tipo": "xfa"}

json.dump(esperado, open(f"{OUT}/esperado.json", "w"), ensure_ascii=False, indent=1)
print("ok", len(esperado), "archivos en", OUT)
