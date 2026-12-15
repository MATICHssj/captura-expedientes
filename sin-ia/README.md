# Captura de Expedientes — versión local (sin IA en línea)

Lee **INE, solicitudes, cotizaciones, comprobantes de domicilio y estados de cuenta** y arma la ficha del cliente,
**sin servicios de IA, sin tokens y sin límite de documentos**. Todo corre en el navegador de quien la usa:
los archivos no salen de su computadora.

Ábrela en **https://matichssj.github.io/captura-expedientes/sin-ia/**

## Cómo lee

- **PDF digital** (estados de cuenta descargados del banco, cotizaciones, recibos): toma el texto exacto con su
  posición en la hoja y aplica reglas por tipo de documento (etiquetas de cada banco y formato).
- **Formularios PDF** (como el de VW Leasing): lee los campos llenados, con la etiqueta impresa de cada casilla,
  y descarta casillas dañadas.
- **Fotos y escaneos**: endereza, quita el fondo, corrige la perspectiva, detecta si está de lado o de cabeza y lee
  el texto con Tesseract (lector de fotos de código abierto que corre en el navegador).
- **Word, Excel, ZIP, HEIC, TIFF**: también.

## Cómo verifica

- Estados de cuenta: elige los montos del resumen que **cuadran** (saldo inicial + abonos − cargos = saldo final),
  revisa que los meses se encadenen y sean seguidos.
- CURP con dígito verificador (y corrige confusiones letra/número del lector de fotos), RFC contra fecha de nacimiento,
  código postal contra estado, correos y celulares.
- Cada dato de la ficha dice **de dónde salió** (el renglón o el campo exacto) y los que vienen de una foto o no se
  pudieron verificar se marcan con **revisar**. Con «Ver original» se ve la imagen para capturar a mano lo que falte.

## Límites honestos

- La letra a mano clara se lee razonablemente; la letra difícil o una foto muy borrosa no: esos datos quedan
  marcados para revisar.
- Las reglas se probaron con documentos de prueba de 12 bancos y varios formatos; un formato nuevo puede necesitar
  ajustar su regla.

## Archivos

- `index.html` — la página.
- `js/reglas.js` — reglas de lectura y verificación (funciona también en Node para pruebas).
- `js/lector.js` — abre cada archivo, PDF y fotos con el lector local.
- `lib/` — librerías locales (ver `lib/LICENCIAS.txt`).
