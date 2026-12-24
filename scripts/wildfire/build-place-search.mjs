#!/usr/bin/env node
/**
 * Build the list of towns the finder searches, read by
 * `server/providers/townSearch.js`:
 *
 *   src/data/local_data/geonames/towns.tsv.gz
 *
 * Source: GeoNames (CC BY 4.0), every place with more than 500 people, taken
 * from two packages that redistribute it, both pinned by SHA-256, so a rerun
 * gives the same file. To refresh the data, pin newer versions.
 *
 * Usage: node scripts/wildfire/build-place-search.mjs
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { gunzipSync, gzipSync } from 'node:zlib';
import { fold } from '../../server/providers/townSearch.js';
import { fetchPinned } from '../build-admin-packs.mjs';

const SOURCES = Object.freeze({
  towns: {
    package: 'geonamescache 3.0.2 (PyPI)',
    url: 'https://files.pythonhosted.org/packages/56/f7/1ca0ac4ca0b7a0f21f6628094a0e4fbfb836508370e8e835294ca125536f/geonamescache-3.0.2.tar.gz',
    sha256: '1cc7007a7a14637f665c7bd7934dc5a04a973daf4d962d789651047aa1a00cb1',
    file: 'cities500.json',
  },
  regions: {
    package: 'cities.json 1.1.67 (npm)',
    url: 'https://registry.npmjs.org/cities.json/-/cities.json-1.1.67.tgz',
    sha256: '212a63794a465757634675b023363f772d2b2321eb397ba9b93ad8fa2bbdcb5d',
    file: 'admin1.json',
  },
});
const OUT = new URL(
  '../../src/data/local_data/geonames/towns.tsv.gz',
  import.meta.url,
);

/** Towns this size are also found under the names other languages give them. */
const OTHER_NAMES_FROM = 15_000;
const LATIN = /^[a-zà-ɏḁ-ỿ' .-]{3,25}$/i;
/** "LIS" is the airport, not the town. */
const CODE = /^[A-Z]{3}$/;

/** GeoNames numbers these; people write letters. */
const SHORT = Object.freeze({
  AU: 'ACT NSW NT QLD SA TAS VIC WA'.split(' '),
  CA: 'AB BC MB NB NL - NS ON PE QC SK YT NT NU'.split(' '),
});

/** One file out of a .tar.gz, by its name. */
function fileIn(archive, name) {
  const tar = gunzipSync(archive);
  for (let at = 0; tar[at];) {
    const field = (from, length) =>
      tar
        .toString('utf8', at + from, at + from + length)
        .split('\0')[0]
        .trim();
    const size = parseInt(field(124, 12), 8);
    const start = at + 512;
    if (field(0, 100).split('/').at(-1) === name)
      return tar.subarray(start, start + size);
    at = start + Math.ceil(size / 512) * 512;
  }
  throw new Error(`${name} is not in the archive`);
}

const read = async (name) =>
  JSON.parse(
    fileIn((await fetchPinned(name, SOURCES[name])).bytes, SOURCES[name].file),
  );

const regionNames = new Map(
  (await read('regions')).map(({ code, name }) => [code, name]),
);
const regions = [];
const regionIndex = new Map();
function regionOf(iso2, code) {
  const key = `${iso2}.${code}`;
  if (!regionIndex.has(key)) {
    regionIndex.set(key, regions.length);
    const short = iso2 === 'US' ? code : SHORT[iso2]?.[Number(code) - 1];
    regions.push([iso2, regionNames.get(key) ?? '', short ?? '']);
  }
  return regionIndex.get(key);
}

const towns = Object.values(await read('towns'))
  .filter((town) => fold(town.name) && town.countrycode)
  .sort((a, b) => b.population - a.population || a.geonameid - b.geonameid);
const lines = towns.map((town) => {
  const others =
    town.population >= OTHER_NAMES_FROM
      ? town.alternatenames
          .filter((name) => LATIN.test(name) && !CODE.test(name))
          .map(fold)
      : [];
  const names = new Set([fold(town.name), ...others.filter(Boolean)]);
  return [
    `|${[...names].join('|')}|`,
    town.name.replace(/\s+/g, ' ').trim(),
    town.latitude.toFixed(3),
    town.longitude.toFixed(3),
    regionOf(town.countrycode, town.admin1code),
    town.population,
  ].join('\t');
});

const meta = {
  title: 'Towns with more than 500 people: names, position, region, people',
  source: 'GeoNames (https://www.geonames.org)',
  license: 'CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/)',
  changes:
    'Fields dropped, coordinates rounded to 3 decimals, names simplified for searching',
  packages: Object.values(SOURCES),
  script: 'scripts/wildfire/build-place-search.mjs',
};
const text = `${JSON.stringify({ meta, regions })}\n${lines.join('\n')}\n`;
const packed = gzipSync(text, { level: 9 });
await mkdir(new URL('.', OUT), { recursive: true });
await writeFile(OUT, packed);
console.log(
  `${lines.length} towns in ${regions.length} regions, ${(packed.length / 1e6).toFixed(1)} MB (${(text.length / 1e6).toFixed(1)} MB unpacked)`,
);
