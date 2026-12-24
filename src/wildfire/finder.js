/**
 * Wildfire Watch finder: the logic behind the `/wildfire` page.
 *
 * The page asks one question — "what are you looking for?" — and this module
 * turns the answer, plus any refinements, into a list of fires, a plain
 * sentence describing that list, a shareable link and a CSV file.
 *
 * Pure on purpose: no DOM, no network, no clock (callers pass `now`) and no
 * imports. The same file runs under `node --test` and is served to the browser
 * unchanged as an ES module (`/wildfire/finder.js`), so the page and its tests
 * cannot drift apart.
 *
 * Zones are the ranked rows of `/api/fire-risk`: they arrive ordered by score,
 * highest first, which is the "risk" order.
 */

/** What a person can be looking for, in the order the page offers them. */
export const GOALS = Object.freeze([
  Object.freeze({ id: 'world', sort: 'activity' }),
  Object.freeze({ id: 'growing', sort: 'change' }),
  Object.freeze({ id: 'cameras', sort: 'activity' }),
  Object.freeze({ id: 'attention', sort: 'risk' }),
  Object.freeze({ id: 'near', sort: 'distance' }),
  Object.freeze({ id: 'assets', sort: 'exposure' }),
  Object.freeze({ id: 'new', sort: 'newest' }),
  Object.freeze({ id: 'watched', sort: 'risk' }),
]);

export const GOAL_IDS = Object.freeze(GOALS.map((goal) => goal.id));

/** Orders the page offers. `distance` needs a place. */
export const SORT_IDS = Object.freeze([
  'risk',
  'distance',
  'exposure',
  'newest',
  'size',
  'activity',
  'change',
  'weather',
]);

/** Orders that apply to satellite fire areas. */
export const AREA_SORT_IDS = Object.freeze([
  'activity',
  'change',
  'weather',
  'distance',
  'newest',
]);

/** Orders that apply to US incidents. */
export const INCIDENT_SORT_IDS = Object.freeze([
  'risk',
  'distance',
  'exposure',
  'newest',
  'size',
]);

/** Fire-area statuses, in the order the page offers them. */
export const AREA_STATUSES = Object.freeze([
  'new',
  'back',
  'growing',
  'steady',
  'easing',
  'quiet',
]);

/** What each status is called on the page. */
export const AREA_STATUS_LABELS = Object.freeze({
  new: 'New',
  back: 'Burning again',
  growing: 'Growing',
  steady: 'No clear change',
  easing: 'Easing',
  quiet: 'Quiet',
});

/** The statuses behind "Growing now": lit, relit, or clearly stronger. */
export const RISING_STATUSES = Object.freeze(['new', 'back', 'growing']);

/** Power floors for fire areas, in megawatts per satellite pass. */
export const POWER_CHOICES = Object.freeze([0, 5, 25, 100, 500]);

/** A watched fire area is found again within this distance of where it was. */
export const WATCH_MATCH_KM = 15;

/** Distances offered for "near a place", in kilometres. */
export const RADIUS_CHOICES_KM = Object.freeze([25, 50, 100, 250, 500]);
export const DEFAULT_RADIUS_KM = 100;

/** "New" means discovered within this many days. */
export const NEW_WITHIN_DAYS = 3;

/** Size floors offered, in acres. */
export const ACRE_CHOICES = Object.freeze([0, 100, 1000, 10000, 100000]);

/** "Hide fires at least this contained" choices, in percent. 0 = show all. */
export const CONTAINED_CHOICES = Object.freeze([0, 50, 90]);

/** The bands, most severe first, used when a payload does not carry them. */
export const DEFAULT_BANDS = Object.freeze([
  Object.freeze({ id: 'critical', label: 'CRITICAL', min: 75 }),
  Object.freeze({ id: 'high', label: 'HIGH', min: 60 }),
  Object.freeze({ id: 'elevated', label: 'ELEVATED', min: 45 }),
  Object.freeze({ id: 'watch', label: 'WATCH', min: 30 }),
  Object.freeze({ id: 'low', label: 'LOW', min: 0 }),
]);

/** US state and territory names, for a readable state filter. */
export const US_STATES = Object.freeze({
  AL: 'Alabama',
  AK: 'Alaska',
  AZ: 'Arizona',
  AR: 'Arkansas',
  CA: 'California',
  CO: 'Colorado',
  CT: 'Connecticut',
  DE: 'Delaware',
  DC: 'District of Columbia',
  FL: 'Florida',
  GA: 'Georgia',
  HI: 'Hawaii',
  ID: 'Idaho',
  IL: 'Illinois',
  IN: 'Indiana',
  IA: 'Iowa',
  KS: 'Kansas',
  KY: 'Kentucky',
  LA: 'Louisiana',
  ME: 'Maine',
  MD: 'Maryland',
  MA: 'Massachusetts',
  MI: 'Michigan',
  MN: 'Minnesota',
  MS: 'Mississippi',
  MO: 'Missouri',
  MT: 'Montana',
  NE: 'Nebraska',
  NV: 'Nevada',
  NH: 'New Hampshire',
  NJ: 'New Jersey',
  NM: 'New Mexico',
  NY: 'New York',
  NC: 'North Carolina',
  ND: 'North Dakota',
  OH: 'Ohio',
  OK: 'Oklahoma',
  OR: 'Oregon',
  PA: 'Pennsylvania',
  RI: 'Rhode Island',
  SC: 'South Carolina',
  SD: 'South Dakota',
  TN: 'Tennessee',
  TX: 'Texas',
  UT: 'Utah',
  VT: 'Vermont',
  VA: 'Virginia',
  WA: 'Washington',
  WV: 'West Virginia',
  WI: 'Wisconsin',
  WY: 'Wyoming',
  PR: 'Puerto Rico',
  GU: 'Guam',
  VI: 'U.S. Virgin Islands',
  AS: 'American Samoa',
  MP: 'Northern Mariana Islands',
});

/** Fire-weather classes from `/api/fire-weather`, least to most severe. */
export const FIRE_WEATHER_LEVELS = Object.freeze([
  'low',
  'moderate',
  'high',
  'very_high',
  'extreme',
]);

const FIRE_WEATHER_LABELS = Object.freeze({
  low: 'Low',
  moderate: 'Moderate',
  high: 'High',
  very_high: 'Very high',
  extreme: 'Extreme',
});

/** The globe link's layer codes: active fires (w), perimeters (2), wind (k). */
const FIRE_MODE_LAYERS = 'w.2.k';
/** Live public cameras, added where there is one in reach. */
const CAMERA_LAYER = 'c';
const LAYER_STATE_VERSION = 2;

const EARTH_RADIUS_KM = 6371;
const MAX_QUERY_CHARS = 80;
const MAX_PLACE_CHARS = 120;
const MAX_WATCHED = 500;
/** Followed fire areas travel in one request, so the list has a sane length. */
const MAX_WATCHED_AREAS = 100;
const DAY_MS = 86_400_000;

const finite = (value) => typeof value === 'number' && Number.isFinite(value);

/* ------------------------------------------------------------- criteria */

/** The page's starting point: live fire areas worldwide, most active first. */
export function defaultCriteria() {
  return {
    goal: 'world',
    country: '',
    minPower: 0,
    status: '',
    permanent: false,
    query: '',
    state: '',
    minBand: '',
    minAcres: 0,
    hideContainedPct: 0,
    old: false,
    place: null,
    radiusKm: DEFAULT_RADIUS_KM,
    sort: 'activity',
  };
}

