const ACCEPTED_TYPES = Object.freeze(['image/webp', 'image/jpeg', 'image/png']);
const EXTENSIONS = Object.freeze({ 'image/webp': 'webp', 'image/jpeg': 'jpg', 'image/png': 'png' });

// Decoding happens in memory at full resolution, so the limit here is on what
// the browser is asked to hold, not on what ends up in the bucket.
const MAX_SOURCE_BYTES = 25 * 1024 * 1024;
// Matches the bucket's file_size_limit, so an oversized upload is reported here
// rather than as a rejection from Storage.
const MAX_UPLOAD_BYTES = 3 * 1024 * 1024;

// Inventory photos do not need a phone camera's full sensor resolution. The
// smaller fallbacks are only used when image detail prevents the byte target.
const OUTPUT_EDGE_STEPS = Object.freeze([1200, 1000, 800]);
const QUALITY_STEPS = Object.freeze([0.82, 0.74, 0.66, 0.58, 0.5]);
const TARGET_UPLOAD_BYTES = 800 * 1024;
const BACKDROP_BLUR_RATIO = 0.035;
const BACKDROP_BLEED_RATIO = 0.08;

export const PHOTO_ACCEPT_ATTRIBUTE = ACCEPTED_TYPES.join(',');

export async function compressRecordPhoto(file) {
  if (!ACCEPTED_TYPES.includes(file.type)) {
    throw new Error('Choose a WebP, JPEG, or PNG image.');
  }
  if (file.size > MAX_SOURCE_BYTES) {
    throw new Error('Choose an image under 25 MB.');
  }

  const upload = await normalizeRecordPhoto(file);
  if (!upload) {
    throw new Error('This browser could not process the image. Try a different JPEG, PNG, or WebP file.');
  }
  if (upload.size > MAX_UPLOAD_BYTES) {
    throw new Error('This image is too large to store even after compression. Try a smaller one.');
  }
  return { blob: upload, extension: EXTENSIONS[upload.type] };
}

async function normalizeRecordPhoto(file) {
  let bitmap;
  try {
    // Phone cameras record rotation in EXIF rather than in the pixel data, and
    // a canvas draws the unrotated pixels unless asked otherwise.
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    return null;
  }

  try {
    if (!bitmap.width || !bitmap.height) return null;

    const sourceEdge = Math.max(bitmap.width, bitmap.height);
    const outputEdges = [...new Set(
      OUTPUT_EDGE_STEPS.map((edge) => Math.min(edge, sourceEdge))
    )];
    let smallest = null;
    for (const edge of outputEdges) {
      const canvas = drawSquarePhoto(bitmap, edge);
      for (const quality of QUALITY_STEPS) {
        const encoded = await encodeCanvas(canvas, quality);
        if (!encoded) return null;
        if (!smallest || encoded.size < smallest.size) smallest = encoded;
        if (encoded.size <= TARGET_UPLOAD_BYTES) return encoded;
      }
    }
    return smallest;
  } finally {
    bitmap.close();
  }
}

function drawSquarePhoto(bitmap, edge) {
  const canvas = document.createElement('canvas');
  canvas.width = edge;
  canvas.height = edge;

  const context = canvas.getContext('2d', { alpha: false });
  if (!context) throw new Error('This browser could not prepare the image.');

  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = 'high';
  context.fillStyle = '#1f2933';
  context.fillRect(0, 0, edge, edge);

  const bleed = Math.round(edge * BACKDROP_BLEED_RATIO);
  const backdrop = coverRect(
    bitmap.width,
    bitmap.height,
    edge + (bleed * 2),
    edge + (bleed * 2)
  );
  context.save();
  context.filter = `blur(${Math.round(edge * BACKDROP_BLUR_RATIO)}px) saturate(0.8) brightness(0.72)`;
  context.drawImage(
    bitmap,
    backdrop.x - bleed,
    backdrop.y - bleed,
    backdrop.width,
    backdrop.height
  );
  context.restore();

  const foreground = containRect(bitmap.width, bitmap.height, edge, edge);
  context.drawImage(bitmap, foreground.x, foreground.y, foreground.width, foreground.height);
  return canvas;
}

function containRect(sourceWidth, sourceHeight, targetWidth, targetHeight) {
  return scaledRect(sourceWidth, sourceHeight, Math.min(
    targetWidth / sourceWidth,
    targetHeight / sourceHeight
  ), targetWidth, targetHeight);
}

function coverRect(sourceWidth, sourceHeight, targetWidth, targetHeight) {
  return scaledRect(sourceWidth, sourceHeight, Math.max(
    targetWidth / sourceWidth,
    targetHeight / sourceHeight
  ), targetWidth, targetHeight);
}

function scaledRect(sourceWidth, sourceHeight, scale, targetWidth, targetHeight) {
  const width = Math.round(sourceWidth * scale);
  const height = Math.round(sourceHeight * scale);
  return {
    x: Math.round((targetWidth - width) / 2),
    y: Math.round((targetHeight - height) / 2),
    width,
    height,
  };
}

async function encodeCanvas(canvas, quality) {
  const webp = await toBlob(canvas, 'image/webp', quality);
  if (webp?.type === 'image/webp') return webp;

  // Browsers may silently return PNG when a requested encoder is unavailable.
  // The canvas has an opaque background, so JPEG is a safe compatibility path.
  const jpeg = await toBlob(canvas, 'image/jpeg', quality);
  return jpeg?.type === 'image/jpeg' ? jpeg : null;
}

function toBlob(canvas, type, quality) {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}
