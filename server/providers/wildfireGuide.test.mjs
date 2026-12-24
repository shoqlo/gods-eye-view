import assert from 'node:assert/strict';
import test from 'node:test';
import {
  AREA_COLUMN_NOTES,
  GUIDE_CSP,
  INCIDENT_COLUMN_NOTES,
  guidePage,
} from './wildfireGuide.js';
import { parseFireWatchQuery } from './fireWatch.js';
import { wildfirePage } from './wildfirePage.js';
import {
  AREA_VERSION,
  CELL_DEG,
  EASING_PCT,
  GROUP_MS,
  GROWING_PCT,
  HOUR_MS,
  MAX_SPAN_DEG,
  MIN_READINGS_FOR_PCT,
  PERMANENT,
  TILE_DEG,
} from '../../src/wildfire/areas.js';
import {
  AREA_CSV_COLUMNS,
  AREA_SORT_IDS,
  AREA_STATUSES,
  CSV_COLUMNS,
} from '../../src/wildfire/finder.js';

const GUIDE = guidePage();
const text = GUIDE.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ');

test('every column of both files is explained, and nothing else', () => {
  for (const [columns, notes] of [
    [AREA_CSV_COLUMNS, AREA_COLUMN_NOTES],
    [CSV_COLUMNS, INCIDENT_COLUMN_NOTES],
  ]) {
    assert.deepEqual(Object.keys(notes), [...columns]);
    for (const [name, note] of Object.entries(notes)) {
      assert.ok(note.length > 10, name);
      assert.ok(GUIDE.includes(`<code>${name}</code>`), name);
    }
  }
  for (const status of AREA_STATUSES)
    assert.ok(GUIDE.includes(`<td><code>${status}</code></td>`), status);
});

test('the numbers in the text are the ones in the code', () => {
  for (const said of [
    `Up by ${GROWING_PCT}% or more`,
    `Down by ${-EASING_PCT}% or more`,
    `last ${GROUP_MS / HOUR_MS} hours`,
    `grid of ${CELL_DEG}°`,
    `wider than ${MAX_SPAN_DEG}° is cut into squares of ${TILE_DEG}°`,
    `fewer than ${MIN_READINGS_FOR_PCT} detections`,
    `at least ${PERMANENT.share * 100}% of its power`,
    `on ${PERMANENT.days} or more of the last 7 days`,
    `method ${AREA_VERSION}`,
  ])
    assert.ok(text.includes(said), said);
});

test('every parameter it offers is one the server understands', () => {
  const plain = JSON.stringify(parseFireWatchQuery(''));
  const offered = [...GUIDE.matchAll(/<tr><td><code>(&amp;[^<]+)<\/code>/g)].map(
    ([, query]) => query.replaceAll('&amp;', '&'),
  );
  assert.equal(offered.length, 9);
  for (const query of offered)
    assert.notEqual(JSON.stringify(parseFireWatchQuery(query)), plain, query);
  const example = /api\/fire-watch\?(format=csv&amp;country[^"]+)"/.exec(GUIDE)[1];
  const parsed = parseFireWatchQuery(example.replaceAll('&amp;', '&'));
  assert.deepEqual(
    [parsed.csv, parsed.country, parsed.statuses],
    [true, 'Australia', ['new', 'growing']],
  );
  for (const sort of AREA_SORT_IDS)
    assert.ok(GUIDE.includes(`<code>${sort}</code>`), sort);
});

test('past days: the newest month as links, or an honest "none yet"', () => {
  assert.match(GUIDE, /This server has no daily tables yet/);
  const days = Array.from({ length: 40 }, (_, i) =>
    new Date(Date.UTC(2026, 11, 1 + i)).toISOString().slice(0, 10),
  );
  const page = guidePage({ days });
  const links = [...page.matchAll(/archive\?day=([\d-]+)"/g)].map(([, day]) => day);
  assert.equal(links.length, 31);
  assert.equal(links[0], '2027-01-09');
  assert.match(page, /40 days so far, since 2026-12-01/);
});

test('a document without scripts, whose links all lead somewhere', () => {
  assert.doesNotMatch(GUIDE, /<script|\son[a-z]+="/i);
  assert.match(GUIDE_CSP, /default-src 'none'/);
  assert.doesNotMatch(GUIDE_CSP, /script-src/);
  for (const [, id] of GUIDE.matchAll(/href="#([^"]+)"/g))
    assert.ok(GUIDE.includes(`id="${id}"`), id);
  const away = [...GUIDE.matchAll(/href="(\/[^"]*)"/g)].map(([, href]) => href);
  assert.deepEqual([...new Set(away)].sort(), [
    '/account',
    '/api/fire-watch?format=csv&amp;quiet=1&amp;permanent=1',
    '/wildfire',
  ]);
});

test('a copy without logins asks for no key', () => {
  assert.match(GUIDE, /Create a key under <a href="\/account">/);
  const page = guidePage({ origin: 'http://localhost:4173', keys: false });
  assert.doesNotMatch(page, /href="\/account"/);
  assert.match(page, /scripts on the same computer need no key/);
  assert.match(page, /"http:\/\/localhost:4173\/api\/fire-watch\?/);
});

test('it is served signed in or not at all, with the address people use', async () => {
  let handler;
  wildfirePage({
    contact: 'help@example.org',
    origin: 'https://fires.example.org/"><b>',
    archive: { days: async () => ['2026-12-24'] },
  }).configureServer({ middlewares: { use: (_path, fn) => (handler = fn) } });
  const get = async (method) => {
    const res = {
      writeHead(status, headers) {
        Object.assign(this, { status, headers });
      },
      end(body) {
        this.body = body;
      },
    };
    await handler({ method, url: '/guide' }, res);
    return res;
  };
  const { status, headers, body } = await get('GET');
  assert.equal(status, 200);
  assert.equal(headers['Content-Security-Policy'], GUIDE_CSP);
  assert.equal(headers['X-Frame-Options'], 'DENY');
  assert.match(body, /archive\?day=2026-12-24"/);
  assert.match(body, /mailto:help@example\.org/);
  assert.doesNotMatch(body, /example\.org\/"><b>/);
  assert.equal((await get('HEAD')).body, undefined);
});
