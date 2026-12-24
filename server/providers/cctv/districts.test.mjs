import assert from 'node:assert/strict';
import test from 'node:test';
import { createKnownCameras } from './catalog.js';
import { eachDistrict, markIncomplete } from './districts.js';

const tick = () => new Promise((resolve) => setImmediate(resolve));

test('districts are asked for a few at a time, and lost ones again', async () => {
  let open = 0;
  let most = 0;
  const asked = [];
  const settled = await eachDistrict(
    [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
    async (district) => {
      asked.push(district);
      open += 1;
      most = Math.max(most, open);
      await tick();
      open -= 1;
      // Five answers next time; seven never does.
      const tries = asked.filter((entry) => entry === district).length;
      if (district === 7 || (district === 5 && tries === 1))
        throw new Error(`D${district} dropped`);
      return `cameras of ${district}`;
    },
  );
  assert.equal(most, 4);
  assert.equal(asked.length, 14, 'only the two lost ones are asked for again');
  assert.equal(settled[4].value, 'cameras of 5');
  assert.equal(settled[6].status, 'rejected');
  assert.deepEqual(
    settled.map(({ status }) => status === 'fulfilled'),
    [1, 1, 1, 1, 1, 1, 0, 1, 1, 1, 1, 1].map(Boolean),
  );
  assert.equal(markIncomplete([], settled).incomplete, true);
  assert.equal(markIncomplete([], settled.slice(0, 5)).incomplete, undefined);
});

test('an operator that is down is not asked for every district', async () => {
  let asked = 0;
  const settled = await eachDistrict(
    Array.from({ length: 21 }, (_, index) => index),
    async () => {
      asked += 1;
      await tick();
      throw new Error('down');
    },
  );
  assert.ok(asked < 8, `${asked} asked of 21`);
  assert.equal(settled.length, 21);
  assert.ok(settled.every(({ status }) => status === 'rejected'));
});

test('a network that stops answering keeps its cameras for a day', () => {
  let clock = 0;
  const withKnown = createKnownCameras({ now: () => clock });
  const list = (ids, extra = {}) =>
    Object.defineProperties(
      ids.map((id) => ({ id })),
      Object.fromEntries(
        Object.entries(extra).map(([key, value]) => [key, { value }]),
      ),
    );
  const ids = (cameras) => cameras.map(({ id }) => id).join(' ');

  assert.equal(ids(withKnown('x', [])), '', 'nothing known yet');
  withKnown('x', list(['a', 'b', 'c'], { available: 3, region: 'R' }));
  const down = withKnown('x', []);
  assert.equal(ids(down), 'a b c');
  assert.equal(down.incomplete, true);
  assert.equal(down.available, 3);
  assert.equal(down.region, 'R');

  // One district lost: what came in, and what the lost one had.
  const part = withKnown('x', list(['a', 'd'], { incomplete: true }));
  assert.equal(ids(part), 'a d b c');
  assert.equal(ids(withKnown('x', [])), 'a d b c');

  // A full answer replaces everything.
  const whole = withKnown('x', list(['a', 'd'], { available: 2 }));
  assert.equal(ids(whole), 'a d');
  assert.equal(whole.incomplete, undefined);

  clock += 25 * 60 * 60 * 1000;
  assert.equal(ids(withKnown('x', [])), '', 'not for ever');
  assert.equal(ids(withKnown('y', [])), '', 'and networks do not mix');
});
