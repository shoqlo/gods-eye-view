import assert from 'node:assert/strict';
import {
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  cleanName,
  createPeople,
  createSignInRecord,
  INVITE_MS,
  passwordProblem,
  SESSION_MS,
} from './people.js';

const DAY = 86_400_000;
const PASSWORD = 'purple otter climbs rope';

function setup(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'wildfire-people-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const clock = { now: Date.parse('2026-12-24T12:00:00Z') };
  const now = () => clock.now;
  return { dir, clock, now, people: createPeople({ dir, now }) };
}
const file = (dir) => path.join(dir, 'people.json');

test('an invitation works once, and the person chooses the password', async (t) => {
  const { dir, people } = setup(t);
  assert.equal(people.hasAdmin(), false);
  const { name, code } = people.invite(' Jane.Doe@Uni.EDU ', { admin: true });
  assert.equal(name, 'jane.doe@uni.edu');
  assert.equal(people.hasAdmin(), false, 'not until she has a password');
  assert.equal(await people.verify(name, ''), null);
  assert.equal(people.invited(code), name);
  assert.equal(people.invited('wrong'), null);
  assert.equal(people.invited(''), null);

  assert.equal(await people.accept(code, PASSWORD), name);
  assert.equal(people.hasAdmin(), true);
  assert.equal(await people.verify('JANE.DOE@uni.edu', PASSWORD), name);
  assert.equal(await people.verify(name, `${PASSWORD}!`), null);
  assert.equal(await people.verify('nobody', PASSWORD), null);
  await assert.rejects(people.accept(code, PASSWORD), /already been used/);

  // The file gives nothing away and only its owner can read it.
  const text = readFileSync(file(dir), 'utf8');
  assert.ok(!text.includes(PASSWORD));
  assert.ok(!text.includes(code));
  assert.equal(statSync(file(dir)).mode & 0o777, 0o600);
});

test('two tabs with one link: the first wins', async (t) => {
  const { people } = setup(t);
  const { code } = people.invite('sam');
  const results = await Promise.allSettled([
    people.accept(code, PASSWORD),
    people.accept(code, 'another long password'),
  ]);
  assert.deepEqual(results.map((r) => r.status).sort(), [
    'fulfilled',
    'rejected',
  ]);
});

test('a link expires, and a new one replaces the old', async (t) => {
  const { people, clock } = setup(t);
  const first = people.invite('sam');
  const second = people.invite('sam');
  assert.equal(people.invited(first.code), null);
  clock.now += INVITE_MS - 1;
  assert.equal(people.invited(second.code), 'sam');
  clock.now += 2;
  assert.equal(people.invited(second.code), null);
  await assert.rejects(people.accept(second.code, PASSWORD), /expired/);
  assert.deepEqual(people.list(), [
    {
      name: 'sam',
      admin: false,
      active: false,
      invitedUntil: null,
      seen: null,
      hasKey: false,
    },
  ]);
});

test('names and passwords that will not do are refused in plain words', () => {
  assert.equal(cleanName('A.b-c_1+x@y.org'), 'a.b-c_1+x@y.org');
  for (const bad of ['', '.x', 'a b', '<b>', '../x', 'a\nb', 'x'.repeat(65)])
    assert.throws(() => cleanName(bad), /1 to 64 characters/, bad);
  assert.match(passwordProblem('short'), /at least 12/);
  assert.match(passwordProblem('aaaaaaaaaaaaaaa'), /repeats itself/);
  assert.match(passwordProblem('jane.doe-jane.doe', 'jane.doe'), /your name/);
  assert.match(passwordProblem('abcde'.repeat(41)), /at most 200/);
  assert.equal(passwordProblem(PASSWORD, 'jane.doe'), '');
});

test('names that are also words of the language are only names', async (t) => {
  const { people } = setup(t);
  assert.equal(await people.verify('constructor', PASSWORD), null);
  assert.equal(await people.verify('tostring', PASSWORD), null);
  const { code } = people.invite('constructor');
  await people.accept(code, PASSWORD);
  assert.equal(await people.verify('constructor', PASSWORD), 'constructor');
});

test('a session ends with time, a new password, signing out, or removal', async (t) => {
  const { people, clock } = setup(t);
  await people.accept(people.invite('boss', { admin: true }).code, PASSWORD);
  await people.accept(people.invite('sam').code, PASSWORD);
  let session = people.session('sam');
  assert.deepEqual(people.fromSession(session), {
    account: { name: 'sam', admin: false },
    renew: false,
  });
  clock.now += 2 * DAY;
  assert.equal(people.fromSession(session).renew, true);
  clock.now += SESSION_MS;
  assert.equal(people.fromSession(session), null, 'too old');

  session = people.session('sam');
  await people.setPassword('sam', 'quite another password');
  assert.equal(people.fromSession(session), null, 'a new password');
  session = people.session('sam');
  people.signOutEverywhere('sam');
  assert.equal(people.fromSession(session), null, 'signed out everywhere');
  session = people.session('sam');
  people.remove('sam');
  assert.equal(people.fromSession(session), null, 'removed');
  // The same name, invited again, is not the same login.
  await people.accept(people.invite('sam').code, PASSWORD);
  assert.equal(people.fromSession(session), null, 'removed for good');
});

