/**
 * The front door of a hosted Wildfire Watch: nothing answers until somebody has
 * signed in.
 *
 * Set `WILDFIRE_ORIGIN` to the address people type (https://fires.example.org)
 * and the gate stands in front of every route the server has. Leave it unset,
 * as on your own computer, and there are no logins and nothing changes.
 *
 *   /login     sign in
 *   /welcome   an invitation: choose a password
 *   /account   change password, key for scripts, sign out
 *   /people    invite and remove people (for those allowed to)
 *   /healthz   for the machine that watches this one; says only that it is up
 *
 * Refusing is the default: a path is open because it is on the list above and
 * answered right here, never because it was recognised as harmless further on.
 *
 * | Variable              | Meaning                                            |
 * | --------------------- | -------------------------------------------------- |
 * | `WILDFIRE_ORIGIN`     | The public address. Turns the gate on.             |
 * | `WILDFIRE_ADMIN`      | The first login's name. Default `admin`.           |
 * | `WILDFIRE_DATA_DIR`   | Where logins are kept. Default `.wildfire/`.       |
 * | `WILDFIRE_CONTACT`    | An email or https address for help.                |
 * | `WILDFIRE_PROXY_HOPS` | Reverse proxies in front of the server. Default 1. |
 */
import { BlockList, isIP } from 'node:net';
import path from 'node:path';
import { isInternal } from './internal.js';
import {
  accountPage,
  contactLink,
  messagePage,
  PAGE_HEADERS,
  peoplePage,
  signInPage,
  usedLinkPage,
  welcomePage,
} from './pages.js';
import {
  AccountError,
  cleanName,
  createPeople,
  createSignInRecord,
  SESSION_MS,
} from './people.js';

const HOME = '/wildfire';
const FORM_LIMIT = 16 * 1024;
const WINDOW_MS = 15 * 60_000;
/** Wrong passwords allowed in a quarter of an hour. */
const WRONG_PER_PERSON = 10;
const WRONG_PER_ADDRESS = 50;
const INVITES_AT_ONCE = 100;

/**
 * Doors that belong to whoever owns the machine: provider keys, the local tool
 * server, and the voice assistant, which spends the owner's money. They trust
 * the machine they run on, and behind a reverse proxy everybody seems to be on
 * it. A hosted server does not have them.
 */
const OWNER_ONLY =
  /^\/+(?:mcp|api\/+(?:setup|openai|realtime|gemini))(?:$|[/.?#])/i;

const PRIVATE = new BlockList();
for (const [net, bits] of [
  ['127.0.0.0', 8],
  ['10.0.0.0', 8],
  ['172.16.0.0', 12],
  ['192.168.0.0', 16],
  ['169.254.0.0', 16],
  ['100.64.0.0', 10],
])
  PRIVATE.addSubnet(net, bits, 'ipv4');
PRIVATE.addAddress('::1', 'ipv6');
PRIVATE.addSubnet('fc00::', 7, 'ipv6');
PRIVATE.addSubnet('fe80::', 10, 'ipv6');

const plainAddress = (value) =>
  String(value ?? '')
    .trim()
    .replace(/^::ffff:(?=\d+\.)/i, '');

/**
 * Where a request really came from. A forwarded address is believed only when
 * the connection itself comes from a private network, where the reverse proxy
 * is; the last `hops` entries are the ones our own proxies wrote.
 */
export function addressOf(req, hops = 1) {
  const peer = plainAddress(req.socket?.remoteAddress);
  const family = isIP(peer);
  if (!family || !PRIVATE.check(peer, family === 6 ? 'ipv6' : 'ipv4'))
    return peer || 'unknown';
  const chain = String(req.headers?.['x-forwarded-for'] ?? '')
    .split(',')
    .map(plainAddress)
    .filter((entry) => isIP(entry));
  return chain.at(-hops) ?? chain[0] ?? peer;
}

/** One IPv6 home holds a whole /64: count it as one address. */
const network = (address) =>
  isIP(address) === 6
    ? new URL(`http://[${address}]`).hostname
        .slice(1, -1)
        .split('::')[0]
        .split(':')
        .slice(0, 4)
        .join(':')
    : address;

/** Counts wrong passwords, and says when to stop listening. */
export function createWrongPasswords({ now = Date.now } = {}) {
  const seen = new Map();
  const recent = (key) =>
    (seen.get(key) ?? []).filter((at) => now() - at < WINDOW_MS);
  const keys = (name, address) => [
    // Per person and address, so a stranger cannot lock somebody out.
    [`${name} ${network(address)}`, WRONG_PER_PERSON],
    [network(address), WRONG_PER_ADDRESS],
  ];
  return {
    /** Minutes to wait, or 0. */
    wait(name, address) {
      for (const [key, limit] of keys(name, address)) {
        const times = recent(key);
        if (times.length >= limit)
          return Math.ceil((times[0] + WINDOW_MS - now()) / 60_000);
      }
      return 0;
    },
    add(name, address) {
      for (const [key] of keys(name, address)) {
        const times = recent(key);
        seen.delete(key);
        seen.set(key, [...times, now()].slice(-WRONG_PER_ADDRESS));
      }
      while (seen.size > 5000) seen.delete(seen.keys().next().value);
    },
    forget: (name, address) => seen.delete(`${name} ${network(address)}`),
  };
}

/** A path on this site to go to after signing in. Anything else is home. */
export function safeNext(value, origin) {
  const text = String(value ?? '');
  if (!/^\/(?![/\\])/.test(text)) return HOME;
  try {
    const url = new URL(text, origin);
    if (url.origin !== origin || /^\/(?:login|welcome)\b/.test(url.pathname))
      return HOME;
    return `${url.pathname}${url.search}`;
  } catch {
    return HOME;
  }
}

/** The public address, checked. Passwords never travel over plain http. */
export function publicOrigin(value) {
  const text = String(value ?? '').trim();
  if (!text) return '';
  let url;
  try {
    url = new URL(text);
  } catch {
    url = null;
  }
  const local = /^(?:localhost|127\.0\.0\.1|\[::1\])$/.test(
    url?.hostname ?? '',
  );
  if (
    !url ||
    url.pathname !== '/' ||
    url.search ||
    url.hash ||
    url.username ||
    !(url.protocol === 'https:' || (url.protocol === 'http:' && local))
  )
    throw new Error(
      `WILDFIRE_ORIGIN must be the address people type, such as https://fires.example.org (got "${text}")`,
    );
  return url.origin;
}

function readForm(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > FORM_LIMIT) {
        reject(new AccountError('That is more than this form can take.'));
        req.destroy();
      }
    });
    req.on('end', () => resolve(new URLSearchParams(body)));
    req.on('error', reject);
  });
}

