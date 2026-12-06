import assert from 'node:assert/strict';
import test from 'node:test';
import {
  camerasNear,
  defaultCriteria,
  describeAreasView,
  findAreas,
  fireOutlook,
  goalShows,
  officialNear,
  officialText,
  withGoal,
} from './finder.js';

const GRAFTON_FIRE = { id: 'a', centroid: { lat: -29.5422, lon: 152.9465 }, status: 'growing', frp24: 269 };
const KIMBERLEY = { id: 'b', centroid: { lat: -18.07, lon: 123.0 }, status: 'growing', frp24: 11179 };
const CAMERAS = [
  { name: 'Grafton Bridge', lat: -29.693, lon: 152.934 },
  { name: 'Sydney', lat: -33.87, lon: 151.2 },
  { name: 'broken', lat: Number.NaN, lon: 1 },
];
const RFS = [
  { title: 'AYRES RD, CLIFDEN', lat: -29.5418, lon: 152.9466, alertLevel: 'Advice', status: 'Being controlled', sizeHa: 139, agency: 'NSW Rural Fire Service' },
  { title: 'Far away', lat: -35, lon: 149, alertLevel: 'Not Applicable', status: 'Under control', sizeHa: null, agency: 'NSW Rural Fire Service' },
];

test('cameras near a fire, nearest first, within 60 km', () => {
  const near = camerasNear(GRAFTON_FIRE.centroid, CAMERAS);
  assert.deepEqual(near.map((entry) => entry.camera.name), ['Grafton Bridge']);
  assert.ok(near[0].km > 16 && near[0].km < 18);
  assert.deepEqual(camerasNear(KIMBERLEY.centroid, CAMERAS), []);
  assert.deepEqual(camerasNear(null, CAMERAS), []);
});

test('"Watch live" lists only fire areas with a camera in reach', () => {
  const criteria = withGoal(defaultCriteria(), 'cameras');
  assert.deepEqual(goalShows('cameras'), { areas: true, incidents: false });
  const cameraCount = (area) => camerasNear(area.centroid, CAMERAS).length;
  const result = findAreas([KIMBERLEY, GRAFTON_FIRE], criteria, { cameraCount });
  assert.deepEqual(result.rows.map((row) => row.area.id), ['a']);
  assert.equal(
    describeAreasView(criteria, { shown: 1, total: 2 }),
    '1 fire area with a public camera within 60 km',
  );
});

test('the official incident at a fire area is found and described', () => {
  const match = officialNear(GRAFTON_FIRE.centroid, RFS);
  assert.equal(match.incident.title, 'AYRES RD, CLIFDEN');
  assert.ok(match.km < 1);
  assert.equal(officialNear(KIMBERLEY.centroid, RFS), null);
  assert.equal(officialText(match.incident), 'Advice · Being controlled · 139 ha · NSW Rural Fire Service');
  assert.equal(officialText(RFS[1]), 'Under control · NSW Rural Fire Service');
});

test('the outlook combines the fire trend with the fire-weather trend', () => {
  const rising = { danger: 'high', trend: { direction: 'rising', changePct: 40 } };
  const falling = { danger: 'moderate', trend: { direction: 'falling', changePct: -30 } };
  const steadyExtreme = { danger: 'extreme', trend: { direction: 'steady', changePct: 3 } };
  assert.equal(fireOutlook({ status: 'growing' }, rising).outlook, 'intensify');
  assert.match(fireOutlook({ status: 'growing' }, rising).detail, /rising \(\+40%\)/);
  assert.equal(fireOutlook({ status: 'new' }, steadyExtreme).outlook, 'intensify');
  assert.equal(fireOutlook({ status: 'easing' }, falling).outlook, 'ease');
  assert.equal(fireOutlook({ status: 'growing' }, falling).outlook, 'slowing');
  assert.equal(fireOutlook({ status: 'quiet' }, rising).headline, 'Quiet, but could reignite');
  assert.equal(fireOutlook({ status: 'easing' }, rising).headline, 'Easing, but could flare up');
  assert.equal(fireOutlook({ status: 'steady' }, { danger: 'high', trend: { direction: 'steady', changePct: 5 } }).outlook, 'hold');
  assert.equal(fireOutlook({ status: 'growing' }, null).outlook, 'uncertain');
  assert.equal(fireOutlook({ status: 'growing' }, rising).weatherChangePct, 40);
});
