/**
 * The researcher's guide at `/wildfire/guide`: what the numbers mean, how far
 * they can be trusted, how to take them away and how to cite them.
 *
 * A plain document without scripts. The two tables of columns are written from
 * the lists the CSV files themselves are written from, and
 * `wildfireGuide.test.mjs` fails when a column has no explanation, when a
 * threshold in the text is no longer the one in the code, or when an example
 * asks for something the server does not know. The evidence behind "How far to
 * trust it" is in `docs/wildfire/VALIDATION.md`.
 */
import { contactLink, escapeHtml } from '../accounts/pages.js';
import { AREA_VERSION } from '../../src/wildfire/areas.js';
import { AREA_CSV_COLUMNS, CSV_COLUMNS } from '../../src/wildfire/finder.js';

/** What each column of the table of fire areas holds. */
export const AREA_COLUMN_NOTES = Object.freeze({
  rank: 'Position in the order you asked for. It changes with every download, so never use it to recognise a fire.',
  area_id:
    'Stays the same for as long as the fire burns, on this server. Begins with the day it was first seen: f261217 is 17 December 2026.',
  place:
    'Distance and direction to the nearest town, then state and country. For people to read, not for joining tables.',
  country: 'Country the centre lies in. Empty at sea.',
  kind: '<code>fire</code>, or <code>permanent</code> for a source that burns in one spot for days (volcano, gas flare, factory) or lies at sea.',
  status:
    '<code>new</code>, <code>back</code>, <code>growing</code>, <code>steady</code>, <code>easing</code> or <code>quiet</code>: see the table above.',
  change_pct:
    'Power now against a day earlier, in percent. Empty when either day has fewer than 5 detections, and for new, back and quiet areas.',
  change_low_pct:
    'Lower end of the range the change could really have (90%). It accounts for few or uneven detections and for ordinary day-to-day noise.',
  change_high_pct: 'Upper end of that range.',
  power_mw_per_pass:
    'Fire radiative power in megawatts: all VIIRS detections of the area added up for each satellite pass, averaged over the latest day and night. For new and returning fires, from the round they appeared in.',
  power_prev_mw_per_pass: 'The same, one day earlier.',
  detections_day:
    'Detections from every satellite since the latest day and night rounds began. A round still coming in counts too, so use change_pct, not this, to see whether a fire grows.',
  detections_prev_day: 'Detections in the two rounds before those.',
  peak_detection_mw:
    'Strongest single detection of the last 58 hours, in megawatts.',
  latest_pass_utc: 'When a satellite last saw heat here.',
  latest_pass_satellite: 'Which satellite that was.',
  latest_pass_mw:
    'What it measured in total. Do not compare it with power_mw_per_pass: one is a single moment, the other a day and a night.',
  first_seen_utc:
    'First heat in the past week. A fire that began earlier shows the start of that week.',
  last_seen_utc: 'Same moment as latest_pass_utc.',
  lat: 'Latitude of the centre, weighted by power (WGS 84).',
  lon: 'Longitude of the centre.',
  south:
    'Southern edge of the box around the area, on the 0.05° grid. A box, not a perimeter.',
  west: 'Western edge.',
  north: 'Northern edge.',
  east: 'Eastern edge.',
  cameras_in_reach:
    'Live public cameras within 60 km (mountain lookouts) or 25 km (roads and others). Empty while the camera lists were not loaded.',
  distance_km: 'Distance from the place you asked about. Otherwise empty.',
  weather_class:
    'Worst fire weather of the next 24 hours: <code>low</code>, <code>moderate</code>, <code>high</code>, <code>very_high</code> or <code>extreme</code>. Uses more than the index beside it, so the two can disagree.',
  weather_index: 'Highest Fosberg index of the next 24 hours, 0 to 100.',
  weather_index_prev: 'Highest Fosberg index of the last 24 hours.',
  weather_change_pct:
    'From weather_index_prev to weather_index, in percent. A large change of a small index means little.',
  weather_run_utc: 'Which run of the NOAA GFS model the weather comes from.',
  data_time_utc:
    'Newest satellite data in the list, worldwide. Everything is judged as of this moment.',
  generated_utc: 'When this server worked the list out.',
  method_version: `Version of the method. It changes when the numbers would. Now ${AREA_VERSION}.`,
});

