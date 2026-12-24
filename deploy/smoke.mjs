#!/usr/bin/env node
/**
 * Is the running site all right? Asked from the front, the way a person comes
 * in: through HTTPS, past the sign-in page, to the fires.
 *
 *   sudo ./deploy/wildfire.sh check
 *
 * It makes a login of its own and removes it again. A line that says FAIL is
 * broken; one that says "wait" depends on somebody else's service (NASA, a
 * weather office, a camera operator) that did not answer just now.
 */
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { publicOrigin } from '../server/accounts/gate.js';
import { createPeople } from '../server/accounts/people.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const origin = publicOrigin(process.env.WILDFIRE_ORIGIN);
const secure = origin.startsWith('https:');
const NAME = 'self-check';
const people = createPeople({
  dir: path.resolve(root, process.env.WILDFIRE_DATA_DIR || '.wildfire'),
});

let failed = 0;
let waiting = 0;
let cookie = '';
const ask = (target, { headers = {}, ...options } = {}) =>
  fetch(new URL(target, origin), {
    redirect: 'manual',
    signal: AbortSignal.timeout(45_000),
    ...options,
    headers: { ...(cookie && { cookie }), ...headers },
  });
const must = (condition, message) => {
  if (!condition) throw new Error(message);
};

/** @param {boolean} ours Whether it is ours to fix when it does not work. */
async function check(what, run, ours = true) {
  const start = performance.now();
  try {
    const detail = await run();
    const ms = Math.round(performance.now() - start);
    console.log(`ok    ${what}${detail ? `: ${detail}` : ''} (${ms} ms)`);
  } catch (error) {
    if (ours) failed += 1;
    else waiting += 1;
    const cause = error.cause?.code ? ` ${error.cause.code}` : '';
    console.log(
      `${ours ? 'FAIL ' : 'wait '} ${what}: ${error.message}${cause}`,
    );
  }
}
const json = async (target) => {
  const response = await ask(target);
  must(response.status === 200, `answered ${response.status}`);
  return response.json();
};

await check('the site answers', async () => {
  must((await ask('/healthz')).status === 200, 'no health answer');
});
if (secure)
  await check('http leads to https', async () => {
    const response = await fetch(origin.replace('https:', 'http:'), {
      redirect: 'manual',
      signal: AbortSignal.timeout(15_000),
    });
    const target = response.headers.get('location') ?? '';
    must(target.startsWith(origin), `leads to ${target || 'nowhere'}`);
  });
await check('a stranger gets the sign-in page and nothing else', async () => {
  const page = await ask('/wildfire', { headers: { accept: 'text/html' } });
  const target = page.headers.get('location') ?? '';
  must(page.status === 303 && target.startsWith('/login'), `${page.status}`);
  for (const target of ['/', '/api/fire-watch', '/wildfire/app.js', '/mcp']) {
    const { status } = await ask(target);
    must(status === 401, `${target} answered ${status}`);
  }
});

const password = randomBytes(24).toString('base64url');
try {
  await people.accept(people.invite(NAME).code, password);
  await check('signing in', async () => {
    const response = await ask('/login', {
      method: 'POST',
      headers: { origin },
      body: new URLSearchParams({ name: NAME, password }),
    });
    must(response.status === 303, `answered ${response.status}`);
    const [set] = response.headers.getSetCookie();
    must(/HttpOnly/.test(set), 'the cookie is open to scripts');
    must(!secure || /Secure/.test(set), 'the cookie is not kept to https');
    [cookie] = set.split(';');
  });
  await check('the finder and its scripts', async () => {
    for (const target of [
      '/wildfire',
      '/wildfire/app.js',
      '/wildfire/finder.js',
    ])
      must((await ask(target)).status === 200, `${target} is missing`);
  });
  await check('the guide for researchers', async () => {
    const page = await (await ask('/wildfire/guide')).text();
    must(page.includes(`${origin}/api/fire-watch`), 'its examples lead away');
  });
  await check('the 3D map', async () => {
    const page = await (await ask('/')).text();
    const script = /src="(\/assets\/[^"]+\.js)"/.exec(page)?.[1];
    must(script, 'the page has no script');
    must((await ask(script)).status === 200, 'its script is missing');
  });
  await check('the owner’s doors are shut', async () => {
    for (const target of ['/mcp', '/api/setup/keys', '/api/openai/chat'])
      must((await ask(target)).status === 404, `${target} is open`);
  });
  await check(
    'live fires',
    async () => {
      const { counts, dataTime } = await json('/api/fire-watch?limit=1');
      const hours = (Date.now() - dataTime) / 3_600_000;
      must(counts.burning > 0, 'none in the world');
      must(hours < 12, `the newest detection is ${hours.toFixed(0)} hours old`);
      return `${counts.burning.toLocaleString('en-US')} areas, newest detection ${hours.toFixed(1)} h old`;
    },
    false,
  );
  await check('place search', async () => {
    const { towns } = await json('/api/towns?q=Redding%2C%20CA');
    must(towns[0]?.label.includes('California'), 'did not find Redding');
  });
  await check(
    'US incidents and their risk',
    async () => {
      const { zones, counts } = await json('/api/fire-risk?limit=1');
      must(Array.isArray(zones), 'no list');
      return `${counts.scored} incidents`;
    },
    false,
  );
  await check(
    'official alerts (New South Wales)',
    async () => {
      const { incidents } = await json('/api/fire-alerts');
      return `${incidents.length} incidents`;
    },
    false,
  );
  await check(
    'live cameras (near Los Angeles)',
    async () => {
      const { cameras } = await json('/api/fire-cameras?lat=34.05&lon=-118.25');
      must(
        cameras.length > 0,
        'none found yet; they load as the server starts',
      );
      return `${cameras.length} in reach`;
    },
    false,
  );
  await check(
    'fire weather',
    async () => {
      const answer = await json(
        '/api/fire-weather?latitude=40.5870&longitude=-122.3920',
      );
      return answer.run
        ? `${answer.source}, forecast of ${answer.run.slice(0, 13)} h UTC`
        : answer.source;
    },
    false,
  );
  await check(
    'a table of every day',
    async () => {
      const { days } = await json('/api/fire-watch/archive');
      must(
        days.length > 0,
        'none yet; the first comes minutes after the start',
      );
      return `${days.length} kept, the latest of ${days.toSorted().at(-1)}`;
    },
    false,
  );
  await check('a key for scripts', async () => {
    const key = people.makeKey(NAME);
    const response = await fetch(
      new URL('/api/fire-watch?format=csv&limit=5', origin),
      { headers: { authorization: `Bearer ${key}` } },
    );
    must(response.status === 200, `answered ${response.status}`);
    must((await response.text()).includes('rank,area_id'), 'not a table');
  });
} finally {
  people.remove(NAME);
}
await check('a removed login is out at once', async () => {
  must((await ask('/api/fire-watch')).status === 401, 'still in');
});

console.log(
  failed
    ? `\n${failed} broken.`
    : waiting
      ? `\nThe site works. ${waiting} outside services did not answer; try again in a few minutes.`
      : '\nEverything works.',
);
process.exitCode = failed ? 1 : 0;
