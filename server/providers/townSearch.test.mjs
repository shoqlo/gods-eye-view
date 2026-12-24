import assert from 'node:assert/strict';
import test from 'node:test';
import { fold, searchPlaces, townSearchProxy } from './townSearch.js';

const first = (query) => searchPlaces(query).towns[0]?.label ?? null;

test('spelling: accents, case, dots and dashes do not matter', () => {
  assert.equal(fold("  St. John's "), 'st johns');
  assert.equal(fold('Pedrógão-Grande'), 'pedrogao grande');
  assert.equal(fold('Łódź & Køge'), 'lodz and koge');
  assert.equal(fold(null), '');
});

test('a town is found by its name, and the biggest comes first', () => {
  const { towns, areas } = searchPlaces('Paris');
  assert.equal(towns[0].label, 'Paris, Île-de-France, France');
  assert.ok(Math.abs(towns[0].lat - 48.85) < 0.02);
  assert.ok(Math.abs(towns[0].lon - 2.35) < 0.02);
  assert.equal(towns.length, 5);
  assert.ok(
    towns.every((town) => town.label.startsWith('Paris, ')),
    'a town that was once called that stays out of it',
  );
  assert.deepEqual(
    areas.map((area) => area.label),
    ['Paris, France'],
  );
});

test('what follows the name says which one, with or without a comma', () => {
  for (const [query, label] of [
    ['Redding, CA', 'Redding, California, United States'],
    ['redding california', 'Redding, California, United States'],
    [
      'Redding, Shasta County, California',
      'Redding, California, United States',
    ],
    ['Paris, TX', 'Paris, Texas, United States'],
    ['Perth, WA', 'Perth, Western Australia, Australia'],
    ['Vancouver BC', 'Vancouver, British Columbia, Canada'],
    ['Jasper, Alberta, Canada', 'Jasper, Alberta, Canada'],
    ['San Jose Costa Rica', 'San José, Costa Rica'],
    ['Tripoli, Lebanon', 'Tripoli, North Lebanon, Lebanon'],
    ['Birmingham, UK', 'Birmingham, England, United Kingdom'],
    ['Sevilla, España', 'Sevilla, Andalusia, Spain'],
  ])
    assert.equal(first(query), label, query);
});

test('a town where nobody said it is is not made up', () => {
  assert.equal(first('Redding, Portugal'), null);
  assert.equal(first('Clifden, NSW'), null);
  assert.equal(first('zzzzz'), null);
  assert.equal(first('|'), null);
  assert.equal(first(''), null);
  assert.equal(first('constructor'), null);
});

test('large towns are found under the names other languages give them', () => {
  assert.equal(first('Lisboa'), 'Lisbon, Portugal');
  assert.equal(first('München'), 'Munich, Bavaria, Germany');
  assert.equal(first('Athína'), 'Athens, Attica, Greece');
  assert.equal(first('Rio'), 'Rio de Janeiro, Brazil');
  const roma = searchPlaces('Roma').towns.map((town) => town.label);
  assert.equal(roma[0], 'Rome, Lazio, Italy');
  assert.ok(roma.includes('Roma, Queensland, Australia'));
});

test('small places that fires made known are there', () => {
  assert.equal(first('Paradise, CA'), 'Paradise, California, United States');
  assert.equal(first('Pedrogao Grande'), 'Pedrógão Grande, Leiria, Portugal');
  assert.equal(first('Mallacoota'), 'Mallacoota, Victoria, Australia');
  assert.equal(first('Lahaina'), 'Lahaina, Hawaii, United States');
});

test('the start of a longer name is enough when nothing is called just that', () => {
  assert.match(first('Mallac'), /^Mallac/);
});

test('a state or a country is offered as a whole, unless the town is meant', () => {
  const california = searchPlaces('California');
  assert.equal(california.wholeArea, true);
  assert.deepEqual(california.areas, [
    {
      label: 'California, United States of America',
      country: 'United States of America',
      state: 'California',
    },
  ]);
  const wales = searchPlaces('new south wales');
  assert.equal(wales.wholeArea, true);
  assert.equal(wales.areas[0].state, 'New South Wales');
  assert.deepEqual(searchPlaces('USA').areas, [
    {
      label: 'United States of America',
      country: 'United States of America',
      state: null,
    },
  ]);
  const only = (query) => searchPlaces(query).areas.map((area) => area.label);
  assert.deepEqual(only('Brasil'), ['Brazil']);
  assert.deepEqual(only('España'), ['Spain']);
  assert.deepEqual(only('Frankreich'), ['France']);
  assert.deepEqual(only('Turkey'), only('Türkiye'));
  assert.deepEqual(only('UK'), ['United Kingdom']);
  assert.deepEqual(only('CA'), [], 'a state to some, a country to others');
  const lisbon = searchPlaces('Lisbon');
  assert.equal(lisbon.wholeArea, false, 'the city');
  assert.equal(searchPlaces('Brasil').wholeArea, true, 'not Brasil Novo');
  assert.equal(searchPlaces('Mexico').wholeArea, true, 'not Mexico City');
  const georgia = searchPlaces('Georgia');
  assert.deepEqual(
    georgia.areas.map((area) => area.label),
    ['Georgia', 'Georgia, United States of America'],
  );
});

test('the route: one question, a plain answer, and nothing else', async () => {
  let handler;
  const returned = townSearchProxy().configurePreviewServer({
    middlewares: {
      use(path, fn) {
        assert.equal(path, '/api/towns');
        handler = fn;
        // As the real one does, to be chained.
        return () => assert.fail('called as if it were a start-up hook');
      },
    },
  });
  returned?.();
  const ask = (url, { method = 'GET', headers = {} } = {}) =>
    new Promise((resolve) => {
      const req = {
        url,
        method,
        headers,
        socket: { remoteAddress: '127.0.0.1' },
      };
      const res = {
        setHeader() {},
        writeHead(status) {
          this.statusCode = status;
        },
        end(body) {
          resolve({ status: this.statusCode, body });
        },
      };
      handler(req, res);
    });
  const answer = await ask('/?q=Redding%2C%20CA');
  assert.equal(answer.status, 200);
  assert.deepEqual(JSON.parse(answer.body), {
    towns: [
      {
        label: 'Redding, California, United States',
        lat: 40.587,
        lon: -122.392,
      },
    ],
    areas: [],
    wholeArea: false,
    credit: 'GeoNames, CC BY 4.0',
  });
  assert.equal((await ask('/?q=')).status, 400);
  assert.equal((await ask('/')).status, 400);
  assert.equal((await ask(`/?q=${'x'.repeat(121)}`)).status, 400);
  assert.equal((await ask('/?q=a', { method: 'POST' })).status, 405);
  assert.equal(
    (await ask('/?q=a', { headers: { 'sec-fetch-site': 'cross-site' } }))
      .status,
    403,
  );
  let last;
  for (let i = 0; i < 60; i += 1) last = await ask('/?q=zzzzz');
  assert.equal(last.status, 429);
});
