# Captura de Expedientes — app sin IA en línea

Lee **INE, solicitudes, cotizaciones, comprobantes de domicilio y estados de cuenta** y arma la ficha del cliente,
**sin servicios de IA, sin tokens y sin límite de documentos**. Todo corre en el dispositivo de quien la usa:
los archivos no salen de su computadora o teléfono.

Ábrela en **https://matichssj.github.io/captura-expedientes/sin-ia/**

## Instalarla como app

Se instala desde el navegador, sin tienda de apps. Queda con su ícono y **funciona sin internet** después de abrirla
una vez con conexión (en la parte de arriba dice «Lista para usarse sin internet»).

- **Android (Chrome):** botón **Instalar app** en la página, o menú ⋮ → *Instalar app*.
  Ya instalada, aparece en el menú **Compartir** de WhatsApp, Archivos o la galería: compartes los PDF o fotos y se
  leen solos.
- **iPhone o iPad (Safari):** botón Compartir → *Agregar a pantalla de inicio*.
- **Computadora (Chrome o Edge):** botón **Instalar app**, o el ícono de instalar en la barra de direcciones.
  Ya instalada, también se puede usar *Abrir con → Expedientes* sobre un PDF o una foto.

Cuando hay una versión nueva, la app muestra **Actualizar**.

## Cómo lee

- **PDF digital** (estados de cuenta descargados del banco, cotizaciones, recibos): toma el texto exacto con su
  posición en la hoja y aplica reglas por tipo de documento (etiquetas de cada banco y formato).
  - Hojas horizontales o marcadas «girar 90°»: se leen derechas.
  - Texto con letras separadas («S a l d o  A n t e r i o r»), ligaduras, espacios duros y guiones tipográficos:
    se normalizan antes de leer.
  - Fechas en cualquier orden: «01/10/2026», «1 al 31 de octubre de 2026», «01OCT26», «Oct 01, 2026».
- **Formularios PDF** (como el de VW Leasing): lee los campos llenados, con la etiqueta impresa de cada casilla,
  y descarta casillas dañadas.
- **Formularios XFA** (Adobe LiveCycle, los que en otros visores solo dicen «Please wait…»): saca los datos del XML que
  traen adentro. Si vienen vacíos, explica cómo convertirlos a PDF normal.
- **Fotos y escaneos**: endereza, quita el fondo, corrige la perspectiva, detecta si está de lado o de cabeza y lee
  el texto con Tesseract (lector de fotos de código abierto que corre en el navegador).
- **Word, Excel, ZIP, HEIC, TIFF**: también.

## Cómo verifica

- Estados de cuenta:
  - Elige los montos del resumen que **cuadran** (saldo inicial + abonos − cargos = saldo final).
  - Si el banco pone **comisiones, IVA, ISR o intereses aparte**, los toma en cuenta para cuadrar.
  - Si un monto no tiene etiqueta clara, lo calcula con los otros tres y solo lo acepta si ese monto exacto aparece
    impreso en el resumen.
  - Si el resumen no trae el total de abonos, **suma la tabla de movimientos** (y lo marca).
  - Compara el total de abonos con la suma de los movimientos: si coinciden lo marca como verificado; si los cargos
    coinciden pero los abonos no, avisa (puede ser un estado de cuenta alterado).
  - Detecta **tarjetas de crédito** (límite de crédito, pago mínimo…): sus pagos no son ingresos y no entran al promedio.
  - Revisa que los meses se encadenen y sean seguidos.
- CURP con dígito verificador (y corrige confusiones letra/número del lector de fotos), RFC contra fecha de nacimiento,
  código postal contra estado, correos y celulares.
- Cada dato de la ficha dice **de dónde salió** (el renglón o el campo exacto) y los que vienen de una foto o no se
  pudieron verificar se marcan con **revisar**. Con «Ver original» se ve la imagen para capturar a mano lo que falte.

## Límites honestos

- La letra a mano clara se lee razonablemente; la letra difícil o una foto muy borrosa no: esos datos quedan
  marcados para revisar.
- Las reglas se probaron con documentos de prueba de 12 bancos y varios formatos, más casos difíciles; un formato
  nuevo puede necesitar ajustar su regla.
- Compartir desde otra app funciona en Android; en iPhone se usa el botón para elegir archivos.

## Pruebas

```bash
cd pruebas
npm install pdfjs-dist@3.11.174          # solo la primera vez (lector de PDF para Node)
python3 generar.py /tmp/docs 11          # documentos inventados + lo que se debe leer (reportlab y pypdf)
node probar.js /tmp/docs                 # reglas: dato por dato
node navegador.js /tmp/docs foto.png     # la app completa en Chromium: lectura, sin internet y Compartir
```

## Archivos

- `index.html` — la página.
- `manifest.webmanifest`, `sw.js`, `iconos/` — lo que la vuelve app instalable y sin internet.
  **Al cambiar cualquier archivo, sube `VERSION` en `sw.js`** para que las apps instaladas se actualicen.
- `js/reglas.js` — reglas de lectura y verificación (funciona también en Node para pruebas).
- `js/lector.js` — abre cada archivo, PDF y fotos con el lector local.
- `lib/` — librerías locales (ver `lib/LICENCIAS.txt`); `fuentes/` — tipografía IBM Plex (licencia OFL).
- `pruebas/` — generador de documentos de prueba y probadores.
