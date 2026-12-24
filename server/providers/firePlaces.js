/**
 * "Where is this?" for a fire area: the nearest town ("38 km NW of Tambura"),
 * the state or province and the country at a point, from the bundled Natural
 * Earth packs (public domain). No network, so the worldwide fire list can
 * label thousands of areas on every refresh.
 *
 * The packs are simplified (about 0.005–0.02° tolerance), so a point within a
 * couple of kilometres of a border can land on either side, and a coastal
 * point can fall just outside every polygon; it then takes the country whose
 * boundary is within ~30 km, or reads "Offshore".
 */

import { readFileSync } from 'node:fs';
import { decodeRing, polygonsContain } from '../../src/data/adminBoundaries.js';

const PACKS = {
  countries: new URL(
    '../../src/data/local_data/natural_earth/countries.json',
    import.meta.url,
  ),
  states: new URL(
    '../../src/data/local_data/natural_earth/states_provinces.json',
    import.meta.url,
  ),
  towns: new URL(
    '../../src/data/local_data/natural_earth/towns.json',
    import.meta.url,
  ),
};

/** Beyond this a town says little about where a fire is. */
const TOWN_MAX_KM = 200;
/** Closer than this the fire is simply "near" the town. */
const TOWN_AT_KM = 5;
const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
/** The few names Natural Earth shortens to fit a map. */
const FULL_NAMES = Object.freeze({
  'S. Sudan': 'South Sudan',
  'Hong Kong S.A.R.': 'Hong Kong',
  'Macao S.A.R': 'Macao',
  'Macau S.A.R': 'Macao',
});

let index = null;

function load(url) {
  const pack = JSON.parse(readFileSync(url, 'utf8'));
  const decimals = pack.meta?.decimals ?? 3;
  return pack.features.map((feature) => {
    const polygons = feature.polygons.map((poly) =>
      poly.map((ring) => decodeRing(ring, feature.d ?? decimals)),
    );
    let west = Infinity;
    let south = Infinity;
    let east = -Infinity;
    let north = -Infinity;
    for (const [outer] of polygons)
      for (const [lon, lat] of outer) {
        if (lon < west) west = lon;
        if (lon > east) east = lon;
        if (lat < south) south = lat;
        if (lat > north) north = lat;
      }
    return {
      name: feature.name,
      country: feature.country ?? feature.name,
      iso2: feature.iso2 ?? null,
      polygons,
      bbox: [west, south, east, north],
    };
  });
}

function ensureIndex() {
  index ??= {
    countries: load(PACKS.countries),
    states: load(PACKS.states),
    towns: loadTowns(PACKS.towns),
  };
  return index;
}

/** Towns by whole degree of latitude, so a search looks at a narrow band. */
function loadTowns(url) {
  const bands = new Map();
  for (const town of JSON.parse(readFileSync(url, 'utf8')).towns) {
    const band = Math.floor(town[1]);
    const list = bands.get(band);
    if (list) list.push(town);
    else bands.set(band, [town]);
  }
  return bands;
}

/**
 * The nearest town in the same country, as "38 km NW of Tambura", or null.
 * A town across a border is skipped: it would suggest the wrong country.
 */
function nearestTown(bands, lat, lon, iso2) {
  const kmPerLon = 111.2 * Math.cos((lat * Math.PI) / 180);
  let best = null;
  let bestKm = TOWN_MAX_KM;
  const reach = Math.ceil(TOWN_MAX_KM / 111);
  for (
    let band = Math.floor(lat) - reach;
    band <= Math.floor(lat) + reach;
    band += 1
  )
    for (const town of bands.get(band) ?? []) {
      if (iso2 && town[3] && town[3] !== iso2) continue;
      const north = (lat - town[1]) * 111.2;
      if (Math.abs(north) >= bestKm) continue;
      const east = (((lon - town[2] + 540) % 360) - 180) * kmPerLon;
      const km = Math.hypot(north, east);
      if (km < bestKm) {
        bestKm = km;
        best = { name: town[0], north, east };
      }
    }
  if (!best) return null;
  if (bestKm < TOWN_AT_KM) return `Near ${best.name}`;
  const bearing = (Math.atan2(best.east, best.north) * 180) / Math.PI;
  const point = COMPASS[Math.round((bearing + 360) / 45) % 8];
  return `${Math.round(bestKm)} km ${point} of ${best.name}`;
}

