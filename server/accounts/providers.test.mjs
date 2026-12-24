/** What the rest of the server does differently for somebody the gate knows. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { clientKey, makeRateLimiter } from '../providers/common/rate-limit.js';
import { admitSameSite } from '../providers/common/same-site.js';

const PROXY = '172.18.0.2';
const request = (account, headers = {}) => ({
  account,
  headers: { host: 'fires.example.org', ...headers },
  socket: { remoteAddress: PROXY },
});
const refused = (req) => {
  const res = { setHeader() {}, end() {} };
  const verdict = admitSameSite(req, res);
  assert.equal(res.statusCode, verdict ? 403 : undefined);
  return verdict;
};

test('behind one proxy, each person has their own allowance', () => {
  const allow = makeRateLimiter({ windowMs: 60_000, max: 2, globalMax: 100 });
  const ana = request({ name: 'ana', admin: false });
  const bo = request({ name: 'bo', admin: false });
  assert.deepEqual(
    [ana, ana, ana, bo].map((req) => allow(clientKey(req))),
    [true, true, false, true],
  );
  assert.equal(clientKey(request(undefined)), PROXY);
  assert.notEqual(
    clientKey(request({ name: PROXY, admin: false })),
    PROXY,
    'a login cannot be named after an address',
  );
});

test('a known person is let through a proxy; a stranger or another site is not', () => {
  const ana = { name: 'ana', admin: false };
  const proxied = { 'x-forwarded-for': '203.0.113.9' };
  assert.equal(refused(request(undefined, proxied)), true);
  assert.equal(refused(request(ana, proxied)), false);
  assert.equal(
    refused(request(ana, { ...proxied, 'sec-fetch-site': 'cross-site' })),
    true,
  );
  assert.equal(
    refused(request(ana, { ...proxied, origin: 'https://evil.example' })),
    true,
  );
  // A header cannot claim to be somebody.
  assert.equal(
    refused(request(undefined, { ...proxied, account: 'ana' })),
    true,
  );
});
