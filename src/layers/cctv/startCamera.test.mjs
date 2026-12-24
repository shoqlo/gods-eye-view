// Which camera the panel opens on: the nearest to the view, until somebody
// picks one. (It used to be the first of the catalog, wherever that is.)
import assert from 'node:assert/strict';
import test from 'node:test';
import { createLifecycle } from './lifecycle.js';
import { createNavigation } from './navigation.js';
import { createModel } from './model.js';
import { createState } from './state.js';

const radians = (degrees) => (degrees * Math.PI) / 180;
/** Parts this test is not about: anything asked of them does nothing. */
const silent = (known = {}) =>
  new Proxy(known, { get: (part, name) => part[name] ?? (() => {}) });

function layer(cameras) {
  const services = silent({
    sprites: silent(),
    activation: silent(),
    picking: silent(),
    focus: silent(),
    render: silent(),
    overlay: silent(),
  });
  const state = createState({ services });
  state._cctvOverlayHost = silent();
  state._records = cameras.map((camera) => ({ camera }));
  state._recordById = new Map(state._records.map((r) => [r.camera.id, r]));
  const look = (lat, lon) => {
    state._viewer = {
      camera: {
        positionCartographic: {
          latitude: radians(lat),
          longitude: radians(lon),
          height: 60_000,
        },
      },
    };
  };
  const parts = {};
  const deps = { state, services, parts, source: {} };
  parts.model = createModel(deps);
  parts.navigation = createNavigation(deps);
  parts.selection = silent({
    getActiveRecord: () => state._recordById.get(state._activeCameraId),
  });
  for (const name of [
    'projection',
    'frames',
    'rendering',
    'geometryQueue',
    'cards',
    'presentation',
    'gestures',
    'calibration',
    'catalog',
    'controls',
  ])
    parts[name] = silent();
  return { state, look, ...createLifecycle(deps).methods };
}

test('turning cameras on starts with the one nearest the view, and keeps a picked one', () => {
  const { state, look, enable, disable } = layer([
    { id: 'san-diego', lat: 32.7, lon: -117.2 },
    { id: 'katoomba', lat: -33.7, lon: 150.3 },
    { id: 'abilene', lat: 32.4, lon: -99.7 },
  ]);
  look(-33.9, 150.9);
  enable();
  assert.equal(state._activeCameraId, 'katoomba');

  // Off, away to Texas, and on again: nobody chose Katoomba.
  disable();
  look(32.1, -99.9);
  enable();
  assert.equal(state._activeCameraId, 'abilene');

  // A camera somebody picked is still there after switching the layer off.
  state._activeCameraId = 'san-diego';
  state._activeCameraChosen = true;
  disable();
  enable();
  assert.equal(state._activeCameraId, 'san-diego');

  // Without a view there is still a camera to start with.
  state._activeCameraChosen = false;
  state._viewer = null;
  enable();
  assert.equal(state._activeCameraId, 'san-diego');
});
