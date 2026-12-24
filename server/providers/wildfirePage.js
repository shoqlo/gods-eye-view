/**
 * Wildfire Watch finder at `/wildfire`: the front door of the hosted tool.
 *
 * One page that asks "what are you looking for?" and answers with a ranked,
 * explained list of fires, a fire-weather check for any place, a link to the
 * same view on the 3D globe, a shareable link and a CSV export. The globe at
 * `/` stays the power view; this page is where a person finds what to look at.
 *
 * Four documents are served from this route and nothing else:
 *
 *   /wildfire           the page (markup and styles, below)
 *   /wildfire/app.js    the page script, `src/wildfire/finderPage.js`
 *   /wildfire/finder.js the pure find-and-filter logic, `src/wildfire/finder.js`
 *   /wildfire/guide     what the numbers mean (`wildfireGuide.js`)
 *
 * The scripts are real files served as ES modules, so the page runs under a
 * strict Content-Security-Policy (no inline script) and its logic is unit
 * tested in `src/wildfire/finder.test.mjs`. No build step: the files are read
 * once at startup and served as they are, in the dev and preview servers alike.
 *
 * What the page reads: `/api/fire-watch` (fires worldwide), `/api/fire-risk`
 * (the ranked US list), `/api/fire-alerts` (official incidents),
 * `/api/fire-cameras` (cameras in reach), `/api/towns` and
 * `/api/fire-weather` (a place and its fire weather), and, in the reader's
 * browser, NASA GIBS satellite frames and ALERTCalifornia camera frames for the
 * location view. On a hosted server all of it sits behind the sign-in gate
 * (`server/accounts/gate.js`).
 */

import { readFileSync } from 'node:fs';
import { contactLink, escapeHtml } from '../accounts/pages.js';
import { fireArchive } from './fireArchive.js';
import { GUIDE_CSP, guidePage } from './wildfireGuide.js';

export { contactLink };

const PAGE_PATH = '/wildfire';

const SCRIPTS = Object.freeze({
  '/app.js': new URL('../../src/wildfire/finderPage.js', import.meta.url),
  '/finder.js': new URL('../../src/wildfire/finder.js', import.meta.url),
});

/** The outside origins the location view loads imagery from. */
export const IMAGERY_ORIGINS = Object.freeze([
  'https://gibs.earthdata.nasa.gov',
  'https://cameras.alertcalifornia.org',
]);

/**
 * The page's own policy: scripts from this origin only, data from this origin
 * plus the two imagery hosts, no framing. Styles stay inline in the document.
 */
export const WILDFIRE_PAGE_CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  // blob: is the orbit time-lapse, whose frames are fetched once and replayed.
  `img-src 'self' data: blob: ${IMAGERY_ORIGINS.join(' ')}`,
  `connect-src 'self' ${IMAGERY_ORIGINS.join(' ')}`,
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

const BAND_OPTIONS = [
  ['', 'Any band'],
  ['watch', 'Watch or above'],
  ['elevated', 'Elevated or above'],
  ['high', 'High or above'],
  ['critical', 'Critical only'],
];

const option = ([value, label]) => `<option value="${value}">${label}</option>`;

/**
 * The document. Everything dynamic is written by the script with
 * `textContent`, so no upstream string is ever parsed as markup.
 */
const CONTACT_SLOT = '<!-- contact -->';
const ACCOUNT_SLOT = '<!-- account -->';

