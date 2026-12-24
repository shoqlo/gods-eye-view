#!/usr/bin/env node
/**
 * Build the towns pack that names fire areas ("38 km NW of Tambura"), read by
 * `server/providers/firePlaces.js`:
 *
 *   src/data/local_data/natural_earth/towns.json
 *
 * Source: Natural Earth 10m populated places (public domain), pinned to the
 * same commit and SHA-256 as the other Natural Earth packs, so a rerun gives
 * the same file. Only the name, position and country are kept.
 *
 * Usage: node scripts/wildfire/build-towns.mjs
 */

import { writeFile } from 'node:fs/promises';
import { fetchPinned } from '../build-admin-packs.mjs';

const COMMIT = 'ca96624a56bd078437bca8184e78163e5039ad19';
const SOURCE = Object.freeze({
  url: `https://raw.githubusercontent.com/nvkelso/natural-earth-vector/${COMMIT}/geojson/ne_10m_populated_places_simple.geojson`,
  sha256: 'fd3fa867a320cbd5c5b6bb5bc550afeec2939fb2cef688e508007282a55ac42f',
});
const OUT = new URL(
  '../../src/data/local_data/natural_earth/towns.json',
  import.meta.url,
);

/** Research stations and historic sites are not places people live. */
const SKIP = /scientific station|historic place/i;

const { bytes } = await fetchPinned('towns', SOURCE);
const towns = JSON.parse(bytes)
  .features.filter((feature) => !SKIP.test(feature.properties.featurecla))
  .map(({ properties, geometry }) => [
    properties.name,
    Number(geometry.coordinates[1].toFixed(3)),
    Number(geometry.coordinates[0].toFixed(3)),
    /^[A-Z]{2}$/.test(properties.iso_a2) ? properties.iso_a2 : '',
  ])
  .filter(([name]) => name)
  .sort((a, b) => a[1] - b[1] || a[2] - b[2]);

const pack = {
  meta: {
    title: 'Natural Earth populated places, names and positions only',
    source: 'ne_10m_populated_places_simple',
    ...SOURCE,
    commit: COMMIT,
    license:
      'Public domain (https://www.naturalearthdata.com/about/terms-of-use/)',
    schema:
      'towns[]: [name, lat, lon, ISO 3166-1 alpha-2 or ""], south to north',
    script: 'scripts/wildfire/build-towns.mjs',
  },
};
await writeFile(
  OUT,
  `{"meta":${JSON.stringify(pack.meta)},\n"towns":[\n${towns.map((town) => JSON.stringify(town)).join(',\n')}\n]}\n`,
);
console.log(`${towns.length} towns`);
