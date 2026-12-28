export const PHOTO_MAX_BYTES = 400 * 1024;
const maxSourceBytes = 15 * 1024 * 1024;
const unsupported = 'Elegí una foto JPG, PNG o WebP. Si está en HEIC, probá guardarla como JPG.';

// El selector del teléfono también puede ofrecer SVG y otros archivos renombrados.
// Solo intentar decodificar formatos de imagen rasterizada conocidos.
async function checkFile(file) {
  if (!(file instanceof Blob) || !file.size || (file.type && !file.type.startsWith('image/'))) {
    throw new Error(unsupported);
  }
  if (file.size > maxSourceBytes) throw new Error('Elegí una foto de hasta 15 MB.');
  const header = String.fromCharCode(...new Uint8Array(await file.slice(0, 12).arrayBuffer()));
  if (!header.startsWith('\xff\xd8\xff') && !header.startsWith('\x89PNG\r\n\x1a\n')
    && !(header.startsWith('RIFF') && header.slice(8) === 'WEBP')
    && !/^ftyp(avif|avis|mif1|heic|heix|hevc|hevx)$/.test(header.slice(4))) {
    throw new Error(unsupported);
  }
}

async function decode(file) {
  if (typeof createImageBitmap === 'function') {
    return createImageBitmap(file, { imageOrientation: 'from-image' });
  }
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    return image;
  } finally {
    URL.revokeObjectURL(url);
  }
}

// Preparar localmente una copia sin el nombre, los datos GPS ni el resto del EXIF.
// No se sube el original. Volver a reducir si hay mucho detalle en la tela.
export async function prepareProductPhoto(file, signal) {
  await checkFile(file);
  signal?.throwIfAborted();
  const image = await decode(file).catch(() => { throw new Error(unsupported); });
  const canvas = document.createElement('canvas');
  try {
    const { width, height } = image;
    if (!width || !height || width * height > 50_000_000) {
      throw new Error('Elegí una foto de hasta 50 megapíxeles.');
    }
    const context = canvas.getContext('2d');
    if (!context) throw new Error('No se pudo preparar la foto. Probá con una más pequeña.');
    for (const maxSide of [1280, 960, 720, 540]) {
      signal?.throwIfAborted();
      const scale = Math.min(1, maxSide / Math.max(width, height));
      canvas.width = Math.max(1, Math.round(width * scale));
      canvas.height = Math.max(1, Math.round(height * scale));
      context.fillStyle = '#fff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.imageSmoothingQuality = 'high';
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      for (const quality of [0.86, 0.72]) {
        const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', quality));
        signal?.throwIfAborted();
        if (blob?.type === 'image/jpeg' && blob.size && blob.size <= PHOTO_MAX_BYTES) return blob;
      }
    }
    throw new Error('No se pudo reducir la foto. Probá con otra imagen.');
  } finally {
    image.close?.();
    canvas.width = canvas.height = 0;
  }
}