export const WILDFIRE_PAGE_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Wildfire Watch</title>
<meta name="description" content="Find the wildfires that matter to you: ranked by how much attention they need, with fire weather for any place." />
<meta name="robots" content="noindex" />
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='8' fill='%230b1015'/%3E%3Cpath d='M16 6c4 5 6 8 6 11a6 6 0 0 1-12 0c0-3 2-6 6-11z' fill='%23ff8a3d'/%3E%3C/svg%3E" />
<style>
  :root {
    color-scheme: dark;
    --bg: #0b1015;
    --ink: #e8eef4;
    --dim: #9aabba;
    --line: #223140;
    --card: #121a22;
    --card-2: #17212b;
    --accent: #5fb0ff;
    --fire: #ff8a3d;
    --ok: #6fcf97;
    /* The week chart: checked for colour-blind readers on the card colour. */
    --day: #e8772e;
    --night: #4a90d9;
  }
  * { box-sizing: border-box; }
  /* What a script hides stays hidden, whatever its class says about display. */
  [hidden] { display: none !important; }
  body {
    margin: 0;
    padding: 1.25rem 1rem 3rem;
    background: var(--bg);
    color: var(--ink);
    font: 15px/1.5 ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  }
  .wrap { max-width: 54rem; margin: 0 auto; }
  a { color: var(--accent); }
  h1 { margin: 0; font-size: 1.5rem; letter-spacing: .01em; }
  h2 { margin: 0 0 .5rem; font-size: 1.05rem; }
  h3 { margin: .75rem 0 .25rem; font-size: .9rem; }
  button, select, input { font: inherit; color: var(--ink); }
  .skip { position: absolute; left: -999px; }
  .skip:focus { left: 1rem; top: .5rem; background: var(--card); padding: .25rem .5rem; }
  .top { display: flex; flex-wrap: wrap; justify-content: space-between; gap: .5rem 1rem; align-items: flex-end; }
  .lede { margin: .25rem 0 0; color: var(--dim); max-width: 38rem; }
  .top-links { display: flex; flex-wrap: wrap; gap: .25rem .875rem; font-size: .875rem; }
  .top-links a { white-space: nowrap; }
  .status { margin: .75rem 0 1.25rem; color: var(--dim); font-size: .8125rem; font-variant-numeric: tabular-nums; }
  .status button { margin-left: .5rem; }
  .status .warning { color: #ffd166; font-weight: 600; }
  section, .refine { margin-bottom: 1rem; }
  .goal-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(9.5rem, 1fr)); gap: .5rem; }
  .goal {
    display: flex; flex-direction: column; align-items: flex-start; gap: .125rem;
    text-align: left; padding: .625rem .75rem; min-height: 5.25rem;
    background: var(--card); border: 1px solid var(--line); border-radius: .625rem; cursor: pointer;
  }
  .goal:hover { border-color: #35506a; }
  .goal[aria-pressed="true"] { border-color: var(--fire); background: #1d1610; box-shadow: inset 0 0 0 1px var(--fire); }
  .goal-title { font-weight: 650; line-height: 1.25; }
  .goal-hint { color: var(--dim); font-size: .75rem; line-height: 1.3; }
  .goal-count { margin-top: auto; font-size: .75rem; font-variant-numeric: tabular-nums; color: var(--fire); }
  .panel { padding: .875rem; background: var(--card); border: 1px solid var(--line); border-radius: .625rem; }
  .place-form label { display: block; font-size: .8125rem; color: var(--dim); margin-bottom: .25rem; }
  .place-row { display: flex; flex-wrap: wrap; gap: .5rem; align-items: center; margin-bottom: .5rem; }
  .place-row input { flex: 1 1 15rem; min-width: 0; }
  .place-row label { display: inline; margin: 0; }
  input, select { background: var(--card-2); border: 1px solid var(--line); border-radius: .375rem; padding: .5rem .625rem; }
  button {
    background: var(--card-2); border: 1px solid var(--line); border-radius: .375rem;
    padding: .45rem .75rem; cursor: pointer;
  }
  button:hover, button:focus-visible { border-color: var(--accent); }
  button.primary { background: #1c3550; border-color: #2d5b86; }
  .choices { display: flex; flex-wrap: wrap; gap: .375rem; margin: .25rem 0 .5rem; font-size: .8125rem; }
  .choices span { color: var(--dim); }
  .note { color: var(--dim); font-size: .8125rem; margin: .375rem 0 0; }
  .weather { margin-top: .75rem; padding: .75rem; border-radius: .5rem; background: var(--card-2); border-left: 4px solid var(--wx, var(--dim)); }
  .weather h3 { margin-top: 0; }
  .weather p { margin: .2rem 0; }
  .wx-level { display: flex; align-items: center; gap: .5rem; font-size: 1.05rem; }
  .wx-gauge { display: inline-flex; gap: 3px; }
  .wx-gauge i { width: 1.1rem; height: .5rem; border-radius: 2px; background: var(--line); }
  .wx-gauge i.on { background: var(--wx, var(--dim)); }
  .refine { border: 1px solid var(--line); border-radius: .625rem; background: var(--card); }
  .refine > summary { padding: .625rem .875rem; cursor: pointer; font-weight: 600; }
  .refine-count { color: var(--fire); font-weight: 600; }
  .refine-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(13rem, 1fr)); gap: .625rem .875rem; padding: 0 .875rem .25rem; }
  .refine-grid label { display: flex; flex-direction: column; gap: .2rem; font-size: .8125rem; color: var(--dim); }
  .refine .note { padding: 0 .875rem .75rem; }
  .bar { display: flex; flex-wrap: wrap; gap: .5rem 1rem; align-items: center; justify-content: space-between; margin: 1.25rem 0 .5rem; }
  .summary { margin: 0; font-weight: 600; }
  .actions { display: flex; flex-wrap: wrap; gap: .375rem; align-items: center; font-size: .875rem; }
  .actions a { padding: .45rem .25rem; }
  .flash { color: var(--ok); font-size: .8125rem; }
  .empty { color: var(--dim); padding: .75rem; border: 1px dashed var(--line); border-radius: .5rem; }
  .list { list-style: none; margin: 0; padding: 0; }
  .row { border: 1px solid var(--line); border-radius: .5rem; background: var(--card); }
  .row + .row { margin-top: .5rem; }
  .row summary { display: flex; align-items: baseline; gap: .625rem; padding: .625rem .75rem; cursor: pointer; list-style: none; }
  .row summary::-webkit-details-marker { display: none; }
  .row summary::marker { content: ""; }
  .row[open] summary, .row details[open] > summary { border-bottom: 1px solid var(--line); }
  .band { flex: 0 0 5.25rem; font-size: .6875rem; letter-spacing: .08em; font-weight: 700; color: var(--band, var(--dim)); }
  .score { flex: 0 0 1.75rem; text-align: right; font-variant-numeric: tabular-nums; font-weight: 650; }
  .main { min-width: 0; flex: 1; }
  .name { display: block; font-weight: 600; }
  .star { color: var(--fire); margin-left: .25rem; }
  .meta, .why { display: block; color: var(--dim); font-size: .8125rem; }
  .why { color: #c2cfda; }
  .official { display: block; color: #ffd166; font-size: .8125rem; }
  .cams-near { display: block; color: var(--ok); font-size: .8125rem; }
  .wx-line { display: block; color: #c2cfda; font-size: .8125rem; }
  .wx-line::before { content: ""; display: inline-block; width: .55rem; height: .55rem; margin-right: .375rem; border-radius: 2px; background: var(--wx, var(--dim)); }
  .orbit { margin-bottom: .75rem; }
  .orbit .sat img { object-fit: contain; background: #000; }
  .live { display: block; color: var(--fire); font-size: .8125rem; font-weight: 600; }
  .chart { flex: 0 0 6.5rem; align-self: center; }
  .spark { display: flex; align-items: flex-end; gap: 2px; height: 1.75rem; }
  .spark i { flex: 1; height: 100%; display: flex; align-items: flex-end; border-bottom: 1px solid #35506a; }
  .spark i.none { border-bottom: 1px dotted var(--dim); }
  .spark b { width: 100%; border-radius: 2px 2px 0 0; }
  b.day { background: var(--day); }
  b.night { background: var(--night); }
  .key { font-size: .75rem; color: var(--dim); margin-left: .625rem; white-space: nowrap; }
  .key::before { content: ""; display: inline-block; width: .6rem; height: .6rem; margin-right: .3rem; border-radius: 2px; background: var(--day); }
  .key.night::before { background: var(--night); }
  .week { margin: .75rem 0 .5rem; }
  .week figcaption { margin-bottom: .5rem; font-size: .8125rem; }
  .week-plot { position: relative; height: 7rem; padding-left: 4.25rem; }
  .week-top, .week-zero { position: absolute; left: 0; width: 3.875rem; text-align: right; font-size: .6875rem; line-height: 1; color: var(--dim); font-variant-numeric: tabular-nums; }
  .week-top { top: -.3rem; }
  .week-zero { bottom: -.25rem; }
  .week-bars { display: flex; gap: 2px; height: 100%; border-top: 1px solid var(--line); border-bottom: 1px solid #35506a; }
  .slot { flex: 1; display: flex; align-items: flex-end; justify-content: center; }
  .slot:hover { background: rgba(154, 171, 186, .12); }
  .slot b { width: 100%; max-width: 24px; border-radius: 4px 4px 0 0; }
  .slot.none { background: repeating-linear-gradient(135deg, transparent 0 5px, rgba(154, 171, 186, .16) 5px 7px); }
  .week-days { display: flex; gap: 2px; padding-left: 4.25rem; font-size: .6875rem; color: var(--dim); }
  .week-days span { flex: 1; min-width: 0; text-align: center; white-space: nowrap; }
  .week-readout { margin-top: .375rem !important; min-height: 1.2rem; }
  .week-table { font-size: .8125rem; color: var(--dim); }
  .week-table summary { display: inline-block; padding: .125rem 0; border: 0 !important; cursor: pointer; color: var(--accent); }
  .week-table table { border-collapse: collapse; margin-top: .25rem; }
  .week-table th, .week-table td { text-align: left; padding: .15rem 1rem .15rem 0; font-weight: 400; font-variant-numeric: tabular-nums; }
  .week-table th { color: var(--ink); }
  .gone { display: flex; align-items: center; gap: .625rem; padding: .625rem .75rem; }
  .list[aria-busy="true"] { opacity: .5; }
  .more { display: block; margin: .75rem auto 0; }
  .check { flex-direction: row !important; align-items: center; gap: .5rem !important; align-self: end; padding-bottom: .5rem; }
  .cam-off { margin: 0; padding: 2rem .75rem; text-align: center; }
  .sat svg circle.hot { fill: rgba(255, 138, 61, .35); stroke: rgba(255, 209, 102, .5); stroke-width: 1; vector-effect: non-scaling-stroke; }
  .sat svg circle.hot.recent { fill: rgba(255, 70, 40, .8); stroke: #ffd166; }
  .wx-trend { font-weight: 600; }
  .alert { margin: 0 0 .75rem; padding: .625rem .75rem; border: 1px solid var(--fire); border-radius: .5rem; background: #2a1a0f; }
  .alert button { margin-left: .5rem; }
  .list-title { margin: 1.5rem 0 .25rem; font-size: 1.05rem; }
  .list-sub { color: var(--dim); font-weight: 400; font-size: .8125rem; margin-left: .375rem; }
  .detail { padding: .5rem .75rem .75rem; }
  .detail ul { margin: 0 0 .5rem; padding-left: 1.1rem; }
  .detail p { margin: 0 0 .3rem; font-size: .8125rem; color: var(--dim); }
  .row-actions { display: flex; flex-wrap: wrap; gap: .375rem; align-items: center; margin: .25rem 0 .5rem; font-size: .875rem; }
  .parts { display: grid; grid-template-columns: repeat(auto-fit, minmax(9rem, 1fr)); gap: .375rem; margin: .25rem 0 .5rem; }
  .part { background: var(--card-2); border-radius: .375rem; padding: .375rem .5rem; font-size: .75rem; color: var(--dim); }
  .part strong { display: block; font-size: .95rem; color: var(--ink); font-variant-numeric: tabular-nums; }
  .loc { border-top: 1px dashed var(--line); padding-top: .75rem; margin-top: .5rem; }
  .loc-head { display: flex; flex-wrap: wrap; gap: .25rem .75rem; align-items: baseline; margin-bottom: .5rem; }
  .loc-title { font-weight: 600; }
  .loc-sub, .sat-note, .cam-note { color: var(--dim); font-size: .75rem; }
  .sat { position: relative; overflow: hidden; border: 1px solid var(--line); border-radius: .5rem; background: #05080b; aspect-ratio: 800 / 560; }
  .sat img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
  .sat svg { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; }
  .sat svg ellipse.ring { fill: none; stroke: #ffd166; stroke-width: 2; vector-effect: non-scaling-stroke; }
  .sat-note { margin: .375rem 0 .5rem; }
  .sat-controls { display: flex; flex-wrap: wrap; gap: .375rem; align-items: center; margin: 0 0 .5rem; }
  .sat-controls button, .sat-controls select { padding: .25rem .5rem; }
  .sat-controls button:disabled { color: var(--line); cursor: default; }
  .sat-date { font-size: .8125rem; font-variant-numeric: tabular-nums; }
  .sat-controls label { display: flex; gap: .25rem; align-items: center; font-size: .8125rem; color: var(--dim); }
  .cams { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 20rem), 1fr)); gap: .5rem; margin: .5rem 0; align-items: start; }
  .cam { margin: 0; border: 1px solid var(--line); border-radius: .5rem; overflow: hidden; background: #0d141a; }
  /* The whole picture: smoke shows at its upper edge. */
  .cam button { display: block; width: 100%; padding: 0; border: 0; border-radius: 0; background: #05080b; cursor: zoom-in; }
  .cam img { display: block; width: 100%; height: auto; }
  .cam.large { position: fixed; inset: 0; z-index: 10; display: flex; flex-direction: column; border: 0; border-radius: 0; }
  .cam.large button { flex: 1; min-height: 0; cursor: zoom-out; }
  .cam.large button::after { content: "✕ Close"; position: absolute; top: .75rem; right: .75rem; padding: .375rem .75rem; border-radius: .375rem; background: rgba(5, 8, 11, .8); }
  .cam.large img { height: 100%; object-fit: contain; }
  body:has(.cam.large) { overflow: hidden; }
  .cam .old { color: #ffd166; }
  .place-cams { margin-top: .75rem; }
  .place-cams summary { cursor: pointer; font-weight: 600; }
  .cam figcaption { padding: .375rem .5rem; font-size: .75rem; color: var(--dim); }
  .cam figcaption strong { color: var(--ink); }
  .loc-links { display: flex; flex-wrap: wrap; gap: .75rem; margin-top: .25rem; font-size: .8125rem; }
  .help { margin-top: 2.25rem; padding-top: 1rem; border-top: 1px solid var(--line); }
  .help ol { padding-left: 1.25rem; margin: 0 0 .75rem; }
  .help li { margin-bottom: .375rem; }
  .help details { border: 1px solid var(--line); border-radius: .5rem; background: var(--card); margin-bottom: .5rem; }
  .help summary { padding: .5rem .75rem; cursor: pointer; font-weight: 600; }
  .help details > div { padding: 0 .75rem .75rem; color: #c2cfda; font-size: .875rem; }
  .help table { border-collapse: collapse; width: 100%; font-size: .8125rem; }
  .help th, .help td { text-align: left; padding: .3rem .4rem; border-bottom: 1px solid var(--line); vertical-align: top; }
  .help dt { font-weight: 600; color: var(--ink); margin-top: .5rem; }
  .help dd { margin: .1rem 0 0; }
  footer { margin-top: 1.5rem; color: var(--dim); font-size: .8125rem; }
  footer p { margin: 0 0 .5rem; }
  .sr-only { position: absolute; width: 1px; height: 1px; padding: 0; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; border: 0; }
  @media (max-width: 30rem) {
    body { padding: 1rem .75rem 2.5rem; }
    .band { flex: 1 0 100%; }
    /* Compact, so the list starts on the first screen. */
    .lede { display: none; }
    .status { margin: .5rem 0 .875rem; }
    .actions { font-size: .8125rem; }
    .actions button { padding: .375rem .5rem; }
    .goal-grid { grid-template-columns: 1fr 1fr; gap: .375rem; }
    .goal { min-height: 0; padding: .5rem .625rem; }
    .goal-hint { display: none; }
    .chart { flex-basis: 4rem; }
    .row summary { flex-wrap: wrap; }
  }
</style>
</head>
<body>
<a class="skip" href="#lists">Skip to the fire list</a>
<div class="wrap">
  <header class="top">
    <div>
      <h1>Wildfire Watch</h1>
      <p class="lede">Live fires worldwide from satellites, how each one is changing, live cameras nearby, and fire weather for any place you care about.</p>
    </div>
    <nav class="top-links" aria-label="Wildfire Watch">
      <a href="#help">How to use</a>
      <a href="/wildfire/guide">For researchers</a>
      <a id="globe-home" href="/?map">3D map</a>
      <!-- contact -->
      <!-- account -->
    </nav>
  </header>
  <main>
  <p id="signed-out" class="alert" role="alert" hidden>You are signed out. <a href="/login">Sign in again</a> to see new data.</p>
  <p class="status" id="status" role="status" aria-live="polite">Loading the live fire list&hellip;</p>

  <section aria-labelledby="goals-title">
    <h2 id="goals-title">What are you looking for?</h2>
    <div class="goal-grid" role="group" aria-labelledby="goals-title">
      <button type="button" class="goal" data-goal="world" aria-pressed="true"><span class="goal-title">Live fires worldwide</span><span class="goal-hint">Everything satellites see burning now, most powerful first</span><span class="goal-count" data-count="world"></span></button>
      <button type="button" class="goal" data-goal="growing" aria-pressed="false"><span class="goal-title">Growing now</span><span class="goal-hint">New, burning again, or clearly stronger than yesterday</span><span class="goal-count" data-count="growing"></span></button>
      <button type="button" class="goal" data-goal="cameras" aria-pressed="false"><span class="goal-title">Watch live</span><span class="goal-hint">Fires with a live public camera in reach</span><span class="goal-count" data-count="cameras"></span></button>
      <button type="button" class="goal" data-goal="near" aria-pressed="false"><span class="goal-title">Near a place</span><span class="goal-hint">The fires, fire weather and live cameras around a town</span><span class="goal-count" data-count="near"></span></button>
      <button type="button" class="goal" data-goal="attention" aria-pressed="false"><span class="goal-title">US incidents by risk</span><span class="goal-hint">Official US fires, ranked by how much attention they need</span><span class="goal-count" data-count="attention"></span></button>
      <button type="button" class="goal" data-goal="assets" aria-pressed="false"><span class="goal-title">Near infrastructure</span><span class="goal-hint">US fires with a datacenter or dam within 25 km, or downwind</span><span class="goal-count" data-count="assets"></span></button>
      <button type="button" class="goal" data-goal="watched" aria-pressed="false"><span class="goal-title">My watchlist</span><span class="goal-hint">Fires you follow, with what changed since you last looked</span><span class="goal-count" data-count="watched"></span></button>
    </div>
  </section>

  <section class="panel" id="place-panel" aria-labelledby="place-title" hidden>
    <h2 id="place-title">Which place?</h2>
    <form id="place-form" class="place-form" role="search">
      <label for="place-input">A town, or coordinates as latitude, longitude</label>
      <div class="place-row">
        <input id="place-input" type="search" autocomplete="off" maxlength="120" placeholder="e.g. Redding, CA   or   40.59, -122.39" />
        <button type="submit" class="primary">Find</button>
        <button type="button" id="use-location">Use my location</button>
      </div>
      <div class="place-row">
        <label for="radius">Show fires within</label>
        <select id="radius"></select>
      </div>
    </form>
    <div id="place-choices" class="choices" hidden></div>
    <p id="place-note" class="note" hidden></p>
    <article id="weather" class="weather" aria-live="polite" hidden></article>
    <details id="place-cams" class="place-cams" hidden></details>
  </section>

  <details class="refine" id="refine">
    <summary>Refine the list <span class="refine-count" id="refine-count"></span></summary>
    <div class="refine-grid">
      <label>Search a place, name or ID<input id="q" type="search" autocomplete="off" maxlength="80" placeholder="e.g. Queensland, Park Fire" /></label>
      <label data-for="areas">Country<select id="country"><option value="">All countries</option></select></label>
      <label data-for="areas">Fire power per satellite pass<select id="power"></select></label>
      <label data-for="areas">How it is changing<select id="status-filter"></select></label>
      <label data-for="areas" class="check"><input type="checkbox" id="permanent" />Also show volcanoes, gas flares and industry</label>
      <label data-for="incidents">US state<select id="state"><option value="">All states</option></select></label>
      <label data-for="incidents">Risk band<select id="band">${BAND_OPTIONS.map(option).join('')}</select></label>
      <label data-for="incidents">Size<select id="acres"></select></label>
      <label data-for="incidents">Containment<select id="cont"></select></label>
      <label data-for="incidents" class="check"><input type="checkbox" id="old" />Also show old records<span id="old-count"></span></label>
      <label>Order<select id="sort"></select></label>
    </div>
    <p class="note" data-for="areas">Fire power is the heat a satellite measures as it passes over, in megawatts (MW). About half of all areas are small burns of a few megawatts. A large wildfire burning hard is usually well over 100 MW.</p>
    <p class="note" data-for="incidents">An incident is shown when it was reported in the last 7 days, or when satellites saw heat inside its perimeter in the last 48 hours. The official feed keeps others for months: those are the old records.</p>
    <p class="note" data-for="incidents">How missing data is treated: a size filter hides fires with no reported size. The containment filter keeps fires that have no containment report, which is about half of them.</p>
  </details>

  <p id="watch-alert" class="alert" role="status" hidden></p>
  <div class="bar">
    <div class="actions">
      <button type="button" id="clear" hidden>Clear filters</button>
      <button type="button" id="copy-link">Copy link</button>
      <button type="button" id="download">Download CSV</button>
      <a id="open-globe" href="/?map">Show on the 3D map</a>
      <span id="flash" class="flash" role="status"></span>
    </div>
  </div>
  <div id="lists">
    <section id="areas-section" aria-labelledby="areas-title">
      <h2 id="areas-title" class="list-title">Fire areas seen by satellite</h2>
      <p class="note">Chart: fire power per satellite pass over the past week <span class="key day">Afternoon</span><span class="key night">Night</span></p>
      <p id="areas-summary" class="summary" aria-live="polite"></p>
      <p id="areas-empty" class="empty" hidden></p>
      <ul id="areas" class="list" aria-label="Fire areas"></ul>
      <button type="button" id="more-areas" class="more" hidden>Show more</button>
    </section>
    <section id="incidents-section" aria-labelledby="incidents-title">
      <h2 id="incidents-title" class="list-title">US incidents <span class="list-sub">official perimeters, ranked by risk</span></h2>
      <p id="summary" class="summary" aria-live="polite"></p>
      <p id="empty" class="empty" hidden></p>
      <ul id="results" class="list" aria-label="US incidents"></ul>
    </section>
  </div>

  <section id="help" class="help" aria-labelledby="help-title">
    <h2 id="help-title">How to use Wildfire Watch</h2>
    <ol>
      <li><strong>Pick what you are looking for</strong> at the top. Each choice sets a sensible filter and order, and the line above the list says exactly what you are seeing.</li>
      <li><strong>Narrow it down</strong> with <em>Refine the list</em> if you need to: a country, a minimum fire power, how it is changing, or a name.</li>
      <li><strong>Open a fire</strong> to see its past week, the weather there, what the fire service says and any live camera. Press <em>Watch</em> to follow it.</li>
    </ol>
    <p>The page refreshes every five minutes. New satellite data arrives several times a day, about three hours after each pass, so between passes nothing changes.</p>

    <details><summary>How a fire is measured, and what growing means</summary><div>
      <p>NASA's satellites (VIIRS on NOAA-20 and NOAA-21, and MODIS) detect heat from fires. Each passes over every place about twice a day: once early in the afternoon and once at night. Detections that touch are grouped into <strong>fire areas</strong> of up to about 100 km.</p>
      <p>Fires burn much harder in the afternoon than at night, so comparing now with a few hours ago would mislead. Wildfire Watch takes the <strong>fire power per satellite pass</strong> over the latest afternoon and night, and compares it with the same passes, by the same satellites, one day earlier.</p>
      <table>
        <tr><th>Status</th><th>Means</th></tr>
        <tr><td>New</td><td>First heat seen here in the past week</td></tr>
        <tr><td>Burning again</td><td>Seen earlier this week, nothing the day before, burning now</td></tr>
        <tr><td>Growing</td><td>Stronger than a day earlier, by more than chance would explain</td></tr>
        <tr><td>No clear change</td><td>Any difference is within what satellites can miss or miscount</td></tr>
        <tr><td>Easing</td><td>Weaker than a day earlier, by more than chance would explain</td></tr>
        <tr><td>Quiet</td><td>Nothing seen in the latest afternoon and night: out, or hidden by cloud or smoke</td></tr>
      </table>
      <p>A percentage appears only when there are enough readings on both days, always with the range it could really be. A small fire seen as two or three dots cannot support one.</p>
      <p><strong>How far to trust it.</strong> We checked the method on a week of worldwide data. When two satellites judged the same fire separately, they agreed on the direction about 7 times in 10, where guessing gives 5. So treat a status as good evidence, not proof, and look at the week chart. The status describes the last day. It does <em>not</em> predict the next: fires marked growing were no more likely to burn harder the day after.</p>
      <p>Satellite heat is not proof of a wildfire. Crop and land-clearing burns also show, especially in Africa and South Asia. Volcanoes, gas flares, mines and factories burn in one spot for days and are set aside; tick the box under <em>Refine the list</em> to see them. A few are missed.</p>
    </div></details>

    <details><summary>Fire weather, official alerts and cameras</summary><div>
      <p><strong>Fire weather</strong> says how easily a fire could start and spread at a place in the next 24 hours, from humidity, temperature, wind and recent rain, and whether that is rising or falling against the last 24 hours, as a percentage. Every fire in the list has it, and <em>Near a place</em> gives it for anywhere on land. It comes from NOAA's worldwide forecast, with one value for each 28 km.</p>
      <p><strong>How far to trust it.</strong> We compared it with 2,400 weather stations around the world on eight dates in 2025. Its class was the same as the station's 57% of the time and at most one class off 95% of the time. When it said Very high or Extreme, the station had High or above in 87% of cases, but Very high or Extreme itself in only half.</p>
      <p>Trust the direction more than the percentage. When it said rising, the station's index did go up 78% of the time, but by less: typically 36% where this page would show 64%. A single canyon or ridge can also be far windier than the 28 km around it. If there is a weather station near the fire, its readings are better.</p>
      <p>It is weather, not a forecast of any fire. We followed the fires of five days in December 2026, 26,700 next-day comparisons: a fire burned harder the next day 30% of the time when its fire weather was rising, 33% when it was steady and 28% when it was falling. So use it to know the conditions, not to guess which fire will grow.</p>
      <p><strong>Official</strong> lines show what the responsible fire service publishes for a fire within 25 km: its warning level, type, status and size, with a link. Today this covers New South Wales (Rural Fire Service); US fires have their own list. Elsewhere, look for your local authority.</p>
      <p><strong>Watch live</strong> lists fires with a public camera in reach: 60 km for mountain lookouts (ALERTCalifornia), 25 km for road and public webcams. Cameras that point at the fire come first when their direction is known. They send pictures, not video, with the time in the picture or its age underneath, and a click fills the screen. A camera that is switched off says so. Most of the world has no public camera near its fires. <strong>Near a place</strong> shows the cameras around any place, whether or not it burns there.</p>
    </div></details>

    <details><summary>Following a fire</summary><div>
      <p>Press <strong>Watch</strong> on a fire area to follow it. While the page is open it checks every five minutes, and a banner at the top tells you when a fire you follow is seen again, changes status or goes quiet. The browser tab shows the count too. It does not send emails or phone alerts.</p>
      <p><strong>View from space</strong> plays the last three hours from a weather satellite where one covers the area (the Americas, Asia and Australia, one picture every 10 minutes), then shows the latest detailed satellite image with every detection as a dot. You can step back day by day.</p>
    </div></details>

    <details><summary>What the score means (US incidents)</summary><div>
      <p>The list holds the incidents that are active: reported in the last 7 days, or with heat seen by satellites inside the perimeter in the last 48 hours. The official feed keeps others for months after the fire is out; tick <em>Also show old records</em> under <em>Refine the list</em> to see them.</p>
      <p>Each gets a score from 0 to 100 for how much attention it warrants. It is built from four parts, each scored 0 to 100:</p>
      <table>
        <tr><th>Part</th><th>Weight</th><th>What it looks at</th></tr>
        <tr><td>Fire behaviour</td><td>35%</td><td>Reported behaviour, how much is still uncontained, and size</td></tr>
        <tr><td>Infrastructure</td><td>30%</td><td>Datacenters and dams within 25 km, and suppression cost per acre</td></tr>
        <tr><td>Wind</td><td>20%</td><td>Wind speed at the fire, and whether it blows toward infrastructure</td></tr>
        <tr><td>Report freshness</td><td>15%</td><td>How recently the perimeter was updated</td></tr>
      </table>
      <p>The bands: <strong>Critical</strong> 75 and above, <strong>High</strong> 60&ndash;74, <strong>Elevated</strong> 45&ndash;59, <strong>Watch</strong> 30&ndash;44, <strong>Low</strong> below 30. The scale is absolute: on a quiet day most fires are Low, and that is the honest answer. A part with no data scores zero, and each fire says which data was missing.</p>
    </div></details>

    <details><summary>Fire risk and fire weather: two different scales</summary><div>
      <p><strong>Fire risk</strong> (the bands on each fire, Low to Critical) is about a fire that is <em>already burning</em>: how much attention it needs now.</p>
      <p><strong>Fire weather</strong> (the card under a place, Low to Extreme) is about a <em>place</em>: how easily a fire could start and spread there in the next 24 hours, from humidity, temperature, wind and recent rain. It says nothing about whether anything is burning.</p>
      <p>They answer different questions and are never added together. A place can have Extreme fire weather and no fire at all.</p>
    </div></details>

    <details><summary>Glossary</summary><div><dl>
      <dt>Acres</dt><dd>The burned area reported for the fire. One acre is about 0.4 hectares; 1,000 acres is about 4 km&sup2;.</dd>
      <dt>Contained</dt><dd>The share of the fire's edge that crews have controlled. 100% contained fires are left out of the list.</dd>
      <dt>Perimeter</dt><dd>The mapped outline of the fire. It can be hours behind the real fire edge.</dd>
      <dt>Infrastructure nearby / downwind</dt><dd>Datacenters and dams within 25 km of the fire's centre, and those within 40 km in the direction the wind is blowing.</dd>
      <dt>Evidence</dt><dd>How much of the fire's record the score could use: well, partly or poorly evidenced. Two fires with the same score are not the same claim if one is poorly evidenced.</dd>
      <dt>Fire weather index</dt><dd>The Fosberg Fire Weather Index, 0 to 100, from temperature, humidity and wind.</dd>
      <dt>Red-flag-style hours</dt><dd>Hours with humidity at or below 15% and strong wind or gusts. Similar to the thresholds behind official Red Flag Warnings, but not an official warning.</dd>
    </dl></div></details>

    <details><summary>What this tool cannot tell you</summary><div>
      <ul>
        <li>It does not forecast where a fire will spread.</li>
        <li>It is not a life-safety tool. It does not replace an evacuation order or an official warning; follow your local authorities.</li>
        <li>It is not minute-by-minute. Satellite heat arrives about three hours after each pass, and a fast fire can change completely in that time.</li>
        <li>It cannot see small fires, fires under thick cloud, or a fire that burned out between two passes. An empty list near you does not mean there is no fire: on one evening in December 2026, satellites had seen 3 of the 10 bush and grass fires that the fire service of New South Wales listed.</li>
        <li>Fire power is not burned area, and it cannot tell a wildfire from a planned burn. The US incident list and its risk score cover the US only. Fire weather works anywhere.</li>
        <li>It does not measure climate change. The record behind each fire is one week long.</li>
        <li>Infrastructure means datacenters and dams, not homes or people. A fire heading for a town with neither will score lower than it should.</li>
        <li>The wind comes from a coarse global model and cannot see valleys or slopes.</li>
      </ul>
    </div></details>

    <details><summary>Sharing, exporting and your watchlist</summary><div>
      <p><strong>Copy link</strong> copies a link that opens the same choice, place and filters for anyone with a login. <em>Copy link to this fire</em>, inside a fire, does the same for one fire. <strong>Download CSV</strong> saves every fire that matches, not only those on screen, with the data time and method version on every row. The <a href="/wildfire/guide">guide for researchers</a> explains every column, how far to trust it, how to download past days and how to cite the data.</p>
      <p>Your <strong>watchlist</strong> is kept in this browser. It does not follow your login to another computer, and nobody else can see it.</p>
    </div></details>

    <details><summary>Where the data comes from</summary><div>
      <ul>
        <li>Live fires worldwide: NASA FIRMS active fire data (VIIRS and MODIS), public domain. We acknowledge the use of data from NASA's Fire Information for Resource Management System (FIRMS).</li>
        <li>Place names for fire areas: Natural Earth, public domain.</li>
        <li>Cameras: ALERTCalifornia | UC San Diego (free to share with this credit, not for commercial use), Live Traffic NSW (Transport for NSW), Caltrans and the other public operators named on each camera.</li>
        <li>Official incidents in New South Wales: &copy; State of New South Wales (NSW Rural Fire Service), CC BY 4.0.</li>
        <li>US fires and perimeters: National Interagency Fire Center (WFIGS), public domain.</li>
        <li>Wind for the score: NOAA GFS, public domain.</li>
        <li>Infrastructure: OpenStreetMap contributors (ODbL 1.0).</li>
        <li>Fire weather: NOAA's Global Forecast System (public domain). Only when its files cannot be read, Open-Meteo (CC BY 4.0) stands in.</li>
        <li>Place search: GeoNames (geonames.org, CC BY 4.0), every town with more than 500 people.</li>
        <li>Location view: NASA GIBS satellite frames and ALERTCalifornia cameras (UC San Diego), loaded directly by your browser.</li>
      </ul>
    </div></details>

    <details><summary>Your login and what is recorded</summary><div>
      <p>Your login is yours alone; please do not share it. Click your name at the top to change how you sign in, to sign out everywhere, or to create a key that lets a script download the data.</p>
      <p>To keep the service secure, the server records when each login signs in and from which network address, and deletes those records after 30 days. It does not record what you look at. The names of places you search for on this page stay on this server. Fire weather is worked out here from NOAA's public files; only when those cannot be read does the server ask Open-Meteo about the position, without your name. When you open a satellite view or a camera in California, your browser loads the picture directly from its publisher, who can see your network address. The 3D map does so for all its map pictures, and its own search box asks Photon, a public OpenStreetMap search. There is no advertising or tracking.</p>
    </div></details>
  </section>
  </main>

  <footer>
    <p>Wildfire Watch ranks where attention is warranted. It is not a fire-spread forecast and not a life-safety product. Follow official warnings and evacuation orders.</p>
  </footer>
</div>
<script type="module" src="/wildfire/app.js"></script>
</body>
</html>
`;

const PAGE_HEADERS = Object.freeze({
  'Content-Type': 'text/html; charset=utf-8',
  // The document is static but the deployment may change under a saved link.
  'Cache-Control': 'no-store',
  'Content-Security-Policy': WILDFIRE_PAGE_CSP,
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'geolocation=(self), camera=(), microphone=()',
});

const GUIDE_HEADERS = Object.freeze({
  ...PAGE_HEADERS,
  'Content-Security-Policy': GUIDE_CSP,
});

const SCRIPT_HEADERS = Object.freeze({
  'Content-Type': 'text/javascript; charset=utf-8',
  'Cache-Control': 'no-cache',
  'X-Content-Type-Options': 'nosniff',
});

/** Who is signed in, where there are logins (`server/accounts`). */
const accountLinks = ({ name, admin }) =>
  `${admin ? '<a href="/people">People</a>\n      ' : ''}<a href="/account">Your login (${escapeHtml(name)})</a>`;

/** The page, its scripts and the guide, on the dev and preview servers alike. */
export function wildfirePage({
  readScript = (url) => readFileSync(url, 'utf8'),
  contact = process.env.WILDFIRE_CONTACT,
  origin = process.env.WILDFIRE_ORIGIN || undefined,
  archive = fireArchive,
} = {}) {
  const html = WILDFIRE_PAGE_HTML.replace(CONTACT_SLOT, () =>
    contactLink(contact),
  );
  const pageFor = (account) =>
    html.replace(ACCOUNT_SLOT, () => (account ? accountLinks(account) : ''));
  const scripts = Object.fromEntries(
    Object.entries(SCRIPTS).map(([path, url]) => [path, readScript(url)]),
  );

  async function handler(req, res) {
    // `use('/wildfire')` also catches deeper paths; only the page, its two
    // scripts and the guide are served, everything else is a 404.
    const path = (req.url || '/').split('?')[0];
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, {
        'Content-Type': 'text/plain; charset=utf-8',
        Allow: 'GET',
      });
      res.end('Method not allowed');
      return;
    }
    const head = req.method === 'HEAD';
    if (path === '/' || path === '') {
      res.writeHead(200, PAGE_HEADERS);
      res.end(head ? undefined : pageFor(origin && req.account));
      return;
    }
    if (path === '/guide') {
      const guide = guidePage({
        // Without logins only this computer is served, and no key is needed.
        origin: origin ?? `http://localhost:${req.socket?.localPort ?? 4173}`,
        keys: Boolean(origin),
        contact,
        days: await archive.days(),
      });
      res.writeHead(200, GUIDE_HEADERS);
      res.end(head ? undefined : guide);
      return;
    }
    if (Object.hasOwn(scripts, path)) {
      res.writeHead(200, SCRIPT_HEADERS);
      res.end(head ? undefined : scripts[path]);
      return;
    }
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
  }

  return {
    name: 'wildfire-page',
    configureServer({ middlewares }) {
      middlewares.use(PAGE_PATH, handler);
    },
    configurePreviewServer({ middlewares }) {
      middlewares.use(PAGE_PATH, handler);
    },
  };
}

export const WILDFIRE_PAGE_PATH = PAGE_PATH;
