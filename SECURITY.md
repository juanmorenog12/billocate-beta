# Billocate · Seguridad y privacidad

La Beta 1.21 ejecuta el reconocimiento y BLC en el dispositivo. El navegador comprueba la integridad de los scripts de BLC con SHA-384. La aplicación no envía fotos, texto OCR ni correcciones para entrenamiento. El borrador opcional guarda datos de la cuenta, incluidas las asignaciones y los nombres, en el perfil local del navegador. Evita guardarlo en equipos compartidos.

[GitHub Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages#data-collection) registra la dirección IP al servir el sitio. Los enlaces externos y las aplicaciones que elijas al compartir tienen sus propias políticas. No publiques recibos, datos personales ni detalles sensibles de seguridad en los comentarios públicos.

El motor principal es PP-OCRv6 Small con ONNX Runtime Web. Sigue pendiente la verificación independiente de los modelos frente a los archivos originales de PaddlePaddle. Los datos de integridad siguientes corresponden al motor de respaldo Tesseract.js 6.0.1.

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

La prueba de navegador de esta beta se ejecuta con Playwright y Chromium mediante `node tests/beta121.cjs`. Comprueba la carga sin conexión, la revisión de cantidades, los avisos de BLC y el acceso a los ajustes. Utiliza datos ficticios.
