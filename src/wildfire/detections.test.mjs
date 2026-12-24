import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CsvReader,
  DetectionLog,
  SATELLITES,
  acquiredMs,
  isRealTimeVersion,
  satelliteIndex,
} from './detections.js';
import { HOUR, record } from '../testSupport/fireWorld.mjs';

const T0 = Date.parse('2026-12-20T00:00:00Z');
const at = (log) =>
  Array.from({ length: log.size }, (_, i) => [
    SATELLITES[log.satellite(i)].code,
    (log.ms(i) - T0) / HOUR,
    log.frp[i],
  ]);

test('acquisition times parse with or without zero padding', () => {
  assert.equal(acquiredMs('2026-12-06', '45'), Date.parse('2026-12-06T00:45:00Z'));
  assert.equal(acquiredMs('2026-12-06', '0530'), Date.parse('2026-12-06T05:30:00Z'));
  assert.ok(Number.isNaN(acquiredMs('2026-12-6', '1')));
  assert.ok(Number.isNaN(acquiredMs('2026-12-06', 'noon')));
  assert.ok(Number.isNaN(acquiredMs(null, '1')));
});

test('satellite codes and real-time versions are recognised in every spelling', () => {
  const name = (code) => SATELLITES[satelliteIndex(code)].name;
  assert.equal(name('N20'), 'NOAA-20');
  assert.equal(name('1'), 'NOAA-20');
  assert.equal(name(' n21 '), 'NOAA-21');
  assert.equal(name('Aqua'), 'Aqua');
  assert.equal(name('N'), 'Suomi-NPP');
  assert.equal(name(undefined), 'Unknown satellite');
  assert.equal(isRealTimeVersion('2.0RT'), true);
  assert.equal(isRealTimeVersion('2.0URT'), true);
  assert.equal(isRealTimeVersion('2.0NRT'), false);
  assert.equal(isRealTimeVersion(''), false);
});

test('only detections that are on Earth and have a time are kept', () => {
  const log = new DetectionLog(1);
  assert.equal(log.push(10, 20, 5, T0, 1), true);
  assert.equal(log.push(Number.NaN, 20, 5, T0, 1), false);
  assert.equal(log.push(91, 20, 5, T0, 1), false);
  assert.equal(log.push(10, 181, 5, T0, 1), false);
  assert.equal(log.push(10, 20, 5, Number.NaN, 1), false);
  assert.equal(log.push(10, 20, -3, T0, 1), true, 'a negative power reads as zero');
  assert.equal(log.size, 2);
  assert.equal(log.frp[1], 0);
  for (let i = 0; i < 5000; i += 1) log.push(1, 1, 1, T0, 1, true);
  assert.equal(log.size, 5002, 'it grows as needed');
  assert.equal(log.isRealTime(5001), true);
  assert.equal(log.isRealTime(0), false);
});

test('a newer delivery replaces its own hours, per satellite', () => {
  const log = DetectionLog.from([
    record(1, 1, 10, T0, 'N20'),
    record(1, 1, 11, T0 + 5 * HOUR, 'N20'),
    record(1, 1, 20, T0 + 5 * HOUR, 'N21'),
  ]);
  // NOAA-20 delivers from hour 4 on, with a corrected value; NOAA-21 is
  // missing from this delivery and must not be forgotten.
  log.merge([record(1, 1, 99, T0 + 5 * HOUR, 'N20'), record(1, 1, 12, T0 + 9 * HOUR, 'N20')]);
  assert.deepEqual(at(log).sort((a, b) => a[1] - b[1] || a[2] - b[2]), [
    ['N20', 0, 10],
    ['N21', 5, 20],
    ['N20', 5, 99],
    ['N20', 9, 12],
  ]);
  const before = at(log);
  log.merge([]);
  assert.deepEqual(at(log), before, 'an empty delivery changes nothing');
});

test('an older, longer delivery fills the past and leaves newer detections', () => {
  const log = DetectionLog.from([
    record(1, 1, 5, T0 + 3 * HOUR, 'N20'),
    record(1, 1, 6, T0 + 30 * HOUR, 'N20'),
  ]);
  log.absorb(
    DetectionLog.from([
      record(1, 1, 1, T0, 'N20'),
      record(1, 1, 2, T0 + 3 * HOUR, 'N20'),
      record(1, 1, 3, T0 + 10 * HOUR, 'N20'),
    ]),
  );
  assert.deepEqual(at(log).sort((a, b) => a[1] - b[1]), [
    ['N20', 0, 1],
    ['N20', 3, 2],
    ['N20', 10, 3],
    ['N20', 30, 6],
  ]);
});

test('old detections are forgotten, and the span says what is left', () => {
  const log = DetectionLog.from([0, 10, 20].map((h) => record(1, 1, h, T0 + h * HOUR)));
  assert.deepEqual(log.span(), { first: T0, last: T0 + 20 * HOUR });
  log.dropBefore(T0 + 10 * HOUR);
  assert.deepEqual(at(log).map((row) => row[1]), [10, 20]);
  assert.equal(new DetectionLog().span(), null);
  assert.equal(log.where((i) => log.frp[i] > 15).size, 1);
});

test('the log survives being written to disk; damaged files are refused', () => {
  const log = DetectionLog.from([
    record(-33.2, 150.4, 12.5, T0, 'N21', { realTime: true }),
    record(1, 2, 3, T0 + HOUR, 'A'),
  ]);
  const bytes = log.toBytes();
  const back = DetectionLog.fromBytes(bytes);
  assert.deepEqual(at(back), at(log));
  assert.equal(back.isRealTime(0), true);
  back.push(5, 5, 5, T0, 1);
  assert.equal(back.size, 3, 'a restored log can still grow');
  assert.equal(DetectionLog.fromBytes(bytes.subarray(0, bytes.length - 1)), null);
  assert.equal(DetectionLog.fromBytes(new Uint8Array(40)), null);
  assert.equal(DetectionLog.fromBytes(new Uint8Array(0)), null);
});

test('CSV is read in pieces, whatever the pieces cut through', () => {
  const csv = [
    'latitude,longitude,bright_ti4,scan,track,acq_date,acq_time,satellite,confidence,version,bright_ti5,frp,daynight',
    '-29.54,152.94,330.1,0.4,0.4,2026-12-20,0315,N20,nominal,2.0NRT,290.1,12.5,D',
    '40.10,-100.20,330.1,0.4,0.4,2026-12-20,45,N21,nominal,2.0URT,290.1,3.25,N',
    'broken line',
    '',
  ].join('\n');
  for (const size of [1, 7, 64, 10_000]) {
    const log = new DetectionLog();
    const reader = new CsvReader(log);
    for (let i = 0; i < csv.length; i += size) reader.write(csv.slice(i, i + size));
    assert.equal(reader.end(), true);
    assert.equal(log.size, 2, `pieces of ${size}`);
    assert.ok(Math.abs(log.lat[0] + 29.54) < 1e-4);
    assert.equal(log.frp[0], 12.5);
    assert.equal(log.isRealTime(0), false);
    assert.equal(log.isRealTime(1), true);
    assert.equal(log.ms(1), T0 + 45 * 60_000);
  }
  // An error page served in place of the file stops the reading at once.
  const page = new CsvReader(new DetectionLog());
  assert.throws(
    () => page.write('<html>Service unavailable</html>\n'),
    /not FIRMS CSV/,
  );
  assert.equal(new CsvReader(new DetectionLog()).end(), false, 'nothing at all');
});
