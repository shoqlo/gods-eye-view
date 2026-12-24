import assert from 'node:assert/strict';
import test from 'node:test';
import {
  accountPage,
  messagePage,
  peoplePage,
  signInPage,
  welcomePage,
} from './pages.js';

const boss = { name: 'boss', admin: true };
const PAGES = {
  'sign in': signInPage({ wrong: 'That did not match.' }),
  welcome: welcomePage({ name: 'ana@uni.example' }),
  account: accountPage({ account: boss, hasKey: true, newKey: 'k', origin: 'https://x.example' }),
  people: peoplePage({
    account: boss,
    people: [
      { name: 'ana@uni.example', active: true },
      { name: 'boss', active: true, admin: true, seen: '2026-12-24T00:00:00Z' },
    ],
    links: [{ name: 'ana@uni.example', link: 'https://x.example/welcome?code=1' }],
  }),
  message: messagePage({ title: 'That did not work', text: 'Try again.' }),
};

for (const [name, page] of Object.entries(PAGES))
  test(`${name}: works for people who do not see the screen, and without scripts`, () => {
    assert.match(page, /<html lang="en">/);
    assert.equal(page.match(/<h1\b/g).length, 1);
    assert.equal(page.match(/<main\b/g).length, 1);
    // `input { display: block }` once showed the hidden name box.
    assert.match(page, /\[hidden\] \{ display: none !important; \}/);
    // Every heading of a table says something, if only to a screen reader.
    for (const [, heading] of page.matchAll(/<th\b[^>]*>([\s\S]*?)<\/th>/g))
      assert.notEqual(heading.replace(/<[^>]+>/g, '').trim(), '');
    // Every field a person fills in has a label around it.
    const outside = page.replace(/<label\b[\s\S]*?<\/label>/g, '');
    for (const [field] of outside.matchAll(/<(?:input|textarea)\b[^>]*>/g))
      assert.match(field, /type="hidden"| hidden /, field);
    assert.doesNotMatch(page, /<script|\son[a-z]+="/i);
  });

test('the invitation email says where to begin', () => {
  const [, mail] = /href="mailto:([^"]+)"/.exec(PAGES.people);
  const body = decodeURIComponent(mail.replaceAll('&amp;', '&').split('body=')[1]);
  assert.match(body, /https:\/\/x\.example\/welcome\?code=1/);
  assert.match(body, /Your login is ana@uni\.example/);
  assert.match(body, /"For researchers"/);
  assert.match(body, /not a life-safety product/);
});
