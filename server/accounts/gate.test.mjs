import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  accountsPlugin,
  addressOf,
  createGate,
  createWrongPasswords,
  publicOrigin,
  safeNext,
} from './gate.js';
import { INTERNAL_HEADERS } from './internal.js';
import { createPeople, createSignInRecord } from './people.js';

const ORIGIN = 'https://fires.example.org';
const PASSWORD = 'purple otter climbs rope';
const PAGE = { accept: 'text/html,*/*' };
const FORM = {
  'content-type': 'application/x-www-form-urlencoded',
  'sec-fetch-site': 'same-origin',
};

/** The gate on a real server, in front of a site that says who it sees. */
async function setup(t, options = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'wildfire-gate-'));
  const people = createPeople({ dir });
  await people.accept(people.invite('boss', { admin: true }).code, PASSWORD);
  await people.accept(people.invite('sam').code, PASSWORD);
  const reached = [];
  const gate = createGate({
    origin: ORIGIN,
    people,
    record: createSignInRecord({ dir }),
    warn: () => {},
    ...options,
  });
  const server = http.createServer((req, res) =>
    gate(req, res, () => {
      reached.push(req.url);
      res.end(JSON.stringify({ account: req.account ?? null }));
    }),
  );
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
    rmSync(dir, { recursive: true, force: true });
  });
  /** `target` goes out exactly as written: no browser tidies it first. */
  const ask = (target, { method = 'GET', headers = {}, form } = {}) =>
    new Promise((resolve, reject) => {
      const body = form && new URLSearchParams(form).toString();
      const req = http.request(
        {
          port: server.address().port,
          host: '127.0.0.1',
          path: target,
          method: form ? 'POST' : method,
          headers: { ...(form ? FORM : {}), ...headers },
        },
        (res) => {
          let text = '';
          res.on('data', (chunk) => (text += chunk));
          res.on('end', () =>
            resolve({
              status: res.statusCode,
              headers: res.headers,
              text,
              cookie: res.headers['set-cookie']?.[0].split(';')[0],
            }),
          );
        },
      );
      req.on('error', reject);
      req.end(body);
    });
  const signIn = async (name) =>
    (await ask('/login', { form: { name, password: PASSWORD } })).cookie;
  return { ask, dir, people, reached, signIn };
}

test('nothing on the site answers a stranger', async (t) => {
  const { ask, reached } = await setup(t);
  for (const target of [
    '/',
    '/wildfire',
    '/wildfire/app.js',
    '/api/fire-watch',
    '/assets/index.js',
    '/account',
    '/people',
    '/mcp',
    // Close to an open page, but not one.
    '/login/',
    '/LOGIN',
    '//login',
    '/login%2f..%2fwildfire',
    '/healthz/../wildfire',
    '/healthz/x',
    '/%68ealthz',
    '/welcome/x',
    'https://fires.example.org/wildfire',
    'http://evil.example/api/fire-watch',
  ]) {
    const answer = await ask(target);
    assert.ok(
      [303, 401].includes(answer.status) || answer.text.includes('Sign in'),
      `${target}: ${answer.status}`,
    );
  }
  assert.deepEqual(reached, []);
});

test('a browser is sent to the sign-in page and back; a program is told', async (t) => {
  const { ask } = await setup(t);
  const page = await ask('/wildfire?goal=growing&co=Chile', { headers: PAGE });
  assert.equal(page.status, 303);
  assert.equal(
    page.headers.location,
    '/login?next=%2Fwildfire%3Fgoal%3Dgrowing%26co%3DChile',
  );
  const api = await ask('/api/fire-watch', { headers: { accept: '*/*' } });
  assert.equal(api.status, 401);
  assert.equal(JSON.parse(api.text).error, 'sign_in_needed');

  const back = await ask(page.headers.location, {
    form: { name: 'Sam', password: PASSWORD },
  });
  assert.equal(back.status, 303);
  assert.equal(back.headers.location, '/wildfire?goal=growing&co=Chile');
});

test('the site is up for a health check, which says nothing else', async (t) => {
  const { ask } = await setup(t);
  const answer = await ask('/healthz');
  assert.equal(answer.status, 200);
  assert.equal(answer.text, '{"ok":true}');
});

