/**
 * The Wildfire Watch finder page (`/wildfire`), served as `/wildfire/app.js`.
 *
 * All decisions — which fires match, in what order, what the summary says,
 * what goes in a link or a CSV — are made by `finder.js`, which is unit
 * tested. This file only reads the controls, fetches, and draws. Every
 * upstream string is written with `textContent`, never parsed as markup.
 */

import {
  ACRE_CHOICES,
  AREA_SORT_IDS,
  AREA_STATUSES,
  AREA_STATUS_LABELS,
  CONTAINED_CHOICES,
  DEFAULT_BANDS,
  GOAL_IDS,
  INCIDENT_SORT_IDS,
  POWER_CHOICES,
  RADIUS_CHOICES_KM,
  RISING_STATUSES,
  areaAltitudeM,
  areaEmptyHint,
  areaFacts,
  areaName,
  areaStatusText,
  areaWeatherText,
  clearRefinements,
  csvFileName,
  decodeCriteria,
  defaultCriteria,
  describeAreasView,
  describeFireWeather,
  describeHistory,
  describeView,
  describeWeatherTrend,
  effectiveSort,
  emptyHint,
  encodeCriteria,
  findFires,
  fireAltitudeM,
  frameHasPicture,
  geoBounds,
  geoFrameTimes,
  geostationaryFor,
  WORLD_VIEW,
  globeLink,
  goalShows,
  historyBars,
  isOldRecord,
  matchesWatched,
  officialNear,
  officialText,
  parseCoordinates,
  parseWatchedAreas,
  parseWatchlist,
  placeAltitudeM,
  refinementCount,
  rowsView,
  signed,
  stateCode,
  stateName,
  stateOptions,
  toCsv,
  toggleWatch,
  toggleWatchArea,
  watchNews,
  watchParameter,
  withGoal,
} from './finder.js';

const RISK_URL = '/api/fire-risk?limit=200&outline=1&old=1';
const AREAS_URL = '/api/fire-watch';
const CAMERAS_URL = '/api/fire-cameras';
const ALERTS_URL = '/api/fire-alerts';
// Fire areas come a page at a time; the CSV always holds every match.
const PAGE_SIZE = 100;
const PAGE_STEP = 200;
const MAX_AREAS = 1000;
/** NASA's data normally runs about three hours behind the satellites. */
const LATE_MS = 8 * 3_600_000;
const CAMERA_REFRESH_MS = 30_000;
/** A picture older than this is no longer called live. */
const OLD_PICTURE_MS = 60 * 60_000;
// Fire areas the person follows: kept in this browser, matched by id or place.
const AREA_WATCH_KEY = 'gev.fire-watch.areas';
const WEATHER_URL = '/api/fire-weather';
const TOWNS_URL = '/api/towns';
const REFRESH_MS = 5 * 60_000;
// The server itself tries again after 30 seconds (server/providers/fireRisk.js).
const INCOMPLETE_MS = 35_000;
// Shared with the globe's Fire Watch panel (src/ui/fireWatch.js).
const WATCH_KEY = 'gev.fire-watch.watched';

/**
 * Where the location view gets its pictures. They load in the reader's browser.
 * The layers come from NOAA-20 and NOAA-21: Suomi NPP, which carried them
 * before, has stopped sending images.
 */
const IMAGERY = Object.freeze({
  gibs: 'https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi',
  maxCameras: 4,
  /** What the server gives at most. */
  allCameras: 12,
  width: 800,
  height: 560,
  days: 9,
  // A frame with no pass in it is one flat colour, under 3 kB at this size.
  minFrameBytes: 5000,
  layers: {
    hls: {
      id: 'HLS_S30_Nadir_BRDF_Adjusted_Reflectance',
      label: '30 m detail',
    },
    viirs: {
      id: 'VIIRS_NOAA20_CorrectedReflectance_TrueColor',
      label: 'Daily (NOAA-20)',
    },
    viirs21: {
      id: 'VIIRS_NOAA21_CorrectedReflectance_TrueColor',
      label: 'Daily (NOAA-21)',
    },
    falseColour: {
      id: 'VIIRS_NOAA20_CorrectedReflectance_BandsM11-I2-I1',
      label: 'False colour: burned land is red-brown',
    },
  },
  heat: 'VIIRS_NOAA20_Thermal_Anomalies_375m_All,VIIRS_NOAA21_Thermal_Anomalies_375m_All',
});

const SORT_LABELS = {
  activity: 'Most powerful first',
  change: 'Most power gained first',
  weather: 'Most dangerous weather ahead first',
  risk: 'Highest risk first',
  distance: 'Nearest first',
  exposure: 'Most exposed infrastructure first',
  newest: 'Newest first',
  size: 'Largest first',
};

const PART_LABELS = [
  ['hazard', 'Fire behaviour', '35%'],
  ['exposure', 'Infrastructure', '30%'],
  ['wind', 'Wind', '20%'],
  ['recency', 'Report freshness', '15%'],
];

const FLAG_TEXT = {
  'wind-unavailable': 'no wind data',
  'assets-unavailable': 'infrastructure data unavailable',
  'behaviour-unknown': 'fire behaviour not reported',
  'containment-unknown': 'containment not reported',
  'cost-unknown': 'cost not reported',
  'stale-perimeter': 'perimeter more than two days old',
  'no-geometry': 'no mapped perimeter',
};

const EVIDENCE_TEXT = {
  high: 'Well evidenced',
  medium: 'Partly evidenced',
  low: 'Poorly evidenced',
};

const STATUS_COLOURS = {
  new: '#ff5e3a',
  back: '#ff7450',
  growing: '#ff8a3d',
  steady: '#d6c84f',
  easing: '#6fcf97',
  quiet: '#9aabba',
};

const WEATHER_COLOURS = {
  low: '#6fcf97',
  moderate: '#d6c84f',
  high: '#ff9f43',
  very_high: '#ff5e3a',
  extreme: '#d63cff',
};

const $ = (id) => document.getElementById(id);
const el = {
  status: $('status'),
  goals: [...document.querySelectorAll('.goal')],
  placePanel: $('place-panel'),
  placeForm: $('place-form'),
  placeInput: $('place-input'),
  useLocation: $('use-location'),
  radius: $('radius'),
  placeChoices: $('place-choices'),
  placeNote: $('place-note'),
  weather: $('weather'),
  placeCams: $('place-cams'),
  refine: $('refine'),
  refineCount: $('refine-count'),
  q: $('q'),
  state: $('state'),
  band: $('band'),
  acres: $('acres'),
  cont: $('cont'),
  sort: $('sort'),
  summary: $('summary'),
  clear: $('clear'),
  copyLink: $('copy-link'),
  download: $('download'),
  openGlobe: $('open-globe'),
  globeHome: $('globe-home'),
  flash: $('flash'),
  empty: $('empty'),
  results: $('results'),
  country: $('country'),
  power: $('power'),
  permanent: $('permanent'),
  old: $('old'),
  oldCount: $('old-count'),
  statusFilter: $('status-filter'),
  areasSection: $('areas-section'),
  areasSummary: $('areas-summary'),
  areasEmpty: $('areas-empty'),
  areas: $('areas'),
  moreAreas: $('more-areas'),
  incidentsSection: $('incidents-section'),
  incidentsTitle: $('incidents-title'),
  watchAlert: $('watch-alert'),
  signedOut: $('signed-out'),
  refineFor: [...document.querySelectorAll('[data-for]')],
};

/** Ask this server. A hosted one signs people out in time, and it says so. */
async function ask(url, options) {
  const response = await fetch(url, options);
  if (response.status === 401 && el.signedOut.hidden) {
    el.signedOut.hidden = false;
    el.signedOut.querySelector('a').href =
      `/login?next=${encodeURIComponent(location.pathname + location.search)}`;
  }
  return response;
}

let payload = null;
let waiting = null; // a refresh that arrived while a fire was open
let loadFailed = false;
let criteria = decodeCriteria(location.search);
let watched = readWatched();
let current = { rows: [], needsPlace: false };
let areasPayload = null; // the last /api/fire-watch answer for the current view
let areasKey = '';
let areasLoadedAt = 0;
let areasFailed = false;
let areasWaiting = null;
let watchedAreas = readWatchedAreas();
let areasLimit = PAGE_SIZE;
// Followed entry id → its area now, or null when nothing burns there.
let followed = null;
// When each area had last been seen as this page opened, to show live change.
const openedWith = new Map();
let officialIncidents = []; // official agency incidents (/api/fire-alerts)
const weather = { key: '', state: 'idle', card: null, message: '' };

/* ------------------------------------------------------------ helpers */

const finite = (value) => typeof value === 'number' && Number.isFinite(value);

function bands() {
  return Array.isArray(payload?.bands) && payload.bands.length
    ? payload.bands
    : DEFAULT_BANDS;
}