test('a session cannot be made up or altered', async (t) => {
  const { people, dir, now } = setup(t);
  await people.accept(people.invite('sam').code, PASSWORD);
  await people.accept(people.invite('boss', { admin: true }).code, PASSWORD);
  const session = people.session('sam');
  const [body, mac] = session.split('.');
  const [, stamp, at] = JSON.parse(Buffer.from(body, 'base64url'));
  const forged = Buffer.from(JSON.stringify(['boss', stamp, at]));
  for (const bad of [
    undefined,
    '',
    '.',
    body,
    `${body}.`,
    `${body}.${mac}x`,
    `${body}.${mac}.`,
    `${forged.toString('base64url')}.${mac}`,
  ])
    assert.equal(people.fromSession(bad), null, String(bad));
  // It is the server's own key that signs, and it survives a restart.
  assert.equal(
    createPeople({ dir, now }).fromSession(session).account.name,
    'sam',
  );
  const other = setup(t);
  await other.people.accept(other.people.invite('sam').code, PASSWORD);
  assert.equal(other.people.fromSession(session), null);
});

test('a key for scripts works until it is replaced, deleted, or its owner goes', async (t) => {
  const { people, dir } = setup(t);
  await people.accept(people.invite('boss', { admin: true }).code, PASSWORD);
  await people.accept(people.invite('sam').code, PASSWORD);
  const first = people.makeKey('sam');
  assert.match(first, /^ww_[\w-]{43}$/);
  assert.ok(!readFileSync(file(dir), 'utf8').includes(first));
  assert.equal(people.byKey(first).name, 'sam');
  const second = people.makeKey('sam');
  assert.equal(people.byKey(first), null);
  assert.equal(people.byKey(second).name, 'sam');
  people.dropKey('sam');
  assert.equal(people.byKey(second), null);
  const third = people.makeKey('sam');
  people.remove('sam');
  assert.equal(people.byKey(third), null);
  for (const bad of [undefined, '', 'ww_', first.slice(3)])
    assert.equal(people.byKey(bad), null);
});

test('somebody is always left who can invite people', async (t) => {
  const { people } = setup(t);
  await people.accept(people.invite('boss', { admin: true }).code, PASSWORD);
  people.invite('second', { admin: true });
  assert.throws(() => people.remove('boss'), /only one who can invite/);
  await people.accept(people.invite('second').code, PASSWORD);
  assert.equal(
    people.list().find((entry) => entry.name === 'second').admin,
    true,
    'a new link leaves the right to invite alone',
  );
  people.remove('boss');
  assert.throws(() => people.remove('boss'), /no login "boss"/);
});

test('two programs can change the file: neither loses the other’s change', async (t) => {
  const { people, dir, now } = setup(t);
  const tool = createPeople({ dir, now });
  for (let i = 0; i < 20; i += 1) (i % 2 ? people : tool).invite(`person-${i}`);
  assert.equal(people.list().length, 20);
  assert.equal(tool.list().length, 20);
});

test('a lock left by a crash does not lock everybody out', (t) => {
  const { people, dir } = setup(t);
  people.invite('sam');
  const lock = `${file(dir)}.lock`;
  writeFileSync(lock, '');
  const past = Date.now() / 1000 - 60;
  utimesSync(lock, past, past);
  people.invite('alex');
  assert.equal(people.list().length, 2);
});

test('a damaged file lets nobody in, rather than everybody', async (t) => {
  const { people, dir } = setup(t);
  await people.accept(people.invite('sam').code, PASSWORD);
  const session = people.session('sam');
  writeFileSync(file(dir), '{"version":1,');
  assert.throws(() => people.fromSession(session));
  assert.throws(() => people.invite('eve'));
  await assert.rejects(people.verify('sam', PASSWORD));
  assert.equal(readFileSync(file(dir), 'utf8'), '{"version":1,', 'untouched');
});

test('a flood of guesses is turned away instead of queued without end', async (t) => {
  const { people } = setup(t);
  await people.accept(people.invite('sam').code, PASSWORD);
  const results = await Promise.allSettled(
    Array.from({ length: 40 }, () => people.verify('sam', 'wrong password')),
  );
  const refused = results.filter((r) => r.status === 'rejected');
  assert.equal(refused.length, 18, 'two at work, twenty waiting');
  assert.match(refused[0].reason.message, /busy/);
  assert.equal(await people.verify('sam', PASSWORD), 'sam', 'and it recovers');
});

test('last seen is noted at most once an hour', async (t) => {
  const { people, clock, dir } = setup(t);
  await people.accept(people.invite('sam').code, PASSWORD);
  people.seen('sam');
  const before = readFileSync(file(dir), 'utf8');
  clock.now += 59 * 60_000;
  people.seen('sam');
  assert.equal(readFileSync(file(dir), 'utf8'), before);
  clock.now += 2 * 60_000;
  people.seen('sam');
  assert.equal(people.list()[0].seen, new Date(clock.now).toISOString());
});

test('the record of sign-ins holds 30 days, and never a mistyped password', (t) => {
  const { dir, clock, now } = setup(t);
  const log = path.join(dir, 'sign-ins.log');
  createSignInRecord({ dir, now })('signed-in', 'sam', '203.0.113.9');
  clock.now += 31 * DAY;
  const record = createSignInRecord({ dir, now });
  record('wrong-password', 'My Secret Passw0rd\nforged line', '203.0.113.9');
  assert.equal(
    readFileSync(log, 'utf8'),
    `${new Date(clock.now).toISOString()} wrong-password (not a name) 203.0.113.9\n`,
  );
  assert.equal(statSync(log).mode & 0o777, 0o600);
});
