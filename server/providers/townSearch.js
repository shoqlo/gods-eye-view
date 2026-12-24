/**
 * `GET /api/towns?q=Redding, CA`: where is this town?
 *
 * Answered from a bundled list of the world's towns (GeoNames: everywhere with
 * more than 500 people), so "near a place" needs no outside service, no key and
 * no daily allowance, and what people look for stays on this server.
 *
 * The pack is one line of JSON (`meta`, `regions`) and then one line per town,
 * the most people first:
 *
 *   |lisbon|lisboa|lissabon|<TAB>Lisbon<TAB>38.725<TAB>-9.150<TAB>region<TAB>517802
 *
 * so the first lines that contain "|lisboa|" are the best answers.
 */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { clientKey, makeRateLimiter } from './common/rate-limit.js';
import { admitSameSiteKeyless } from './common/same-site.js';
import { findAreas } from './firePlaces.js';

const PACK = new URL(
  '../../src/data/local_data/geonames/towns.tsv.gz',
  import.meta.url,
);
const MAX_QUERY = 120;
const MAX_RESULTS = 5;

/** Letters that do not come apart into a plain letter and an accent. */
const LETTERS = Object.freeze({
  ß: 'ss',
  ø: 'o',
  đ: 'd',
  ð: 'd',
  ł: 'l',
  ı: 'i',
  æ: 'ae',
  œ: 'oe',
  þ: 'th',
  '&': ' and ',
});

/** Somebody writes "Brasil" or "España": countries go by these languages too. */
const LANGUAGES = ['en', 'es', 'pt', 'fr', 'de', 'it', 'nl', 'tr', 'id'];

/** What people call a country when it is not what the standard list calls it. */
const ALSO_CALLED = Object.freeze({
  BA: ['bosnia'],
  CD: ['dr congo', 'democratic republic of the congo'],
  CG: ['congo'],
  CI: ['ivory coast'],
  CZ: ['czech republic'],
  GB: ['uk', 'great britain', 'britain'],
  MK: ['macedonia'],
  MM: ['burma', 'myanmar'],
  PS: ['palestine'],
  SZ: ['swaziland'],
  TR: ['turkey'],
  US: ['us', 'usa', 'united states of america', 'america'],
});

/** "Pedrógão Grande" and "pedrogao-grande" are the same thing to look for. */
export function fold(text) {
  return String(text ?? '')
    .toLowerCase()
    .replace(/[ßøđðłıæœþ&]/g, (letter) => LETTERS[letter])
    .normalize('NFD')
    .replace(/[\u0300-\u036f'’.]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

const namesOfCountries = LANGUAGES.map(
  (language) => new Intl.DisplayNames([language], { type: 'region' }),
);
const countryNames = new Map();

/** Everything a country is called, ready to compare with a folded query. */
function namesOf(iso2) {
  if (!countryNames.has(iso2))
    countryNames.set(
      iso2,
      new Set([
        ...namesOfCountries.map((names) => fold(names.of(iso2))),
        ...(ALSO_CALLED[iso2] ?? []),
      ]),
    );
  return countryNames.get(iso2);
}

function loadTowns() {
  const lines = gunzipSync(readFileSync(PACK));
  const { regions } = JSON.parse(
    lines.subarray(0, lines.indexOf('\n')).toString(),
  );
  return {
    lines,
    regions: regions.map(([iso2, name, short]) => {
      const areas = [fold(name), fold(short)].filter(Boolean);
      const countries = [iso2.toLowerCase(), ...namesOf(iso2)];
      return {
        name,
        country: namesOfCountries[0].of(iso2),
        // Everything somebody may write after the town to say which one.
        where: new Set([
          ...areas,
          ...countries,
          ...areas.flatMap((area) => countries.map((c) => `${area} ${c}`)),
        ]),
      };
    }),
  };
}

function sendJson(res, status, body) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': status === 200 ? 'private, max-age=3600' : 'no-store',
  });
  res.end(JSON.stringify(body));
}

let pack = null;