function make(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function fillSelect(select, entries) {
  select.textContent = '';
  for (const [value, label] of entries) {
    const optionNode = make('option', '', label);
    optionNode.value = String(value);
    select.appendChild(optionNode);
  }
}

function number(value, digits = 0) {
  return finite(value)
    ? value.toLocaleString('en-US', {
        maximumFractionDigits: digits,
        minimumFractionDigits: 0,
      })
    : '';
}

/** "1 fire", "12 fires". */
function fireCount(count) {
  const word = count === 1 ? 'fire' : 'fires';
  return `${count.toLocaleString('en-US')} ${word}`;
}

function ago(ms) {
  if (!finite(ms)) return 'at an unknown time';
  const minutes = Math.max(0, (Date.now() - ms) / 60_000);
  if (minutes < 1.5) return 'just now';
  if (minutes < 90) return `${Math.round(minutes)} min ago`;
  const hours = minutes / 60;
  if (hours < 48) return `${Math.round(hours)} h ago`;
  return `${Math.round(hours / 24)} days ago`;
}

function ageText(hours) {
  if (!finite(hours)) return 'report time unknown';
  if (hours < 1)
    return `reported ${Math.max(1, Math.round(hours * 60))} min ago`;
  if (hours < 48) return `reported ${Math.round(hours)} h ago`;
  return `last reported ${Math.round(hours / 24)} days ago`;
}

/** What satellites say about an incident, or '' when they were not asked. */
function heatText(zone) {
  if (zone.heat)
    return `satellites saw heat inside it ${ago(zone.heat.lastSeenAt)}`;
  return payload?.conditions?.heat?.status === 'ok'
    ? 'no heat seen by satellite in 48 h'
    : '';
}

function safeColour(value) {
  return typeof value === 'string' && /^#[0-9a-f]{3,8}$/i.test(value)
    ? value
    : '#9aabba';
}

function flash(message) {
  el.flash.textContent = message;
  clearTimeout(flash.timer);
  flash.timer = setTimeout(() => {
    el.flash.textContent = '';
  }, 2500);
}

function readWatched() {
  try {
    return parseWatchlist(localStorage.getItem(WATCH_KEY));
  } catch {
    return new Set();
  }
}

function readWatchedAreas() {
  try {
    return parseWatchedAreas(localStorage.getItem(AREA_WATCH_KEY));
  } catch {
    return [];
  }
}

function writeWatchedAreas() {
  try {
    localStorage.setItem(AREA_WATCH_KEY, JSON.stringify(watchedAreas));
  } catch {
    /* the list still works for this visit */
  }
}

function writeWatched() {
  try {
    localStorage.setItem(WATCH_KEY, JSON.stringify([...watched]));
  } catch {
    /* private mode or a full quota: the list still works for this visit */
  }
}

/* ------------------------------------------------------------ controls */

function setUpControls() {
  fillSelect(
    el.radius,
    RADIUS_CHOICES_KM.map((km) => [km, `${km.toLocaleString('en-US')} km`]),
  );
  fillSelect(
    el.acres,
    ACRE_CHOICES.map((acres) => [
      acres,
      acres ? `${acres.toLocaleString('en-US')} acres or more` : 'Any size',
    ]),
  );
  fillSelect(
    el.cont,
    CONTAINED_CHOICES.map((pct) => [
      pct,
      pct ? `Hide fires ${pct}% or more contained` : 'Show all',
    ]),
  );
  fillSelect(
    el.power,
    POWER_CHOICES.map((mw) => [
      mw,
      mw ? `${mw.toLocaleString('en-US')} MW or more` : 'Any power',
    ]),
  );
  fillSelect(el.statusFilter, [
    ['', 'Any'],
    ...AREA_STATUSES.map((status) => [status, AREA_STATUS_LABELS[status]]),
  ]);
}

/** The orders that make sense for what the goal shows. */
function sortChoices() {
  const shows = goalShows(criteria.goal);
  if (shows.areas)
    return AREA_SORT_IDS.filter((id) => id !== 'distance' || nearPlace());
  return INCIDENT_SORT_IDS.filter((id) => id !== 'distance' || criteria.place);
}

/** Whether the list is about a chosen place. */
function nearPlace() {
  return criteria.goal === 'near' && Boolean(criteria.place);
}

/** Put the criteria into the controls, so a shared link shows what it set. */
function showCriteria() {
  for (const button of el.goals)
    button.setAttribute(
      'aria-pressed',
      String(button.dataset.goal === criteria.goal),
    );
  el.placePanel.hidden = criteria.goal !== 'near';
  if (criteria.place && document.activeElement !== el.placeInput)
    el.placeInput.value = criteria.place.label ?? '';
  // A shared link may carry a distance the menu does not offer; show it once.
  if (
    ![...el.radius.options].some(
      (entry) => entry.value === String(criteria.radiusKm),
    )
  ) {
    const extra = make('option', '', `${criteria.radiusKm} km`);
    extra.value = String(criteria.radiusKm);
    el.radius.appendChild(extra);
  }
  el.radius.value = String(criteria.radiusKm);
  if (document.activeElement !== el.q) el.q.value = criteria.query;
  el.band.value = criteria.minBand;
  el.acres.value = String(
    ACRE_CHOICES.includes(criteria.minAcres) ? criteria.minAcres : 0,
  );
  el.cont.value = String(
    CONTAINED_CHOICES.includes(criteria.hideContainedPct)
      ? criteria.hideContainedPct
      : 0,
  );
  const sorts = sortChoices();
  fillSelect(
    el.sort,
    sorts.map((id) => [id, SORT_LABELS[id]]),
  );
  el.sort.value = sorts.includes(criteria.sort) ? criteria.sort : sorts[0];
  const shows = goalShows(criteria.goal);
  for (const control of el.refineFor)
    control.hidden = !shows[control.dataset.for];
  el.power.value = String(
    POWER_CHOICES.includes(criteria.minPower) ? criteria.minPower : 0,
  );
  el.permanent.checked = criteria.permanent;
  el.old.checked = criteria.old;
  el.statusFilter.value = criteria.status;
  const count = refinementCount(criteria);
  el.refineCount.textContent = count ? `(${count} active)` : '';
  if (count) el.refine.open = true;
  el.clear.hidden = count === 0;
}

function showStates(zones) {
  const chosen = criteria.state;
  const entries = [['', 'All states']];
  for (const option of stateOptions(zones))
    entries.push([option.code, `${option.name} (${option.count})`]);
  if (chosen && !entries.some(([code]) => code === chosen))
    entries.push([chosen, `${stateName(chosen)} (0)`]);
  fillSelect(el.state, entries);
  el.state.value = chosen;
}

/** Countries with a fire burning now, counted by the server over all of them. */
function showCountries() {
  const chosen = criteria.country;
  const entries = [['', 'All countries']];
  for (const option of areasPayload?.countries ?? [])
    entries.push([option.name, `${option.name} (${option.count})`]);
  if (chosen && !entries.some(([name]) => name === chosen))
    entries.push([chosen, `${chosen} (0)`]);
  fillSelect(el.country, entries);
  el.country.value = chosen;
}

function update(next, { typing = false } = {}) {
  criteria = next;
  areasLimit = PAGE_SIZE;
  history.replaceState(
    null,
    '',
    `${location.pathname}${encodeCriteria(criteria)}${location.hash}`,
  );
  // While someone types, wait for a pause before asking the server.
  clearTimeout(update.timer);
  if (typing) update.timer = setTimeout(loadAreas, 300);
  else loadAreas();
  render();
  if (nearPlace()) loadWeather(criteria.place);
}

/** On a phone a tap at the top changes a list that is out of sight. */
function bringListsIntoView() {
  const lists = $('lists');
  if (lists.getBoundingClientRect().top < window.innerHeight * 0.8) return;
  lists.scrollIntoView({
    block: 'start',
    behavior: calmMotion() ? 'auto' : 'smooth',
  });
}

function wireControls() {
  for (const button of el.goals) {
    button.addEventListener('click', () => {
      update(withGoal(criteria, button.dataset.goal));
      if (criteria.goal !== 'near') bringListsIntoView();
      else if (!criteria.place) el.placeInput.focus();
    });
  }
  el.q.addEventListener('input', () =>
    update(
      { ...criteria, query: el.q.value.trim().slice(0, 80) },
      { typing: true },
    ),
  );
  el.state.addEventListener('change', () =>
    update({ ...criteria, state: el.state.value }),
  );
  el.band.addEventListener('change', () =>
    update({ ...criteria, minBand: el.band.value }),
  );
  el.acres.addEventListener('change', () =>
    update({ ...criteria, minAcres: Number(el.acres.value) || 0 }),
  );
  el.cont.addEventListener('change', () =>
    update({ ...criteria, hideContainedPct: Number(el.cont.value) || 0 }),
  );
  el.sort.addEventListener('change', () =>
    update({ ...criteria, sort: el.sort.value }),
  );
  el.country.addEventListener('change', () =>
    update({ ...criteria, country: el.country.value }),
  );
  el.power.addEventListener('change', () =>
    update({ ...criteria, minPower: Number(el.power.value) || 0 }),
  );
  el.permanent.addEventListener('change', () =>
    update({ ...criteria, permanent: el.permanent.checked }),
  );
  el.old.addEventListener('change', () =>
    update({ ...criteria, old: el.old.checked }),
  );
  el.moreAreas.addEventListener('click', () => {
    areasLimit = Math.min(MAX_AREAS, areasLimit + PAGE_STEP);
    loadAreas();
  });
  el.statusFilter.addEventListener('change', () =>
    update({ ...criteria, status: el.statusFilter.value }),
  );
  el.radius.addEventListener('change', () =>
    update({ ...criteria, radiusKm: Number(el.radius.value) || 100 }),
  );
  el.clear.addEventListener('click', () => update(clearRefinements(criteria)));
  el.placeForm.addEventListener('submit', (event) => {
    event.preventDefault();
    findPlace(el.placeInput.value);
  });
  el.useLocation.addEventListener('click', useMyLocation);
  el.copyLink.addEventListener('click', copyLink);
  el.download.addEventListener('click', downloadCsv);
}

/* -------------------------------------------------------------- places */

function setPlace(place) {
  el.placeChoices.hidden = true;
  update({
    ...withGoal(criteria, 'near'),
    place,
    sort: criteria.goal === 'near' ? criteria.sort : 'distance',
  });
}

function placeNote(message) {
  el.placeNote.textContent = message;
  el.placeNote.hidden = !message;
}

async function findPlace(text) {
  const query = String(text ?? '').trim();
  if (!query) {
    placeNote('Type a town, or coordinates such as 40.59, -122.39.');
    return;
  }
  const point = parseCoordinates(query);
  if (point) {
    placeNote('');
    setPlace({
      ...point,
      label: `${point.lat.toFixed(3)}, ${point.lon.toFixed(3)}`,
    });
    return;
  }
  placeNote('Looking up the place…');
  let answer;
  try {
    const response = await ask(
      `${TOWNS_URL}?q=${encodeURIComponent(query.slice(0, 120))}`,
      { headers: { accept: 'application/json' } },
    );
    if (response.status === 429) {
      placeNote(
        'Too many place searches just now. Wait a minute, or type coordinates.',
      );
      return;
    }
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    answer = await response.json();
  } catch {
    placeNote(
      'Place search could not be reached. Type coordinates instead, or use your location.',
    );
    return;
  }
  const { towns, areas, wholeArea } = answer;
  if (wholeArea) {
    placeNote(
      `${areas[0].label} is a whole ${areas[0].state ? 'state or province' : 'country'}, not one place.`,
    );
    showChoices('Do you mean:', towns, areas);
    return;
  }
  if (!towns.length) {
    placeNote(
      `No town called “${query}” with more than 500 people. Check the spelling, try the nearest larger town, or type coordinates.`,
    );
    return;
  }
  placeNote('');
  setPlace(towns[0]);
  showChoices('Not the right place? Other matches:', towns.slice(1), areas);
}

/** Every fire in a state or country: a filter on the world, not a distance. */
function showArea({ country, state }) {
  el.placeChoices.hidden = true;
  placeNote('');
  update({
    ...clearRefinements(withGoal(criteria, 'world')),
    country,
    query: state ?? '',
  });
}

function showChoices(lead, towns, areas) {
  el.placeChoices.textContent = '';
  el.placeChoices.hidden = !towns.length && !areas.length;
  el.placeChoices.appendChild(make('span', '', lead));
  const choice = (label, choose) => {
    const button = make('button', '', label);
    button.type = 'button';
    button.addEventListener('click', choose);
    el.placeChoices.appendChild(button);
  };
  for (const area of areas)
    choice(`All fires in ${area.label}`, () => showArea(area));
  for (const town of towns) choice(town.label, () => setPlace(town));
}

function useMyLocation() {
  if (!navigator.geolocation) {
    placeNote(
      'This browser cannot share its location. Type a place or coordinates instead.',
    );
    return;
  }
  placeNote('Asking your browser for your location…');
  navigator.geolocation.getCurrentPosition(
    (position) => {
      placeNote('');
      setPlace({
        lat: Number(position.coords.latitude.toFixed(4)),
        lon: Number(position.coords.longitude.toFixed(4)),
        label: 'your location',
      });
    },
    () =>
      placeNote(
        'Your location is not available (permission refused or no fix). Type a place instead.',
      ),
    { timeout: 10_000, maximumAge: 300_000 },
  );
}

/* ------------------------------------------------------- fire weather */

/** Said when no forecast can be shown. The server keeps trying by itself. */
const NO_WEATHER =
  'No forecast to show yet. The server loads it from NOAA within two minutes of a start and tries again every five minutes if that fails.';

/** Where a place's fire weather comes from, in a sentence. */
function weatherSource({ source, run } = {}) {
  if (!run) return source ? `From ${source}.` : '';
  return `From NOAA’s worldwide forecast of ${run.slice(11, 16)} UTC, one value for each 28 km.`;
}

async function loadWeather(place) {
  const key = `${place.lat.toFixed(2)},${place.lon.toFixed(2)}`;
  if (weather.key === key && weather.state !== 'error') {
    drawWeather();
    return;
  }
  Object.assign(weather, { key, state: 'loading', card: null, message: '' });
  drawWeather();
  try {
    const response = await ask(
      `${WEATHER_URL}?latitude=${place.lat.toFixed(4)}&longitude=${place.lon.toFixed(4)}`,
      { headers: { accept: 'application/json' } },
    );
    if (weather.key !== key) return;
    if (response.status === 401 || response.status === 403)
      throw new Error('Fire weather needs you to be signed in.');
    if (!response.ok) throw new Error(NO_WEATHER);
    const body = await response.json();
    const card = describeFireWeather(body?.assessment);
    if (!card) throw new Error('Fire weather is unavailable for this place.');
    Object.assign(weather, {
      state: 'ready',
      card,
      trend: describeWeatherTrend(body?.assessment?.trend),
      stale: body?.status === 'stale',
      source: weatherSource(body),
    });
  } catch (error) {
    if (weather.key !== key) return;
    Object.assign(weather, {
      state: 'error',
      message: error?.message || 'Fire weather is unavailable right now.',
    });
  }
  drawWeather();
}

function drawWeather() {
  const box = el.weather;
  box.textContent = '';
  if (criteria.goal !== 'near' || !criteria.place || weather.state === 'idle') {
    box.hidden = true;
    return;
  }
  box.hidden = false;
  box.style.setProperty(
    '--wx',
    weather.card ? WEATHER_COLOURS[weather.card.level] : 'var(--dim)',
  );
  box.appendChild(
    make('h3', '', `Fire weather near ${criteria.place.label}, next 24 hours`),
  );
  if (weather.state === 'loading') {
    box.appendChild(make('p', 'note', 'Checking the forecast…'));
    return;
  }
  if (weather.state === 'error') {
    box.appendChild(make('p', 'note', weather.message));
    return;
  }
  const card = weather.card;
  const level = make('p', 'wx-level');
  const gauge = make('span', 'wx-gauge');
  gauge.setAttribute('aria-hidden', 'true');
  for (let i = 0; i < 5; i += 1)
    gauge.appendChild(make('i', i <= card.rank ? 'on' : ''));
  level.appendChild(gauge);
  level.appendChild(make('strong', '', card.label));
  box.appendChild(level);
  for (const line of card.lines) box.appendChild(make('p', '', line));
  if (weather.trend) box.appendChild(make('p', 'wx-trend', weather.trend));
  if (card.redFlagHours)
    box.appendChild(
      make(
        'p',
        '',
        `${card.redFlagHours} of the next 24 hours meet red-flag-style humidity and wind thresholds.`,
      ),
    );
  box.appendChild(
    make(
      'p',
      'note',
      `${weather.source} Weather only: how easily a fire could start and spread here. It does not say whether anything is burning (that is the list below), and it is not an official fire-danger rating. Follow local warnings.` +
        (weather.stale
          ? ' This forecast is from the last successful check.'
          : ''),
    ),
  );
}

/* ---------------------------------------------------------------- list */

/** What each open row was drawn from: the data's time and its official line. */
const drawnFrom = new WeakMap();

/**
 * Put rows in a list. Answers arrive one after another (fires, incidents,
 * official alerts) and each redraws the page, so a row someone has open is
 * left exactly as it is, with its cameras and satellite view running, until
 * the data behind it changes. The keyboard keeps its place too.
 * @param {HTMLElement} list
 * @param {Array<{id: string, from: string, build: (open: boolean) => HTMLElement}>} entries
 */
function drawList(list, entries) {
  const before = new Map(
    [...list.children].map((item) => [item.dataset.id, item]),
  );
  const focused = document.activeElement?.closest?.('li.row');
  const focusedId = focused && list.contains(focused) ? focused.dataset.id : '';
  const wanted = entries.map(({ id, from, build }) => {
    const old = before.get(id);
    const open = old?.querySelector('details')?.open === true;
    if (open && drawnFrom.get(old) === from) return old;
    const item = build(open);
    item.dataset.id = id;
    drawnFrom.set(item, from);
    return item;
  });
  const keep = new Set(wanted);
  for (const item of [...list.children]) if (!keep.has(item)) item.remove();
  let next = list.firstElementChild;
  for (const item of wanted) {
    if (item === next) next = next.nextElementSibling;
    else list.insertBefore(item, next);
  }
  if (!focusedId || list.contains(document.activeElement)) return;
  wanted
    .find((item) => item.dataset.id === focusedId)
    ?.querySelector('summary')
    ?.focus({ preventScroll: true });
}

function render() {
  const zones = payload?.zones ?? [];
  const context = { now: Date.now(), bands: bands(), watched };
  const shows = goalShows(criteria.goal);
  current = findFires(zones, criteria, context);
  showCriteria();
  showStates(zones);
  showCountries();
  drawStatus();
  drawWeather();
  drawPlaceCameras();
  drawWatchAlert();
  renderAreas(shows);

  el.incidentsSection.hidden = !shows.incidents;
  el.incidentsTitle.hidden = !shows.areas;
  drawGoalCounts();
  el.download.disabled = !(
    (shows.areas && areasPayload?.areas.length) ||
    (shows.incidents && current.rows.length)
  );
  const view = nearPlace()
    ? { point: criteria.place, altitudeM: placeAltitudeM(criteria.radiusKm) }
    : rowsView(
        shows.areas
          ? (areasPayload?.areas ?? []).map((area) => ({ zone: area }))
          : current.rows,
      );
  el.openGlobe.href = view
    ? globeLink(view.point, { altitudeM: view.altitudeM })
    : globeLink(WORLD_VIEW.point, WORLD_VIEW);

  if (!payload) {
    el.summary.textContent = loadFailed ? '' : 'Loading…';
    el.results.textContent = '';
    el.empty.hidden = !loadFailed;
    el.empty.textContent = loadFailed
      ? 'The US incident list is unavailable: the server could not reach the incident feed. It retries every five minutes.'
      : '';
    openFromHash();
    return;
  }

  const oldRecords = zones.filter(isOldRecord).length;
  el.oldCount.textContent = oldRecords ? ` (${number(oldRecords)})` : '';
  const total = zones.length - (criteria.old ? 0 : oldRecords);
  el.summary.textContent = describeView(criteria, {
    shown: current.rows.length,
    total,
    bands: bands(),
  });
  const hint = current.rows.length ? '' : emptyHint(criteria, { total });
  el.empty.textContent = hint;
  el.empty.hidden = !hint;

  drawList(
    el.results,
    current.rows.map((entry) => ({
      id: String(entry.zone.id ?? ''),
      from: `${payload.generatedAt}`,
      build: (open) => row(entry, open),
    })),
  );
  openFromHash();
}

/** Something the reader must not miss. */
const warning = (text) => make('strong', 'warning', text);

function drawStatus() {
  el.status.textContent = '';
  const parts = [];
  if (areasPayload) {
    parts.push(
      `${number(areasPayload.counts?.burning)} fire areas burning worldwide`,
      `newest satellite detection ${ago(areasPayload.dataTime)}`,
    );
    if (areasPayload.source?.stale)
      parts.push(
        warning('NASA is not answering, so this is the last good data'),
      );
    else if (Date.now() - areasPayload.dataTime > LATE_MS)
      parts.push(warning('new satellite data is late'));
  } else if (areasFailed)
    parts.push(warning('worldwide satellite fires unavailable right now'));
  else parts.push('loading worldwide fires…');
  if (!payload) {
    parts.push(
      loadFailed
        ? warning('US incident list unavailable right now')
        : 'loading US incidents…',
    );
  } else {
    const active = payload.zones.filter((zone) => !isOldRecord(zone)).length;
    parts.push(
      `${number(active)} active US ${active === 1 ? 'incident' : 'incidents'}`,
    );
    const perimeters = payload.conditions?.perimeters;
    if (finite(perimeters?.fetchedAt))
      parts.push(`incident feed read ${ago(perimeters.fetchedAt)}`);
    if (payload.conditions?.wind?.status !== 'ok')
      parts.push('wind data unavailable');
    if (payload.stale || perimeters?.stale)
      parts.push(warning('showing the last good list'));
    if (payload.counts?.truncated)
      parts.push(`top ${number(payload.zones.length)} shown`);
  }
  parts.forEach((part, index) => {
    if (index) el.status.append(' · ');
    el.status.append(part);
  });
  if (waiting || areasWaiting) {
    el.status.appendChild(document.createTextNode(' · newer data is ready'));
    const button = make('button', '', 'Update the list');
    button.type = 'button';
    button.addEventListener('click', () => {
      payload = waiting ?? payload;
      waiting = null;
      if (areasWaiting) areasPayload = areasWaiting;
      areasWaiting = null;
      render();
    });
    el.status.appendChild(button);
  }
}

/** The number on each goal: worldwide counts come from the server. */
function goalCountText(goal, zones, context) {
  const counts = areasPayload?.counts;
  const areas = (count) =>
    finite(count) ? `${number(count)} ${count === 1 ? 'area' : 'areas'}` : '';
  if (goal === 'world') return areas(counts?.burning);
  if (goal === 'growing')
    return counts?.byStatus
      ? areas(
          RISING_STATUSES.reduce(
            (sum, status) => sum + (counts.byStatus[status] ?? 0),
            0,
          ),
        )
      : '';
  if (goal === 'cameras') return areas(counts?.withCameras);
  const parts = [];
  if (goal === 'near') {
    if (!criteria.place) return 'choose a place';
    if (criteria.goal !== 'near' || areasPayload?.key !== areasKey) return '';
    parts.push(areas(counts?.matched));
  }
  if (goal === 'watched' && watchedAreas.length)
    parts.push(areas(watchedAreas.length));
  if (payload) {
    const counted = findFires(zones, withGoal(criteria, goal), context);
    if (!goalShows(goal).areas || counted.rows.length)
      parts.push(fireCount(counted.rows.length));
  }
  return parts.join(' · ');
}

function drawGoalCounts() {
  const zones = payload?.zones ?? [];
  const context = { now: Date.now(), bands: bands(), watched };
  for (const goal of GOAL_IDS) {
    const slot = document.querySelector(`[data-count="${goal}"]`);
    if (slot) slot.textContent = goalCountText(goal, zones, context);
  }
}

/* ------------------------------------------------------- fire areas */

/**
 * The request behind this view, or null when there is nothing to ask for. The
 * server filters and orders every fire in the world and sends the first page.
 */
function areasQuery({ csv = false } = {}) {
  const params = new URLSearchParams();
  if (criteria.goal === 'watched') {
    if (!watchedAreas.length) return null;
    params.set('watch', watchParameter(watchedAreas));
  }
  if (criteria.goal === 'near') {
    if (!criteria.place) return null;
    params.set('lat', criteria.place.lat.toFixed(4));
    params.set('lon', criteria.place.lon.toFixed(4));
    params.set('r', String(criteria.radiusKm));
    params.set('quiet', '1');
  }
  if (criteria.status) params.set('status', criteria.status);
  else if (criteria.goal === 'growing')
    params.set('status', RISING_STATUSES.join(','));
  if (criteria.goal === 'cameras') params.set('cameras', '1');
  if (criteria.country) params.set('country', criteria.country);
  if (criteria.minPower > 0) params.set('minPower', String(criteria.minPower));
  if (criteria.query) params.set('q', criteria.query);
  if (criteria.permanent) params.set('permanent', '1');
  params.set('sort', effectiveSort(criteria.sort, 'areas', nearPlace()));
  if (csv) params.set('format', 'csv');
  else params.set('limit', String(areasLimit));
  return `${AREAS_URL}?${params}`;
}

/** Load the fire areas the current view needs, unless they are fresh. */
async function loadAreas({ force = false } = {}) {
  const query = goalShows(criteria.goal).areas ? areasQuery() : null;
  // Even with no list to show, the worldwide counts at the top need reading.
  const url = query ?? `${AREAS_URL}?limit=1`;
  if (!force && url === areasKey && Date.now() - areasLoadedAt < REFRESH_MS)
    return;
  areasKey = url;
  try {
    const response = await ask(url, {
      headers: { accept: 'application/json' },
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const answer = await response.json();
    if (url !== areasKey) return;
    if (!Array.isArray(answer?.areas)) throw new Error('malformed response');
    const value = { ...answer, areas: query ? answer.areas : [], key: url };
    for (const area of value.areas)
      if (!openedWith.has(area.id)) openedWith.set(area.id, area.lastSeen);
    areasFailed = false;
    areasLoadedAt = Date.now();
    // Just after a server start the camera lists are still being read.
    clearTimeout(loadAreas.again);
    if (answer.counts?.withCameras === null)
      loadAreas.again = setTimeout(() => loadAreas({ force: true }), 15_000);
    // Never pull the list out from under someone reading an open fire.
    if (
      areasPayload?.key === url &&
      areasPayload.generatedAt !== value.generatedAt &&
      el.areas.querySelector('details[open]')
    ) {
      areasWaiting = value;
      drawStatus();
      return;
    }
    areasPayload = value;
    areasWaiting = null;
  } catch {
    if (url !== areasKey) return;
    // What is on screen answers another question now, so it cannot stay.
    if (areasPayload && areasPayload.key !== url)
      areasPayload = { ...areasPayload, areas: [], key: url, failed: true };
    areasFailed = !areasPayload || areasPayload.failed === true;
  }
  render();
}

/** The areas the person follows, wherever they are in the world. */
async function loadFollowed() {
  if (!watchedAreas.length) {
    followed = null;
    return;
  }
  try {
    const response = await ask(
      `${AREAS_URL}?limit=${watchedAreas.length}&watch=${encodeURIComponent(watchParameter(watchedAreas))}`,
      { headers: { accept: 'application/json' } },
    );
    if (!response.ok) return;
    const answer = await response.json();
    const byId = new Map((answer.areas ?? []).map((area) => [area.id, area]));
    followed = new Map(
      (answer.followed ?? []).map((entry) => [
        entry.id,
        byId.get(entry.areaId) ?? null,
      ]),
    );
    // Entries saved before this version have no baseline yet: take it now.
    let changed = false;
    watchedAreas = watchedAreas.map((entry) => {
      const area = followed.get(entry.id);
      if (finite(entry.lastSeen) || !area) return entry;
      changed = true;
      return { ...entry, lastSeen: area.lastSeen, status: area.status };
    });
    if (changed) writeWatchedAreas();
    drawWatchAlert();
    if (criteria.goal === 'watched') renderAreas(goalShows('watched'));
  } catch {
    /* the alert is extra; the list itself reports a failure */
  }
}

function renderAreas(shows) {
  el.areasSection.hidden = !shows.areas;
  if (!shows.areas) return;
  const loading = areasPayload ? areasPayload.key !== areasKey : !areasFailed;
  el.areas.setAttribute('aria-busy', String(loading));
  if (areasFailed || !areasPayload) {
    el.areasSummary.textContent = areasFailed ? '' : 'Loading worldwide fires…';
    el.areasEmpty.hidden = !areasFailed;
    el.areasEmpty.textContent = areasFailed
      ? 'Worldwide satellite fires are unavailable: the server did not answer or could not read NASA FIRMS. It retries every five minutes.'
      : '';
    el.areas.textContent = '';
    el.moreAreas.hidden = true;
    return;
  }
  if (loading) {
    el.areasSummary.textContent = 'Loading…';
    el.areasEmpty.hidden = true;
    return;
  }
  const areas = areasPayload.areas;
  const matched = areas.length ? (areasPayload.counts?.matched ?? 0) : 0;
  const needsPlace = criteria.goal === 'near' && !criteria.place;
  const gone =
    criteria.goal === 'watched' && !refinementCount(criteria)
      ? watchedAreas.filter((entry) => followed?.get(entry.id) === null)
      : [];
  el.areasSummary.textContent =
    needsPlace || (!areas.length && !gone.length)
      ? ''
      : describeAreasView(criteria, { shown: areas.length, total: matched });
  const hint =
    areas.length || gone.length
      ? ''
      : areaEmptyHint(criteria, {
          total: areasPayload.counts?.burning,
          camerasKnown: areasPayload.counts?.withCameras !== null,
        });
  el.areasEmpty.textContent = hint;
  el.areasEmpty.hidden = !hint;
  const official = (area) => {
    const match = officialNear(area.centroid, officialIncidents);
    return match ? officialText(match.incident) : '';
  };
  drawList(el.areas, [
    ...areas.map((area) => ({
      id: area.id,
      from: `${areasPayload.generatedAt} ${official(area)}`,
      build: (open) => areaRow(area, open),
    })),
    ...gone.map((entry) => ({
      id: entry.id,
      from: '',
      build: () => goneRow(entry),
    })),
  ]);
  const more = matched > areas.length && areas.length < MAX_AREAS;
  el.moreAreas.hidden = !more;
  if (more)
    el.moreAreas.textContent = `Show ${number(Math.min(PAGE_STEP, matched - areas.length, MAX_AREAS - areas.length))} more`;
}

/** A followed place where nothing burns any more. */
function goneRow(entry) {
  const item = make('li', 'row area gone');
  const text = make('span', 'main');
  text.append(
    make('span', 'name', entry.label),
    make(
      'span',
      'why',
      'No heat seen here for two days: out, or too small or cloudy to see.',
    ),
  );
  const stop = make('button', '', 'Stop following');
  stop.type = 'button';
  stop.addEventListener('click', () => {
    watchedAreas = watchedAreas.filter((other) => other !== entry);
    writeWatchedAreas();
    loadAreas({ force: true });
  });
  item.append(text, stop);
  return item;
}

/** The week at a glance: one bar per half-day of satellite passes. */
function sparkline(history) {
  const chart = make('span', 'chart spark');
  for (const bar of historyBars(history)) {
    const slot = make('i', bar.value === null ? 'none' : '');
    if (bar.value !== null) {
      const mark = make('b', bar.day ? 'day' : 'night');
      mark.style.height =
        bar.value > 0 ? `${Math.max(6, bar.height * 100)}%` : '1px';
      slot.appendChild(mark);
    }
    chart.appendChild(slot);
  }
  return chart;
}

/** A round number at or above a value, for the top of the scale. */
function roundCeiling(value) {
  if (!(value > 0)) return 1;
  const power = 10 ** Math.floor(Math.log10(value));
  return [1, 2, 3, 5, 10].map((n) => n * power).find((top) => top >= value);
}

/** The same week, large enough to read, with its numbers one click away. */
function weekChart(area) {
  const bars = historyBars(area.history);
  const figure = make('figure', 'week');
  if (!bars.length) return figure;
  const top = roundCeiling(Math.max(...bars.map((bar) => bar.value ?? 0)));
  // Passes are grouped by local solar time, so the days are local too.
  const local = (ms) => new Date(ms + area.centroid.lon * 240_000);
  const dayName = (bar) =>
    local(bar.from).toLocaleDateString('en-GB', {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      timeZone: 'UTC',
    });
  const passes = (bar) =>
    bar.day
      ? `${dayName(bar)}, afternoon passes`
      : `Night after ${dayName(bar)}`;
  const reading = (bar) =>
    bar.value === null
      ? 'no satellite data'
      : bar.value === 0
        ? 'nothing seen'
        : `${number(bar.value, bar.value < 10 ? 1 : 0)} MW`;

  const caption = make('figcaption');
  caption.append(
    make('strong', '', 'Fire power per satellite pass, past week'),
    make('span', 'key day', 'Afternoon'),
    make('span', 'key night', 'Night'),
  );
  const plot = make('div', 'week-plot');
  plot.setAttribute('role', 'img');
  plot.setAttribute('aria-label', describeHistory(area.history));
  plot.append(
    make('span', 'week-top', `${number(top, top < 10 ? 1 : 0)} MW`),
    make('span', 'week-zero', '0'),
  );
  const latest = [...bars].reverse().find((bar) => bar.value !== null);
  const hint =
    'Compare afternoon with afternoon and night with night: fires burn harder by day.';
  const readout = make('p', 'week-readout', hint);
  const slots = make('div', 'week-bars');
  for (const bar of bars) {
    const slot = make('div', bar.value === null ? 'slot none' : 'slot');
    if (bar.value !== null) {
      const mark = make('b', bar.day ? 'day' : 'night');
      mark.style.height =
        bar.value > 0 ? `${Math.max(1.5, (bar.value / top) * 100)}%` : '1px';
      slot.appendChild(mark);
    }
    slot.title = `${passes(bar)}: ${reading(bar)}`;
    slot.addEventListener('pointerenter', () => {
      readout.textContent = `${passes(bar)}: ${reading(bar)}${bar === latest ? ' (latest)' : ''}`;
    });
    slots.appendChild(slot);
  }
  slots.addEventListener('pointerleave', () => {
    readout.textContent = hint;
  });
  plot.appendChild(slots);
  const days = make('div', 'week-days');
  for (const bar of bars)
    days.appendChild(
      make(
        'span',
        '',
        bar.day
          ? local(bar.from).toLocaleDateString('en-GB', {
              weekday: 'short',
              timeZone: 'UTC',
            })
          : '',
      ),
    );
  const numbers = make('details', 'week-table');
  numbers.appendChild(make('summary', '', 'Show the numbers'));
  const table = make('table');
  const head = make('tr');
  head.append(make('th', '', 'Passes'), make('th', '', 'Per pass'));
  table.appendChild(head);
  for (const bar of bars) {
    const line = make('tr');
    line.append(make('td', '', passes(bar)), make('td', '', reading(bar)));
    table.appendChild(line);
  }
  numbers.appendChild(table);
  figure.append(caption, plot, days, readout, numbers);
  return figure;
}

function sinceOpened(area) {
  const before = openedWith.get(area.id);
  return finite(before) && finite(area.lastSeen) && area.lastSeen > before
    ? `Seen again since you opened this page: ${ago(area.lastSeen)}`
    : '';
}

function areaRow(area, open) {
  const now = Date.now();
  const historyFrom = areasPayload?.source?.historyFrom ?? null;
  const item = make('li', 'row area');
  const details = document.createElement('details');
  const summary = document.createElement('summary');
  const permanent = area.kind === 'permanent';
  const status = make(
    'span',
    'band',
    permanent
      ? 'PERMANENT HEAT'
      : (AREA_STATUS_LABELS[area.status] ?? area.status).toUpperCase(),
  );
  status.style.setProperty(
    '--band',
    permanent ? '#9aabba' : (STATUS_COLOURS[area.status] ?? '#9aabba'),
  );
  const main = make('span', 'main');
  const name = make('span', 'name', areaName(area));
  const star = make('span', 'star', '★');
  star.setAttribute('role', 'img');
  star.setAttribute('aria-label', 'on your watchlist');
  star.hidden = !matchesWatched(area, watchedAreas);
  name.appendChild(star);
  main.appendChild(name);
  main.appendChild(
    make('span', 'why', areaStatusText(area, now, { historyFrom })),
  );
  main.appendChild(
    make(
      'span',
      'meta',
      areaFacts(area, { now, distanceKm: area.distanceKm ?? null }),
    ),
  );
  const ahead = areaWeatherText(area.weather);
  if (ahead) {
    const line = make('span', 'wx-line', ahead);
    line.style.setProperty('--wx', WEATHER_COLOURS[area.weather.danger]);
    main.appendChild(line);
  }
  const live = sinceOpened(area);
  if (live) main.appendChild(make('span', 'live', live));
  const official = officialNear(area.centroid, officialIncidents);
  if (official)
    main.appendChild(
      make('span', 'official', `Official: ${officialText(official.incident)}`),
    );
  if (area.cameras > 0)
    main.appendChild(
      make(
        'span',
        'cams-near',
        `${number(area.cameras)} live public ${area.cameras === 1 ? 'camera' : 'cameras'} in reach`,
      ),
    );
  const chart = sparkline(area.history);
  chart.setAttribute('role', 'img');
  chart.setAttribute('aria-label', describeHistory(area.history));
  chart.title = describeHistory(area.history);
  summary.append(status, main, chart);
  details.appendChild(summary);
  const detail = make('div', 'detail');
  details.appendChild(detail);
  details.addEventListener('toggle', () => {
    if (details.open && !detail.childElementCount)
      fillAreaDetail(area, detail, star);
  });
  if (open) {
    details.open = true;
    fillAreaDetail(area, detail, star);
  }
  item.appendChild(details);
  return item;
}

function utc(ms) {
  return `${new Date(ms).toISOString().slice(0, 16).replace('T', ' ')} UTC`;
}

function fillAreaDetail(area, detail, star) {
  const actions = make('div', 'row-actions');
  const watching = () => matchesWatched(area, watchedAreas);
  const watch = make('button', '', watching() ? 'Unwatch' : 'Watch');
  watch.type = 'button';
  watch.addEventListener('click', () => {
    watchedAreas = toggleWatchArea(watchedAreas, area);
    writeWatchedAreas();
    const on = watching();
    watch.textContent = on ? 'Unwatch' : 'Watch';
    star.hidden = !on;
    flash(on ? 'Following this fire area' : 'Stopped following this fire area');
    drawGoalCounts();
    loadFollowed();
  });
  const space = make('button', '', 'View from space');
  space.type = 'button';
  space.addEventListener('click', async () => {
    space.hidden = true;
    let points = null;
    try {
      const response = await ask(
        `${AREAS_URL}/area?id=${encodeURIComponent(area.id)}`,
        { headers: { accept: 'application/json' } },
      );
      if (response.ok) points = (await response.json())?.area?.points ?? null;
    } catch {
      points = null;
    }
    locationView(
      {
        name: areaName(area),
        centroid: area.centroid,
        bounds: area.bounds,
        outline: null,
        points: points ?? [],
        since: area.since,
      },
      detail,
    );
  });
  const globe = make('a', '', 'Open on the 3D map');
  globe.href = globeLink(area.centroid, {
    altitudeM: areaAltitudeM(area),
    cameras: area.cameras,
  });
  const share = make('button', '', 'Copy link to this fire');
  share.type = 'button';
  share.addEventListener('click', () =>
    copyText(
      `${location.origin}${location.pathname}${encodeCriteria({
        ...defaultCriteria(),
        goal: 'near',
        sort: 'distance',
        radiusKm: 25,
        permanent: area.kind === 'permanent',
        place: { ...area.centroid, label: areaName(area) },
      })}#${area.id}`,
    ),
  );
  actions.append(watch, space, globe, share);
  detail.appendChild(actions);

  detail.appendChild(make('h3', '', 'How it is changing'));
  const parts = make('div', 'parts');
  const part = (value, label) => {
    const box = make('div', 'part');
    box.appendChild(make('strong', '', value));
    box.appendChild(document.createTextNode(label));
    parts.appendChild(box);
  };
  const mw = (value) =>
    finite(value) ? `${number(value, value < 10 ? 1 : 0)} MW` : '—';
  part(mw(area.powerMw), 'Fire power per satellite pass, latest day and night');
  part(mw(area.powerPrevMw), 'The same passes one day earlier');
  part(
    finite(area.changePct) ? signed(area.changePct) : '—',
    finite(area.changePct) && Array.isArray(area.changeRangePct)
      ? `Change. The true value is likely between ${signed(area.changeRangePct[0])} and ${signed(area.changeRangePct[1])}`
      : 'Change: too few readings on both days for a percentage',
  );
  if (area.latestPass)
    part(
      mw(area.latestPass.powerMw),
      `Latest pass: ${area.latestPass.satellite}, ${utc(area.latestPass.at)}, ${number(area.latestPass.detections)} ${area.latestPass.detections === 1 ? 'detection' : 'detections'}`,
    );
  detail.append(parts, weekChart(area));
  detail.appendChild(
    make(
      'p',
      '',
      `First seen ${utc(area.firstSeen)}, last seen ${utc(area.lastSeen)}. Burning ${number(area.cells)} ${area.cells === 1 ? 'square' : 'squares'} of about 5 km (${number(area.cellsPrev)} the day before). Centre ${area.centroid.lat.toFixed(3)}, ${area.centroid.lon.toFixed(3)}. Area ID ${area.id}.`,
    ),
  );
  detail.appendChild(
    make(
      'p',
      '',
      area.kind === 'permanent'
        ? 'Most of this heat comes from the same spot on at least five of the last seven days, or from open sea: usually a volcano, gas flare, mine or factory rather than a wildfire.'
        : 'Satellite heat, not a confirmed wildfire: crop and land-clearing burns also show. Cloud or thick smoke can hide a fire.',
    ),
  );
  const official = officialNear(area.centroid, officialIncidents);
  if (official) {
    const { incident } = official;
    detail.appendChild(make('h3', '', 'What the fire service says'));
    const updated = Date.parse(incident.updated ?? '');
    const line = make(
      'p',
      '',
      `${incident.title} (${Math.round(official.km)} km from the satellite centre): ${officialText(incident)}${finite(updated) ? `, updated ${ago(updated)}` : ''}. `,
    );
    const link = make('a', '', 'Official incident information');
    link.href = incident.link;
    link.target = '_blank';
    link.rel = 'noopener';
    line.appendChild(link);
    detail.appendChild(line);
  }
  detail.appendChild(make('h3', '', 'Fire weather here, next 24 hours'));
  const weatherBox = make('div', 'weather');
  weatherBox.appendChild(make('p', 'note', 'Checking the forecast…'));
  detail.appendChild(weatherBox);
  drawWeatherHere(area.centroid, weatherBox);
  detail.appendChild(make('h3', '', 'Live cameras'));
  const camsNote = make('p', 'cam-note', 'Looking for cameras in reach…');
  const cams = make('div', 'cams');
  detail.append(camsNote, cams);
  showCameras(area.centroid, cams, camsNote);
}

/** The fire weather where an area burns: facts, not a forecast of the fire. */
async function drawWeatherHere(point, host) {
  let body = null;
  try {
    const response = await ask(
      `${WEATHER_URL}?latitude=${point.lat.toFixed(4)}&longitude=${point.lon.toFixed(4)}`,
      { headers: { accept: 'application/json' } },
    );
    if (response.ok) body = await response.json();
  } catch {
    body = null;
  }
  const assessment = body?.assessment ?? null;
  const card = describeFireWeather(assessment);
  host.textContent = '';
  if (!card) {
    host.appendChild(make('p', 'note', NO_WEATHER));
    return;
  }
  host.style.setProperty('--wx', WEATHER_COLOURS[card.level]);
  const level = make('p', 'wx-level');
  const gauge = make('span', 'wx-gauge');
  gauge.setAttribute('aria-hidden', 'true');
  for (let i = 0; i < 5; i += 1)
    gauge.appendChild(make('i', i <= card.rank ? 'on' : ''));
  level.append(gauge, make('strong', '', card.label));
  host.appendChild(level);
  const trend = describeWeatherTrend(assessment.trend);
  if (trend) host.appendChild(make('p', 'wx-trend', trend));
  for (const line of card.lines) host.appendChild(make('p', '', line));
  host.appendChild(
    make(
      'p',
      'note',
      `${weatherSource(body)} This is the weather, not a forecast of the fire: in 26,700 next-day comparisons, fires with rising fire weather burned harder no more often than others. Trust the direction more than the percentage, which runs high.`,
    ),
  );
}

/** Official incidents from every agency feed the server knows. */
async function loadAlerts() {
  try {
    const response = await ask(ALERTS_URL, {
      headers: { accept: 'application/json' },
    });
    if (!response.ok) return;
    const body = await response.json();
    officialIncidents = Array.isArray(body?.incidents) ? body.incidents : [];
    render();
  } catch {
    /* official alerts are context; the page works without them */
  }
}

/** Followed areas where something happened since the person last looked. */
function drawWatchAlert() {
  const box = el.watchAlert;
  box.textContent = '';
  const changed = [];
  for (const entry of followed ? watchedAreas : []) {
    if (!followed.has(entry.id)) continue;
    const area = followed.get(entry.id);
    const news = watchNews(entry, area);
    if (news) changed.push({ entry, area, news });
  }
  document.title = changed.length
    ? `(${changed.length}) Wildfire Watch`
    : 'Wildfire Watch';
  box.hidden = !changed.length;
  if (!changed.length) return;
  box.appendChild(
    make(
      'strong',
      '',
      `${changed.length} of the fires you follow ${changed.length === 1 ? 'has' : 'have'} news: `,
    ),
  );
  box.appendChild(
    document.createTextNode(
      changed.map(({ entry, news }) => `${entry.label} (${news})`).join(', '),
    ),
  );
  const show = make('button', '', 'Show them');
  show.type = 'button';
  show.addEventListener('click', () => update(withGoal(criteria, 'watched')));
  const seen = make('button', '', 'Mark as seen');
  seen.type = 'button';
  seen.addEventListener('click', () => {
    watchedAreas = watchedAreas.map((entry) => {
      const hit = changed.find((item) => item.entry === entry);
      if (!hit) return entry;
      return hit.area
        ? { ...entry, lastSeen: hit.area.lastSeen, status: hit.area.status }
        : { ...entry, status: null };
    });
    writeWatchedAreas();
    drawWatchAlert();
  });
  if (criteria.goal !== 'watched') box.appendChild(show);
  box.appendChild(seen);
}

function placeText(zone) {
  const code = stateCode(zone);
  const parts = [];
  if (zone.county)
    parts.push(
      /county|parish|borough/i.test(zone.county)
        ? zone.county
        : `${zone.county} County`,
    );
  if (code) parts.push(stateName(code));
  return parts.join(', ');
}

function metaText(entry) {
  const zone = entry.zone;
  const parts = [];
  const where = placeText(zone);
  if (where) parts.push(where);
  if (finite(zone.acres))
    parts.push(`${number(zone.acres, zone.acres < 10 ? 1 : 0)} acres`);
  if (zone.category === 'RX') parts.push('prescribed burn');
  if (finite(zone.containedPct))
    parts.push(`${Math.round(zone.containedPct)}% contained`);
  if (finite(entry.distanceKm))
    parts.push(
      `${number(entry.distanceKm, entry.distanceKm < 10 ? 1 : 0)} km away`,
    );
  // Counted from now: the list on screen may be hours old.
  parts.push(
    ageText(
      finite(zone.updatedAt)
        ? (Date.now() - zone.updatedAt) / 3_600_000
        : zone.ageHours,
    ),
  );
  return parts.join(' · ');
}

function row(entry, open) {
  const zone = entry.zone;
  const item = make('li', 'row');
  const details = document.createElement('details');
  const summary = document.createElement('summary');

  const band = make('span', 'band', String(zone.bandLabel ?? zone.band ?? '—'));
  band.style.setProperty('--band', safeColour(zone.bandColour));
  const score = make(
    'span',
    'score',
    finite(zone.score) ? String(Math.round(zone.score)) : '—',
  );
  score.setAttribute(
    'aria-label',
    `risk score ${finite(zone.score) ? Math.round(zone.score) : 'unknown'} of 100`,
  );
  const main = make('span', 'main');
  const name = make('span', 'name', String(zone.name ?? 'Unnamed fire'));
  const star = make('span', 'star', '★');
  star.setAttribute('aria-label', 'on your watchlist');
  star.hidden = !watched.has(zone.id);
  name.appendChild(star);
  main.appendChild(name);
  main.appendChild(make('span', 'meta', metaText(entry)));
  const reasons = Array.isArray(zone.reasons) ? zone.reasons : [];
  const why = [heatText(zone), ...reasons].filter(Boolean).slice(0, 3);
  if (why.length) main.appendChild(make('span', 'why', why.join(' · ')));
  summary.append(band, score, main);
  details.appendChild(summary);

  const detail = make('div', 'detail');
  details.appendChild(detail);
  // Build the inside only when opened: a long list stays light.
  details.addEventListener('toggle', () => {
    if (details.open && !detail.childElementCount)
      fillDetail(zone, detail, star);
  });
  if (open) {
    details.open = true;
    fillDetail(zone, detail, star);
  }
  item.appendChild(details);
  return item;
}

function fillDetail(zone, detail, star) {
  const actions = make('div', 'row-actions');
  const watch = make('button', '', watched.has(zone.id) ? 'Unwatch' : 'Watch');
  watch.type = 'button';
  watch.addEventListener('click', () => {
    watched = toggleWatch(watched, zone.id);
    writeWatched();
    const on = watched.has(zone.id);
    watch.textContent = on ? 'Unwatch' : 'Watch';
    star.hidden = !on;
    flash(on ? 'Added to your watchlist' : 'Removed from your watchlist');
    drawGoalCounts();
  });
  const locate = make('button', '', 'View location');
  locate.type = 'button';
  locate.addEventListener('click', () => {
    locate.hidden = true;
    locationView(zone, detail);
  });
  actions.append(watch, locate);
  if (zone.centroid && finite(zone.centroid.lat) && finite(zone.centroid.lon)) {
    const globe = make('a', '', 'Open on the 3D map');
    globe.href = globeLink(zone.centroid, { altitudeM: fireAltitudeM(zone) });
    actions.appendChild(globe);
  }
  detail.appendChild(actions);

  detail.appendChild(make('h3', '', 'Why this score'));
  const list = make('ul');
  for (const reason of Array.isArray(zone.reasons) ? zone.reasons : [])
    list.appendChild(make('li', '', String(reason)));
  detail.appendChild(list);

  detail.appendChild(
    make('h3', '', 'How the score is built (each part 0–100)'),
  );
  const parts = make('div', 'parts');
  for (const [key, label, weight] of PART_LABELS) {
    const part = make('div', 'part');
    const value = zone.components?.[key];
    part.appendChild(
      make('strong', '', finite(value) ? String(Math.round(value)) : '—'),
    );
    part.appendChild(document.createTextNode(`${label} · weight ${weight}`));
    parts.appendChild(part);
  }
  detail.appendChild(parts);

  const exposure = zone.exposureDetail;
  if (exposure) {
    const bits = [];
    bits.push(
      `${exposure.withinRadius ?? 0} datacenter or dam site${exposure.withinRadius === 1 ? '' : 's'} within 25 km`,
    );
    if (finite(exposure.nearestKm))
      bits.push(`nearest ${number(exposure.nearestKm, 1)} km`);
    if (exposure.downwind) bits.push(`${exposure.downwind} downwind`);
    detail.appendChild(make('p', '', `Infrastructure: ${bits.join(' · ')}.`));
  }
  if (zone.wind && finite(zone.wind.speedMs))
    detail.appendChild(
      make(
        'p',
        '',
        `Wind at the fire: ${number(zone.wind.speedMs, 1)} m/s (${number(zone.wind.speedMs * 3.6, 0)} km/h).`,
      ),
    );
  const missing = (Array.isArray(zone.flags) ? zone.flags : []).map(
    (flag) => FLAG_TEXT[flag] ?? String(flag).replace(/-/g, ' '),
  );
  detail.appendChild(
    make(
      'p',
      '',
      `${EVIDENCE_TEXT[zone.confidence] ?? 'Evidence unknown'}${missing.length ? `. Missing: ${missing.join(', ')}` : ''}. Risk index v${zone.riskVersion ?? payload?.riskVersion ?? '?'}.`,
    ),
  );
}

let hashOpened = false;
function openFromHash() {
  if (hashOpened) return;
  let id = '';
  try {
    id = decodeURIComponent((location.hash || '').replace(/^#/, ''));
  } catch {
    return;
  }
  if (!id) return;
  for (const item of document.querySelectorAll(
    '#areas li.row, #results li.row',
  )) {
    if (item.dataset.id !== id) continue;
    hashOpened = true;
    const details = item.querySelector('details');
    if (details) details.open = true;
    item.scrollIntoView({ block: 'start' });
    return;
  }
}

/* ------------------------------------------------------- share, export */

async function copyText(url) {
  try {
    await navigator.clipboard.writeText(url);
    flash('Link copied');
  } catch {
    window.prompt('Copy this link:', url);
  }
}

function copyLink() {
  return copyText(
    `${location.origin}${location.pathname}${encodeCriteria(criteria)}`,
  );
}

/** Every matching fire area from the server, and the US list from the page. */
function downloadCsv() {
  const shows = goalShows(criteria.goal);
  const saved = [];
  if (shows.areas && areasPayload?.areas.length) {
    const link = make('a');
    link.href = areasQuery({ csv: true });
    link.download = '';
    document.body.appendChild(link);
    link.click();
    link.remove();
    const count = areasPayload.counts?.matched ?? areasPayload.areas.length;
    saved.push(`${number(count)} fire ${count === 1 ? 'area' : 'areas'}`);
  }
  if (shows.incidents && payload && current.rows.length) {
    saveCsv(
      toCsv(current.rows, {
        generatedAt: payload.generatedAt,
        riskVersion: payload.riskVersion,
        heatKnown: payload.conditions?.heat?.status === 'ok',
      }),
      csvFileName(criteria, Date.now()),
    );
    saved.push(
      `${number(current.rows.length)} US ${current.rows.length === 1 ? 'incident' : 'incidents'}`,
    );
  }
  if (saved.length) flash(`Saving ${saved.join(' and ')}`);
}

function saveCsv(csv, fileName) {
  // The byte-order mark makes spreadsheet programs read the file as UTF-8.
  const blob = new Blob(['\ufeff', csv], { type: 'text/csv;charset=utf-8' });
  const link = make('a');
  link.href = URL.createObjectURL(blob);
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
}

/* ------------------------------------------------------- the location view */

function isoDay(date) {
  return date.toISOString().slice(0, 10);
}

function todayUtc() {
  return isoDay(new Date());
}

function shiftDay(day, delta) {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + delta);
  return isoDay(date);
}

function paddedBounds(zone) {
  const box = zone.bounds;
  if (!box) return null;
  const span = Math.max(box.east - box.west, box.north - box.south);
  const pad = Math.max(0.02, span * 0.35);
  return {
    west: box.west - pad,
    south: box.south - pad,
    east: box.east + pad,
    north: box.north + pad,
  };
}

function gibsUrl(bounds, day, layerId, format) {
  const box = [bounds.west, bounds.south, bounds.east, bounds.north]
    .map((value) => value.toFixed(5))
    .join(',');
  const params = [
    'SERVICE=WMS',
    'VERSION=1.1.1',
    'REQUEST=GetMap',
    `LAYERS=${encodeURIComponent(layerId)}`,
    'SRS=EPSG:4326',
    `BBOX=${box}`,
    `WIDTH=${IMAGERY.width}`,
    `HEIGHT=${IMAGERY.height}`,
    `FORMAT=${encodeURIComponent(format)}`,
    `TIME=${encodeURIComponent(day)}`,
  ];
  if (format === 'image/png') params.push('TRANSPARENT=TRUE');
  return `${IMAGERY.gibs}?${params.join('&')}`;
}

/** Where ALERTCalifornia's lookouts can see: the state and its borders. */
function nearCalifornia(point) {
  return (
    finite(point?.lat) &&
    finite(point?.lon) &&
    point.lat > 32 &&
    point.lat < 43 &&
    point.lon > -125 &&
    point.lon < -114
  );
}

function outlinePoints(zone, bounds) {
  const ring = zone.outline;
  if (!Array.isArray(ring) || ring.length < 3) return '';
  return ring
    .map(([lon, lat]) => {
      const x =
        ((lon - bounds.west) / (bounds.east - bounds.west)) * IMAGERY.width;
      const y =
        ((bounds.north - lat) / (bounds.north - bounds.south)) * IMAGERY.height;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
}

/** Cameras in reach of a point, or null when no list could be read. */
async function camerasNear(point, limit) {
  try {
    const response = await ask(
      `${CAMERAS_URL}?lat=${point.lat.toFixed(4)}&lon=${point.lon.toFixed(4)}&limit=${limit}`,
      { headers: { accept: 'application/json' } },
    );
    const answer = response.ok ? await response.json() : null;
    return Array.isArray(answer?.cameras) ? answer : null;
  } catch {
    return null;
  }
}

/**
 * The nearest live public cameras to a point, those facing it first. Pictures
 * refresh every 30 s while they are in view, and every 10 s for the one that
 * fills the screen. `place` is the name of a place looked at without a fire.
 */
async function showCameras(point, host, note, place = '') {
  const what = place || 'the fire';
  host.textContent = '';
  if (!point || !finite(point.lat) || !finite(point.lon)) {
    note.textContent =
      'This fire has no published position, so nearby cameras cannot be found.';
    return;
  }
  const answer = await camerasNear(point, IMAGERY.maxCameras);
  if (!answer) {
    note.textContent =
      'Live cameras are unavailable right now: no camera list could be read.';
    return;
  }
  if (!answer.cameras.length) {
    note.textContent = `No live public camera is in reach (60 km for mountain lookouts, 25 km for road cameras). Cameras exist only where an operator publishes them.${place ? '' : ' View from space works everywhere.'}`;
    return;
  }
  note.textContent = `Live pictures, not video, those pointing at ${what} first. A mountain lookout sends a new one every few seconds, a road camera every few minutes. Road cameras mostly show road: look for smoke on the horizon. Click a picture to fill the screen.`;
  const views = new Map();
  const add = (cameras) => {
    for (const camera of cameras) {
      if (views.has(camera.id)) continue;
      const view = cameraView(camera, host, what);
      views.set(camera.id, view);
      view.refresh();
    }
  };
  add(answer.cameras);
  let ticks = 0;
  const timer = setInterval(() => {
    if (!host.isConnected) return clearInterval(timer);
    ticks += 1;
    if (document.hidden || host.closest('details')?.open === false)
      return undefined;
    for (const view of views.values())
      if (view.isLarge() || ticks % 3 === 0) view.refresh();
    return undefined;
  }, CAMERA_REFRESH_MS / 3);

  const rest = Math.min(answer.total, IMAGERY.allCameras) - views.size;
  if (rest <= 0) return;
  const more = make('button', '', `Show ${rest} more`);
  more.type = 'button';
  more.addEventListener('click', async () => {
    more.disabled = true;
    const all = await camerasNear(point, IMAGERY.allCameras);
    more.disabled = false;
    if (!all) return;
    add(all.cameras);
    const left = all.total - views.size;
    more.replaceWith(
      make(
        'p',
        'cam-note',
        left > 0
          ? `${left} more in reach are on the 3D map.`
          : 'These are all the cameras in reach.',
      ),
    );
  });
  host.after(more);
}

/** How old a picture is, in words, and whether that is too old to be live. */
function pictureAge(taken) {
  const at = Date.parse(taken ?? '');
  if (!finite(at)) return null;
  const old = Date.now() - at > OLD_PICTURE_MS;
  return { old, text: `${old ? 'old picture, ' : ''}taken ${ago(at)}` };
}

/** One camera, with the function that loads its next picture. */
function cameraView(camera, host, what) {
  const figure = make('figure', 'cam');
  const img = document.createElement('img');
  img.alt = `Camera ${camera.name}, ${Math.round(camera.km)} km from ${what}`;
  const open = make('button');
  open.type = 'button';
  open.title = 'Fill the screen, and back';
  open.appendChild(img);
  open.addEventListener('click', () => {
    if (figure.classList.toggle('large')) refresh();
  });
  const off = make('p', 'cam-off', 'Loading the picture…');
  const caption = document.createElement('figcaption');
  caption.appendChild(make('strong', '', camera.name));
  const facts = [`${number(camera.km, camera.km < 10 ? 1 : 0)} km away`];
  if (camera.facing === true) facts.push(`pointing at ${what}`);
  if (camera.facing === false) facts.push('pointing elsewhere');
  const lookout = camera.kind === 'lookout';
  facts.push(
    lookout ? 'mountain lookout' : 'road or public camera',
    camera.credit,
  );
  caption.appendChild(make('span', '', ` · ${facts.join(' · ')}`));
  // A lookout writes the time in the picture itself.
  const age = make('span');
  caption.appendChild(age);
  figure.append(open, off, caption);
  host.appendChild(figure);
  const show = (ok) => {
    open.hidden = !ok;
    off.hidden = ok;
    if (!ok) off.textContent = 'This camera is not answering right now.';
  };
  open.hidden = true;
  img.addEventListener('load', () => show(true));
  img.addEventListener('error', () => show(false));
  let objectUrl = '';
  async function refresh() {
    const url = `${camera.frame}?t=${Date.now()}`;
    if (lookout) {
      img.src = url;
      return;
    }
    // The server answers for a dead road camera with a drawn placeholder (or
    // a street photo); only a picture from the camera itself is shown.
    try {
      const response = await fetch(url);
      if (
        !response.ok ||
        response.headers.get('x-cctv-source') !== 'upstream-image'
      )
        throw new Error('no picture');
      const taken = pictureAge(response.headers.get('x-cctv-taken'));
      age.textContent = taken ? ` · ${taken.text}` : '';
      age.className = taken?.old ? 'old' : '';
      const next = URL.createObjectURL(await response.blob());
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      objectUrl = next;
      img.src = next;
    } catch {
      figure.classList.remove('large');
      show(false);
    }
  }
  return { refresh, isLarge: () => figure.classList.contains('large') };
}

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape')
    document.querySelector('.cam.large')?.classList.remove('large');
});

/**
 * The cameras near the chosen place, whether or not something burns there.
 * They load when somebody opens them, and start afresh for another place.
 */
function drawPlaceCameras() {
  const box = el.placeCams;
  box.hidden = !nearPlace();
  const { lat, lon, label } = criteria.place ?? {};
  const key = box.hidden ? '' : `${lat},${lon}`;
  if (box.dataset.place === key) return;
  box.dataset.place = key;
  box.open = false;
  box.replaceChildren(make('summary', '', `Live cameras near ${label}`));
}

el.placeCams.addEventListener('toggle', () => {
  const box = el.placeCams;
  if (!box.open || box.childElementCount > 1) return;
  const note = make('p', 'cam-note', 'Looking for cameras in reach…');
  const cams = make('div', 'cams');
  box.append(note, cams);
  showCameras(criteria.place, cams, note, criteria.place.label);
});

const ORBIT = Object.freeze({
  width: 640,
  frameMs: 650,
  /** Fewer daylight frames than this (an hour) means it is dark there now. */
  dayFrames: 6,
});

const calmMotion = () =>
  Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);

const svgPart = (name, attributes) => {
  const part = document.createElementNS('http://www.w3.org/2000/svg', name);
  for (const [key, value] of Object.entries(attributes))
    part.setAttribute(key, String(value));
  return part;
};

/** A ring around the fire on a frame of `width` by `height` over `bounds`. */
function fireRing(zone, bounds, width, height) {
  const box = zone.bounds;
  const perLon = width / (bounds.east - bounds.west);
  const perLat = height / (bounds.north - bounds.south);
  const svg = svgPart('svg', { viewBox: `0 0 ${width} ${height}` });
  svg.appendChild(
    svgPart('ellipse', {
      class: 'ring',
      cx: ((zone.centroid.lon - bounds.west) * perLon).toFixed(1),
      cy: ((bounds.north - zone.centroid.lat) * perLat).toFixed(1),
      rx: Math.max(18, box ? (box.east - box.west) * perLon * 0.7 : 0),
      ry: Math.max(18, box ? (box.north - box.south) * perLat * 0.7 : 0),
    }),
  );
  return svg;
}

/**
 * "Watch from orbit": the last three hours of a geostationary satellite over
 * the fire, one frame every 10 minutes, played as a loop. Frames GIBS has not
 * published yet are skipped by size, like the polar view.
 */
function orbitView(zone, host) {
  const satellite = geostationaryFor(zone.centroid);
  const bounds = geoBounds(zone);
  if (!satellite || !bounds) {
    host.appendChild(
      make(
        'p',
        'sat-note',
        'No 10-minute satellite covers this spot (geostationary views exist for the Americas, Asia and Australia). The daily view below is the best available.',
      ),
    );
    return;
  }
  const box = make('div', 'orbit');
  const head = make('div', 'loc-head');
  head.append(
    make(
      'span',
      'loc-title',
      `Watch from orbit: ${satellite.name}, every 10 minutes`,
    ),
    make('span', 'loc-sub', 'The last three hours, played as a loop.'),
  );
  box.appendChild(head);
  const height = Math.max(
    200,
    Math.min(
      900,
      Math.round(
        (ORBIT.width * (bounds.north - bounds.south)) /
          ((bounds.east - bounds.west) *
            Math.cos((zone.centroid.lat * Math.PI) / 180)),
      ),
    ),
  );
  const frame = make('div', 'sat');
  frame.style.aspectRatio = `${ORBIT.width} / ${height}`;
  const img = document.createElement('img');
  img.alt = `${satellite.name} view of ${zone.name}`;
  frame.append(img, fireRing(zone, bounds, ORBIT.width, height));
  box.appendChild(frame);
  const caption = make('p', 'sat-note', 'Loading frames…');
  const controls = make('div', 'sat-controls');
  let playing = !calmMotion();
  const play = make('button', '', playing ? 'Pause' : 'Play');
  play.type = 'button';
  const layer = document.createElement('select');
  layer.setAttribute('aria-label', 'What to watch');
  fillSelect(layer, [
    ['visible', 'Smoke and cloud (visible)'],
    ['heat', 'Heat (infrared)'],
  ]);
  controls.append(play, layer);
  box.append(caption, controls);
  host.appendChild(box);

  const size = `WIDTH=${ORBIT.width}&HEIGHT=${height}`;
  const url = (layerId, time) =>
    `${IMAGERY.gibs}?SERVICE=WMS&VERSION=1.1.1&REQUEST=GetMap&LAYERS=${encodeURIComponent(layerId)}&SRS=EPSG:4326&BBOX=${[bounds.west, bounds.south, bounds.east, bounds.north].map((v) => v.toFixed(4)).join(',')}&${size}&FORMAT=image/jpeg&TIME=${encodeURIComponent(time)}`;
  let frames = [];
  let index = 0;
  let generation = 0;
  let chosen = false; // whether the reader picked the view
  let dark = false; // whether the page went to infrared because it is night

  async function load() {
    generation += 1;
    const mine = generation;
    const view = layer.value;
    const layerId = satellite[view];
    const times = geoFrameTimes(Date.now(), { count: 18 });
    const sized = await Promise.all(
      times.map(async (time) => {
        try {
          const response = await fetch(url(layerId, time), {
            cache: 'force-cache',
            // One slow frame must not hold the whole loop back.
            signal: AbortSignal.timeout(20_000),
          });
          if (!response.ok) return null;
          const blob = await response.blob();
          return frameHasPicture(blob.size, ORBIT.width * height, view)
            ? { time, blob }
            : null;
        } catch {
          return null;
        }
      }),
    );
    if (mine !== generation) return;
    const usable = sized.filter(Boolean);
    if (
      satellite.dayOnly &&
      view === 'visible' &&
      !chosen &&
      usable.length < ORBIT.dayFrames
    ) {
      dark = true;
      layer.value = 'heat';
      load();
      return;
    }
    for (const old of frames) URL.revokeObjectURL(old.src);
    frames = usable.map(({ time, blob }) => ({
      time,
      src: URL.createObjectURL(blob),
    }));
    index = frames.length - 1;
    img.style.filter =
      view === 'visible' && satellite.brightness
        ? `brightness(${satellite.brightness})`
        : '';
    show();
  }

  function show() {
    if (!frames.length) {
      caption.textContent =
        layer.value === 'heat'
          ? `Nothing to show from the last three hours: no fire here is hot enough to glow in ${satellite.name}’s pixels of 2 km, or NASA has not published the frames yet.`
          : `${satellite.name} has no daylight frame here from the last three hours. Try the heat view.`;
      img.removeAttribute('src');
      return;
    }
    const current = frames[index];
    img.src = current.src;
    const minutes = Math.round(
      (Date.now() - Date.parse(current.time)) / 60_000,
    );
    caption.textContent = `${current.time.slice(11, 16)} UTC, ${minutes} min ago · frame ${index + 1} of ${frames.length}. ${dark ? 'It is dark there now, so this is the infrared view. ' : ''}${satellite.notes[layer.value]} The ring marks the fire; each pixel is 1–2 km. NASA GIBS.`;
  }

  const timer = setInterval(() => {
    if (!box.isConnected) {
      clearInterval(timer);
      clearInterval(reload);
      for (const old of frames) URL.revokeObjectURL(old.src);
      return;
    }
    if (!playing || document.hidden || frames.length < 2) return;
    index = (index + 1) % frames.length;
    show();
  }, ORBIT.frameMs);
  const reload = setInterval(() => {
    if (box.isConnected && !document.hidden) load();
  }, 10 * 60_000);
  play.addEventListener('click', () => {
    playing = !playing;
    play.textContent = playing ? 'Pause' : 'Play';
  });
  layer.addEventListener('change', () => {
    chosen = true;
    dark = false;
    load();
  });
  load();
}

function locationView(zone, host) {
  const bounds = paddedBounds(zone);
  const body = make('div', 'loc');
  orbitView(zone, body);
  const head = make('div', 'loc-head');
  head.append(
    make('span', 'loc-title', 'Look at the ground'),
    make('span', 'loc-sub', 'Satellite is the last pass, not live video.'),
  );
  body.appendChild(head);

  if (!bounds) {
    body.appendChild(
      make(
        'p',
        'sat-note',
        'This fire has no published perimeter, so there is nothing to frame.',
      ),
    );
    host.appendChild(body);
    return;
  }

  const sat = make('div', 'sat');
  const base = document.createElement('img');
  base.alt = '';
  base.loading = 'lazy';
  const heat = document.createElement('img');
  heat.alt = '';
  heat.hidden = true;
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', `0 0 ${IMAGERY.width} ${IMAGERY.height}`);
  svg.setAttribute('preserveAspectRatio', 'none');
  const points = outlinePoints(zone, bounds);
  if (points) {
    const polygon = document.createElementNS(
      'http://www.w3.org/2000/svg',
      'polygon',
    );
    polygon.setAttribute('fill', 'none');
    polygon.setAttribute('stroke', '#ffd166');
    polygon.setAttribute('stroke-width', '2');
    polygon.setAttribute('vector-effect', 'non-scaling-stroke');
    polygon.setAttribute('points', points);
    svg.appendChild(polygon);
  }
  // Satellite detections of a fire area: one dot each, sized by fire power,
  // brighter for the latest day and night passes.
  if (Array.isArray(zone.points)) {
    for (const [lat, lon, frp, ms] of zone.points) {
      const dot = document.createElementNS(
        'http://www.w3.org/2000/svg',
        'circle',
      );
      dot.setAttribute(
        'cx',
        (
          ((lon - bounds.west) / (bounds.east - bounds.west)) *
          IMAGERY.width
        ).toFixed(1),
      );
      dot.setAttribute(
        'cy',
        (
          ((bounds.north - lat) / (bounds.north - bounds.south)) *
          IMAGERY.height
        ).toFixed(1),
      );
      dot.setAttribute(
        'r',
        String(Math.min(9, 2.5 + Math.sqrt(Math.max(0, frp)) / 4)),
      );
      dot.setAttribute('class', ms >= zone.since ? 'hot recent' : 'hot');
      svg.appendChild(dot);
    }
  }
  sat.append(base, heat, svg);
  body.appendChild(sat);

  const note = make('p', 'sat-note');
  body.appendChild(note);

  const controls = make('div', 'sat-controls');
  const previous = make('button', '', '←');
  previous.type = 'button';
  previous.setAttribute('aria-label', 'Previous day');
  const dayLabel = make('span', 'sat-date');
  const next = make('button', '', '→');
  next.type = 'button';
  next.setAttribute('aria-label', 'Next day');
  const layer = document.createElement('select');
  layer.setAttribute('aria-label', 'Satellite layer');
  fillSelect(
    layer,
    Object.entries(IMAGERY.layers).map(([id, spec]) => [id, spec.label]),
  );
  const heatLabel = document.createElement('label');
  const heatBox = document.createElement('input');
  heatBox.type = 'checkbox';
  heatLabel.append(heatBox, make('span', '', 'Heat detections'));
  controls.append(previous, dayLabel, next, layer, heatLabel);
  body.appendChild(controls);

  const state = { day: shiftDay(todayUtc(), -1), layer: 'hls' };
  let request = 0;
  const oldestDay = () => shiftDay(todayUtc(), -IMAGERY.days);

  // A blank GIBS frame is a tiny uniform image (a few kilobytes); a frame with
  // ground in it is tens or hundreds. The size is a cheap "did a pass happen"
  // test, and CORS lets the page read it.
  function frameBytes(url) {
    return fetch(url, { cache: 'force-cache' })
      .then((response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return response.blob();
      })
      .then((blob) => blob.size)
      .catch(() => -1); // if the check fails, show the frame rather than claim the day is empty
  }

  function draw(auto) {
    request += 1;
    const generation = request;
    const spec = IMAGERY.layers[state.layer];
    const requested = state.day;
    let day = requested;
    const oldest = oldestDay();

    function settle(found, blank) {
      if (generation !== request) return;
      state.day = found;
      base.src = gibsUrl(bounds, found, spec.id, 'image/jpeg');
      base.alt = `Satellite view of ${zone.name} on ${found}`;
      heat.src = gibsUrl(bounds, found, IMAGERY.heat, 'image/png');
      dayLabel.textContent = `${found} · ${spec.label}`;
      let message = `Latest pass for this spot on ${found}.`;
      if (blank)
        message = `No usable pass on ${requested} or in the ${IMAGERY.days} days before. Try the daily layer, or come back after the next pass.`;
      else if (found !== requested)
        message = `Newest usable pass: ${found} (${requested} and later days had none).`;
      note.textContent = `${message} A satellite sees this point once or twice a day and cloud can hide the ground; step back a day if the frame is blank. ${zone.points ? 'Dots are satellite fire detections, brightest for the latest day and night passes.' : 'The yellow line is the official perimeter.'}`;
      previous.disabled = found <= oldest;
      next.disabled = found >= todayUtc();
      heat.hidden = !heatBox.checked;
    }

    function step() {
      frameBytes(gibsUrl(bounds, day, spec.id, 'image/jpeg')).then((size) => {
        if (generation !== request) return;
        if (size < 0 || size >= IMAGERY.minFrameBytes) {
          settle(day, false);
          return;
        }
        if (day <= oldest) {
          settle(day, true);
          return;
        }
        day = shiftDay(day, -1);
        step();
      });
    }

    if (auto) step();
    else settle(requested, false);
  }

  previous.addEventListener('click', () => {
    state.day = shiftDay(state.day, -1);
    draw(false);
  });
  next.addEventListener('click', () => {
    state.day = shiftDay(state.day, 1);
    draw(false);
  });
  layer.addEventListener('change', () => {
    state.layer = layer.value;
    draw(true);
  });
  heatBox.addEventListener('change', () => {
    heat.hidden = !heatBox.checked;
  });
  draw(true);

  if (!zone.points) {
    const cams = make('div', 'cams');
    const camsNote = make(
      'p',
      'cam-note',
      'Looking for live cameras near this fire…',
    );
    body.append(camsNote, cams);
    showCameras(zone.centroid, cams, camsNote);
  }

  const links = make('div', 'loc-links');
  if (zone.centroid && finite(zone.centroid.lat) && finite(zone.centroid.lon)) {
    const maps = make('a', '', 'Google Maps satellite');
    maps.href = `https://www.google.com/maps/@${zone.centroid.lat.toFixed(4)},${zone.centroid.lon.toFixed(4)},13z/data=!3m1!1e3`;
    maps.target = '_blank';
    maps.rel = 'noopener';
    links.appendChild(maps);
  }
  if (nearCalifornia(zone.centroid)) {
    const alertLink = make('a', '', 'ALERTCalifornia cameras');
    alertLink.href = 'https://cameras.alertcalifornia.org/';
    alertLink.target = '_blank';
    alertLink.rel = 'noopener';
    links.appendChild(alertLink);
  }
  body.appendChild(links);
  host.appendChild(body);
}

/* ------------------------------------------------------------- loading */

async function refreshList() {
  try {
    const response = await ask(RISK_URL, {
      headers: { accept: 'application/json' },
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const value = await response.json();
    if (!value || !Array.isArray(value.zones))
      throw new Error('malformed response');
    loadFailed = false;
    // Just after a server start the wind and the satellites are still being
    // read. Ask once more soon, then wait for the usual round.
    const { wind, heat } = value.conditions ?? {};
    const whole = ![wind, heat].some((part) => part?.status === 'unavailable');
    if (whole || refreshList.asked) refreshList.asked = false;
    else {
      refreshList.asked = true;
      setTimeout(refreshList, INCOMPLETE_MS);
    }
    // Never pull the list out from under someone reading an open fire.
    if (payload && el.results.querySelector('details[open]')) {
      waiting = value;
      drawStatus();
      return;
    }
    payload = value;
    waiting = null;
    render();
  } catch {
    if (!payload) loadFailed = true;
    render();
  }
}

/** Start the page. Exported so tests can run it against a fake fetch. */
export function start() {
  setUpControls();
  wireControls();
  el.globeHome.href = globeLink(WORLD_VIEW.point, WORLD_VIEW);
  loadAreas();
  render();
  refreshList();
  loadAlerts();
  loadFollowed();
  if (nearPlace()) loadWeather(criteria.place);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    refreshList();
    loadAreas();
    loadFollowed();
  });
  window.addEventListener('hashchange', () => {
    hashOpened = false;
    openFromHash();
  });
  setInterval(() => {
    if (document.hidden) return;
    refreshList();
    loadAreas({ force: true });
    loadFollowed();
    loadAlerts();
  }, REFRESH_MS);
}

if (!globalThis.__WILDFIRE_FINDER_NO_AUTOSTART__) start();