/** What each column of the table of US incidents holds. */
export const INCIDENT_COLUMN_NOTES = Object.freeze({
  rank: 'Position in the order on screen.',
  name: 'Name in the official record.',
  state: 'Two-letter state.',
  county: 'County, as reported.',
  band: 'low, watch, elevated, high or critical.',
  score:
    'Attention score, 0 to 100. Its weights are a judgement, not fitted to outcomes: do not use it as a measurement.',
  acres: 'Reported size. 1,000 acres are about 4 km².',
  contained_pct:
    'Share of the edge under control, as reported. Empty for about half of all fires.',
  discovered_utc: 'Reported start.',
  perimeter_age_h: 'Hours since the record was last updated.',
  active:
    '<code>yes</code> when the fire was reported in the last 7 days or satellites saw heat inside it in the last 48 hours. The official feed keeps old records for months.',
  satellite_detections_48h:
    'Satellite detections inside the perimeter, or within 1 km of it, in the last 48 hours, low-confidence ones left out. Empty when satellites could not be asked.',
  distance_km: 'Distance from the place you asked about. Otherwise empty.',
  assets_within_25km: 'Datacenters and dams within 25 km. Not homes or people.',
  assets_downwind: 'Those within 40 km in the direction the wind blows.',
  nearest_asset_km: 'Distance to the nearest of them.',
  wind_m_s: 'Wind at the fire from the NOAA GFS model, in metres per second.',
  evidence: 'How complete the record behind the score is: high, medium or low.',
  reasons: 'Why the score is what it is, in words.',
  lat: 'Latitude of the centre (WGS 84).',
  lon: 'Longitude of the centre.',
  incident_id: 'Identifier in the official record.',
  risk_version: 'Version of the score.',
  generated_utc: 'When this server worked the list out.',
});

const columnTable = (columns, notes) => `<div class="scroll"><table>
        <tr><th scope="col">Column</th><th scope="col">What it holds</th></tr>
        ${columns
          .map(
            (name) =>
              `<tr><td><code>${name}</code></td><td>${notes[name] ?? ''}</td></tr>`,
          )
          .join('\n        ')}
      </table></div>`;

/** The newest month as links; older ones by address, with the same pattern. */
const RECENT_DAYS = 31;
function pastDays(days) {
  if (!days.length)
    return `<p>This server has no daily tables yet. It writes the first within minutes of its first full list.</p>`;
  const recent = days.slice(-RECENT_DAYS).reverse();
  const older = days.length - recent.length;
  return `<p>${days.length === 1 ? 'One day' : `${days.length.toLocaleString('en-US')} days`} so far, since ${days[0]}. ${older ? 'The newest:' : 'Download:'}</p>
      <ul class="days">${recent
        .map(
          (day) =>
            `<li><a href="/api/fire-watch/archive?day=${day}">${day}</a></li>`,
        )
        .join('')}</ul>`;
}

const STYLE = `
  :root { color-scheme: dark; --bg: #0b1015; --ink: #e8eef4; --dim: #9aabba; --line: #223140; --card: #121a22; --accent: #5fb0ff; --fire: #ff8a3d; }
  * { box-sizing: border-box; }
  html { scroll-padding-top: 1rem; }
  body { margin: 0; padding: 1.25rem 1rem 4rem; background: var(--bg); color: var(--ink); font: 16px/1.6 ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
  .wrap { max-width: 46rem; margin: 0 auto; }
  a { color: var(--accent); }
  :is(a, summary, [tabindex]):focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; border-radius: 2px; }
  .back { font-size: .875rem; }
  h1 { margin: .75rem 0 0; font-size: 1.75rem; line-height: 1.2; }
  .lede { margin: .5rem 0 1.25rem; color: var(--dim); font-size: 1.0625rem; }
  h2 { margin: 2.5rem 0 .5rem; padding-top: 1.25rem; border-top: 1px solid var(--line); font-size: 1.3rem; line-height: 1.3; }
  h3 { margin: 1.5rem 0 .25rem; font-size: 1.0625rem; }
  p { margin: .625rem 0; }
  ul, ol { margin: .625rem 0; padding-left: 1.4rem; }
  li { margin: .3rem 0; }
  nav.toc { padding: .75rem 1rem; background: var(--card); border: 1px solid var(--line); border-radius: .625rem; }
  nav.toc ol { margin: 0; columns: 2 16rem; font-size: .9375rem; }
  nav.toc li { margin: 0; padding: .15rem 0; break-inside: avoid; }
  .scroll { overflow-x: auto; margin: .75rem 0; }
  table { width: 100%; border-collapse: collapse; font-size: .875rem; line-height: 1.5; }
  th, td { padding: .5rem .75rem .5rem 0; text-align: left; vertical-align: top; border-bottom: 1px solid var(--line); }
  th { color: var(--dim); font-weight: 600; }
  td:first-child { white-space: nowrap; }
  .checks td:first-child { white-space: normal; min-width: 11rem; }
  code { font: .875em/1.5 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
  pre { margin: .75rem 0; padding: .75rem .875rem; overflow-x: auto; background: var(--card); border: 1px solid var(--line); border-radius: .5rem; font-size: .8125rem; }
  pre code { font-size: inherit; }
  .take { padding: .75rem 1rem; background: var(--card); border-left: 4px solid var(--fire); border-radius: .375rem; }
  .days { display: flex; flex-wrap: wrap; gap: .375rem 1rem; padding: 0; list-style: none; font-variant-numeric: tabular-nums; }
  .days li { margin: 0; }
  .dim { color: var(--dim); font-size: .875rem; }
  @media (max-width: 30rem) { h1 { font-size: 1.5rem; } td:first-child { white-space: normal; overflow-wrap: anywhere; } }
`;

