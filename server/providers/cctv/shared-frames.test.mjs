import assert from 'node:assert/strict';
import test from 'node:test';
import { createSharedFrames } from './shared-frames.js';

function setup(options) {
  const clock = { now: 1_000 };
  const asked = [];
  const frame = createSharedFrames({ now: () => clock.now, ...options });
  const load = (url) => async () => {
    asked.push(url);
    return { ok: true, body: `${url} ${asked.length}` };
  };
  return { asked, clock, frame: (url) => frame(url, load(url)), raw: frame };
}

test('thirty viewers of one camera cost the operator one request', async () => {
  const { asked, clock, frame } = setup();
  const answers = await Promise.all(
    Array.from({ length: 30 }, () => frame('a')),
  );
  assert.equal(new Set(answers.map((answer) => answer.body)).size, 1);
  assert.deepEqual(asked, ['a']);
  clock.now += 4_999;
  await frame('a');
  assert.deepEqual(asked, ['a']);
  clock.now += 1;
  assert.equal((await frame('a')).body, 'a 2', 'then a new picture');
});

test('cameras do not share with each other', async () => {
  const { frame } = setup();
  assert.equal((await frame('a')).body, 'a 1');
  assert.equal((await frame('b')).body, 'b 2');
});

test('a failure is shared by those waiting for it, and not kept', async () => {
  const { raw } = setup();
  let tries = 0;
  const dead = async () => {
    tries += 1;
    return null;
  };
  assert.deepEqual(await Promise.all([raw('a', dead), raw('a', dead)]), [
    null,
    null,
  ]);
  assert.equal(tries, 1);
  const broken = async () => {
    throw new Error('no route');
  };
  await assert.rejects(raw('a', broken), /no route/);
  assert.deepEqual(await raw('a', async () => 'back again'), 'back again');
});

test('only so many pictures are held', async () => {
  const { asked, frame } = setup({ limit: 2 });
  for (const url of ['a', 'b', 'c', 'b', 'a']) await frame(url);
  assert.deepEqual(asked, ['a', 'b', 'c', 'a']);
});
