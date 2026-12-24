/**
 * The pages for signing in and managing logins: plain forms, no scripts, so
 * they work in any browser and leave nothing to inject into.
 */
import { PASSWORD_MIN } from './people.js';

export const PAGE_HEADERS = Object.freeze({
  'Content-Type': 'text/html; charset=utf-8',
  'Cache-Control': 'no-store',
  'Content-Security-Policy': [
    "default-src 'none'",
    "style-src 'unsafe-inline'",
    'img-src data:',
    "form-action 'self'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
  ].join('; '),
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  // An invitation's address is a secret: tell other sites nothing about it.
  'Referrer-Policy': 'same-origin',
});

const ESCAPES = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};
export const escapeHtml = (value) =>
  String(value ?? '').replace(/[&<>"']/g, (char) => ESCAPES[char]);

/**
 * The "Report a problem" link, from `WILDFIRE_CONTACT`: an email address or an
 * https address. Anything else is left out rather than half trusted.
 */
export function contactLink(value) {
  const text = String(value ?? '').trim();
  const href = /^[^\s@<>"'&?]+@[^\s@<>"'&?]+\.[a-z]{2,}$/i.test(text)
    ? `mailto:${text}?subject=Wildfire%20Watch`
    : /^https:\/\/[^\s<>"']+$/i.test(text)
      ? text.replaceAll('&', '&amp;')
      : '';
  return href ? `<a href="${href}">Report a problem</a>` : '';
}

const day = (iso) =>
  iso
    ? new Intl.DateTimeFormat('en-GB', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        timeZone: 'UTC',
      }).format(new Date(iso))
    : '';

const STYLE = `
  :root { color-scheme: dark; --bg: #0b1015; --ink: #e8eef4; --dim: #9aabba; --line: #223140; --card: #121a22; --field: #17212b; --accent: #5fb0ff; --fire: #ff8a3d; --ok: #6fcf97; }
  * { box-sizing: border-box; }
  [hidden] { display: none !important; }
  .sr-only { position: absolute; width: 1px; height: 1px; padding: 0; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; border: 0; }
  body { margin: 0; padding: 2rem 1rem 3rem; background: var(--bg); color: var(--ink); font: 16px/1.5 ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
  main { max-width: 26rem; margin: 0 auto; }
  main.wide { max-width: 46rem; }
  h1 { margin: 0; font-size: 1.5rem; }
  h2 { margin: 0 0 .5rem; font-size: 1.05rem; }
  p { margin: .5rem 0; }
  a { color: var(--accent); }
  .dim { color: var(--dim); font-size: .875rem; }
  .card { margin: 1.25rem 0; padding: 1rem; background: var(--card); border: 1px solid var(--line); border-radius: .625rem; }
  label { display: block; margin: .75rem 0; font-size: .875rem; color: var(--dim); }
  input, textarea { display: block; width: 100%; margin-top: .25rem; padding: .625rem .75rem; font: inherit; font-size: 1rem; color: var(--ink); background: var(--field); border: 1px solid #35506a; border-radius: .375rem; }
  label.check { display: flex; gap: .5rem; align-items: center; }
  label.check input { width: auto; margin: 0; }
  button { padding: .5rem .875rem; font: inherit; color: var(--ink); background: var(--field); border: 1px solid #35506a; border-radius: .375rem; cursor: pointer; }
  button.primary { background: #1c3550; border-color: #2d5b86; font-weight: 600; }
  :is(a, button, input, textarea):focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  form.inline { display: inline-block; margin: 0 .25rem .25rem 0; }
  .wrong, .right { margin: .75rem 0; padding: .625rem .75rem; border: 1px solid var(--fire); border-radius: .5rem; background: #2a1a0f; }
  .right { border-color: var(--ok); background: #10231a; }
  ul { margin: .5rem 0; padding-left: 1.1rem; font-size: .875rem; color: #c2cfda; }
  .scroll { overflow-x: auto; }
  table { width: 100%; border-collapse: collapse; font-size: .875rem; }
  th, td { padding: .5rem .5rem .5rem 0; text-align: left; vertical-align: top; border-bottom: 1px solid var(--line); }
  th { color: var(--dim); font-weight: 400; }
  .links { display: flex; flex-wrap: wrap; gap: .5rem 1rem; margin-top: 1rem; font-size: .875rem; }
  code { font: .8125rem/1.5 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; overflow-wrap: anywhere; }
  .nowrap { white-space: nowrap; }
`;
const ICON =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='8' fill='%230b1015'/%3E%3Cpath d='M16 6c4 5 6 8 6 11a6 6 0 0 1-12 0c0-3 2-6 6-11z' fill='%23ff8a3d'/%3E%3C/svg%3E";

const page = (title, body, { wide = false } = {}) => `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(title)} · Wildfire Watch</title>
<meta name="robots" content="noindex" />
<link rel="icon" href="${ICON}" />
<style>${STYLE}</style>
</head>
<body>
<main${wide ? ' class="wide"' : ''}>
${body}
</main>
</body>
</html>
`;

const notice = ({ wrong, right } = {}) =>
  wrong
    ? `<p class="wrong" role="alert">${escapeHtml(wrong)}</p>`
    : right
      ? `<p class="right" role="status">${escapeHtml(right)}</p>`
      : '';

const button = (action, label, { hidden = {}, primary = false } = {}) =>
  `<form class="inline" method="post">${Object.entries({ action, ...hidden })
    .map(
      ([name, value]) =>
        `<input type="hidden" name="${escapeHtml(name)}" value="${escapeHtml(value)}" />`,
    )
    .join(
      '',
    )}<button${primary ? ' class="primary"' : ''}>${escapeHtml(label)}</button></form>`;

const passwordFields = `
    <label>Password (at least ${PASSWORD_MIN} characters; a few unrelated words work well)
      <input type="password" name="password" autocomplete="new-password" minlength="${PASSWORD_MIN}" maxlength="200" required /></label>
    <label>The same password again
      <input type="password" name="again" autocomplete="new-password" required /></label>`;

/**
 * No `action` on the form: it then posts to the address bar's own address,
 * which keeps the "#one-fire" part of a shared link through the sign-in.
 */
export const signInPage = ({ wrong, right, name = '', contact = '' } = {}) =>
  page(
    'Sign in',
    `  <h1>Wildfire Watch</h1>
  <p class="dim">Live fires worldwide from satellites, how each one is changing, and live cameras nearby.</p>
  <form class="card" method="post">
    <h2>Sign in</h2>
    ${notice({ wrong, right })}
    <label>Name or email
      <input name="name" value="${escapeHtml(name)}" autocomplete="username" autocapitalize="none" spellcheck="false" maxlength="64" required${name ? '' : ' autofocus'} /></label>
    <label>Password
      <input type="password" name="password" autocomplete="current-password" maxlength="200" required${name ? ' autofocus' : ''} /></label>
    <button class="primary">Sign in</button>
  </form>
  <p class="dim">No login yet, or forgot your password? Ask the person who runs this site for a link.${contact ? ` ${contact}` : ''}</p>`,
  );

export const welcomePage = ({ name, code, wrong }) =>
  page(
    'Welcome',
    `  <h1>Welcome to Wildfire Watch</h1>
  <p>Your login is <strong>${escapeHtml(name)}</strong>. Choose a password.</p>
  <form class="card" method="post">
    ${notice({ wrong })}
    <input type="hidden" name="code" value="${escapeHtml(code)}" />
    <input type="text" name="username" value="${escapeHtml(name)}" autocomplete="username" readonly hidden />
    ${passwordFields}
    <h2>Before you start</h2>
    <ul>
      <li>This is a research tool, not a life-safety product. Follow official warnings and evacuation orders.</li>
      <li>Satellites see heat, not confirmed wildfires, and the data arrives about three hours after each pass.</li>
      <li>The server keeps a record of sign-ins (your login, the time and your network address) for 30 days. There is no tracking.</li>
    </ul>
    <button class="primary">Start</button>
  </form>`,
  );

export const usedLinkPage = ({ contact = '' } = {}) =>
  page(
    'Link no longer works',
    `  <h1>This link no longer works</h1>
  <p>It has already been used, or it is more than seven days old. Ask the person who sent it for a new one.${contact ? ` ${contact}` : ''}</p>
  <p>Already chose a password? <a href="/login">Sign in</a>.</p>`,
  );

export const messagePage = ({ title, text }) =>
  page(
    title,
    `  <h1>${escapeHtml(title)}</h1>
  <p>${escapeHtml(text)}</p>
  <p><a href="/wildfire">Back to the fires</a></p>`,
  );

const pageLinks = (account, here) => `
  <nav class="links" aria-label="Pages">
    <a href="/wildfire">Back to the fires</a>
    ${here === 'account' ? '' : '<a href="/account">Your login</a>'}
    ${account.admin && here !== 'people' ? '<a href="/people">People</a>' : ''}
  </nav>`;

export const accountPage = ({
  account,
  hasKey,
  newKey,
  origin,
  wrong,
  right,
}) =>
  page(
    'Your login',
    `  <h1>Your login</h1>
  <p>Signed in as <strong>${escapeHtml(account.name)}</strong>.</p>
  ${notice({ wrong, right })}
  <section class="card">
    <h2>Sign out</h2>
    ${button('sign-out', 'Sign out')}
    ${button('sign-out-everywhere', 'Sign out on every device')}
  </section>
  <form class="card" method="post">
    <h2>Change your password</h2>
    <input type="hidden" name="action" value="password" />
    <input type="text" name="username" value="${escapeHtml(account.name)}" autocomplete="username" readonly hidden />
    <label>Your current password
      <input type="password" name="current" autocomplete="current-password" required /></label>
    ${passwordFields}
    <button class="primary">Change password</button>
  </form>
  <section class="card">
    <h2>Key for scripts</h2>
    <p class="dim">Read the fire list from Python, R or a scheduled download (<a href="/wildfire/guide#data">examples</a>). The key reads what you can read, so keep it as private as a password.</p>
    ${
      newKey
        ? `<p class="right" role="status">Copy your key now. It is not shown again.</p>
    <p><code>${escapeHtml(newKey)}</code></p>
    <p class="dim">For example, every fire area as a CSV file:</p>
    <p><code>curl -H "Authorization: Bearer ${escapeHtml(newKey)}" "${escapeHtml(origin)}/api/fire-watch?format=csv" -o fires.csv</code></p>`
        : ''
    }
    ${button('make-key', hasKey ? 'Replace the key' : 'Create a key')}
    ${hasKey ? button('drop-key', 'Delete the key') : ''}
  </section>${pageLinks(account, 'account')}`,
  );

/** An email in the reader's own mail program, ready to send. */
function invitationEmail({ name, link }) {
  const to = name.includes('@') ? encodeURIComponent(name) : '';
  const subject = 'Your login for Wildfire Watch';
  const body = `Hello,

Here is your link to Wildfire Watch: live wildfires worldwide from satellites, how each one is changing, and live cameras nearby.

${link}

Open it and choose a password. The link works once, for 7 days. Your login is ${name}.

"How to use" on the page explains everything in a few minutes. "For researchers" says what every number means, how far to trust it, and how to download and cite the data.

It is a research tool, not a life-safety product.
`;
  return `mailto:${to}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

export const peoplePage = ({ account, people, links = [], wrong, right }) =>
  page(
    'People',
    `  <h1>People</h1>
  <p class="dim">Everybody who can sign in. You never see or choose anybody's password.</p>
  ${notice({ wrong, right })}
  ${
    links.length
      ? `<section class="card">
    <h2>${links.length === 1 ? 'One link to send' : `${links.length} links to send`}</h2>
    <p class="dim">Each works once, for 7 days, and is not shown again.</p>
    <div class="scroll"><table>
      <tr><th scope="col">For</th><th scope="col">Link</th><th scope="col"><span class="sr-only">Actions</span></th></tr>
      ${links
        .map(
          (entry) => `<tr>
        <td>${escapeHtml(entry.name)}</td>
        <td><code>${escapeHtml(entry.link)}</code></td>
        <td class="nowrap"><a href="${escapeHtml(invitationEmail(entry))}">Email it</a></td>
      </tr>`,
        )
        .join('')}
    </table></div>
  </section>`
      : ''
  }
  <form class="card" method="post">
    <h2>Invite people</h2>
    <input type="hidden" name="action" value="invite" />
    <label>Names or email addresses, one per line
      <textarea name="names" rows="3" autocapitalize="none" spellcheck="false" required></textarea></label>
    <label class="check"><input type="checkbox" name="admin" value="yes" /> They may invite and remove people too</label>
    <button class="primary">Create links</button>
  </form>
  <section class="card">
    <h2>${people.length} ${people.length === 1 ? 'person' : 'people'}</h2>
    <div class="scroll"><table>
      <tr><th scope="col">Login</th><th scope="col">Last here</th><th scope="col"><span class="sr-only">Actions</span></th></tr>
      ${people
        .map((entry) => {
          const state = entry.active
            ? entry.seen
              ? day(entry.seen)
              : 'Not yet'
            : entry.invitedUntil
              ? `Invited, link works until ${day(entry.invitedUntil)}`
              : 'Link expired';
          return `<tr>
        <td>${escapeHtml(entry.name)}${entry.admin ? ' <span class="dim">(may invite)</span>' : ''}</td>
        <td>${escapeHtml(state)}</td>
        <td>${button('invite', 'New link', { hidden: { names: entry.name } })}${
          entry.name === account.name
            ? ''
            : button('remove', 'Remove', { hidden: { name: entry.name } })
        }</td>
      </tr>`;
        })
        .join('')}
    </table></div>
    <p class="dim">Forgotten password? <em>New link</em> lets them choose another. <em>Remove</em> signs them out at once.</p>
  </section>${pageLinks(account, 'people')}`,
    { wide: true },
  );
