import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createFireArchive } from './fireArchive.js';

async function setup(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'fire-archive-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const warnings = [];
  const archive = createFireArchive({
    // Not there yet, as on a server that starts for the first time.
    dir: path.join(dir, 'tables'),
    warn: (...args) => warnings.push(args.join(' ')),
  });
  return { archive, dir: path.join(dir, 'tables'), warnings };
}

test('a day is written once and read back as it was', async (t) => {
  const { archive, dir } = await setup(t);
  assert.deepEqual(await archive.days(), []);
  const table = '\ufeffrank,place\r\n1,"Côte d’Ivoire"\r\n';
  assert.equal(await archive.keep('2026-12-24', () => table), true);
  assert.equal(
    await archive.keep('2026-12-24', () => assert.fail('made again')),
    false,
  );
  assert.equal(await archive.keep('2026-12-23', () => 'earlier'), true);
  assert.deepEqual(await archive.days(), ['2026-12-23', '2026-12-24']);
  assert.equal(await archive.read('2026-12-24'), table);
  // Nothing half written is left behind.
  assert.deepEqual((await readdir(dir)).sort(), [
    'fire-areas-2026-12-23.csv.gz',
    'fire-areas-2026-12-24.csv.gz',
  ]);
});

test('only a listed day is ever opened', async (t) => {
  const { archive, dir } = await setup(t);
  await archive.keep('2026-12-24', () => 'x');
  await writeFile(path.join(dir, 'notes.txt'), 'not a table');
  assert.deepEqual(await archive.days(), ['2026-12-24']);
  for (const day of ['2026-12-25', '', null, '../../accounts/people', 'notes'])
    assert.equal(await archive.read(day), null, String(day));
});

test('a damaged file and a full disk are reported, not thrown', async (t) => {
  const { archive, dir, warnings } = await setup(t);
  await archive.keep('2026-12-24', () => 'x');
  await writeFile(path.join(dir, 'fire-areas-2026-12-25.csv.gz'), 'damaged');
  assert.equal(await archive.read('2026-12-25'), null);
  assert.match(warnings[0], /2026-12-25 is unreadable/);
  const blocked = createFireArchive({
    dir: path.join(dir, 'notes.txt', 'below-a-file'),
    warn: (text) => warnings.push(text),
  });
  await writeFile(path.join(dir, 'notes.txt'), 'a file');
  assert.equal(await blocked.keep('2026-12-26', () => 'x'), false);
  assert.match(warnings[1], /2026-12-26 was not saved/);
});

test('without a place to keep them, nothing is kept', async () => {
  const archive = createFireArchive({ dir: undefined });
  assert.equal(await archive.keep('2026-12-24', () => assert.fail()), false);
  assert.deepEqual(await archive.days(), []);
  assert.equal(await archive.read('2026-12-24'), null);
});
