/**
 * Download demo fixture photos into nested albums under `media/assets/`.
 *
 * The image seeder treats each subdirectory as one album, so hotels/rooms get
 * distinct photo sets instead of sharing a single flat list. Source photos come
 * from Unsplash (https://unsplash.com/license) and are converted to compact
 * 1600px AVIF files to keep the repository small.
 *
 * Usage:
 *   node seeders/media/fetch-assets.js [--force]
 */

const fs = require('fs');
const path = require('path');

const sharp = require('sharp');

const ASSETS_DIR = path.join(__dirname, 'assets');
const HOTELS_DIR = path.join(ASSETS_DIR, 'hotels');
const ROOMS_DIR = path.join(ASSETS_DIR, 'rooms');
const CREDITS_FILE = path.join(ASSETS_DIR, 'CREDITS.md');
const MAX_SIZE = 1600;
const AVIF_QUALITY = 55;
const CONCURRENCY = 4;

// Every album is a directory. Within a hotel album, resort/amenity photos are
// mixed with room photos so the gallery feels like one property.
const HOTEL_ALBUMS = {
  'hotel-01': [
    '1566073771259-6a8506099945',
    '1571003123894-1f0594d2b5d9',
    '1549638441-b787d2e11f14',
    '1560185127-6ed189bf02f4',
  ],
  'hotel-02': [
    '1551882547-ff40c63fe5fa',
    '1582719508461-905c673771fd',
    '1595526114035-0d45ed16cfbf',
    '1502672260266-1c1ef2d93688',
  ],
  'hotel-03': [
    '1571896349842-33c89424de2d',
    '1560200353-ce0a76b1d438',
    '1564078516393-cf04bd966897',
    '1620626011761-996317b8d101',
  ],
  'hotel-04': [
    '1520250497591-112f2f40a3f4',
    '1584132967334-10e028bd69f7',
    '1522708323590-d24dbb6b0267',
    '1560185893-a55cbc8c57e8',
  ],
  'hotel-05': [
    '1542314831-068cd1dbfeeb',
    '1596436889106-be35e843f974',
    '1616486338812-3dadae4b4ace',
    '1615874694520-474822394e73',
  ],
  'hotel-06': [
    '1564501049412-61c2a3083791',
    '1561501900-3701fa6a0864',
    '1560448204-603b3fc33ddc',
    '1616137466211-f939a420be84',
  ],
  'hotel-07': [
    '1445019980597-93fa8acb246c',
    '1535827841776-24afc1e255ac',
    '1600566752355-35792bedcfea',
    '1584622650111-993a426fbf0a',
  ],
  'hotel-08': [
    '1455587734955-081b22074882',
    '1568084680786-a84f91d1153c',
    '1598928506311-c55ded91a20c',
    '1560185008-b033106af5c3',
  ],
  'hotel-09': [
    '1540541338287-41700207dee6',
    '1562778612-e1e0cda9915c',
    '1600210491892-03d54c0aaf87',
    '1600210491369-e753d80a41f3',
  ],
  'hotel-10': [
    '1563911302283-d2bc129e7570',
    '1616593969747-4797dc75033e',
    '1600210492493-0946911123ea',
    '1615529182904-14819c35db37',
  ],
  'hotel-11': [
    '1600566753190-17f0baa2a6c3',
    '1600563438938-a9a27216b4f5',
    '1600607687939-ce8a6c25118c',
    '1617103996702-96ff29b1c467',
  ],
  'hotel-12': [
    '1611048267451-e6ed903d4a38',
    '1561501878-aabd62634533',
    '1615873968403-89e068629265',
    '1617806118233-18e1de247200',
  ],
  'hotel-13': [
    '1600011689032-8b628b8a8747',
    '1615460549969-36fa19521a4f',
    '1507652313519-d4e9174996dd',
    '1560448204-61dc36dc98c8',
  ],
  'hotel-14': [
    '1582268611958-ebfd161ef9cf',
    '1533105079780-92b9be482077',
    '1600210492486-724fe5c67fb0',
    '1600585152220-90363fe7e115',
  ],
  'hotel-15': [
    '1549294413-26f195200c16',
    '1559339352-11d035aa65de',
    '1536376072261-38c75010e6c9',
    '1541123437800-1bb1317badc2',
  ],
  'hotel-16': [
    '1600596542815-ffad4c1539a9',
    '1602002418082-a4443e081dd1',
    '1582719478250-c89cae4dc85b',
    '1552321554-5fefe8c9ef14',
  ],
};

// Folder names are prefixed with the room_type they suit:
// single, double, twin, suite, deluxe, family, studio.
const ROOM_ALBUMS = {
  'single-01': [
    '1590073242678-70ee3fc28e8e',
    '1568495248636-6432b97bd949',
    '1629140727571-9b5c6f6267b4',
  ],
  'double-01': [
    '1559599238-308793637427',
    '1618773928121-c32242e63f39',
    '1615874959474-d609969a20ed',
  ],
  'double-02': [
    '1587985064135-0366536eab42',
    '1444201983204-c43cbd584d93',
    '1631889993959-41b4e9c6e3c5',
  ],
  'twin-01': [
    '1505693416388-ac5ce068fe85',
    '1505693314120-0d443867891c',
    '1617104678098-de229db51175',
  ],
  'suite-01': [
    '1578683010236-d716f9a3f461',
    '1596394516093-501ba68a0ba6',
    '1571508601891-ca5e7a713859',
  ],
  'suite-02': [
    '1611892440504-42a792e24d32',
    '1600566753051-f0b89df2dd90',
    '1522771739844-6a9f6d5f14af',
  ],
  'deluxe-01': [
    '1631049307264-da0ec9d70304',
    '1590490359683-658d3d23f972',
    '1540518614846-7eded433c457',
  ],
  'deluxe-02': [
    '1590490360182-c33d57733427',
    '1566665797739-1674de7a421a',
    '1591088398332-8a7791972843',
  ],
  'family-01': ['1595576508898-0ad5c879a061', '1560185007-cde436f6a4d0', '1554995207-c18c203602cb'],
  'family-02': [
    '1560448204-e02f11c3d0e2',
    '1600566753086-00f18fb6b3ea',
    '1616594039964-ae9021a400a0',
  ],
  'studio-01': [
    '1600585152915-d208bec867a1',
    '1600566752229-250ed79470f8',
    '1512918728675-ed5a9ecdebfd',
  ],
};

