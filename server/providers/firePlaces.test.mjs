import assert from 'node:assert/strict';
import test from 'node:test';
import { placeAt } from './firePlaces.js';

test('a fire is named by the nearest town, the state and the country', () => {
  assert.deepEqual(placeAt(-29.5422, 152.9465), {
    label: 'New South Wales, Australia',
    near: '19 km N of Grafton',
    state: 'New South Wales',
    country: 'Australia',
    iso2: 'AU',
  });
  assert.equal(placeAt(40.58, -122.4).near, 'Near Redding');
});

test('country names are written out', () => {
  assert.equal(placeAt(5.6, 28.1).label, 'Western Equatoria, South Sudan');
});

test('a town across a border never names the fire', () => {
  // El Paso, Texas, is just over the river; the name must come from Mexico.
  const place = placeAt(31.6, -106.5);
  assert.equal(place.country, 'Mexico');
  assert.doesNotMatch(place.near ?? '', /El Paso/);
});

test('open sea and nonsense have no country and no town', () => {
  assert.deepEqual(placeAt(0, -30), {
    label: 'Offshore',
    near: null,
    state: null,
    country: null,
    iso2: null,
  });
  assert.equal(placeAt(Number.NaN, 0).label, 'Unknown place');
});

test('the date line does not send a fire round the world', () => {
  assert.match(placeAt(-16.9, 179.95).near, /^\d+ km (S|E|SE) of Labasa$/);
});
