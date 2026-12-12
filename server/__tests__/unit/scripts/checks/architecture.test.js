const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

let fixture;

beforeEach(() => {
  fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'travelnest-architecture-'));
  fs.mkdirSync(path.join(fixture, 'scripts/checks'), { recursive: true });
  fs.copyFileSync(
    path.resolve(__dirname, '../../../..', 'scripts/checks/architecture.js'),
    path.join(fixture, 'scripts/checks/architecture.js')
  );
  fs.writeFileSync(
    path.join(fixture, 'scripts/checks/architecture-baseline.json'),
    JSON.stringify({ godFiles: {} })
  );
});

afterEach(() => {
  fs.rmSync(fixture, { recursive: true, force: true });
});

function check(file, source) {
  const target = path.join(fixture, file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, source);
  return spawnSync(process.execPath, [path.join(fixture, 'scripts/checks/architecture.js')], {
    encoding: 'utf8',
  });
}

it('allows services to use repositories in the simpler module layout', () => {
  const result = check(
    'modules/catalog/services/hotels.service.js',
    "const hotelRepository = require('../repositories/hotel.repository');"
  );
  expect(result.status).toBe(0);
});

it.each([
  ['modules/catalog/hotel.controller.js', './repositories/hotel.repository'],
  ['modules/catalog/hotel.controller.js', '@platform/database'],
  ['modules/booking/booking.controller.js', './repositories/booking.repository'],
  ['modules/catalog/services/hotels.service.js', '../models/hotel.model'],
])('rejects direct data-layer access from %s to %s', (file, specifier) => {
  const result = check(file, `require('${specifier}');`);
  expect(result.status).toBe(1);
  expect(result.stdout).toContain(`${file} -> ${specifier}`);
  expect(result.stderr).toContain('Blocked module couplings');
});

it.each(['config', 'models', 'utils', 'helpers', 'constants', 'middlewares', 'bff'])(
  'rejects the retired @%s alias outside feature modules too',
  (alias) => {
    const result = check('platform/example.js', `require('@${alias}/example');`);
    expect(result.status).toBe(1);
    expect(result.stdout).toContain('removed shared alias');
  }
);
