# Seguridad y privacidad — Cuenta Justa v0.18 beta

Cuenta Justa funciona en el navegador. El código de la aplicación no sube las fotos ni el texto de las facturas. Los borradores son opcionales y no guardan imágenes ni texto OCR. El OCR utiliza Tesseract.js 6.0.1, Tesseract.js-core 6.0.0 y los modelos inglés/español 4.0.0_best_int de @tesseract.js-data 1.0.0.

## Dependencias fijadas y verificadas

Los seis archivos proceden de los repositorios públicos de cdnjs y Naptha; sus SHA-256 coinciden con las huellas npm verificadas en la sexta auditoría independiente. Licencias en vendor/ocr/. Las huellas y las rutas de los fragmentos se fijan en el código y en vendor/ocr/manifest.json; no se confía en un manifiesto descargado para decidir qué ejecutar.

| Archivo | Bytes | SHA-256 (SRI) |
|---|---:|---|
| tesseract.min.js | 62961 | `sha256-EP/3hIQGd1nEMCigKnLXbQuQ6xcwK7I7WKnsVBC8kos=` |
| worker.min.js | 111162 | `sha256-OGRVmQQyOcDrbbCKZQSpLc3CkiAFNfPpM5zXfERDuEI=` |
| tesseract-core-simd-lstm.wasm.js | 3954569 | `sha256-nXxD+yBtyfSEdSKLRr81+Ij6nmJZ2i5n1adcdwSfLcc=` |
| tesseract-core-lstm.wasm.js | 3954181 | `sha256-d1o1328q4QDgJglEPmvVyvzQeYPdYXVFTKSkMqdzBoc=` |
| eng.traineddata.gz | 2952873 | `sha256-RbTLNGckrBd08cNvQvGCuIe82yjr5j5v/5CsQfP8/5E=` |
| spa.traineddata.gz | 2100190 | `sha256-QL5S+XtdTrdGAHPcH5TNVGsnFQMzwL+FTtfnEy22vOs=` |

Los archivos grandes se almacenan como fragmentos binarios por las limitaciones de transporte del conector. Se concatenan en orden, se verifica la longitud y SHA-256 del original completo; no se ejecuta ningún fragmento individual. La caché de OCR solo contiene dependencias públicas completas verificadas. Cada uso vuelve a verificar los bytes. El script principal se carga además con SRI. El worker Blob se compone de los bytes verificados del núcleo seleccionado y del worker oficial, con un pequeño preámbulo de la app que entrega los modelos verificados por transferencia de buffers; la caché IndexedDB de Tesseract se desactiva. No hay carga de modelos desde CDN. WebAssembly utiliza los bytes incorporados en el núcleo.

## Red y almacenamiento

CSP meta: script-src 'self', hashes inline y 'wasm-unsafe-eval'; worker-src 'self' blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'. La aplicación no necesita conexiones a terceros para OCR. La descarga tiene un límite de inactividad de 30 s, se puede cancelar y conserva únicamente archivos completos verificados para el siguiente intento. Los límites de inicialización, reconocimiento y procesamiento siguen vigentes. El service worker almacena el shell y sirve el bootstrap OCR desde la caché separada; la app comprueba la versión del service worker antes de informar que el modo offline está preparado. La caché puede ser expulsada por el navegador.

## Límites

No es una auditoría exhaustiva del código de terceros; se confía en el código upstream fijado, el repositorio y el navegador. GitHub Pages no ofrece cabeceras personalizadas de frame-ancestors. El alojamiento no constituye protección contra un repositorio o navegador comprometido. No se garantiza compatibilidad de todos los dispositivos, disponibilidad offline permanente ni exactitud del OCR sin revisión del usuario. Safari/iPhone y facturas reales se validarán en v0.19.

## Verificación

- node tests/ocr-assets.cjs (reconstruye los seis archivos y verifica huellas).
- node tests/ocr-lifecycle.cjs (CSP y ciclo de vida).
- node tests/regression.cjs; node tests/audit-corpus.cjs.
- CHROME_BIN=/ruta/chromium node tests/ocr-browser.cjs (servidor local y Chromium real; datos sintéticos, sin CDN).
