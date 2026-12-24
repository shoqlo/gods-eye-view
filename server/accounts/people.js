/**
 * Who may sign in to a hosted Wildfire Watch.
 *
 * One JSON file, `people.json`, holds a record per person: a name, a password
 * hash, perhaps an open invitation and perhaps a key for scripts. Nothing in it
 * can be turned back into a password, a link or a key: those are shown once,
 * and only their hashes are stored.
 *
 * Nobody ever sets somebody else's password. An invitation is a link that works
 * once, and the person it is for chooses the password. A forgotten password is
 * the same thing again: a new link.
 *
 * The file is read again whenever it changes, so `deploy/people.mjs` and the
 * running server can both edit it. An unreadable file throws; the gate then
 * lets nobody in rather than everybody.
 */
import {
  createHash,
  createHmac,
  randomBytes,
  scrypt,
  timingSafeEqual,
} from 'node:crypto';
import {
  appendFileSync,
  closeSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';

const DAY = 86_400_000;
/** How long an invitation link works. */
export const INVITE_MS = 7 * DAY;
/** How long a browser stays signed in without coming back. */
export const SESSION_MS = 30 * DAY;
/** How long the record of sign-ins is kept. */
export const RECORD_MS = 30 * DAY;
export const PASSWORD_MIN = 12;
const PASSWORD_MAX = 200;
/** What people type to sign in. An email address fits. */
const NAME = /^[a-z0-9][a-z0-9._@+-]{0,63}$/;
/** One guess costs 32 MB and about a tenth of a second. */
const SCRYPT = Object.freeze({ N: 2 ** 15, r: 8, p: 3 });
const KEY_PREFIX = 'ww_';

const derive = promisify(scrypt);
const secret = () => randomBytes(32).toString('base64url');
const digest = (value) =>
  createHash('sha256').update(String(value)).digest('base64url');

/** Compare two strings without telling how much of them matched. */
export function sameText(a, b) {
  const left = createHash('sha256').update(String(a)).digest();
  const right = createHash('sha256').update(String(b)).digest();
  return timingSafeEqual(left, right);
}

/** A refusal with a sentence the person can act on. */
export class AccountError extends Error {}

/** The form a name is stored in. Throws when it cannot be one. */
export function cleanName(value) {
  const name = String(value ?? '')
    .trim()
    .toLowerCase();
  if (!NAME.test(name))
    throw new AccountError(
      'A name is 1 to 64 characters: letters, digits, and . _ @ + -',
    );
  return name;
}

/** Why this password will not do, or an empty string. */
export function passwordProblem(password, name = '') {
  const text = String(password ?? '');
  if (text.length < PASSWORD_MIN)
    return `Use at least ${PASSWORD_MIN} characters. A few unrelated words work well.`;
  if (text.length > PASSWORD_MAX)
    return `Use at most ${PASSWORD_MAX} characters.`;
  if (new Set(text.toLowerCase()).size < 5)
    return 'That password repeats itself too much. Use a few unrelated words.';
  if (name && text.toLowerCase().includes(name.toLowerCase()))
    return 'Leave your name out of the password.';
  return '';
}

async function hashPassword(password) {
  const salt = randomBytes(16);
  const key = await derive(String(password).normalize('NFKC'), salt, 32, {
    ...SCRYPT,
    maxmem: 64 * 1024 * 1024,
  });
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('base64url')}$${key.toString('base64url')}`;
}

async function passwordMatches(password, stored) {
  const [kind, N, r, p, salt, key] = String(stored).split('$');
  if (kind !== 'scrypt' || !key) return false;
  const expected = Buffer.from(key, 'base64url');
  const actual = await derive(
    String(password).slice(0, PASSWORD_MAX).normalize('NFKC'),
    Buffer.from(salt, 'base64url'),
    expected.length,
    { N: Number(N), r: Number(r), p: Number(p), maxmem: 64 * 1024 * 1024 },
  );
  return timingSafeEqual(actual, expected);
}

/**
 * Let `limit` pieces of work run at once and `waiting` more queue. Password
 * hashing is made expensive on purpose, so a flood of guesses must not be able
 * to take the memory and processor the map needs.
 */
function turnstile(limit, waitingMax) {
  let running = 0;
  const waiting = [];
  return async (work) => {
    if (running < limit) running += 1;
    else if (waiting.length >= waitingMax)
      throw new AccountError(
        'The server is busy. Wait a moment and try again.',
      );
    else await new Promise((resolve) => waiting.push(resolve));
    try {
      return await work();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else running -= 1;
    }
  };
}

const sleepSync = (ms) =>
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/**
 * @param {{ dir: string, now?: () => number }} options `dir` holds
 *   `people.json`; it is created, readable by the owner only.
 */
export function createPeople({ dir, now = Date.now }) {
  const file = path.join(dir, 'people.json');
  const lock = `${file}.lock`;
  const hashing = turnstile(2, 20);
  let data = null;
  let version = '';

  function fileVersion() {
    try {
      const stat = statSync(file);
      return `${stat.ino}:${stat.mtimeMs}:${stat.size}`;
    } catch (error) {
      if (error.code === 'ENOENT') return '';
      throw error;
    }
  }

  function read() {
    const current = fileVersion();
    if (data && current === version) return data;
    const next = current
      ? JSON.parse(readFileSync(file, 'utf8'))
      : { version: 1, key: '', people: {} };
    if (next?.version !== 1 || typeof next.people !== 'object')
      throw new Error(`${file} is not a people file this version can read`);
    next.people = Object.assign(Object.create(null), next.people);
    data = next;
    version = current;
    return data;
  }

  function write(next) {
    const temporary = `${file}.${process.pid}.tmp`;
    const handle = openSync(temporary, 'w', 0o600);
    try {
      writeFileSync(handle, `${JSON.stringify(next, null, 2)}\n`);
      fsyncSync(handle);
    } finally {
      closeSync(handle);
    }
    renameSync(temporary, file);
    data = null;
  }

  /** Change the file: one writer at a time, always from what is on disk. */
  function update(change) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    for (let tries = 0; ; tries += 1) {
      try {
        closeSync(openSync(lock, 'wx', 0o600));
        break;
      } catch (error) {
        if (error.code !== 'EEXIST' || tries > 100) throw error;
        // Whoever held it for ten seconds has crashed: a change takes
        // milliseconds.
        const held = statSync(lock, { throwIfNoEntry: false });
        if (held && Date.now() - held.mtimeMs > 10_000)
          rmSync(lock, { force: true });
        else sleepSync(20);
      }
    }
    try {
      data = null;
      const next = structuredClone(read());
      next.people = Object.assign(Object.create(null), next.people);
      next.key ||= secret();
      const result = change(next.people, next);
      write(next);
      return result;
    } finally {
      rmSync(lock, { force: true });
    }
  }

  const person = (name) => read().people[name];
  const needed = (people, name) => {
    if (!people[name]) throw new AccountError(`There is no login "${name}".`);
    return people[name];
  };
  const signingKey = () => read().key || update((_people, next) => next.key);
  const isOpen = (invite) =>
    Boolean(invite) && Date.parse(invite.until) > now();
  const admins = (people) =>
    Object.values(people).filter((entry) => entry.admin && entry.password);

  /** A new link for `name`, who may be new or may have forgotten a password. */
  function invite(value, { admin } = {}) {
    const name = cleanName(value);
    const code = secret();
    const until = new Date(now() + INVITE_MS).toISOString();
    update((people) => {
      people[name] ??= { created: new Date(now()).toISOString() };
      if (admin !== undefined) people[name].admin = Boolean(admin);
      people[name].invite = { hash: digest(code), until };
    });
    return { name, code, until };
  }

  /** The name an unused, unexpired link is for, or null. */
  function invited(code) {
    const hash = digest(code ?? '');
    const found = Object.entries(read().people).find(
      ([, entry]) => isOpen(entry.invite) && sameText(entry.invite.hash, hash),
    );
    return found?.[0] ?? null;
  }

  async function setPassword(name, password, check = () => {}) {
    const problem = passwordProblem(password, name);
    if (problem) throw new AccountError(problem);
    const hash = await hashing(() => hashPassword(password));
    update((people) => {
      const entry = needed(people, name);
      check(entry);
      entry.password = hash;
      // Every other device this person was signed in on is signed out.
      entry.stamp = randomBytes(9).toString('base64url');
      delete entry.invite;
    });
  }

  /** Use an invitation: the person chooses a password. Returns their name. */
  async function accept(code, password) {
    const used = 'This link has already been used, or has expired.';
    const name = invited(code);
    if (!name) throw new AccountError(used);
    await setPassword(name, password, (entry) => {
      // Two tabs with the same link: the first one wins.
      if (!isOpen(entry.invite) || !sameText(entry.invite.hash, digest(code)))
        throw new AccountError(used);
    });
    return name;
  }

  /** Whether the password is right. Takes as long for a name nobody has. */
  const nobody = hashPassword(secret());
  async function verify(value, password) {
    const name = String(value ?? '')
      .trim()
      .toLowerCase();
    const stored = person(name)?.password;
    const matched = await hashing(async () =>
      passwordMatches(password, stored ?? (await nobody)),
    );
    return Boolean(stored) && matched ? name : null;
  }

  function signOutEverywhere(name) {
    update((people) => {
      needed(people, name).stamp = randomBytes(9).toString('base64url');
    });
  }

  function remove(name) {
    update((people) => {
      const entry = needed(people, name);
      if (admins(people).length === 1 && admins(people)[0] === entry)
        throw new AccountError(
          `"${name}" is the only one who can invite people. Give somebody else that first.`,
        );
      delete people[name];
    });
  }

  /** A key for scripts, shown once. A new one replaces the old. */
  function makeKey(name) {
    const key = `${KEY_PREFIX}${secret()}`;
    update((people) => {
      needed(people, name).key = digest(key);
    });
    return key;
  }

  function dropKey(name) {
    update((people) => {
      delete needed(people, name).key;
    });
  }

  function byKey(key) {
    if (!String(key ?? '').startsWith(KEY_PREFIX)) return null;
    const hash = digest(key);
    const found = Object.entries(read().people).find(
      ([, entry]) => entry.key && sameText(entry.key, hash),
    );
    return found ? account(found[0]) : null;
  }

  const account = (name) =>
    Object.freeze({ name, admin: person(name)?.admin === true });

  const sign = (body) =>
    createHmac('sha256', signingKey()).update(body).digest('base64url');

  /** What the browser keeps to stay signed in. */
  function session(name) {
    const body = Buffer.from(
      JSON.stringify([name, person(name).stamp, now()]),
    ).toString('base64url');
    return `${body}.${sign(body)}`;
  }

  /** The person behind a session, and whether it is time to renew it. */
  function fromSession(value) {
    const [body, mac, extra] = String(value ?? '').split('.');
    if (!body || !mac || extra !== undefined || !read().key) return null;
    if (!sameText(mac, sign(body))) return null;
    const [name, stamp, at] = JSON.parse(
      Buffer.from(body, 'base64url').toString('utf8'),
    );
    const entry = person(name);
    // Gone, or signed out everywhere, or a new password since.
    if (!entry?.password || entry.stamp !== stamp) return null;
    if (now() - at > SESSION_MS) return null;
    return { account: account(name), renew: now() - at > DAY };
  }

  /** Note that somebody was here, at most once an hour. */
  function seen(name) {
    const last = Date.parse(person(name)?.seen ?? '');
    if (now() - last < 3_600_000) return;
    update((people) => {
      if (people[name]) people[name].seen = new Date(now()).toISOString();
    });
  }

  function list() {
    return Object.entries(read().people)
      .map(([name, entry]) => ({
        name,
        admin: entry.admin === true,
        active: Boolean(entry.password),
        invitedUntil: isOpen(entry.invite) ? entry.invite.until : null,
        seen: entry.seen ?? null,
        hasKey: Boolean(entry.key),
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  return {
    accept,
    byKey,
    dropKey,
    fromSession,
    hasAdmin: () => admins(read().people).length > 0,
    invite,
    invited,
    list,
    makeKey,
    remove,
    seen,
    session,
    setPassword,
    signOutEverywhere,
    verify,
  };
}

/**
 * The record of sign-ins: when, what, who and from where. A line is written for
 * a sign-in, not for what somebody looks at, and lines older than thirty days
 * are deleted.
 */
export function createSignInRecord({ dir, now = Date.now }) {
  const file = path.join(dir, 'sign-ins.log');
  let prunedAt = 0;

  function prune() {
    prunedAt = now();
    let text;
    try {
      text = readFileSync(file, 'utf8');
    } catch (error) {
      if (error.code === 'ENOENT') return;
      throw error;
    }
    const kept = text
      .split('\n')
      .filter((line) => now() - Date.parse(line.split(' ')[0]) < RECORD_MS);
    const temporary = `${file}.${process.pid}.tmp`;
    writeFileSync(temporary, kept.map((line) => `${line}\n`).join(''), {
      mode: 0o600,
    });
    renameSync(temporary, file);
  }

  return function record(event, name, address) {
    if (now() - prunedAt > DAY / 4) prune();
    // A name that is not one may be a password typed in the wrong box.
    const who = NAME.test(name ?? '') ? name : '(not a name)';
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    appendFileSync(
      file,
      `${new Date(now()).toISOString()} ${event} ${who} ${address}\n`,
      { mode: 0o600 },
    );
  };
}