test('signing in: the cookie is locked down, and the site knows the person', async (t) => {
  const { ask, dir } = await setup(t);
  const page = await ask('/login');
  assert.equal(page.status, 200);
  assert.match(page.headers['content-security-policy'], /default-src 'none'/);
  assert.doesNotMatch(page.text, /<script/);
  assert.match(page.headers['strict-transport-security'], /max-age/);

  const wrong = await ask('/login', { form: { name: 'sam', password: 'no' } });
  assert.equal(wrong.status, 401);
  assert.equal(wrong.cookie, undefined);
  const nobody = await ask('/login', {
    form: { name: 'nobody', password: 'no' },
  });
  assert.equal(
    nobody.text.replace('nobody', 'sam'),
    wrong.text,
    'the answer does not tell which names exist',
  );

  const right = await ask('/login', {
    form: { name: 'sam', password: PASSWORD },
  });
  assert.equal(right.status, 303);
  assert.equal(right.headers.location, '/wildfire');
  assert.match(
    right.headers['set-cookie'][0],
    /^__Host-wildfire=[^;]+; Path=\/; Max-Age=2592000; HttpOnly; SameSite=Lax; Secure$/,
  );
  const inside = await ask('/api/fire-watch', {
    headers: { cookie: `other=1; ${right.cookie}` },
  });
  assert.deepEqual(JSON.parse(inside.text), {
    account: { name: 'sam', admin: false },
  });
  assert.match(
    readFileSync(path.join(dir, 'sign-ins.log'), 'utf8'),
    /wrong-password sam 127\.0\.0\.1\n.*wrong-password nobody 127\.0\.0\.1\n.*signed-in sam 127\.0\.0\.1\n/,
  );
});

test('a form is taken only from this site’s own pages', async (t) => {
  const { ask, signIn, people } = await setup(t);
  const cookie = await signIn('boss');
  for (const headers of [
    { 'sec-fetch-site': 'cross-site' },
    { 'sec-fetch-site': 'same-site' },
    { 'sec-fetch-site': '', origin: 'https://evil.example' },
    { 'sec-fetch-site': '' },
    { 'sec-fetch-site': '', origin: 'null' },
  ]) {
    const answer = await ask('/people', {
      form: { action: 'invite', names: 'eve', admin: 'yes' },
      headers: { cookie, ...headers },
    });
    assert.equal(answer.status, 403, JSON.stringify(headers));
  }
  assert.equal(people.list().length, 2);
  // An older browser says where the form came from, and nothing more.
  const old = await ask('/people', {
    form: { action: 'invite', names: 'alex' },
    headers: { cookie, 'sec-fetch-site': '', origin: ORIGIN },
  });
  assert.equal(old.status, 200);
});

test('too many wrong passwords from one place: that place waits, nobody else', async (t) => {
  const { ask } = await setup(t);
  const from = (address, password) =>
    ask('/login', {
      form: { name: 'sam', password },
      headers: { 'x-forwarded-for': address },
    });
  for (let i = 0; i < 10; i += 1)
    assert.equal((await from('198.51.100.7', `guess ${i}`)).status, 401);
  const blocked = await from('198.51.100.7', PASSWORD);
  assert.equal(blocked.status, 429, 'even the right password');
  assert.equal(blocked.headers['retry-after'], '900');
  assert.match(blocked.text, /Try again in 15 minutes/);
  // What the visitor claims comes first; what our own proxy saw comes last.
  assert.equal((await from('9.9.9.9, 198.51.100.7', PASSWORD)).status, 429);
  assert.equal((await from('203.0.113.9', PASSWORD)).status, 303);
});

test('the count of wrong passwords ends after a quarter of an hour', () => {
  const clock = { now: 0 };
  const wrong = createWrongPasswords({ now: () => clock.now });
  for (let i = 0; i < 50; i += 1) wrong.add(`name-${i}`, '2001:db8::1');
  assert.equal(wrong.wait('sam', '2001:db8::99'), 15, 'one home, one count');
  assert.equal(wrong.wait('sam', '2001:db8:0:1::1'), 0);
  clock.now += 10 * 60_000;
  assert.equal(wrong.wait('sam', '2001:db8::1'), 5);
  clock.now += 5 * 60_000;
  assert.equal(wrong.wait('sam', '2001:db8::1'), 0);
});

