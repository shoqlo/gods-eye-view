import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { SEED_FILES, createFireHistory } from './fireHistory.js';
import { DAY, HOUR, record } from '../../src/testSupport/fireWorld.mjs';

const NOW = Date.parse('2026-12-20T12:00:00Z');
const HEADER =
  'latitude,longitude,bright_ti4,scan,track,acq_date,acq_time,satellite,confidence,version,bright_ti5,frp,daynight';

/** A seven-day file with one detection every six hours. */
function weekFile(satellite) {
  const rows = [HEADER];
  for (let ms = NOW - 7 * DAY; ms <= NOW - 3 * HOUR; ms += 6 * HOUR) {
    const at = new Date(ms);
    rows.push(
      `10.1,20.2,330,0.4,0.4,${at.toISOString().slice(0, 10)},${at.getUTCHours() * 100},${satellite},n,2.0NRT,290,5,D`,
    );
  }
  return `${rows.join('\n')}\n`;
}

/** NASA's server: the three working satellites, and the one that is empty. */
function nasa({ fail = () => false } = {}) {
  const calls = [];
  const fetchImpl = async (url) => {
    const name = path.basename(String(url));
    calls.push(name);
    if (fail(name)) throw new Error('unreachable');
    const satellite = name.startsWith('J1')
      ? 'N20'
      : name.startsWith('J2')
        ? 'N21'
        : name.startsWith('MODIS')
          ? 'Aqua'
          : null;
    return new Response(satellite ? weekFile(satellite) : `${HEADER}\n`);
  };
  return { calls, fetchImpl };
}

async function temporary(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'fire-history-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

const quiet = () => {};

test('a first start reads the week once, and a restart reads it from disk', async (t) => {
  const cacheDir = await temporary(t);
  const upstream = nasa();
  const make = () =>
    createFireHistory({
      cacheDir,
      fetchImpl: upstream.fetchImpl,
      now: () => NOW,
      seedAllowed: () => true,
      warn: quiet,
    });
  const first = make();
  assert.equal(first.complete(), false);
  assert.equal(await first.fill(), true);
  assert.equal(first.complete(), true);
  assert.equal(upstream.calls.length, SEED_FILES.length);
  const size = first.log.size;
  assert.ok(size > 60, `${size} detections`);
  assert.equal(await first.fill(), false, 'nothing more to fetch');

  const second = make();
  await second.load();
  assert.equal(second.log.size, size);
  assert.equal(second.complete(), true);
  assert.equal(await second.fill(), false);
  assert.equal(upstream.calls.length, SEED_FILES.length, 'no second download');
  assert.deepEqual(
    (await readdir(cacheDir)).filter((name) => name.endsWith('.part')),
    [],
    'no half-written file left behind',
  );
});

test('two-day deliveries are merged in, and old detections fall out', async (t) => {
  let now = NOW;
  const history = createFireHistory({
    cacheDir: await temporary(t),
    fetchImpl: nasa().fetchImpl,
    now: () => now,
    seedAllowed: () => true,
    warn: quiet,
  });
  await history.fill();
  now += 2 * DAY;
  await history.merge([
    record(1, 1, 9, now - DAY, 'N20'),
    record(1, 1, 9, now - 3 * HOUR, 'N20'),
  ]);
  const span = history.log.span();
  assert.equal(span.last, now - 3 * HOUR);
  assert.ok(now - span.first <= 7.5 * DAY);
  assert.equal(history.complete(), true);
  const before = history.log.size;
  await history.merge([]);
  assert.equal(history.log.size, before, 'an empty delivery is ignored');
});

test('when NASA cannot be reached it says so and waits before asking again', async (t) => {
  let now = NOW;
  let down = true;
  const warnings = [];
  const upstream = nasa({ fail: () => down });
  const history = createFireHistory({
    cacheDir: await temporary(t),
    fetchImpl: upstream.fetchImpl,
    now: () => now,
    seedAllowed: () => true,
    warn: (...parts) => warnings.push(parts.join(' ')),
  });
  assert.equal(await history.fill(), false);
  assert.equal(warnings.length, SEED_FILES.length);
  assert.match(warnings[0], /not read: unreachable/);
  now += 5 * 60_000;
  assert.equal(await history.fill(), false);
  assert.equal(upstream.calls.length, SEED_FILES.length, 'not asked again yet');
  down = false;
  now += 6 * 60_000;
  assert.equal(await history.fill(), true, 'and it recovers by itself');
});

test('one satellite file failing does not lose the others', async (t) => {
  const history = createFireHistory({
    cacheDir: await temporary(t),
    fetchImpl: nasa({ fail: (name) => name.startsWith('J2') }).fetchImpl,
    now: () => NOW,
    seedAllowed: () => true,
    warn: quiet,
  });
  assert.equal(await history.fill(), true);
  assert.equal(history.complete(), true);
});

test('keyless downloads switched off are respected', async (t) => {
  const upstream = nasa();
  const history = createFireHistory({
    cacheDir: await temporary(t),
    fetchImpl: upstream.fetchImpl,
    now: () => NOW,
    seedAllowed: () => false,
    warn: quiet,
  });
  assert.equal(await history.fill(), false);
  assert.equal(upstream.calls.length, 0);
});

test('a damaged file on disk is set aside, not trusted', async (t) => {
  const cacheDir = await temporary(t);
  await writeFile(path.join(cacheDir, 'fire-history.bin'), 'not a log');
  const warnings = [];
  const history = createFireHistory({
    cacheDir,
    fetchImpl: nasa().fetchImpl,
    now: () => NOW,
    seedAllowed: () => true,
    warn: (...parts) => warnings.push(parts.join(' ')),
  });
  await history.load();
  assert.equal(history.log.size, 0);
  assert.match(warnings[0], /unreadable/);
  assert.equal(await history.fill(), true);
});