export const GUIDE_CSP = [
  "default-src 'none'",
  "style-src 'unsafe-inline'",
  'img-src data:',
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

/**
 * @param {{origin?: string, keys?: boolean, contact?: string, days?: string[]}} options
 *   `origin` is the address people use, for the examples; `keys` whether a
 *   script needs one; `days` are the days with a daily table.
 */
export function guidePage({
  origin = 'https://fires.example.org',
  keys = true,
  contact = '',
  days = [],
} = {}) {
  const site = escapeHtml(origin);
  const report = contactLink(contact);
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Guide for researchers · Wildfire Watch</title>
<meta name="robots" content="noindex" />
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='8' fill='%230b1015'/%3E%3Cpath d='M16 6c4 5 6 8 6 11a6 6 0 0 1-12 0c0-3 2-6 6-11z' fill='%23ff8a3d'/%3E%3C/svg%3E" />
<style>${STYLE}</style>
</head>
<body>
<div class="wrap">
  <header>
    <a class="back" href="/wildfire">Back to the fires</a>
    <h1>Guide for researchers</h1>
    <p class="lede">What the numbers mean, how far you can trust them, and how to take them with you.</p>
  </header>
  <nav class="toc" aria-label="On this page"><ol>
    <li><a href="#start">Start in five minutes</a></li>
    <li><a href="#measured">What is measured</a></li>
    <li><a href="#trust">How far to trust it</a></li>
    <li><a href="#limits">What it cannot answer</a></li>
    <li><a href="#data">Take the data with you</a></li>
    <li><a href="#columns">Every column explained</a></li>
    <li><a href="#cite">How to cite it</a></li>
    <li><a href="#report">Tell us what is wrong</a></li>
  </ol></nav>
  <main>

  <section id="start">
    <h2>Start in five minutes</h2>
    <ol>
      <li>Open <a href="/wildfire">the fires</a>. The list holds every place on Earth where satellites see something burning, strongest first.</li>
      <li>Under <em>Refine the list</em>, choose your country.</li>
      <li>Open a fire. You see its past week, the weather there, cameras in reach, and the latest satellite picture with every detection on it.</li>
      <li>Press <em>Watch</em> to follow it, or <em>Copy link to this fire</em> to show it to a colleague.</li>
      <li>Press <em>Download CSV</em> to save what the list shows. <a href="#columns">Every column is explained below</a>.</li>
    </ol>
    <p class="take">Good for finding fires, following them day by day, and choosing where to look closer. Not for confirming a fire, measuring burned area, or predicting what a fire does next.</p>
  </section>

  <section id="measured">
    <h2>What is measured</h2>
    <p><strong>Detections.</strong> NASA FIRMS publishes every pixel in which a satellite saw heat, about three hours after the pass: VIIRS on NOAA-20 and NOAA-21 (pixels of 375 m), and MODIS on Terra and Aqua (1 km). All confidence levels are kept.</p>
    <p><strong>Fire area.</strong> Detections of the last 58 hours are placed on a grid of 0.05° (about 5 km), and cells that touch become one area. An area wider than 1° is cut into squares of 0.5°, so a burning savanna shows as many areas. A place with fewer than 3 detections, none of them 20 MW or more, is left out.</p>
    <p><strong>Fire power.</strong> The fire radiative power of the VIIRS detections, added up for each satellite pass and averaged over the latest day round and night round, in megawatts. A day round runs from 07:30 to 19:30 local solar time and a night round from 19:30 to 07:30, so each holds one set of passes, at about 13:30 and 01:30.</p>
    <p><strong>Change.</strong> That power against the same two rounds one day earlier, counting only satellites that reported both times. The range beside it (90%) comes from how many detections there are and how uneven they are, plus the day-to-day noise seen on sources that do not change. MODIS adds to what is found, not to the change.</p>
    <div class="scroll"><table>
      <tr><th scope="col">Status</th><th scope="col">When</th></tr>
      <tr><td><code>new</code></td><td>First heat here in the past week</td></tr>
      <tr><td><code>back</code></td><td>Seen earlier this week, nothing the day before, burning now (“Burning again”)</td></tr>
      <tr><td><code>growing</code></td><td>Up by 25% or more, and by more than the noise</td></tr>
      <tr><td><code>easing</code></td><td>Down by 20% or more, and by more than the noise</td></tr>
      <tr><td><code>steady</code></td><td>Anything else (“No clear change”)</td></tr>
      <tr><td><code>quiet</code></td><td>Nothing in the latest day and night rounds: out, or hidden</td></tr>
    </table></div>
    <p><strong>Permanent sources.</strong> Volcanoes, gas flares and factories burn in one spot. An area is set aside when at least 60% of its power comes from spots of 2 km that were lit on 5 or more of the last 7 days, or when it lies at sea.</p>
    <p><strong>Fire weather.</strong> The Fosberg index (0 to 100) from the temperature, humidity and wind of NOAA's worldwide GFS model, one value for each 0.25° (28 km) and 3 hours. The class also uses the Hot-Dry-Windy index at the surface, is at least “Very high” when humidity is 15% or less in strong wind, and drops one step after 10 mm of rain in 72 hours.</p>
  </section>

  <section id="trust">
    <h2>How far to trust it</h2>
    <p>We tested our own numbers before asking you to use them. The short version: a status is right more often than chance but not always, the direction of fire weather is better than its size, and nothing here predicts what a fire does next.</p>
    <div class="scroll"><table class="checks">
      <tr><th scope="col">What we checked</th><th scope="col">What we found</th></tr>
      <tr><td>Two satellites judging the same fire separately</td><td>When one said growing, the other also saw a rise 72% of the time; for easing, 73%. A coin gives 50%.</td></tr>
      <tr><td>Sources that do not change (gas flares, volcanoes)</td><td>Called “no clear change” 86 to 89% of the time.</td></tr>
      <tr><td>The same data read at another hour of the day</td><td>None of 8,212 statuses changed.</td></tr>
      <tr><td>What fires of 5 MW or more did the next day</td><td>After growing, 26% burned harder still; after any status, 29%. After easing, 58% did. Fires swing back towards their average, so a status is no forecast.</td></tr>
      <tr><td>Fire weather against 2,399 weather stations, 8 dates in 2025</td><td>Same class 57% of the time, at most one class off 95%. When it said Very high or Extreme, half the stations had that too and 87% had High or above. When it said rising, the station's index rose 78% of the time, but by less: 36% where we show 64%.</td></tr>
      <tr><td>Fire weather as a warning, 26,715 next-day comparisons</td><td>No. Fires burned harder the next day 30% of the time when fire weather was rising, 33% when it was steady, 28% when it was falling.</td></tr>
    </table></div>
    <h3>What these tests cannot show</h3>
    <ul>
      <li><strong>Nobody went to look.</strong> No status was compared with what happened on the ground. The list itself was held against that of the New South Wales Rural Fire Service on one evening in December 2026: satellites had seen 3 of its 10 bush and grass fires during the week, both that were still being controlled and one of the eight under control. Half of the fires that satellites showed there were not on the official list.</li>
      <li><strong>One season.</strong> The fire tests cover about a week in December 2026, when farm and savanna burning in Africa outweighs forest fires. How the method does in a northern summer is not known.</li>
      <li><strong>One source.</strong> Cloud or smoke that hides a fire hides it from every satellite at once. Two satellites agreeing does not rule that out.</li>
      <li><strong>The US risk score is a judgement.</strong> Its weights were chosen, not fitted to what fires did.</li>
    </ul>
    <p>If you can compare it with your own observations, we would like to know what you find, above all if it is wrong.</p>
  </section>

  <section id="limits">
    <h2>What it cannot answer</h2>
    <ul>
      <li><strong>“Is this a wildfire?”</strong> Heat is not proof. Crop and land-clearing burns look the same.</li>
      <li><strong>“How much has burned?”</strong> Fire power is intensity, not area. Use a burned-area product such as MODIS MCD64A1.</li>
      <li><strong>“Is there no fire here?”</strong> Small fires, fires under thick cloud or dense trees, and fires that burn out between two passes are missed.</li>
      <li><strong>“Will this fire grow?”</strong> See the tests above.</li>
      <li><strong>“Is this year worse than usual?”</strong> The live list knows one week. Climate change needs decades: use the FIRMS archive.</li>
      <li><strong>“May I publish these detections?”</strong> They are near real time. NASA replaces them within months by the standard product, with corrected positions. Repeat your analysis with that before you publish.</li>
    </ul>
  </section>

  <section id="data">
    <h2>Take the data with you</h2>
    <h3>Now</h3>
    <p><em>Download CSV</em> on <a href="/wildfire">the fires page</a> saves every fire that matches your filters, not only those on screen. The whole world, quiet areas and permanent sources included: <a href="/api/fire-watch?format=csv&amp;quiet=1&amp;permanent=1">all areas now</a>.</p>
    <h3 id="days">Past days</h3>
    <p>This server keeps one table a day: the first full list after midnight UTC, with every area in the world. Each describes the passes of the 24 hours before, so the table of the 24th is mostly about the 23rd; <code>data_time_utc</code> says exactly up to when. They are never changed later. If <code>weather_class</code> or <code>cameras_in_reach</code> is empty in every row of a day, that source did not answer in the first three hours.</p>
    ${pastDays(days)}
    <p>For any other day, <a href="https://firms.modaps.eosdis.nasa.gov/download/">NASA’s archive</a> has the detections themselves: VIIRS since 2012, MODIS since 2000. It has no areas, trends or weather, and after about five months NASA replaces the quick data with corrected data.</p>
    <h3>From a script</h3>
    <p>${
      keys
        ? 'Create a key under <a href="/account">Your login</a> and keep it out of your code, for example in an environment variable called <code>WILDFIRE_KEY</code>.'
        : 'This copy has no logins, so scripts on the same computer need no key: leave out the part with <code>Authorization</code>. On a hosted server everybody makes a key of their own.'
    }</p>
    <pre tabindex="0" role="group" aria-label="Example for the command line"><code># Command line: Australia, everything that is new or growing
curl -H "Authorization: Bearer $WILDFIRE_KEY" \\
  "${site}/api/fire-watch?format=csv&amp;country=Australia&amp;status=new,growing" -o fires.csv</code></pre>
    <pre tabindex="0" role="group" aria-label="Example in Python"><code># Python: every day this server has kept, in one table
import json, os, urllib.request
import pandas as pd

def read(path):
    request = urllib.request.Request("${site}" + path)
    request.add_header("Authorization", "Bearer " + os.environ["WILDFIRE_KEY"])
    return urllib.request.urlopen(request)

days = json.load(read("/api/fire-watch/archive"))["days"]
tables = [pd.read_csv(read(f"/api/fire-watch/archive?day={day}")) for day in days]
fires = pd.concat(tables, keys=days, names=["day"]).reset_index(level="day")</code></pre>
    <pre tabindex="0" role="group" aria-label="Example in R"><code># R: every fire area now
address &lt;- url("${site}/api/fire-watch?format=csv", encoding = "UTF-8-BOM",
  headers = c(Authorization = paste("Bearer", Sys.getenv("WILDFIRE_KEY"))))
fires &lt;- read.csv(address)
# A warning about "invalid input" means R does not run in UTF-8, and the table is cut short.</code></pre>
    <p>New satellite data arrive about every half hour, so asking more often brings nothing new. What you can add to <code>/api/fire-watch?format=csv</code>:</p>
    <div class="scroll"><table>
      <tr><th scope="col">Add</th><th scope="col">To get</th></tr>
      <tr><td><code>&amp;country=Australia</code></td><td>One country, spelled as in the list</td></tr>
      <tr><td><code>&amp;status=new,growing</code></td><td>Only these statuses</td></tr>
      <tr><td><code>&amp;minPower=25</code></td><td>At least 25 MW per pass</td></tr>
      <tr><td><code>&amp;lat=-33.9&amp;lon=151.2&amp;r=300</code></td><td>Within 300 km of a point, nearest first (up to 2,000 km)</td></tr>
      <tr><td><code>&amp;q=Queensland</code></td><td>Only places whose name contains this</td></tr>
      <tr><td><code>&amp;cameras=1</code></td><td>Only with a live public camera in reach</td></tr>
      <tr><td><code>&amp;quiet=1</code></td><td>Also areas not seen in the last day</td></tr>
      <tr><td><code>&amp;permanent=1</code></td><td>Also volcanoes, gas flares and industry</td></tr>
      <tr><td><code>&amp;sort=weather</code></td><td>Another order: <code>activity</code>, <code>change</code>, <code>newest</code>, <code>distance</code> or <code>weather</code></td></tr>
    </table></div>
    <p>Without <code>format=csv</code> the answer is JSON, with the past week of every area in half-day steps and at most 1,000 areas (<code>&amp;limit=1000</code>). <code>/api/fire-watch/area?id=…</code> gives one area with its detections.</p>
  </section>

  <section id="columns">
    <h2>Every column explained</h2>
    <p>Times are UTC, in the form <code>2026-12-24T09:28:00.000Z</code>. An empty cell means “not known” or “does not apply”, never zero.</p>
    <h3 id="area-columns">Fire areas</h3>
    ${columnTable(AREA_CSV_COLUMNS, AREA_COLUMN_NOTES)}
    <p>To follow fires across days, join the tables on <code>area_id</code> and check the position: areas can merge or split, and the larger part keeps the name.</p>
    <h3 id="incident-columns">US incidents</h3>
    ${columnTable(CSV_COLUMNS, INCIDENT_COLUMN_NOTES)}
  </section>

  <section id="cite">
    <h2>How to cite it</h2>
    <p>Cite the data first; this tool only rearranges them. Give <code>data_time_utc</code> and <code>method_version</code>, so that others can tell which list you used.</p>
    <p><strong>For this tool:</strong> Wildfire Watch, fire areas, method ${AREA_VERSION}, data up to <em>data_time_utc</em>, downloaded from ${site} on <em>date</em>.</p>
    <p><strong>For the detections:</strong> “We acknowledge the use of data from NASA's Fire Information for Resource Management System (FIRMS), part of NASA's Land, Atmosphere Near real-time Capability for Earth observations (LANCE) and NASA's Earth Science Data and Information System (ESDIS).” NASA sometimes changes this wording; look at the FIRMS site before you submit.</p>
    <ul>
      <li>VIIRS 375 m, NOAA-20: <code>doi:10.5067/FIRMS/VIIRS/VJ114IMGT_NRT.002</code></li>
      <li>VIIRS 375 m, NOAA-21: <code>doi:10.5067/VIIRS/VJ214IMG_NRT.002</code></li>
      <li>MODIS 1 km, Terra and Aqua: <code>doi:10.5067/FIRMS/MODIS/MCD14DL.NRT.0061</code></li>
      <li>Schroeder, Oliva, Giglio and Csiszar (2014), The New VIIRS 375 m active fire detection data product, <em>Remote Sensing of Environment</em> 143, 85–96, <code>doi:10.1016/j.rse.2013.12.008</code></li>
      <li>Giglio, Schroeder and Justice (2016), The collection 6 MODIS active fire detection algorithm and fire products, <em>Remote Sensing of Environment</em> 178, 31–41</li>
    </ul>
    <p><strong>For fire weather:</strong></p>
    <ul>
      <li>NOAA Global Forecast System, 0.25°, the run in <code>weather_run_utc</code>, from the NOAA Open Data Dissemination program</li>
      <li>Fosberg (1978), Weather in wildland fire management: the fire weather index, <em>Conference on Sierra Nevada Meteorology</em>, Lake Tahoe</li>
      <li>Srock, Charney, Potter and Goodrick (2018), The Hot-Dry-Windy Index: A New Fire Weather Index, <em>Atmosphere</em> 9(7), 279, <code>doi:10.3390/atmos9070279</code></li>
    </ul>
    <p><strong>For US incidents:</strong> National Interagency Fire Center, Wildland Fire Interagency Geospatial Services (WFIGS).</p>
  </section>

  <section id="report">
    <h2>Tell us what is wrong</h2>
    <p>${report || 'Write to whoever invited you'}. Three things let us find it: the <code>area_id</code> or a copied link, the time of the data at the top of the list, and what you know that says otherwise.</p>
    <p>Most useful of all are fires you know about that the list does not show, and burns it shows that were never a wildfire.</p>
    <p class="dim">This is a research tool, not a life-safety product. In danger, follow official warnings.</p>
  </section>

  </main>
</div>
</body>
</html>
`;
}