/**
 * Switch goal. The goal's own order replaces the current one; refinements the
 * person set (search, state, band, size, containment, place) are kept, because
 * changing what you look for should not silently forget where you look.
 */
export function withGoal(criteria, goalId) {
  const goal = GOALS.find((entry) => entry.id === goalId);
  if (!goal) return criteria;
  return { ...criteria, goal: goal.id, sort: goal.sort };
}

/** Back to every fire, keeping only the goal and the place. */
export function clearRefinements(criteria) {
  const goal = GOALS.find((entry) => entry.id === criteria.goal) ?? GOALS[0];
  return {
    ...defaultCriteria(),
    goal: goal.id,
    sort: goal.sort,
    place: criteria.place,
    radiusKm: criteria.radiusKm,
  };
}

/** How many refinements are narrowing the list (the goal is not one). */
export function refinementCount(criteria) {
  let count = 0;
  if (criteria.query) count += 1;
  if (criteria.state) count += 1;
  if (criteria.minBand) count += 1;
  if (criteria.minAcres > 0) count += 1;
  if (criteria.hideContainedPct > 0) count += 1;
  if (criteria.country) count += 1;
  if (criteria.minPower > 0) count += 1;
  if (criteria.status) count += 1;
  if (criteria.permanent) count += 1;
  if (criteria.old) count += 1;
  return count;
}

/**
 * Which lists a goal shows: satellite fire areas (worldwide), US incidents
 * (official perimeters, ranked by risk), or both.
 */
export function goalShows(goalId) {
  if (goalId === 'world' || goalId === 'growing' || goalId === 'cameras')
    return { areas: true, incidents: false };
  if (goalId === 'near' || goalId === 'watched')
    return { areas: true, incidents: true };
  return { areas: false, incidents: true };
}

/** The order a list actually uses: the chosen one if it applies, else the list's own. */
export function effectiveSort(sort, kind, hasPlace) {
  const allowed = kind === 'areas' ? AREA_SORT_IDS : INCIDENT_SORT_IDS;
  const fallback =
    kind === 'areas'
      ? hasPlace
        ? 'distance'
        : 'activity'
      : hasPlace
        ? 'distance'
        : 'risk';
  if (!allowed.includes(sort)) return fallback;
  if (sort === 'distance' && !hasPlace)
    return kind === 'areas' ? 'activity' : 'risk';
  return sort;
}

/* ------------------------------------------------------------- geometry */

/** Great-circle distance in kilometres. */
export function distanceKm(a, b) {
  const radians = Math.PI / 180;
  const dLat = (b.lat - a.lat) * radians;
  const dLon = (b.lon - a.lon) * radians;
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a.lat * radians) *
      Math.cos(b.lat * radians) *
      Math.sin(dLon / 2) ** 2;
  return EARTH_RADIUS_KM * 2 * Math.atan2(Math.sqrt(s), Math.sqrt(1 - s));
}

function validPoint(point) {
  return (
    point != null &&
    finite(point.lat) &&
    finite(point.lon) &&
    Math.abs(point.lat) <= 90 &&
    Math.abs(point.lon) <= 180
  );
}

/**
 * Read "lat, lon" typed into the place box. Accepts a comma or spaces between
 * the two numbers and an optional degree sign; anything else is a place name.
 * @returns {{lat:number, lon:number}|null}
 */
export function parseCoordinates(text) {
  const match = String(text ?? '')
    .trim()
    .match(/^(-?\d{1,2}(?:\.\d+)?)\s*°?\s*[,\s]\s*(-?\d{1,3}(?:\.\d+)?)\s*°?$/);
  if (!match) return null;
  const point = { lat: Number(match[1]), lon: Number(match[2]) };
  return validPoint(point) ? point : null;
}

/* --------------------------------------------------------------- fields */

/** Two-letter state code from the feed's `US-CA` form, or ''. */
export function stateCode(zone) {
  const raw = String(zone?.state ?? '')
    .trim()
    .toUpperCase();
  const code = raw.startsWith('US-') ? raw.slice(3) : raw;
  return /^[A-Z]{2}$/.test(code) ? code : '';
}

/** "California", or the code when the name is unknown. */
export function stateName(code) {
  return US_STATES[code] ?? code;
}

