---
inclusion: always
---

# photo-merge

CLI pública (MIT, npm `photo-merge`) que fusiona fotos y vídeos de varias personas en una carpeta: convierte a JPEG/WebP y MP4, renombra por fecha de captura, deduplica por SHA-256 y etiqueta quién hizo cada fichero. Detalle en [README.md](../../README.md) y [CONTRIBUTING.md](../../CONTRIBUTING.md).

## Estructura

`src/` plano: `cli.ts` (entrada, commander), `wizard.ts` (modo interactivo), `processor.ts` (orquesta), `image.ts`, `video.ts`, `dates.ts` (fecha vía ExifTool con fallback a fecha del fichero), `dedup.ts`, `manifest.ts` (reanudación), `utils.ts`, `types.ts`. `dist/` es salida ignorada.

## Stack

TypeScript ^5.6, `commander` ^12, `tsx` para desarrollo. `package.json` exige Node >=26. Conversión con ffmpeg, ExifTool e ImageMagick del sistema (no los instala npm).

## Comandos (Makefile)

`make install`, `make build`, `make dev` (ejecuta con tsx), `make release` (sube versión; exige working tree limpio), `make publish` (build + `npm publish`), `make help`. No hay target `test`, `lint` ni `validate`: no existen tests; el CI solo hace `npm ci` y `npm run build` en una matriz de Node.

## Gotchas

- Reanudación: el manifiesto `.photo-merge-manifest.jsonl` vive dentro de la carpeta de salida; cambiar su formato rompe la reanudación de ejecuciones previas.
- Opera sobre fotos reales del usuario: el modo preview (sin escribir) debe seguir siendo el camino seguro; nunca borrar ni sobrescribir originales.
- Conserva GPS y EXIF por defecto; quitarlos es opcional. No invertir ese valor por defecto.
- La fecha de captura sale de metadatos; el fallback es la fecha del sistema de ficheros. No usar herramientas específicas de un SO.
- Si falta ffmpeg, exiftool o imagemagick, la CLI debe avisar de cuál antes de procesar.
- `make release` y `make publish` son acciones de publicación: solo bajo petición explícita.

## Reglas

- Repo público: sin rutas personales, nombres reales ni fotos de ejemplo con personas.
- No hay tests aún: lógica nueva y crítica (dedup, fechas, manifiesto) debe llevar tests reales, no mocks.
- No hacer commit ni push sin permiso explícito.
