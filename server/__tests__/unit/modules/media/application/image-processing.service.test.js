const sharp = require('sharp');

const imageProcessing = require('@modules/media/application/image-processing.service');

async function makeImage({ width = 1200, height = 600, format = 'jpeg' } = {}) {
  const pipeline = sharp({
    create: {
      width,
      height,
      channels: 3,
      background: { r: 120, g: 80, b: 40 },
    },
  });

  return format === 'png' ? pipeline.png().toBuffer() : pipeline.jpeg().toBuffer();
}

describe('image processing service', () => {
  it('inspects supported formats', async () => {
    const buffer = await makeImage({ format: 'png' });

    await expect(imageProcessing.inspect(buffer)).resolves.toMatchObject({
      format: 'png',
      width: 1200,
      height: 600,
    });
  });

  it('rejects unreadable data', async () => {
    await expect(imageProcessing.inspect(Buffer.from('not an image'))).rejects.toMatchObject({
      statusCode: 400,
      code: 'INVALID_FILE',
    });
  });

  it('builds a medium WebP variant inside 800x800', async () => {
    const buffer = await makeImage({ width: 1600, height: 1200 });
    const variant = await imageProcessing.mediumWebp(buffer);

    expect(variant.mimeType).toBe('image/webp');
    expect(variant.width).toBe(800);
    expect(variant.height).toBe(600);

    const metadata = await sharp(variant.buffer).metadata();
    expect(metadata.format).toBe('webp');
  });

  it('does not enlarge small images', async () => {
    const buffer = await makeImage({ width: 400, height: 300 });
    const variant = await imageProcessing.mediumWebp(buffer);

    expect(variant.width).toBe(400);
    expect(variant.height).toBe(300);
  });

  it('encodes real AVIF bytes', async () => {
    const buffer = await makeImage();
    const avif = await imageProcessing.toAvif(buffer);

    const metadata = await sharp(avif).metadata();
    expect(metadata.format).toBe('heif');
    expect(avif.subarray(4, 12).toString()).toBe('ftypavif');

    await expect(imageProcessing.avifMetadata(avif)).resolves.toEqual({
      width: 1200,
      height: 600,
    });
  });

  it('derives truthful extensions and MIME types', () => {
    expect(imageProcessing.extensionFor('jpeg')).toBe('jpg');
    expect(imageProcessing.extensionFor('png')).toBe('png');
    expect(imageProcessing.mimeTypeFor('jpg')).toBe('image/jpeg');
    expect(imageProcessing.mimeTypeFor('avif')).toBe('image/avif');
  });
});