function containing(entries, lat, lon) {
  for (const entry of entries) {
    const [west, south, east, north] = entry.bbox;
    if (lat < south || lat > north || lon < west || lon > east) continue;
    if (polygonsContain(entry.polygons, lat, lon)) return entry;
  }
  return null;
}

/**
 * The country whose boundary passes within `maxDeg` of the point, for coastal
 * fires that fall just outside the simplified coastline. Measured to the
 * nearest boundary vertex, not the bounding box, which for countries with
 * overseas territories covers whole oceans.
 */
function nearestByVertex(entries, lat, lon, maxDeg) {
  let best = null;
  let bestGap = maxDeg * maxDeg;
  const scale = Math.cos((lat * Math.PI) / 180) ** 2;
  for (const entry of entries) {
    const [west, south, east, north] = entry.bbox;
    if (
      lat < south - maxDeg ||
      lat > north + maxDeg ||
      lon < west - maxDeg ||
      lon > east + maxDeg
    )
      continue;
    for (const [outer] of entry.polygons)
      for (const [x, y] of outer) {
        const gap = (y - lat) ** 2 + (x - lon) ** 2 * scale;
        if (gap < bestGap) {
          bestGap = gap;
          best = entry;
        }
      }
  }
  return best;
}

/**
 * The countries, states and provinces whose name `wanted` accepts, named the
 * way fire areas are labelled; at most three.
 * @param {(name: string, iso2: ?string) => boolean} wanted The code is given
 *   for countries only.
 * @returns {Array<{label: string, country: string, state: ?string}>}
 */
export function findAreas(wanted) {
  const { countries, states } = ensureIndex();
  const full = (name) => FULL_NAMES[name] ?? name;
  const width = ({ bbox: [west, , east] }) => east - west;
  // A few islets are listed next to their country, under the same code.
  const [country] = countries
    .filter((entry) => wanted(full(entry.name), entry.iso2))
    .sort((a, b) => width(b) - width(a));
  return [
    ...(country ? [{ country: full(country.country), state: null }] : []),
    ...states
      .filter((entry) => wanted(entry.name, null))
      .map((entry) => ({ country: full(entry.country), state: entry.name })),
  ]
    .filter(({ country, state }) => state !== country)
    .slice(0, 3)
    .map((area) => ({
      label: [area.state, area.country].filter(Boolean).join(', '),
      ...area,
    }));
}

/**
 * @returns {{label: string, near: ?string, state: ?string, country: ?string, iso2: ?string}}
 *   `label` is the state and country; `near` the nearest town, when one helps.
 */
export function placeAt(lat, lon) {
  if (!Number.isFinite(lat) || !Number.isFinite(lon))
    return {
      label: 'Unknown place',
      near: null,
      state: null,
      country: null,
      iso2: null,
    };
  const { countries, states, towns } = ensureIndex();
  const state = containing(states, lat, lon);
  const hit =
    state ??
    containing(countries, lat, lon) ??
    nearestByVertex(countries, lat, lon, 0.3);
  const country = hit ? (FULL_NAMES[hit.country] ?? hit.country) : null;
  const iso2 = /^[A-Z]{2}$/.test(hit?.iso2 ?? '') ? hit.iso2 : null;
  const parts = [];
  if (state && state.name !== country) parts.push(state.name);
  if (country) parts.push(country);
  return {
    label: parts.length ? parts.join(', ') : 'Offshore',
    near: country ? nearestTown(towns, lat, lon, iso2) : null,
    state: state?.name ?? null,
    country,
    iso2,
  };
}