test('an invitation leads from the link to the fires', async (t) => {
  const { ask, people } = await setup(t);
  const { code } = people.invite('new.person');
  const link = `/welcome?code=${code}`;
  const page = await ask(link);
  assert.equal(page.status, 200);
  assert.match(page.text, /Your login is <strong>new\.person<\/strong>/);
  assert.equal(page.headers['referrer-policy'], 'same-origin');

  const differ = await ask(link, {
    form: { code, password: PASSWORD, again: `${PASSWORD}s` },
  });
  assert.equal(differ.status, 400);
  assert.match(differ.text, /two passwords are not the same/);
  const short = await ask(link, {
    form: { code, password: 'short', again: 'short' },
  });
  assert.match(short.text, /at least 12 characters/);

  const done = await ask(link, {
    form: { code, password: PASSWORD, again: PASSWORD },
  });
  assert.equal(done.status, 303);
  assert.equal(done.headers.location, '/wildfire');
  const inside = await ask('/wildfire', { headers: { cookie: done.cookie } });
  assert.equal(JSON.parse(inside.text).account.name, 'new.person');

  const again = await ask(link);
  assert.equal(again.status, 410);
  assert.match(again.text, /already been used/);
});

test('people: only those allowed to can see, invite and remove', async (t) => {
  const { ask, signIn, people } = await setup(t);
  const sam = await signIn('sam');
  assert.equal(
    (await ask('/people', { headers: { cookie: sam } })).status,
    403,
  );
  assert.equal(
    (
      await ask('/people', {
        form: { action: 'invite', names: 'eve' },
        headers: { cookie: sam },
      })
    ).status,
    403,
  );

  const cookie = await signIn('boss');
  const boss = (form) => ask('/people', { form, headers: { cookie } });
  const invited = await boss({
    action: 'invite',
    names: 'ana@uni.example\n  bo ,cy;ana@uni.example\n',
  });
  assert.match(invited.text, /3 links to send/);
  const codes = [...invited.text.matchAll(/<code>([^<]+)<\/code>/g)].map(
    ([, link]) => new URL(link).searchParams.get('code'),
  );
  assert.deepEqual(codes.map(people.invited), ['ana@uni.example', 'bo', 'cy']);
  assert.match(invited.text, /href="mailto:ana%40uni\.example\?subject=/);

  const bad = await boss({ action: 'invite', names: 'good <script>' });
  assert.equal(bad.status, 400);
  assert.ok(!people.list().some((entry) => entry.name === 'good'));
  assert.match(
    (await boss({ action: 'invite', names: ' ' })).text,
    /at least one/,
  );

  assert.match(
    (await boss({ action: 'remove', name: 'boss' })).text,
    /your own/,
  );
  assert.match((await boss({ action: 'remove', name: 'sam' })).text, /removed/);
  const out = await ask('/api/x', { headers: { cookie: sam } });
  assert.equal(out.status, 401, 'signed out at once');
});

test('your login: password, sign out, sign out everywhere', async (t) => {
  const { ask, signIn } = await setup(t);
  const cookie = await signIn('sam');
  const elsewhere = await signIn('sam');
  const own = (form, jar = cookie) =>
    ask('/account', { form, headers: { cookie: jar } });
  const next = 'quite another password';
  assert.match(
    (
      await own({
        action: 'password',
        current: 'wrong',
        password: next,
        again: next,
      })
    ).text,
    /current password is not right/,
  );
  const changed = await own({
    action: 'password',
    current: PASSWORD,
    password: next,
    again: next,
  });
  assert.match(changed.text, /password is changed/);
  const status = async (jar) =>
    (await ask('/api/x', { headers: { cookie: jar } })).status;
  assert.equal(await status(elsewhere), 401, 'other devices are signed out');
  assert.equal(await status(changed.cookie), 200, 'this one is not');

  const out = await own({ action: 'sign-out' }, changed.cookie);
  assert.equal(out.headers.location, '/login');
  assert.match(out.headers['set-cookie'][0], /=; Path=\/; Max-Age=0;/);
  await own({ action: 'sign-out-everywhere' }, changed.cookie);
  assert.equal(await status(changed.cookie), 401);
});

test('a key for scripts reads data and can do nothing else', async (t) => {
  const { ask, signIn, reached } = await setup(t);
  const cookie = await signIn('boss');
  const made = await ask('/account', {
    form: { action: 'make-key' },
    headers: { cookie },
  });
  const key = /<code>(ww_[\w-]+)<\/code>/.exec(made.text)[1];
  const headers = { authorization: `Bearer ${key}` };
  const read = await ask('/api/fire-watch?format=csv', { headers });
  assert.equal(JSON.parse(read.text).account.name, 'boss');
  assert.equal(read.cookie, undefined);
  for (const target of ['/account', '/people'])
    assert.notEqual((await ask(target, { headers })).status, 200, target);
  assert.equal(
    (await ask('/api/overpass', { method: 'POST', headers })).status,
    401,
  );
  reached.length = 0;
  await ask('/account', { form: { action: 'drop-key' }, headers: { cookie } });
  const after = await ask('/api/fire-watch', {
    headers: { ...headers, ...PAGE },
  });
  assert.equal(after.status, 401, 'told, not sent to a page');
  assert.match(after.text, /does not work/);
  assert.deepEqual(reached, []);
});

test('the machine owner’s doors stay shut, however they are spelled', async (t) => {
  const { ask, signIn, reached } = await setup(t);
  const cookie = await signIn('boss');
  for (const target of [
    '/mcp',
    '/MCP',
    '/mcp/',
    '/mcp?x',
    '/api/setup/keys',
    '/api/Setup/status',
    '/api/openai/chat',
    '/api/realtime/oauth-login',
    '/api/gemini/token',
    '/x/../mcp',
    '/api/./setup/keys',
    'http://localhost/mcp',
    'http://localhost/api/setup/keys',
  ])
    assert.equal(
      (await ask(target, { headers: { cookie } })).status,
      404,
      target,
    );
  assert.deepEqual(reached, []);
  // The 3D map reads this to take away what could only fail (`hostedServer.js`).
  const closed = await ask('/api/setup/status', { headers: { cookie } });
  assert.equal(JSON.parse(closed.text).hosted, true);
  await ask('/api/setups', { headers: { cookie } });
  assert.deepEqual(reached, ['/api/setups']);
});

test('the server may ask itself; nobody can pretend to be the server', async (t) => {
  const { ask } = await setup(t);
  const [name] = Object.keys(INTERNAL_HEADERS);
  const self = await ask('/api/fire-perimeters', { headers: INTERNAL_HEADERS });
  assert.deepEqual(JSON.parse(self.text), { account: null });
  for (const value of ['', 'x', 'undefined'])
    assert.equal(
      (await ask('/api/fire-perimeters', { headers: { [name]: value } }))
        .status,
      401,
    );
});

test('when the logins cannot be read, nobody gets in', async (t) => {
  const { ask, dir, signIn, reached } = await setup(t);
  const cookie = await signIn('sam');
  writeFileSync(path.join(dir, 'people.json'), 'not json');
  for (const [target, options] of [
    ['/wildfire', { headers: { cookie } }],
    ['/login', { form: { name: 'sam', password: PASSWORD } }],
    ['/welcome?code=x', {}],
  ]) {
    const answer = await ask(target, options);
    assert.equal(answer.status, 500, target);
    assert.match(answer.text, /Sign-in is not working/);
  }
  assert.deepEqual(reached, []);
  assert.equal((await ask('/healthz')).status, 200);
});

test('a form too large to be one is dropped', async (t) => {
  const { ask } = await setup(t);
  const answer = await ask('/login', {
    form: { name: 'sam', password: 'x'.repeat(100_000) },
  }).catch((error) => error);
  assert.ok(answer instanceof Error || answer.status === 400);
  assert.equal((await ask('/healthz')).status, 200);
});

test('after signing in, a link leads to this site and nowhere else', () => {
  assert.equal(safeNext('/wildfire?q=a#x', ORIGIN), '/wildfire?q=a');
  assert.equal(safeNext('/', ORIGIN), '/');
  for (const bad of [
    undefined,
    '',
    'https://evil.example',
    '//evil.example',
    '/\\evil.example',
    '/\t/evil.example',
    'javascript:alert(1)',
    '/login?next=/login',
    '/welcome?code=x',
  ])
    assert.equal(safeNext(bad, ORIGIN), '/wildfire', String(bad));
});

test('a forwarded address is believed only from our own proxy', () => {
  const req = (remoteAddress, forwarded) => ({
    socket: { remoteAddress },
    headers: { 'x-forwarded-for': forwarded },
  });
  assert.equal(addressOf(req('172.18.0.3', '203.0.113.9')), '203.0.113.9');
  assert.equal(
    addressOf(req('::ffff:172.18.0.3', '1.2.3.4, 203.0.113.9')),
    '203.0.113.9',
    'the first entry is the visitor’s own claim',
  );
  assert.equal(
    addressOf(req('10.0.0.2', '203.0.113.9, 104.16.0.1'), 2),
    '203.0.113.9',
  );
  assert.equal(addressOf(req('198.51.100.7', '203.0.113.9')), '198.51.100.7');
  assert.equal(addressOf(req('127.0.0.1', undefined)), '127.0.0.1');
  assert.equal(addressOf(req('127.0.0.1', 'nonsense')), '127.0.0.1');
  assert.equal(addressOf({ headers: {} }), 'unknown');
});

test('the public address must be one people can safely use', () => {
  assert.equal(publicOrigin(''), '');
  assert.equal(publicOrigin(undefined), '');
  assert.equal(publicOrigin('https://Fires.Example.org/'), ORIGIN);
  assert.equal(publicOrigin('http://localhost:4173'), 'http://localhost:4173');
  for (const bad of [
    'fires.example.org',
    'http://fires.example.org',
    'https://fires.example.org/wildfire',
    'https://user:pass@fires.example.org',
    'ftp://fires.example.org',
  ])
    assert.throws(() => publicOrigin(bad), /WILDFIRE_ORIGIN must be/, bad);
});

test('without a public address there are no logins', () => {
  const used = [];
  accountsPlugin({ origin: '' }).configureServer({
    middlewares: { use: (...args) => used.push(args) },
  });
  assert.deepEqual(used, []);
});

test('the first start prints a link for the first login, and a restart leaves it alone', async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'wildfire-first-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const start = () => {
    const lines = [];
    let listening;
    accountsPlugin({
      origin: ORIGIN,
      dir,
      admin: 'basil',
      log: (line) => lines.push(line),
    }).configurePreviewServer({
      middlewares: { use() {} },
      httpServer: { once: (_event, fn) => (listening = fn) },
    });
    listening();
    return lines.join('\n');
  };
  const link = /https:\/\/fires\.example\.org\/welcome\?code=([\w-]+)/;

  // A link nobody opened for a week is replaced by a new one.
  const weekAgo = Date.now() - 8 * 86_400_000;
  createPeople({ dir, now: () => weekAgo }).invite('basil', { admin: true });
  const code = link.exec(start())[1];

  const again = start();
  assert.doesNotMatch(again, link);
  assert.match(again, /the link for "basil" .* works until \d{4}-\d\d-\d\d;/);

  const people = createPeople({ dir });
  assert.equal(await people.accept(code, PASSWORD), 'basil');
  assert.equal(people.list()[0].admin, true);
  assert.equal(start(), '[accounts] 1 login for https://fires.example.org');
});

test('on the real server the gate comes before every route', async () => {
  const saved = process.env.WILDFIRE_ORIGIN;
  process.env.WILDFIRE_ORIGIN = ORIGIN;
  try {
    const { standaloneConfig } = await import('../standalone/vite.config.js');
    const config = standaloneConfig({ command: 'serve', mode: 'production' });
    assert.ok(config.server.allowedHosts.includes('fires.example.org'));
    const plugins = config.plugins.flat(Infinity).filter(Boolean);
    const order = ['pre', undefined, 'post'].flatMap((when) =>
      plugins.filter((plugin) => plugin.enforce === when),
    );
    const names = order
      .filter((plugin) => plugin.configurePreviewServer)
      .map((plugin) => plugin.name);
    assert.deepEqual(names.slice(0, 3), [
      'api-response-headers',
      'host-check',
      'accounts',
    ]);
    assert.ok(names.length > 30, 'and all the routes come after');
  } finally {
    if (saved === undefined) delete process.env.WILDFIRE_ORIGIN;
    else process.env.WILDFIRE_ORIGIN = saved;
  }
});