const acceptsHtml = (req) =>
  String(req.headers.accept ?? '').includes('text/html');

/** Whether a form was sent from this site's own page. */
function fromThisSite(req, origin) {
  const site = req.headers['sec-fetch-site'];
  if (site) return site === 'same-origin';
  return req.headers.origin === origin;
}

/**
 * Let a known person through. The owner's own doors stay shut, and later routes
 * learn who is asking, because limits are per person, not per address.
 */
export function admitPerson(account, req, res, next) {
  if (
    OWNER_ONLY.test(new URL(req.url, 'http://localhost').pathname) ||
    OWNER_ONLY.test(req.url.replace(/^[a-z][a-z0-9+.-]*:\/\/[^/]*/i, ''))
  ) {
    res.writeHead(404, {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
    });
    return res.end(
      '{"error":"Not available on a hosted server","hosted":true}',
    );
  }
  req.account = account;
  return next();
}

/**
 * @param {object} options
 * @param {string} options.origin The public address, from `publicOrigin`.
 */
export function createGate({
  origin,
  people,
  record = () => {},
  contact = '',
  hops = 1,
  now = Date.now,
  warn = console.error,
}) {
  const secure = origin.startsWith('https:');
  const COOKIE = secure ? '__Host-wildfire' : 'wildfire';
  const wrongPasswords = createWrongPasswords({ now });

  const cookie = (value, maxAge) =>
    `${COOKIE}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`;
  const signedInCookie = (name) =>
    cookie(people.session(name), Math.floor(SESSION_MS / 1000));

  function sessionOf(req) {
    for (const part of String(req.headers.cookie ?? '').split(';')) {
      const at = part.indexOf('=');
      if (part.slice(0, at).trim() === COOKIE)
        return people.fromSession(part.slice(at + 1).trim());
    }
    return null;
  }

  const send = (res, status, html, headers = {}) => {
    res.writeHead(status, { ...PAGE_HEADERS, ...headers });
    res.end(html);
  };
  const go = (res, location, headers = {}) => {
    res.writeHead(303, {
      Location: location,
      'Cache-Control': 'no-store',
      ...headers,
    });
    res.end();
  };

  async function signIn(req, res, url) {
    const next = safeNext(url.searchParams.get('next'), origin);
    if (req.method !== 'POST')
      return sessionOf(req)
        ? go(res, next)
        : send(res, 200, signInPage({ contact }));
    const form = await readForm(req);
    const name = (form.get('name') ?? '').trim().toLowerCase();
    const address = addressOf(req, hops);
    const minutes = wrongPasswords.wait(name, address);
    if (minutes) {
      record('refused-too-many', name, address);
      return send(
        res,
        429,
        signInPage({
          contact,
          name,
          wrong: `Too many wrong passwords. Try again in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}.`,
        }),
        { 'Retry-After': String(minutes * 60) },
      );
    }
    const who = await people.verify(name, form.get('password') ?? '');
    if (!who) {
      wrongPasswords.add(name, address);
      record('wrong-password', name, address);
      return send(
        res,
        401,
        signInPage({
          contact,
          name,
          wrong: 'That name and password do not match.',
        }),
      );
    }
    wrongPasswords.forget(name, address);
    record('signed-in', who, address);
    people.seen(who);
    return go(res, next, { 'Set-Cookie': signedInCookie(who) });
  }

  async function welcome(req, res, url) {
    const form = req.method === 'POST' ? await readForm(req) : null;
    const code = form?.get('code') ?? url.searchParams.get('code') ?? '';
    const name = people.invited(code);
    if (!name) return send(res, 410, usedLinkPage({ contact }));
    if (!form) return send(res, 200, welcomePage({ name, code }));
    try {
      if (form.get('password') !== form.get('again'))
        throw new AccountError('The two passwords are not the same.');
      await people.accept(code, form.get('password'));
    } catch (error) {
      if (!(error instanceof AccountError)) throw error;
      return send(res, 400, welcomePage({ name, code, wrong: error.message }));
    }
    record('chose-password', name, addressOf(req, hops));
    people.seen(name);
    return go(res, HOME, { 'Set-Cookie': signedInCookie(name) });
  }

  async function ownLogin(req, res, account) {
    const show = (extra = {}, headers = {}) =>
      send(
        res,
        extra.wrong ? 400 : 200,
        accountPage({
          account,
          origin,
          hasKey: people.list().find((entry) => entry.name === account.name)
            ?.hasKey,
          ...extra,
        }),
        headers,
      );
    if (req.method !== 'POST') return show();
    const form = await readForm(req);
    const address = addressOf(req, hops);
    switch (form.get('action')) {
      case 'sign-out':
        return go(res, '/login', { 'Set-Cookie': cookie('', 0) });
      case 'sign-out-everywhere':
        people.signOutEverywhere(account.name);
        record('signed-out-everywhere', account.name, address);
        return go(res, '/login', { 'Set-Cookie': cookie('', 0) });
      case 'password': {
        if (wrongPasswords.wait(account.name, address))
          return show({ wrong: 'Too many wrong passwords. Try again later.' });
        if (!(await people.verify(account.name, form.get('current') ?? ''))) {
          wrongPasswords.add(account.name, address);
          return show({ wrong: 'Your current password is not right.' });
        }
        if (form.get('password') !== form.get('again'))
          return show({ wrong: 'The two new passwords are not the same.' });
        await people.setPassword(account.name, form.get('password'));
        record('changed-password', account.name, address);
        return show(
          {
            right:
              'Your password is changed, and every other device is signed out.',
          },
          { 'Set-Cookie': signedInCookie(account.name) },
        );
      }
      case 'make-key':
        record('made-key', account.name, address);
        return show({ newKey: people.makeKey(account.name) });
      case 'drop-key':
        people.dropKey(account.name);
        record('deleted-key', account.name, address);
        return show({ right: 'The key no longer works.' });
      default:
        return show();
    }
  }

  async function everybody(req, res, account) {
    if (!account.admin)
      return send(
        res,
        403,
        messagePage({
          title: 'Not your page',
          text: 'Only the people who run this site can invite others.',
        }),
      );
    const show = (extra = {}) =>
      send(
        res,
        extra.wrong ? 400 : 200,
        peoplePage({ account, people: people.list(), ...extra }),
      );
    if (req.method !== 'POST') return show();
    const form = await readForm(req);
    const address = addressOf(req, hops);
    if (form.get('action') === 'remove') {
      const name = String(form.get('name') ?? '');
      if (name === account.name)
        return show({ wrong: 'You cannot remove your own login.' });
      people.remove(name);
      record(`removed-by-${account.name}`, name, address);
      return show({ right: `${name} is removed and signed out.` });
    }
    if (form.get('action') !== 'invite') return show();
    const names = [
      ...new Set(
        String(form.get('names') ?? '')
          .split(/[\s,;]+/)
          .filter(Boolean)
          // Check them all before making a link for any of them.
          .map(cleanName),
      ),
    ];
    if (!names.length) return show({ wrong: 'Write at least one name.' });
    if (names.length > INVITES_AT_ONCE)
      return show({ wrong: `At most ${INVITES_AT_ONCE} at a time.` });
    const links = names.map((name) => {
      const { code } = people.invite(name, {
        // "New link" for somebody who may already invite leaves that alone.
        admin: form.get('admin') === 'yes' ? true : undefined,
      });
      record(`invited-by-${account.name}`, name, address);
      return { name, link: `${origin}/welcome?code=${code}` };
    });
    return show({ links });
  }

  async function answer(req, res, next) {
    if (secure) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader(
      'Permissions-Policy',
      'geolocation=(self), camera=(), microphone=()',
    );
    let url;
    try {
      url = new URL(req.url, origin);
    } catch {
      return send(res, 400, messagePage({ title: 'Bad address', text: '' }));
    }
    if (url.pathname === '/healthz') {
      res.writeHead(200, {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
      });
      return res.end('{"ok":true}');
    }
    if (isInternal(req)) return next();

    const own = { '/login': signIn, '/welcome': welcome }[url.pathname];
    const mine = { '/account': ownLogin, '/people': everybody }[url.pathname];
    if (own || mine) {
      if (!['GET', 'HEAD', 'POST'].includes(req.method)) {
        res.writeHead(405, { Allow: 'GET, POST' });
        return res.end();
      }
      if (req.method === 'POST' && !fromThisSite(req, origin))
        return send(
          res,
          403,
          messagePage({
            title: 'Not sent from this site',
            text: 'Open the page again and retry.',
          }),
        );
    }
    if (own) return own(req, res, url);

    const session = sessionOf(req);
    const key = /^Bearer (\S+)$/i.exec(req.headers.authorization ?? '')?.[1];
    const account =
      session?.account ??
      // A key reads data. It cannot change a login or invite anybody.
      (key && !mine && ['GET', 'HEAD'].includes(req.method)
        ? people.byKey(key)
        : null);
    if (!account) {
      const reading = ['GET', 'HEAD'].includes(req.method);
      if (mine || (reading && !key && acceptsHtml(req)))
        return go(
          res,
          `/login?next=${encodeURIComponent(reading ? req.url : url.pathname)}`,
        );
      res.writeHead(401, {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
      });
      return res.end(
        JSON.stringify({
          error: 'sign_in_needed',
          message: key
            ? 'This key does not work. Make a new one on your login page.'
            : 'Sign in, or send a key: see your login page.',
        }),
      );
    }
    people.seen(account.name);
    if (session?.renew)
      res.setHeader('Set-Cookie', signedInCookie(account.name));
    if (mine) return mine(req, res, account);
    return admitPerson(account, req, res, next);
  }

  return async function gate(req, res, next) {
    try {
      await answer(req, res, next);
    } catch (error) {
      if (res.headersSent) return res.destroy();
      if (error instanceof AccountError)
        return send(
          res,
          400,
          messagePage({ title: 'That did not work', text: error.message }),
        );
      // Something is wrong with the logins themselves: let nobody in.
      warn(`[accounts] ${error?.stack ?? error}`);
      return send(
        res,
        500,
        messagePage({
          title: 'Sign-in is not working',
          text: 'The people who run this site have to look at the server.',
        }),
      );
    }
  };
}