function unsplashSourceUrl(id) {
  return `https://images.unsplash.com/photo-${id}?w=${MAX_SIZE}&q=85&fm=jpg`;
}

function unsplashPhotoUrl(id) {
  return `https://images.unsplash.com/photo-${id}`;
}

async function fetchPhoto(id, { retries = 3 } = {}) {
  let lastError;
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      const res = await fetch(unsplashSourceUrl(id), {
        headers: { 'User-Agent': 'TravelNestAssetFetcher/1.0' },
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      return Buffer.from(await res.arrayBuffer());
    } catch (error) {
      lastError = error;
      if (attempt < retries) {
        await new Promise((resolve) => setTimeout(resolve, 800 * attempt));
      }
    }
  }
  throw new Error(`Failed to fetch Unsplash photo ${id}: ${lastError.message}`);
}

function createLimiter(concurrency) {
  let active = 0;
  const queue = [];
  const next = () => {
    active -= 1;
    const run = queue.shift();
    if (run) run();
  };
  return (task) =>
    new Promise((resolve, reject) => {
      const run = () => {
        active += 1;
        (async () => {
          try {
            resolve(await task());
          } catch (error) {
            reject(error);
          } finally {
            next();
          }
        })();
      };
      if (active < concurrency) run();
      else queue.push(run);
    });
}

async function convertToAvif(buffer) {
  return sharp(buffer)
    .resize({ width: MAX_SIZE, height: MAX_SIZE, fit: 'inside', withoutEnlargement: true })
    .avif({ quality: AVIF_QUALITY, effort: 4 })
    .toBuffer();
}

async function main() {
  const force = process.argv.includes('--force');
  const groups = [
    { kind: 'hotel', baseDir: HOTELS_DIR, albums: HOTEL_ALBUMS },
    { kind: 'room', baseDir: ROOMS_DIR, albums: ROOM_ALBUMS },
  ];

  const limit = createLimiter(CONCURRENCY);
  const creditRows = [];
  let written = 0;
  let skipped = 0;

  for (const { kind, baseDir, albums } of groups) {
    fs.mkdirSync(baseDir, { recursive: true });

    for (const [albumName, ids] of Object.entries(albums)) {
      const albumDir = path.join(baseDir, albumName);
      fs.mkdirSync(albumDir, { recursive: true });

      const tasks = ids.map((id, index) =>
        limit(async () => {
          const filename = `${String(index + 1).padStart(2, '0')}.avif`;
          const target = path.join(albumDir, filename);
          creditRows.push({
            kind,
            album: albumName,
            file: path.relative(ASSETS_DIR, target),
            source: unsplashSourceUrl(id),
            photo: unsplashPhotoUrl(id),
          });

          if (!force && fs.existsSync(target)) {
            skipped += 1;
            return;
          }

          const jpeg = await fetchPhoto(id);
          const avif = await convertToAvif(jpeg);
          fs.writeFileSync(target, avif);
          written += 1;
          console.log(
            `   ✓ ${kind}/${albumName}/${filename} (${Math.round(avif.length / 1024)} KB)`
          );
        })
      );

      await Promise.all(tasks);
    }
  }

  creditRows.sort((a, b) => a.file.localeCompare(b.file));

  // Keep the generated table Prettier-clean: Prettier pads every markdown table
  // cell to the widest value in its column.
  const fileCells = creditRows.map((row) => `\`${row.file}\``);
  const sourceCells = creditRows.map((row) => row.source);
  const fileWidth = Math.max('File'.length, ...fileCells.map((cell) => cell.length));
  const sourceWidth = Math.max('Source'.length, ...sourceCells.map((cell) => cell.length));

  const lines = [
    '# Demo image credits',
    '',
    'Fixture images under `seeders/media/assets/` are sourced from Unsplash',
    '(https://unsplash.com/license) and resized/converted to AVIF for local demos.',
    '',
    `| ${'File'.padEnd(fileWidth)} | ${'Source'.padEnd(sourceWidth)} |`,
    `| ${'-'.repeat(fileWidth)} | ${'-'.repeat(sourceWidth)} |`,
    ...creditRows.map(
      (row, index) =>
        `| ${fileCells[index].padEnd(fileWidth)} | ${sourceCells[index].padEnd(sourceWidth)} |`
    ),
    '',
  ];
  fs.writeFileSync(CREDITS_FILE, lines.join('\n'));

  console.log(
    `\nDone: ${written} image(s) written, ${skipped} skipped, credits -> ${path.relative(process.cwd(), CREDITS_FILE)}`
  );
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}

module.exports = {
  HOTEL_ALBUMS,
  ROOM_ALBUMS,
  ASSETS_DIR,
  CREDITS_FILE,
  unsplashSourceUrl,
  unsplashPhotoUrl,
};
