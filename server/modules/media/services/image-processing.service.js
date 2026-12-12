const sharp = require('sharp');

const ApiError = require('@shared/ApiError');

const ALLOWED_FORMATS = new Set(['jpeg', 'png', 'webp', 'gif', 'avif']);
const MAX_INPUT_PIXELS = 50_000_000;
const MEDIUM_MAX_SIZE = 800;
const DEFAULT_AVIF_QUALITY = 50;
const DEFAULT_AVIF_EFFORT = 6;

async function inspect(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw new ApiError(400, 'INVALID_FILE', 'No image data provided');
  }

  try {
    const metadata = await sharp(buffer, { limitInputPixels: MAX_INPUT_PIXELS }).metadata();

    if (!ALLOWED_FORMATS.has(metadata.format)) {
      throw new ApiError(400, 'UNSUPPORTED_IMAGE_FORMAT', 'Unsupported image format', {
        format: metadata.format || null,
        allowed: [...ALLOWED_FORMATS],
      });
    }

    return {
      format: metadata.format,
      width: metadata.width || null,
      height: metadata.height || null,
      animated: Boolean(metadata.pages && metadata.pages > 1),
    };
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError(400, 'INVALID_FILE', 'Could not read the uploaded image', {
      originalError: error.message,
    });
  }
}

async function toAvif(buffer, { quality = DEFAULT_AVIF_QUALITY } = {}) {
  try {
    return await sharp(buffer, { limitInputPixels: MAX_INPUT_PIXELS })
      .rotate()
      .avif({ quality, effort: DEFAULT_AVIF_EFFORT })
      .toBuffer();
  } catch (error) {
    throw new ApiError(400, 'IMAGE_PROCESSING_FAILED', 'Failed to convert image to AVIF', {
      originalError: error.message,
    });
  }
}

async function mediumWebp(buffer) {
  try {
    const output = await sharp(buffer, { limitInputPixels: MAX_INPUT_PIXELS })
      .rotate()
      .resize({
        width: MEDIUM_MAX_SIZE,
        height: MEDIUM_MAX_SIZE,
        fit: 'inside',
        withoutEnlargement: true,
      })
      .webp({ quality: 80 })
      .toBuffer();

    const metadata = await sharp(output).metadata();

    return {
      buffer: output,
      width: metadata.width || null,
      height: metadata.height || null,
      mimeType: 'image/webp',
    };
  } catch (error) {
    throw new ApiError(400, 'IMAGE_PROCESSING_FAILED', 'Failed to build the WebP variant', {
      originalError: error.message,
    });
  }
}

/** Dimensions of an AVIF encoded by this service (sharp reports it as heif). */
async function avifMetadata(buffer) {
  const metadata = await sharp(buffer, { limitInputPixels: MAX_INPUT_PIXELS }).metadata();
  return {
    width: metadata.width || null,
    height: metadata.height || null,
  };
}

/** Extension used in object keys, derived from the decoded format. */
function extensionFor(format) {
  if (format === 'jpeg') return 'jpg';
  return format;
}

function mimeTypeFor(format) {
  return format === 'jpg' ? 'image/jpeg' : `image/${format}`;
}

module.exports = {
  ALLOWED_FORMATS,
  MEDIUM_MAX_SIZE,
  avifMetadata,
  extensionFor,
  inspect,
  mediumWebp,
  mimeTypeFor,
  toAvif,
};
