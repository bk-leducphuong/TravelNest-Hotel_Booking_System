const fs = require('fs');
const os = require('os');
const path = require('path');

jest.mock('../../../../seeders/pipeline/env', () => ({ ensureTmpDir: jest.fn() }));

const { ensureTmpDir } = require('../../../../seeders/pipeline/env');
const { generateShards } = require('../../../../seeders/pipeline/generator-pool');
const hotels = require('../../../../seeders/catalog/hotels.gen');

let scratch;

beforeEach(() => {
  scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'travelnest-seed-workers-'));
  ensureTmpDir.mockReturnValue(scratch);
});

afterEach(() => {
  fs.rmSync(scratch, { recursive: true, force: true });
});

it('runs the relocated worker and feature generator to produce complete CSV shards', async () => {
  const cityId = '00000000-0000-0000-0000-000000000001';
  const countryId = '00000000-0000-0000-0000-000000000002';
  const result = await generateShards({
    generatorPath: require.resolve('../../../../seeders/catalog/hotels.gen'),
    table: 'hotels',
    columns: hotels.COLUMNS,
    context: {
      locations: [{ cityId, countryId, cityName: 'Hanoi', countryIsoCode: 'VN' }],
    },
    total: 4,
    shards: 2,
    concurrency: 2,
    log: () => {},
  });

  expect(result.files).toHaveLength(2);
  const rows = result.files.flatMap((file) => fs.readFileSync(file, 'utf8').trim().split('\n'));
  expect(rows).toHaveLength(4);
  for (const row of rows) {
    expect(row).toContain(cityId);
    expect(row).toContain(countryId);
    expect(row).toContain('Asia/Ho_Chi_Minh');
  }
});