/** The gate as a Vite plugin, for the dev and the production server alike. */
export function accountsPlugin({
  origin = process.env.WILDFIRE_ORIGIN,
  admin = process.env.WILDFIRE_ADMIN || 'admin',
  dir = process.env.WILDFIRE_DATA_DIR || path.join(process.cwd(), '.wildfire'),
  contact = contactLink(process.env.WILDFIRE_CONTACT),
  hops = process.env.WILDFIRE_PROXY_HOPS,
  log = console.log,
} = {}) {
  const site = publicOrigin(origin);
  const install = (server) => {
    if (!site) return;
    const people = createPeople({ dir });
    server.middlewares.use(
      createGate({
        origin: site,
        people,
        record: createSignInRecord({ dir }),
        contact,
        hops: Math.max(1, Number.parseInt(hops, 10) || 1),
      }),
    );
    server.httpServer?.once('listening', () => {
      if (people.hasAdmin()) {
        const count = people.list().length;
        log(
          `[accounts] ${count} ${count === 1 ? 'login' : 'logins'} for ${site}`,
        );
        return;
      }
      const waiting = people
        .list()
        .find((one) => one.admin && one.invitedUntil);
      if (waiting) {
        // A new link would put an end to the one `setup` has just shown.
        log(
          `[accounts] Nobody can sign in to ${site} yet: the link for "${waiting.name}" has not been opened. It works until ${waiting.invitedUntil.slice(0, 10)}; "invite ${waiting.name} --admin" makes a new one.`,
        );
        return;
      }
      const { name, code } = people.invite(admin, { admin: true });
      log(
        `[accounts] Nobody can sign in to ${site} yet. Open this link to choose the password for "${name}" (it works once, for 7 days):\n\n  ${site}/welcome?code=${code}\n`,
      );
    });
  };
  return {
    name: 'accounts',
    // With the Host check, before every route.
    enforce: 'pre',
    configureServer: install,
    configurePreviewServer: install,
  };
}
