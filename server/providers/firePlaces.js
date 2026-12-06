/**
 * "Where is this?" for a fire area: the state or province and the country at
 * a point, from the bundled Natural Earth packs (public domain). No network,
 * so the worldwide fire list can label hundreds of areas on every refresh.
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
};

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
  index ??= { countries: load(PACKS.countries), states: load(PACKS.states) };
  return index;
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
 * @returns {{label: string, state: ?string, country: ?string, iso2: ?string}}
 */
export function placeAt(lat, lon) {
  if (!Number.isFinite(lat) || !Number.isFinite(lon))
    return { label: 'Unknown place', state: null, country: null, iso2: null };
  const { countries, states } = ensureIndex();
  const state = containing(states, lat, lon);
  const country = state
    ? { name: state.country, iso2: state.iso2 }
    : (() => {
        const hit =
          containing(countries, lat, lon) ??
          nearestByVertex(countries, lat, lon, 0.3);
        return hit ? { name: hit.country, iso2: hit.iso2 } : null;
      })();
  const parts = [];
  if (state && state.name !== country?.name) parts.push(state.name);
  if (country?.name) parts.push(country.name);
  return {
    label: parts.length ? parts.join(', ') : 'Offshore',
    state: state?.name ?? null,
    country: country?.name ?? null,
    iso2: country?.iso2 ?? null,
  };
}
