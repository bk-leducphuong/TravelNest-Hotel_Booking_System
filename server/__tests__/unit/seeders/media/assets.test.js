const fs = require('fs');
const {
  CITY_DIR,
  HOTEL_DIR,
  ROOM_DIR,
  buildSourceDescriptor,
  loadAlbumFiles,
} = require('../../../../seeders/media/images.gen');

it.each([
  ['hotel', HOTEL_DIR],
  ['room', ROOM_DIR],
  ['city', CITY_DIR],
])('finds the %s fixtures through the image generator', (_kind, directory) => {
  const files = loadAlbumFiles(directory).flat();
  expect(files.length).toBeGreaterThan(0);
  expect(files.every((file) => fs.existsSync(file))).toBe(true);
});

it('loads a relocated image and prepares its upload buffers', async () => {
  const [file] = loadAlbumFiles(HOTEL_DIR).flat();
  const source = await buildSourceDescriptor(file);
  expect(source.buffer.length).toBeGreaterThan(0);
  expect(source.variantBuffer.length).toBeGreaterThan(0);
  expect(source.filePath).toBe(file);
});