function matching(start, where) {
  const { lines, regions } = (pack ??= loadTowns());
  const named = [];
  const alsoCalled = [];
  let at = lines.indexOf(start);
  while (at !== -1) {
    const from = lines.lastIndexOf('\n', at) + 1;
    const end = lines.indexOf('\n', at);
    const [, name, lat, lon, index, people] = lines
      .subarray(from, end)
      .toString()
      .split('\t');
    const region = regions[index];
    if (!where || region.where.has(where))
      (at === from ? named : alsoCalled).push({
        region,
        people: Number(people),
        label: [name, region.name, region.country]
          .filter((part, i, parts) => part && part !== parts[i - 1])
          .join(', '),
        lat: Number(lat),
        lon: Number(lon),
      });
    at = lines.indexOf(start, end);
  }
  // An old or foreign name counts when no town is called that today, or for a
  // far larger one: "Roma" is Rome before it is a town in Queensland.
  const largest = named[0]?.people ?? 0;
  return [
    ...alsoCalled.filter((town) => town.people > 10 * largest),
    ...named,
  ].slice(0, MAX_RESULTS);
}

/** Towns called exactly that, where the query says they are. */
function townsCalled([name, ...rest]) {
  const words = [name, ...rest].join(' ').split(' ');
  const readings = [
    [name, rest.join(' ')],
    // "Redding, Shasta County, California": the last part says enough.
    ...(rest.length > 1 ? [[name, rest.at(-1)]] : []),
    // Without a comma any word may be the first to say where it is.
    ...words.map((_, i) => [
      words.slice(0, words.length - i).join(' '),
      words.slice(words.length - i).join(' '),
    ]),
  ];
  for (const [town, where] of readings) {
    const found = matching(`|${town}|`, where);
    if (found.length) return found;
  }
  return [];
}

/**
 * The best-known towns of that name, at most five, and the states and countries
 * that are called that too.
 *
 * `wholeArea` says that the person most likely means one of those: "California"
 * is hardly the town in Maryland, while "Lisbon" is the city, not its district.
 * @param {string} query "Lisboa", "Redding, CA", "Paradise California USA"
 * @returns {{towns: Array<{label: string, lat: number, lon: number}>, areas: Array<{label: string, country: string, state: ?string}>, wholeArea: boolean}}
 */
export function searchPlaces(query) {
  const parts = String(query ?? '')
    .split(',')
    .map(fold)
    .filter(Boolean);
  if (!parts.length) return { towns: [], areas: [], wholeArea: false };
  const text = parts.join(' ');
  const areas = findAreas(
    (name, iso2) =>
      fold(name) === text ||
      (/^[A-Z]{2}$/.test(iso2 ?? '') && namesOf(iso2).has(text)),
  );
  let found = townsCalled(parts);
  // Nothing is called exactly that: perhaps it is how a longer name starts.
  if (!found.length && !areas.length && parts[0].length > 2)
    found = matching(`|${parts[0]}`, parts.slice(1).join(' '));
  return {
    towns: found.map(({ label, lat, lon }) => ({ label, lat, lon })),
    areas,
    wholeArea:
      areas.length > 0 &&
      (!areas[0].state || !found[0]?.region.where.has(text)),
  };
}

export function townSearchProxy() {
  const allow = makeRateLimiter({ windowMs: 60_000, max: 60, globalMax: 600 });
  const handler = (req, res) => {
    if (admitSameSiteKeyless(req, res)) return;
    if (req.method !== 'GET')
      return sendJson(res, 405, { error: 'Method Not Allowed' });
    if (!allow(clientKey(req)))
      return sendJson(res, 429, { error: 'Rate limit exceeded' });
    const query = new URL(req.url || '/', 'http://localhost').searchParams.get(
      'q',
    );
    if (!query?.trim() || query.length > MAX_QUERY)
      return sendJson(res, 400, {
        error: `q must be the name of a town, at most ${MAX_QUERY} characters`,
      });
    sendJson(res, 200, {
      ...searchPlaces(query),
      credit: 'GeoNames, CC BY 4.0',
    });
  };
  // Returns nothing: Vite would run a returned function when it has started.
  const install = (server) => {
    server.middlewares.use('/api/towns', handler);
  };
  return {
    name: 'town-search',
    configureServer: install,
    configurePreviewServer: install,
  };
}
