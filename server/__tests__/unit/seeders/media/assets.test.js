const fs = require('fs');
const path = require('path');
const {
  CITY_DIR,
  HOTEL_DIR,
  ROOM_DIR,
  buildSourceDescriptor,
  loadAlbumFiles,
} = require('../../../../seeders/media/images.gen');
const { selectAlbum, stableHash } = require('../../../../seeders/media/images');

it.each([
  ['hotel', HOTEL_DIR],
  ['room', ROOM_DIR],
  ['city', CITY_DIR],
])('finds the %s fixtures through the image generator', (_kind, directory) => {
  const files = loadAlbumFiles(directory).flat();
  expect(files.length).toBeGreaterThan(0);
  expect(files.every((file) => fs.existsSync(file))).toBe(true);
});

it('provides multiple nested hotel and room albums', () => {
  expect(loadAlbumFiles(HOTEL_DIR).length).toBeGreaterThan(1);
  expect(loadAlbumFiles(ROOM_DIR).length).toBeGreaterThan(1);

  const hotelFolders = loadAlbumFiles(HOTEL_DIR).map((album) =>
    path.basename(path.dirname(album[0]))
  );
  const roomFolders = loadAlbumFiles(ROOM_DIR).map((album) =>
    path.basename(path.dirname(album[0]))
  );
  expect(new Set(hotelFolders).size).toBe(hotelFolders.length);
  expect(
    roomFolders.every((name) => /^(single|double|twin|suite|deluxe|family|studio)-/.test(name))
  ).toBe(true);
});

it('loads a relocated image and prepares its upload buffers', async () => {
  const [file] = loadAlbumFiles(HOTEL_DIR).flat();
  const source = await buildSourceDescriptor(file);
  expect(source.buffer.length).toBeGreaterThan(0);
  expect(source.variantBuffer.length).toBeGreaterThan(0);
  expect(source.filePath).toBe(file);
});

it('assigns albums deterministically by entity id and room type', () => {
  const albums = [
    [{ filePath: '/assets/rooms/deluxe-01/01.avif', filename: '01.avif' }],
    [{ filePath: '/assets/rooms/deluxe-02/01.avif', filename: '01.avif' }],
    [{ filePath: '/assets/rooms/suite-01/01.avif', filename: '01.avif' }],
  ];
  const room = { id: 'room-123', room_type: 'deluxe' };

  const picked = selectAlbum('room', albums, 0, room);
  expect(picked).toBe(selectAlbum('room', albums, 5, room));
  expect(picked).toBe(albums[stableHash(room.id) % 2]);
  expect(selectAlbum('room', albums, 0, { id: 'r1', room_type: 'single' })).toBe(
    albums[stableHash('r1') % albums.length]
  );
  expect(selectAlbum('hotel', albums, 0, { id: 'hotel-a' })).toBe(
    albums[stableHash('hotel-a') % albums.length]
  );
});
