import assert from 'node:assert/strict';
import test from 'node:test';

import { isHostedServer } from './hostedServer.js';

const answering = (status, body) => async (url) => {
  assert.equal(url, '/api/setup/status');
  return new Response(body, { status });
};

test('only a clear yes counts as a hosted server', async () => {
  const hosted = (fetchImpl) => isHostedServer({ fetchImpl });
  assert.equal(await hosted(answering(404, '{"hosted":true}')), true);
  assert.equal(await hosted(answering(200, '{"hosted":true}')), false);
  assert.equal(await hosted(answering(404, '{"error":"not found"}')), false);
  assert.equal(await hosted(answering(404, '<h1>Not found</h1>')), false);
  assert.equal(
    await hosted(async () => {
      throw new TypeError('offline');
    }),
    false,
  );
});
