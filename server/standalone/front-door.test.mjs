import assert from 'node:assert/strict';
import test from 'node:test';
import { FIRES_PATH, frontDoor, MAP_PATH } from './front-door.js';

const PAGE = { accept: 'text/html,application/xhtml+xml,*/*;q=0.8' };

/** Where a request is sent, or 'on' when the next in line answers it. */
function ask(url, { method = 'GET', headers = PAGE } = {}) {
  let sent;
  const res = {
    writeHead(status, { Location }) {
      sent = `${status} ${Location}`;
    },
    end() {},
  };
  frontDoor({ url, method, headers }, res, () => {
    sent = 'on';
  });
  return sent;
}

test('the bare address leads to the fires, for people', () => {
  assert.equal(ask('/'), `303 ${FIRES_PATH}`);
  assert.equal(ask('/', { method: 'HEAD' }), `303 ${FIRES_PATH}`);
  assert.equal(ask('/', { headers: { accept: '*/*' } }), 'on');
  assert.equal(ask('/', { headers: {} }), 'on');
  assert.equal(ask('/', { method: 'POST' }), 'on');
});

test('the map and everything else stay where they are', () => {
  for (const url of [MAP_PATH, FIRES_PATH, '/?embed=1', '/index.html', '//'])
    assert.equal(ask(url), 'on', url);
});
