import assert from 'node:assert/strict';
import test from 'node:test';
import {
  frameHasPicture,
  geoBounds,
  geoFrameTimes,
  geostationaryFor,
} from './finder.js';

test('each region gets the geostationary satellite that sees it best', () => {
  assert.equal(geostationaryFor({ lat: -29.5, lon: 152.9 }).id, 'himawari'); // NSW
  assert.equal(geostationaryFor({ lat: -18, lon: 123 }).id, 'himawari'); // Kimberley
  assert.equal(geostationaryFor({ lat: 39.9, lon: -121.8 }).id, 'goes-west'); // California
  assert.equal(geostationaryFor({ lat: -10, lon: -55 }).id, 'goes-east'); // Amazon
  assert.equal(geostationaryFor({ lat: 64, lon: -150 }).id, 'goes-west'); // Alaska
  assert.equal(geostationaryFor({ lat: 38, lon: 23 }), null); // Greece: no GIBS layer
  assert.equal(geostationaryFor({ lat: 8, lon: 21 }), null); // Central Africa
  assert.equal(geostationaryFor({ lat: 70, lon: 140 }), null); // too oblique
  assert.equal(geostationaryFor(null), null);
});

test('frame times step every 10 minutes and end before the publishing delay', () => {
  const now = Date.parse('2026-12-06T04:17:00Z');
  const times = geoFrameTimes(now, { count: 4 });
  assert.deepEqual(times, [
    '2026-12-06T03:10:00Z',
    '2026-12-06T03:20:00Z',
    '2026-12-06T03:30:00Z',
    '2026-12-06T03:40:00Z',
  ]);
  assert.equal(geoFrameTimes(now).length, 18);
  assert.deepEqual(geoFrameTimes(Number.NaN), []);
});

test('the orbit view box is wide enough for kilometre pixels', () => {
  const box = geoBounds({ centroid: { lat: -29.54, lon: 152.95 }, bounds: { south: -29.6, north: -29.5, west: 152.9, east: 153.0 } });
  assert.ok(box.north - box.south >= 2.4 - 1e-9);
  assert.ok(box.east - box.west > box.north - box.south, 'longer in longitude away from the equator');
  assert.equal(geoBounds({}), null);
});

test('a frame counts when it shows something, whatever its shape', () => {
  // Sizes NASA GIBS answered with on 24 December 2026.
  const blank = [
    [640, 200, 1064],
    [640, 400, 1784],
    [640, 640, 2692],
    [640, 900, 3704],
  ];
  for (const [width, height, bytes] of blank)
    for (const view of ['heat', 'visible'])
      assert.equal(
        frameHasPicture(bytes, width * height, view),
        false,
        `blank ${width}x${height}, ${view}`,
      );
  const square = 640 * 640;
  // Infrared over Queensland and the Northern Territory: plain but real. The
  // page used to drop every one of these as blank.
  for (const bytes of [3432, 4067, 6184, 7445])
    assert.equal(frameHasPicture(bytes, square, 'heat'), true, `${bytes} B`);
  // Himawari's visible band after sunset is black, however the bytes fall.
  assert.equal(frameHasPicture(3390, square, 'visible'), false);
  assert.equal(frameHasPicture(4711, square, 'visible'), false);
  assert.equal(frameHasPicture(9323, square, 'visible'), true);
});