/** States present in the list, with how many fires each has, by name. */
export function stateOptions(zones) {
  const counts = new Map();
  for (const zone of Array.isArray(zones) ? zones : []) {
    const code = stateCode(zone);
    if (code) counts.set(code, (counts.get(code) ?? 0) + 1);
  }
  return [...counts]
    .map(([code, count]) => ({ code, name: stateName(code), count }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Fold case and accents so "Québec" and "quebec" match. */
export function normalizeText(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function matchesQuery(zone, query) {
  if (!query) return true;
  const code = stateCode(zone);
  const hay = normalizeText(
    [zone.name, zone.county, code, stateName(code), zone.id]
      .filter(Boolean)
      .join(' '),
  );
  return hay.includes(normalizeText(query));
}

/** Whether a fire has infrastructure near it or downwind of it. */
export function hasAssetsNearby(zone) {
  const detail = zone?.exposureDetail;
  return Boolean(
    detail && ((detail.withinRadius ?? 0) > 0 || (detail.downwind ?? 0) > 0),
  );
}

function bandFloor(bands, minBand) {
  if (!minBand) return null;
  return (bands ?? DEFAULT_BANDS).find((band) => band.id === minBand) ?? null;
}

/* -------------------------------------------------------------- finding */

/**
 * An incident nobody has updated for a week and where satellites see no heat.
 * The feed keeps such records for months (see `incidentHeat.js`).
 */
export const isOldRecord = (zone) => zone?.active === false;

/**
 * Apply a goal and its refinements to the ranked list.
 *
 * Missing data is handled the same way every time, and the page says so:
 * a size floor hides fires with no reported size; "hide contained" keeps fires
 * whose containment is not reported, because half the feed does not report it.
 *
 * @param {Array<object>} zones Ranked zones from `/api/fire-risk`.
 * @param {object} criteria From `defaultCriteria` / `decodeCriteria`.
 * @param {{now?: number, bands?: Array<{id:string,min:number}>, watched?: Set<string>}} [context]
 * @returns {{rows: Array<{zone: object, distanceKm: number|null}>, needsPlace: boolean}}
 */
export function findFires(zones, criteria, context = {}) {
  const now = finite(context.now) ? context.now : 0;
  const watched = context.watched instanceof Set ? context.watched : new Set();
  const floor = bandFloor(context.bands, criteria.minBand);
  const place = validPoint(criteria.place) ? criteria.place : null;
  const needsPlace = criteria.goal === 'near' && !place;
  if (needsPlace || !goalShows(criteria.goal).incidents)
    return { rows: [], needsPlace };

  const rows = [];
  for (const zone of Array.isArray(zones) ? zones : []) {
    if (!zone) continue;
    const distance =
      place && validPoint(zone.centroid)
        ? distanceKm(place, zone.centroid)
        : null;

    // Records that nothing says still burn. A fire you watch stays in sight.
    if (isOldRecord(zone) && !criteria.old && criteria.goal !== 'watched')
      continue;

    // The goal.
    if (
      criteria.goal === 'near' &&
      (distance === null || distance > criteria.radiusKm)
    )
      continue;
    if (criteria.goal === 'assets' && !hasAssetsNearby(zone)) continue;
    if (criteria.goal === 'new') {
      if (
        !finite(zone.discoveredAt) ||
        zone.discoveredAt < now - NEW_WITHIN_DAYS * DAY_MS
      )
        continue;
    }
    if (criteria.goal === 'watched' && !watched.has(zone.id)) continue;

    // The refinements.
    if (!matchesQuery(zone, criteria.query)) continue;
    if (criteria.state && stateCode(zone) !== criteria.state) continue;
    if (floor && !(finite(zone.score) && zone.score >= floor.min)) continue;
    if (
      criteria.minAcres > 0 &&
      !(finite(zone.acres) && zone.acres >= criteria.minAcres)
    )
      continue;
    if (
      criteria.hideContainedPct > 0 &&
      finite(zone.containedPct) &&
      zone.containedPct >= criteria.hideContainedPct
    )
      continue;

    rows.push({ zone, distanceKm: distance });
  }
  return {
    rows: sortRows(
      rows,
      effectiveSort(criteria.sort, 'incidents', Boolean(place)),
      Boolean(place),
    ),
    needsPlace,
  };
}

function sortRows(rows, sort, hasPlace) {
  const by = (pick) => (a, b) => {
    const x = pick(a);
    const y = pick(b);
    // Unknown values sink to the bottom whatever the direction.
    if (x === null && y === null) return 0;
    if (x === null) return 1;
    if (y === null) return -1;
    return y - x;
  };
  const score = (row) => (finite(row.zone.score) ? row.zone.score : null);
  const sorted = [...rows];
  if (sort === 'distance' && hasPlace)
    sorted.sort(
      by((row) => (row.distanceKm === null ? null : -row.distanceKm)),
    );
  else if (sort === 'exposure')
    sorted.sort(
      (a, b) =>
        by((row) =>
          finite(row.zone.components?.exposure)
            ? row.zone.components.exposure
            : null,
        )(a, b) || by(score)(a, b),
    );
  else if (sort === 'newest')
    sorted.sort(
      by((row) =>
        finite(row.zone.discoveredAt) ? row.zone.discoveredAt : null,
      ),
    );
  else if (sort === 'size')
    sorted.sort(by((row) => (finite(row.zone.acres) ? row.zone.acres : null)));
  // 'risk' (and distance without a place) keeps the engine's own ranking.
  return sorted;
}

/* ------------------------------------------------------------- language */

function plural(count, one, many = `${one}s`) {
  return `${count.toLocaleString('en-US')} ${count === 1 ? one : many}`;
}

function radiusText(km) {
  return `${km.toLocaleString('en-US')} km`;
}

const SORT_TEXT = Object.freeze({
  risk: 'highest risk first',
  distance: 'nearest first',
  exposure: 'most exposed infrastructure first',
  newest: 'newest first',
  size: 'largest first',
});

/**
 * One sentence saying what is on screen, e.g.
 * "6 of 77 active US incidents · within 100 km of Redding, California · nearest first".
 */
export function describeView(criteria, { shown, total, bands } = {}) {
  const what = criteria.old
    ? plural(total, 'US incident')
    : plural(total, 'active US incident');
  const parts = [
    shown === total ? what : `${shown.toLocaleString('en-US')} of ${what}`,
  ];
  if (criteria.old) parts.push('old records included');
  if (criteria.goal === 'near' && criteria.place)
    parts.push(
      `within ${radiusText(criteria.radiusKm)} of ${criteria.place.label || 'the chosen place'}`,
    );
  if (criteria.goal === 'assets')
    parts.push('with infrastructure nearby or downwind');
  if (criteria.goal === 'new')
    parts.push(`discovered in the last ${NEW_WITHIN_DAYS} days`);
  if (criteria.goal === 'watched') parts.push('on your watchlist');
  if (criteria.state) parts.push(stateName(criteria.state));
  const floor = bandFloor(bands, criteria.minBand);
  if (floor && floor.min > 0)
    parts.push(`${titleCase(floor.label ?? floor.id)} or above`);
  if (criteria.minAcres > 0)
    parts.push(`at least ${criteria.minAcres.toLocaleString('en-US')} acres`);
  if (criteria.hideContainedPct > 0)
    parts.push(`hiding fires ${criteria.hideContainedPct}% or more contained`);
  if (criteria.query) parts.push(`matching “${criteria.query}”`);
  const order =
    criteria.sort === 'distance' && !criteria.place
      ? SORT_TEXT.risk
      : SORT_TEXT[criteria.sort];
  if (shown > 1 && order) parts.push(order);
  return parts.join(' · ');
}

/** What to say when nothing matches, specific to what was asked. */
export function emptyHint(criteria, { total } = {}) {
  if (!total) return 'No US incident is active right now.';
  if (criteria.goal === 'near' && !criteria.place)
    return 'Type a town or coordinates above, or use your location.';
  const refined = refinementCount(criteria) > 0;
  const tail = refined ? ' Or clear the filters you set.' : '';
  switch (criteria.goal) {
    case 'near': {
      const wider = RADIUS_CHOICES_KM.find((km) => km > criteria.radiusKm);
      return (
        `No reported fire within ${radiusText(criteria.radiusKm)} of ${criteria.place.label || 'this place'}.` +
        (wider ? ` Try ${radiusText(wider)}.` : '') +
        tail
      );
    }
    case 'assets':
      return (
        'No fire has a datacenter or dam within 25 km, or downwind, right now.' +
        tail
      );
    case 'new':
      return (
        `No fire was discovered in the last ${NEW_WITHIN_DAYS} days.` + tail
      );
    case 'watched':
      return refined
        ? 'None of your watched fires match these filters. Clear them to see the whole watchlist.'
        : 'Your watchlist is empty. Open any fire and press Watch to keep it here.';
    default:
      return 'No fire matches these filters. Clear them to see every fire.';
  }
}

function titleCase(text) {
  const lower = String(text).toLowerCase();
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}

/** The fire-weather card's words, from a `/api/fire-weather` assessment. */
export function describeFireWeather(assessment) {
  if (!assessment || !FIRE_WEATHER_LEVELS.includes(assessment.danger))
    return null;
  const peak = assessment.peak_24h ?? {};
  const lines = [];
  if (typeof peak.time === 'string' && peak.time.length >= 16)
    lines.push(
      `Worst hour: ${peak.time.slice(11, 16)} UTC${finite(peak.ffwi) ? ` (fire weather index ${Math.round(peak.ffwi)} of 100)` : ''}.`,
    );
  if (Array.isArray(assessment.drivers) && assessment.drivers.length)
    lines.push(`Why: ${assessment.drivers.join(', ')}.`);
  return {
    level: assessment.danger,
    rank: FIRE_WEATHER_LEVELS.indexOf(assessment.danger),
    label: FIRE_WEATHER_LABELS[assessment.danger],
    redFlagHours: finite(assessment.red_flag_hours_24h)
      ? assessment.red_flag_hours_24h
      : 0,
    lines,
  };
}

/** How the fire weather ahead compares with the last 24 hours, in words. */
export function describeWeatherTrend(trend) {
  if (!trend || !finite(trend.nextPeakFfwi) || !finite(trend.pastPeakFfwi))
    return '';
  const words = { rising: 'Rising', falling: 'Falling', steady: 'Steady' };
  const word = words[trend.direction];
  if (!word) return '';
  // Steady is a change too small to matter, which can be a large share of a
  // tiny index: no percentage then.
  const change =
    trend.direction !== 'steady' && finite(trend.changePct)
      ? ` ${signed(trend.changePct)}`
      : '';
  return `${word}${change}: worst hour ahead ${Math.round(trend.nextPeakFfwi)} of 100, against ${Math.round(trend.pastPeakFfwi)} in the last 24 hours.`;
}

/* ------------------------------------------------------------ the link */

function clampNumber(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function readNumber(params, key) {
  const raw = params.get(key);
  if (raw === null || raw.trim() === '') return null;
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}

/**
 * The view as a query string, leaving out anything at its default so a shared
 * link stays short and readable: `?goal=near&place=Redding&lat=40.59&lon=-122.39`.
 */
export function encodeCriteria(criteria) {
  const params = new URLSearchParams();
  const defaults = defaultCriteria();
  const goal = GOALS.find((entry) => entry.id === criteria.goal) ?? GOALS[0];
  if (goal.id !== defaults.goal) params.set('goal', goal.id);
  if (criteria.place && validPoint(criteria.place)) {
    if (criteria.place.label) params.set('place', criteria.place.label);
    params.set('lat', criteria.place.lat.toFixed(4));
    params.set('lon', criteria.place.lon.toFixed(4));
  }
  if (criteria.radiusKm !== defaults.radiusKm)
    params.set('r', String(criteria.radiusKm));
  if (criteria.query) params.set('q', criteria.query);
  if (criteria.state) params.set('st', criteria.state);
  if (criteria.minBand) params.set('band', criteria.minBand);
  if (criteria.minAcres > 0) params.set('acres', String(criteria.minAcres));
  if (criteria.hideContainedPct > 0)
    params.set('cont', String(criteria.hideContainedPct));
  if (criteria.country) params.set('co', criteria.country);
  if (criteria.minPower > 0) params.set('mw', String(criteria.minPower));
  if (criteria.status) params.set('stat', criteria.status);
  if (criteria.permanent) params.set('perm', '1');
  if (criteria.old) params.set('old', '1');
  if (criteria.sort !== goal.sort) params.set('sort', criteria.sort);
  const text = params.toString();
  return text ? `?${text}` : '';
}

/**
 * Read a view from a query string. Every value is checked; anything malformed
 * falls back to its default rather than producing a half-broken view.
 * @param {string} search `location.search`
 * @param {{bands?: Array<{id:string}>}} [context]
 */
export function decodeCriteria(search, context = {}) {
  const params = new URLSearchParams(String(search ?? '').replace(/^\?/, ''));
  const criteria = defaultCriteria();
  const goal = GOALS.find((entry) => entry.id === params.get('goal'));
  if (goal) {
    criteria.goal = goal.id;
    criteria.sort = goal.sort;
  }
  const lat = readNumber(params, 'lat');
  const lon = readNumber(params, 'lon');
  if (lat !== null && lon !== null && validPoint({ lat, lon })) {
    const label = String(params.get('place') ?? '')
      .trim()
      .slice(0, MAX_PLACE_CHARS);
    criteria.place = {
      lat,
      lon,
      label: label || `${lat.toFixed(3)}, ${lon.toFixed(3)}`,
    };
  }
  const radius = readNumber(params, 'r');
  if (radius !== null)
    criteria.radiusKm = Math.round(clampNumber(radius, 1, 1000));
  criteria.query = String(params.get('q') ?? '')
    .trim()
    .slice(0, MAX_QUERY_CHARS);
  const state = String(params.get('st') ?? '')
    .trim()
    .toUpperCase();
  if (/^[A-Z]{2}$/.test(state)) criteria.state = state;
  const bands = context.bands ?? DEFAULT_BANDS;
  const band = params.get('band');
  if (bands.some((entry) => entry.id === band)) criteria.minBand = band;
  const acres = readNumber(params, 'acres');
  if (acres !== null && acres > 0)
    criteria.minAcres = Math.round(clampNumber(acres, 0, 10_000_000));
  const contained = readNumber(params, 'cont');
  if (contained !== null && contained > 0)
    criteria.hideContainedPct = Math.round(clampNumber(contained, 1, 100));
  criteria.country = String(params.get('co') ?? '')
    .trim()
    .slice(0, MAX_PLACE_CHARS);
  const power = readNumber(params, 'mw');
  if (power !== null && power > 0)
    criteria.minPower = Math.round(clampNumber(power, 0, 1_000_000));
  const status = params.get('stat');
  if (AREA_STATUSES.includes(status)) criteria.status = status;
  criteria.permanent = params.get('perm') === '1';
  criteria.old = params.get('old') === '1';
  const sort = params.get('sort');
  if (SORT_IDS.includes(sort)) criteria.sort = sort;
  return criteria;
}

/** How far the globe's view leans from straight down, so the land has depth. */
const TILT_DEG = 30;
/** Higher up it looks straight down: a leaning view would show mostly sky. */
const TILT_BELOW_M = 3_000_000;
/** From here the whole Earth fits in the picture. */
const WHOLE_EARTH_M = 15_000_000;

/** The Earth, turned to where most of its fires burn in any season. */
export const WORLD_VIEW = Object.freeze({
  point: Object.freeze({ lat: 5, lon: 25 }),
  altitudeM: WHOLE_EARTH_M,
});

/**
 * The latitude the globe's camera stands at to have a point in the middle of
 * its picture. It looks north and leans forward, so it stands south of it.
 */
function standingLat(point, altitudeM, tiltDeg) {
  const tilt = (tiltDeg * Math.PI) / 180;
  const height = 1 + altitudeM / 1000 / EARTH_RADIUS_KM;
  const back = Math.asin(height * Math.sin(tilt)) - tilt;
  return Math.max(-89, point.lat - (back * 180) / Math.PI);
}

/**
 * A link that opens the 3D globe on a point with only the fire layers on:
 * active fires, fire perimeters and wind, plus cameras where there are any.
 */
export function globeLink(point, { altitudeM = 120_000, cameras = 0 } = {}) {
  if (!validPoint(point)) return '/?map';
  const altitude = clampNumber(altitudeM, 5_000, WHOLE_EARTH_M);
  const tiltDeg = altitude > TILT_BELOW_M ? 0 : TILT_DEG;
  const params = new URLSearchParams({
    v: String(LAYER_STATE_VERSION),
    lat: standingLat(point, altitude, tiltDeg).toFixed(4),
    lon: point.lon.toFixed(4),
    alt: String(Math.round(altitude)),
    heading: '0',
    pitch: String(tiltDeg - 90),
  });
  // `l` lists exactly the layers to show; every other layer is left off.
  const layers =
    cameras > 0 ? [FIRE_MODE_LAYERS, CAMERA_LAYER] : [FIRE_MODE_LAYERS];
  return `/?map#${params.toString()}&l=${layers.join('.')}`;
}

/** A camera height that frames a fire's perimeter, in metres. */
export function fireAltitudeM(zone) {
  const box = zone?.bounds;
  if (!box || ![box.west, box.east, box.south, box.north].every(finite))
    return 60_000;
  const midLat = ((box.north + box.south) / 2) * (Math.PI / 180);
  const spanKm = Math.max(
    (box.north - box.south) * 111,
    (box.east - box.west) * 111 * Math.cos(midLat),
  );
  return clampNumber(spanKm * 3_000, 20_000, 600_000);
}

/** The side of the Earth most points are on: the direction of their sum. */
function heaviestSide(points) {
  const radians = Math.PI / 180;
  let x = 0;
  let y = 0;
  let z = 0;
  for (const { lat, lon } of points) {
    x += Math.cos(lat * radians) * Math.cos(lon * radians);
    y += Math.cos(lat * radians) * Math.sin(lon * radians);
    z += Math.sin(lat * radians);
  }
  return {
    lat: Math.atan2(z, Math.hypot(x, y)) / radians,
    lon: Math.atan2(y, x) / radians,
  };
}

/**
 * Where to point the globe so every listed fire is in view: the middle of
 * their centres and a height that spans them. Fires all round the world get the
 * whole Earth, turned to where most of them are. Null when no fire has a
 * position.
 */
export function rowsView(rows) {
  const points = (Array.isArray(rows) ? rows : [])
    .map((row) => row?.zone?.centroid)
    .filter(validPoint);
  if (!points.length) return null;
  const lats = points.map((point) => point.lat);
  const lons = points.map((point) => point.lon);
  const north = Math.max(...lats);
  const south = Math.min(...lats);
  const east = Math.max(...lons);
  const west = Math.min(...lons);
  const midLat = (north + south) / 2;
  if (east - west > 120)
    return { point: heaviestSide(points), altitudeM: WHOLE_EARTH_M };
  const spanKm = Math.max(
    (north - south) * 111,
    (east - west) * 111 * Math.cos(midLat * (Math.PI / 180)),
  );
  return {
    point: { lat: midLat, lon: (east + west) / 2 },
    altitudeM: clampNumber(spanKm * 2_000, 80_000, WHOLE_EARTH_M),
  };
}

/** A camera height that shows a place and its search radius, in metres. */
export function placeAltitudeM(radiusKm) {
  return clampNumber(radiusKm * 3_500, 40_000, 3_000_000);
}

/* ------------------------------------------------------------ watchlist */

/** The watchlist the globe panel keeps, read from its stored JSON. */
export function parseWatchlist(raw) {
  try {
    const parsed = raw ? JSON.parse(raw) : [];
    return new Set(
      Array.isArray(parsed)
        ? parsed
            .filter((id) => typeof id === 'string' && id.length <= 200)
            .slice(0, MAX_WATCHED)
        : [],
    );
  } catch {
    return new Set();
  }
}

/** Add or remove one fire; returns a new set. */
export function toggleWatch(watched, id) {
  const next = new Set(watched);
  if (next.has(id)) next.delete(id);
  else if (next.size < MAX_WATCHED) next.add(id);
  return next;
}

/* ------------------------------------------------------------------ CSV */

export const CSV_COLUMNS = Object.freeze([
  'rank',
  'name',
  'state',
  'county',
  'band',
  'score',
  'acres',
  'contained_pct',
  'discovered_utc',
  'perimeter_age_h',
  'active',
  'satellite_detections_48h',
  'distance_km',
  'assets_within_25km',
  'assets_downwind',
  'nearest_asset_km',
  'wind_m_s',
  'evidence',
  'reasons',
  'lat',
  'lon',
  'incident_id',
  'risk_version',
  'generated_utc',
]);

/**
 * Spreadsheets run a cell that starts with = + - @ (or a tab or return) as a
 * formula. Fire names come from an outside feed, so text cells that start that
 * way are prefixed with an apostrophe, which spreadsheets show as plain text.
 */
function safeText(value) {
  const text = String(value ?? '');
  return /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
}

function csvCell(value) {
  if (value === null || value === undefined) return '';
  const text = typeof value === 'number' ? String(value) : safeText(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function isoOrEmpty(ms) {
  return finite(ms) ? new Date(ms).toISOString() : '';
}

function round(value, digits) {
  return finite(value) ? Number(value.toFixed(digits)) : null;
}

/**
 * The rows on screen as CSV, in screen order, with the index version and the
 * time the index was generated on every row so a saved file explains itself.
 */
export function toCsv(
  rows,
  { generatedAt, riskVersion, heatKnown = true } = {},
) {
  const lines = [CSV_COLUMNS.join(',')];
  rows.forEach((row, index) => {
    const zone = row.zone;
    const detail = zone.exposureDetail ?? {};
    const cells = [
      index + 1,
      zone.name,
      stateCode(zone),
      zone.county,
      zone.band,
      round(zone.score, 1),
      round(zone.acres, 1),
      round(zone.containedPct, 0),
      isoOrEmpty(zone.discoveredAt),
      round(zone.ageHours, 1),
      typeof zone.active === 'boolean' ? (zone.active ? 'yes' : 'no') : '',
      // Satellites that could not be asked are not satellites that saw nothing.
      heatKnown ? (zone.heat?.detections ?? 0) : null,
      round(row.distanceKm, 1),
      finite(detail.withinRadius) ? detail.withinRadius : null,
      finite(detail.downwind) ? detail.downwind : null,
      round(detail.nearestKm, 1),
      round(zone.wind?.speedMs, 1),
      zone.confidence,
      Array.isArray(zone.reasons) ? zone.reasons.join('; ') : '',
      round(zone.centroid?.lat, 4),
      round(zone.centroid?.lon, 4),
      zone.id,
      zone.riskVersion ?? riskVersion,
      isoOrEmpty(generatedAt),
    ];
    lines.push(cells.map(csvCell).join(','));
  });
  return `${lines.join('\r\n')}\r\n`;
}

/** A file name that says when and what: `wildfire-watch-2026-11-05-near.csv`. */
export function csvFileName(criteria, now) {
  const day = finite(now) ? new Date(now).toISOString().slice(0, 10) : 'export';
  return `wildfire-watch-${day}-${criteria.goal}.csv`;
}

/* ----------------------------------------------------- satellite fire areas */

const HOUR_MS = 3_600_000;

/** Whether an area is one the person watches: same id, or found again nearby. */
export function matchesWatched(area, watchedAreas) {
  for (const watched of Array.isArray(watchedAreas) ? watchedAreas : []) {
    if (watched.id === area.id) return true;
    if (
      validPoint(watched) &&
      validPoint(area.centroid) &&
      distanceKm(watched, area.centroid) <= WATCH_MATCH_KM
    )
      return true;
  }
  return false;
}

/** "38 km NW of Tambura, Western Equatoria, South Sudan". */
export function areaName(area) {
  return (
    [area.place?.near, area.place?.label].filter(Boolean).join(', ') ||
    'Fire area'
  );
}

/** Whether a place label or identifier contains the text a person typed. */
export function matchesAreaQuery(area, query) {
  if (!query) return true;
  const hay = normalizeText(
    [area.place?.near, area.place?.label, area.id].filter(Boolean).join(' '),
  );
  return hay.includes(normalizeText(query));
}

/**
 * Put fire areas in the order asked for. Run by the server over every area, so
 * "newest first" is the newest in the world, not the newest on this page.
 * @param {Array<{area: object, distanceKm: ?number}>} rows
 */
export function sortAreaRows(rows, sort, hasPlace) {
  const by = (pick) => (a, b) => {
    const x = pick(a);
    const y = pick(b);
    if (!finite(x) && !finite(y)) return 0;
    if (!finite(x)) return 1;
    if (!finite(y)) return -1;
    return y - x;
  };
  const power = by((row) => row.area.powerMw);
  const order = effectiveSort(sort, 'areas', hasPlace);
  const sorted = [...rows];
  if (order === 'distance')
    sorted.sort(by((row) => (finite(row.distanceKm) ? -row.distanceKm : null)));
  else if (order === 'newest')
    sorted.sort((a, b) => by((row) => row.area.firstSeen)(a, b) || power(a, b));
  else if (order === 'change') {
    // By megawatts gained: a percentage would put a fire that went from 1 MW
    // to 20 above one that went from 500 to 1,500.
    const gained = (row) =>
      (row.area.powerMw ?? 0) - (row.area.powerPrevMw ?? 0);
    sorted.sort((a, b) => by(gained)(a, b) || power(a, b));
  } else if (order === 'weather') {
    const level = ({ area: { weather } }) =>
      weather ? FIRE_WEATHER_LEVELS.indexOf(weather.danger) : null;
    const index = (row) => row.area.weather?.nextPeakFfwi;
    sorted.sort((a, b) => by(level)(a, b) || by(index)(a, b) || power(a, b));
  } else sorted.sort(power);
  return sorted;
}

/** Countries present in the areas, with how many each has, by name. */
export function countryOptions(areas) {
  const counts = new Map();
  for (const area of Array.isArray(areas) ? areas : []) {
    const name = area?.place?.country;
    if (name) counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return [...counts]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

function hoursAgo(ms, now) {
  const hours = Math.max(0, (now - ms) / HOUR_MS);
  if (hours < 1) return 'under an hour ago';
  if (hours < 48) return `${Math.round(hours)} h ago`;
  return `${Math.round(hours / 24)} days ago`;
}

/** "+45%", "−30%", "±0%"; ten-fold and beyond is said, not computed. */
export function signed(pct) {
  if (pct >= 900) return 'more than tenfold';
  return `${pct > 0 ? '+' : pct < 0 ? '−' : '±'}${Math.abs(Math.round(pct)).toLocaleString('en-US')}%`;
}

function megawatts(value) {
  if (!finite(value)) return '';
  const digits = value > 0 && value < 10 ? 1 : 0;
  return `${value.toLocaleString('en-US', { maximumFractionDigits: digits })} MW`;
}

/**
 * What a status rests on, in one line beside its label: "+214% on the day
 * before", "+44% on the day before, but could be −15% to +141%". A percentage
 * appears only when enough readings support it (the server decides).
 * @param {object} area
 * @param {number} now
 * @param {{historyFrom?: ?number}} [context] How far back the record goes.
 */
export function areaStatusText(area, now, { historyFrom = null } = {}) {
  if (area.kind === 'permanent')
    return 'Burns in one spot for days: a volcano, gas flare or industry';
  const change = finite(area.changePct)
    ? `${signed(area.changePct)} on the day before`
    : '';
  switch (area.status) {
    case 'new': {
      const days =
        finite(historyFrom) && finite(area.since)
          ? Math.floor((area.since - historyFrom) / (24 * HOUR_MS))
          : 0;
      return days >= 2
        ? `No heat seen here in the ${Math.min(7, days)} days before`
        : 'First seen in the last day';
    }
    case 'back':
      return 'Seen earlier this week, but not the day before';
    case 'growing':
      return (
        change || 'Clearly stronger, but too few readings for a percentage'
      );
    case 'easing':
      return change || 'Clearly weaker, but too few readings for a percentage';
    case 'steady':
      return change && Array.isArray(area.changeRangePct)
        ? `${change}, but could be ${signed(area.changeRangePct[0])} to ${signed(area.changeRangePct[1])}`
        : 'Too few readings to tell';
    case 'quiet':
      return `Last seen ${finite(area.lastSeen) ? hoursAgo(area.lastSeen, now) : 'over a day ago'}`;
    default:
      return 'Unknown';
  }
}

/** The one-line facts under an area's name. */
export function areaFacts(area, { now, distanceKm: distance } = {}) {
  const parts = [];
  if (area.status === 'quiet') {
    if (finite(area.latestPass?.powerMw))
      parts.push(`${megawatts(area.latestPass.powerMw)} when last seen`);
  } else {
    if (finite(area.powerMw))
      parts.push(`${megawatts(area.powerMw)} per satellite pass`);
    if (finite(area.detections))
      parts.push(plural(area.detections, 'detection'));
    if (finite(area.lastSeen))
      parts.push(`last seen ${hoursAgo(area.lastSeen, now)}`);
  }
  if (finite(distance))
    parts.push(
      `${distance < 10 ? distance.toFixed(1) : Math.round(distance).toLocaleString('en-US')} km away`,
    );
  return parts.join(' · ');
}

/**
 * The fire weather over an area, in a line of its own. Not part of the status:
 * that is what the fire did, this is what the air will be like.
 */
export function areaWeatherText(weather) {
  if (!FIRE_WEATHER_LEVELS.includes(weather?.danger)) return '';
  const change = finite(weather.changePct)
    ? ` ${signed(weather.changePct)}`
    : '';
  const trend = {
    rising: `, rising${change}`,
    falling: `, falling${change}`,
    steady: ', steady',
  }[weather.direction];
  return `Fire weather next 24 h: ${FIRE_WEATHER_LABELS[weather.danger]}${trend ?? ''}`;
}

const AREA_SORT_TEXT = Object.freeze({
  activity: 'most powerful first',
  change: 'most power gained first',
  weather: 'most dangerous weather ahead first',
  distance: 'nearest first',
  newest: 'newest first',
});

/** The sentence above the fire-area list. `total` is what matched worldwide. */
export function describeAreasView(criteria, { shown, total } = {}) {
  const noun = (count) => plural(count, 'fire area');
  const many = total ?? shown;
  const parts = [];
  if (criteria.goal === 'near' && criteria.place)
    parts.push(
      `${noun(many)} within ${radiusText(criteria.radiusKm)} of ${criteria.place.label || 'the chosen place'}`,
    );
  else if (criteria.goal === 'watched')
    parts.push(`${noun(many)} on your watchlist`);
  else if (criteria.goal === 'cameras')
    parts.push(`${noun(many)} with a live public camera in reach`);
  else if (criteria.goal === 'growing' && !criteria.status)
    parts.push(
      `${noun(many)} new, burning again or growing${criteria.country ? '' : ' worldwide'}`,
    );
  else {
    const status = AREA_STATUS_LABELS[criteria.status];
    parts.push(
      `${noun(many)}${status ? ` marked “${status}”` : ' burning'}${criteria.country ? '' : ' worldwide'}`,
    );
  }
  if (criteria.country) parts.push(criteria.country);
  if (criteria.minPower > 0)
    parts.push(
      `at least ${criteria.minPower.toLocaleString('en-US')} MW per pass`,
    );
  if (
    criteria.status &&
    (criteria.goal === 'near' || criteria.goal === 'cameras')
  )
    parts.push(`marked “${AREA_STATUS_LABELS[criteria.status]}”`);
  if (criteria.query) parts.push(`matching “${criteria.query}”`);
  if (criteria.permanent)
    parts.push('including volcanoes, gas flares and industry');
  const order =
    AREA_SORT_TEXT[
      effectiveSort(
        criteria.sort,
        'areas',
        criteria.goal === 'near' && validPoint(criteria.place),
      )
    ];
  if (many > 1 && order) parts.push(order);
  if (many > shown) parts.push(`showing ${shown.toLocaleString('en-US')}`);
  return parts.join(' · ');
}

/** What to say when no fire area matches. */
export function areaEmptyHint(criteria, { total, camerasKnown = true } = {}) {
  if (total === 0)
    return 'No satellite fire detections are available right now.';
  if (criteria.goal === 'near' && !criteria.place)
    return 'Type a town or coordinates above, or use your location.';
  if (criteria.goal === 'watched')
    return refinementCount(criteria) > 0
      ? 'None of the fires you follow matches these filters. Clear them to see them all.'
      : 'You are not following any fire area yet. Open one and press Watch to keep it here.';
  if (criteria.goal === 'cameras' && !camerasKnown)
    return 'The camera lists are still loading. That takes up to a minute after the server has started; this page looks again by itself.';
  if (refinementCount(criteria) > 0)
    return 'No fire area matches these filters. Clear them to see more.';
  if (criteria.goal === 'near') {
    const wider = RADIUS_CHOICES_KM.find((km) => km > criteria.radiusKm);
    return `No satellite has seen fire within ${radiusText(criteria.radiusKm)} in the last two days.${wider ? ` Try ${radiusText(wider)}.` : ''} Small or cloud-covered fires can be missed.`;
  }
  if (criteria.goal === 'growing')
    return 'No fire area is new, burning again or growing right now.';
  if (criteria.goal === 'cameras')
    return 'No burning area has a live public camera in reach right now. Cameras exist only where an operator publishes them; use View from space instead.';
  return 'No fire area matches. Clear the filters to see every area.';
}

/**
 * The week chart: one bar per half-day of satellite passes, oldest first.
 * `value` is null when no satellite reported, which is not the same as 0
 * (satellites looked and saw nothing).
 * @returns {Array<{from: number, day: boolean, value: ?number, height: number, latest: boolean}>}
 */
export function historyBars(history) {
  const values = Array.isArray(history?.powerMw) ? history.powerMw : [];
  const max = Math.max(0, ...values.filter(finite));
  const complete = values.length - (history?.inProgress ? 1 : 0);
  return values.map((value, index) => ({
    from: history.from + index * history.stepMs,
    day: index % 2 === 0 ? history.firstIsDay : !history.firstIsDay,
    value: finite(value) ? value : null,
    height: finite(value) && max > 0 ? value / max : 0,
    latest: index >= complete - 2,
  }));
}

/** The week chart in words, for a screen reader and as a caption. */
export function describeHistory(history) {
  const bars = historyBars(history);
  if (!bars.length) return '';
  const list = (day) =>
    bars
      .filter((bar) => bar.day === day)
      .map((bar) =>
        bar.value === null
          ? 'no data'
          : Math.round(bar.value).toLocaleString('en-US'),
      )
      .join(', ');
  return `Fire power per satellite pass over the past week, in megawatts, oldest first. Afternoon passes: ${list(true)}. Night passes: ${list(false)}.`;
}

/** A camera height that frames an area's detections, in metres. */
export function areaAltitudeM(area) {
  return fireAltitudeM(area);
}

/** The watched-areas list, read defensively from its stored JSON. */
export function parseWatchedAreas(raw) {
  try {
    const parsed = raw ? JSON.parse(raw) : [];
    return (Array.isArray(parsed) ? parsed : [])
      .filter(
        (entry) =>
          entry &&
          typeof entry.id === 'string' &&
          entry.id.length <= 64 &&
          validPoint(entry) &&
          typeof entry.label === 'string',
      )
      .slice(0, MAX_WATCHED_AREAS)
      .map((entry) => ({
        id: entry.id,
        lat: entry.lat,
        lon: entry.lon,
        label: entry.label.slice(0, MAX_PLACE_CHARS),
        lastSeen: finite(entry.lastSeen) ? entry.lastSeen : null,
        status: AREA_STATUSES.includes(entry.status) ? entry.status : null,
      }));
  } catch {
    return [];
  }
}

/** What to remember about a watched area as of now. */
export function watchEntry(area) {
  return {
    id: area.id,
    lat: area.centroid.lat,
    lon: area.centroid.lon,
    label: areaName(area).slice(0, MAX_PLACE_CHARS),
    lastSeen: finite(area.lastSeen) ? area.lastSeen : null,
    status: area.status ?? null,
  };
}

/** Watch or unwatch an area; returns a new list. */
export function toggleWatchArea(watchedAreas, area) {
  const list = Array.isArray(watchedAreas) ? watchedAreas : [];
  if (list.some((entry) => matchesWatched(area, [entry])))
    return list.filter((entry) => !matchesWatched(area, [entry]));
  if (list.length >= MAX_WATCHED_AREAS || !validPoint(area.centroid))
    return list;
  return [...list, watchEntry(area)];
}

/** The `watch` parameter that asks the server for the watched areas. */
export function watchParameter(watchedAreas) {
  return (Array.isArray(watchedAreas) ? watchedAreas : [])
    .slice(0, MAX_WATCHED_AREAS)
    .map(
      (entry) => `${entry.id}~${entry.lat.toFixed(3)}~${entry.lon.toFixed(3)}`,
    )
    .join(',');
}

/** Read it back, on the server. Malformed entries are dropped. */
export function parseWatchParameter(text) {
  return String(text ?? '')
    .split(',')
    .slice(0, MAX_WATCHED_AREAS)
    .map((part) => {
      const [id, lat, lon] = part.split('~');
      return { id, lat: Number.parseFloat(lat), lon: Number.parseFloat(lon) };
    })
    .filter((entry) => entry.id && entry.id.length <= 64 && validPoint(entry));
}

/**
 * What happened to a watched area since the person last looked, or ''.
 * @param {{lastSeen: ?number, status: ?string}} entry
 * @param {?object} area The area now, or null when nothing burns there.
 */
export function watchNews(entry, area) {
  if (!area)
    return entry.status && entry.status !== 'gone'
      ? 'no heat seen for two days'
      : '';
  if (!finite(entry.lastSeen)) return '';
  if (finite(area.lastSeen) && area.lastSeen > entry.lastSeen)
    return entry.status && entry.status !== area.status
      ? `seen again, now “${AREA_STATUS_LABELS[area.status] ?? area.status}”`
      : 'seen again';
  if (entry.status && entry.status !== area.status && area.status === 'quiet')
    return 'gone quiet';
  return '';
}

export const AREA_CSV_COLUMNS = Object.freeze([
  'rank',
  'area_id',
  'place',
  'country',
  'kind',
  'status',
  'change_pct',
  'change_low_pct',
  'change_high_pct',
  'power_mw_per_pass',
  'power_prev_mw_per_pass',
  'detections_day',
  'detections_prev_day',
  'peak_detection_mw',
  'latest_pass_utc',
  'latest_pass_satellite',
  'latest_pass_mw',
  'first_seen_utc',
  'last_seen_utc',
  'lat',
  'lon',
  'south',
  'west',
  'north',
  'east',
  'cameras_in_reach',
  'distance_km',
  'weather_class',
  'weather_index',
  'weather_index_prev',
  'weather_change_pct',
  'weather_run_utc',
  'data_time_utc',
  'generated_utc',
  'method_version',
]);

/** Fire areas as CSV, in the order given, each row explaining itself. */
export function areasToCsv(
  rows,
  { generatedAt, dataTime, version, weatherRun } = {},
) {
  const lines = [AREA_CSV_COLUMNS.join(',')];
  rows.forEach((row, index) => {
    const area = row.area;
    lines.push(
      [
        index + 1,
        area.id,
        areaName(area),
        area.place?.country ?? '',
        area.kind,
        area.status,
        finite(area.changePct) ? area.changePct : null,
        area.changeRangePct?.[0] ?? null,
        area.changeRangePct?.[1] ?? null,
        round(area.powerMw, 1),
        round(area.powerPrevMw, 1),
        area.detections,
        area.detectionsPrev,
        round(area.peakFrp, 1),
        isoOrEmpty(area.latestPass?.at),
        area.latestPass?.satellite ?? '',
        round(area.latestPass?.powerMw, 1),
        isoOrEmpty(area.firstSeen),
        isoOrEmpty(area.lastSeen),
        round(area.centroid?.lat, 4),
        round(area.centroid?.lon, 4),
        area.bounds?.south ?? null,
        area.bounds?.west ?? null,
        area.bounds?.north ?? null,
        area.bounds?.east ?? null,
        finite(area.cameras) ? area.cameras : null,
        round(row.distanceKm, 1),
        area.weather?.danger ?? '',
        area.weather?.nextPeakFfwi ?? null,
        area.weather?.pastPeakFfwi ?? null,
        area.weather?.changePct ?? null,
        area.weather ? (weatherRun ?? '') : '',
        isoOrEmpty(dataTime),
        isoOrEmpty(generatedAt),
        version ?? '',
      ]
        .map(csvCell)
        .join(','),
    );
  });
  return `${lines.join('\r\n')}\r\n`;
}

/* ------------------------------------------------ official incidents */

/** How far an official incident may be from a fire area and still match it. */
export const OFFICIAL_MATCH_KM = 25;

/** The nearest official incident within `km` of a point, or null. */
export function officialNear(point, incidents, km = OFFICIAL_MATCH_KM) {
  let best = null;
  if (!validPoint(point)) return best;
  for (const incident of Array.isArray(incidents) ? incidents : []) {
    if (!validPoint(incident)) continue;
    const distance = distanceKm(point, incident);
    if (distance <= km && (!best || distance < best.km))
      best = { incident, km: distance };
  }
  return best;
}

/** "Advice · Bush Fire · Being controlled · 139 ha · NSW Rural Fire Service". */
export function officialText(incident) {
  return [
    incident.alertLevel && incident.alertLevel !== 'Not Applicable'
      ? incident.alertLevel
      : null,
    incident.type,
    incident.status,
    finite(incident.sizeHa)
      ? `${incident.sizeHa.toLocaleString('en-US')} ha`
      : null,
    incident.agency,
  ]
    .filter(Boolean)
    .join(' · ');
}

/* ------------------------------------------- geostationary "watch from orbit" */

/**
 * Geostationary satellites NASA GIBS serves every 10 minutes, with the layer
 * to watch by day (true colour or visible) and the one that shows heat.
 * Sub-satellite longitudes: GOES-East 75.2° W, GOES-West 137.2° W, Himawari
 * 140.7° E. Europe, Africa and western Asia have no GIBS geostationary layer.
 */
const GOES_NOTES = Object.freeze({
  visible:
    'By day smoke is a grey-brown haze drifting from its source. At night cloud is blue, and the orange glow is city light, not fire.',
  heat: 'Fire glows red, then yellow and white the hotter it is. At night cool ground is black.',
});

export const GEOSTATIONARY = Object.freeze([
  Object.freeze({
    id: 'goes-east',
    name: 'GOES-East',
    lon: -75.2,
    visible: 'GOES-East_ABI_GeoColor',
    heat: 'GOES-East_ABI_FireTemp',
    notes: GOES_NOTES,
  }),
  Object.freeze({
    id: 'goes-west',
    name: 'GOES-West',
    lon: -137.2,
    visible: 'GOES-West_ABI_GeoColor',
    heat: 'GOES-West_ABI_FireTemp',
    notes: GOES_NOTES,
  }),
  Object.freeze({
    id: 'himawari',
    name: 'Himawari',
    lon: 140.7,
    visible: 'Himawari_AHI_Band3_Red_Visible_1km',
    heat: 'Himawari_AHI_Band13_Clean_Infrared',
    notes: Object.freeze({
      visible:
        'Smoke is a soft grey haze drifting from its source; cloud is white.',
      heat: 'Warm ground is dark and cold cloud is white. Only a very large fire stands out, as a black spot.',
    }),
    // Its visible picture is black at night, and dim over dark land by day.
    dayOnly: true,
    brightness: 1.8,
  }),
]);

/** Beyond this from the sub-satellite point the view is too oblique to use. */
const GEO_MAX_LON_DEG = 70;
const GEO_MAX_LAT_DEG = 65;

/** The geostationary satellite that sees a point best, or null. */
export function geostationaryFor(point) {
  if (!validPoint(point) || Math.abs(point.lat) > GEO_MAX_LAT_DEG) return null;
  let best = null;
  let bestGap = GEO_MAX_LON_DEG;
  for (const satellite of GEOSTATIONARY) {
    const gap = Math.abs(((point.lon - satellite.lon + 540) % 360) - 180);
    if (gap <= bestGap) {
      bestGap = gap;
      best = satellite;
    }
  }
  return best;
}

/**
 * Frame times for a time-lapse, oldest first: every `stepMin` minutes over
 * the last `count` steps, ending `latencyMin` before `now` (GIBS publishes a
 * frame about half an hour to an hour after it is taken; missing frames are
 * skipped by the page).
 */
export function geoFrameTimes(
  now,
  { count = 18, stepMin = 10, latencyMin = 30 } = {},
) {
  if (!finite(now)) return [];
  const step = stepMin * 60_000;
  const newest = Math.floor((now - latencyMin * 60_000) / step) * step;
  const times = [];
  for (let i = count - 1; i >= 0; i -= 1)
    times.push(new Date(newest - i * step).toISOString().replace('.000Z', 'Z'));
  return times;
}

/**
 * Whether a frame from orbit shows anything, judged by its size. One without
 * data is a single flat colour: some 340 bytes, and 0.0057 more for every
 * pixel, the way GIBS writes it. The faintest real infrared frame we met took
 * 28% more than that. In visible light the line is higher, so that the black
 * pictures after sunset are left out too.
 */
const FRAME_BYTES_PER_PIXEL = Object.freeze({ heat: 0.0062, visible: 0.0105 });

export function frameHasPicture(bytes, pixels, view) {
  return bytes >= 600 + pixels * FRAME_BYTES_PER_PIXEL[view];
}

/**
 * A box around a fire, wide enough (some 270 km) to know the coast or a lake
 * by, and to see smoke drift, in pixels of 1–2 km.
 */
export function geoBounds(area, minSpanDeg = 2.4) {
  const box = area?.bounds;
  const centre = area?.centroid;
  if (!validPoint(centre)) return null;
  const halfLat = Math.max(
    minSpanDeg / 2,
    box ? (box.north - box.south) * 0.9 : 0,
  );
  const halfLon = Math.max(
    minSpanDeg / 2 / Math.max(0.3, Math.cos((centre.lat * Math.PI) / 180)),
    box ? (box.east - box.west) * 0.9 : 0,
  );
  return {
    west: centre.lon - halfLon,
    east: centre.lon + halfLon,
    south: Math.max(-89, centre.lat - halfLat),
    north: Math.min(89, centre.lat + halfLat),
  };
}
