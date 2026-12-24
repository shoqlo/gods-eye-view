# Running Wildfire Watch for other people

One small server, one script. The script is `deploy/wildfire.sh`; run it
without a word after it to see everything it does.

## Put it on line

You need:

- **A server** with Ubuntu 24.04 (or Debian 12) and a public address. 2 GB of
  memory is enough to run it, 4 GB is comfortable. Any provider will do.
- **An address** such as `fires.example.org`, with an A record that leads to the
  server. Without one the script offers a free test address (`….sslip.io`).
- **Ports 80 and 443 open** in the provider's firewall.

On the server:

```bash
sudo apt-get update && sudo apt-get install -y git
git clone --branch main-ggnztk https://github.com/shoqlo/gods-eye-view wildfire-watch
cd wildfire-watch
sudo ./deploy/wildfire.sh setup
```

It asks for the address, an email address for people who need help, and your
login name. Then it installs Docker if needed, builds the site, starts it, and
prints a link where you choose your password.

Then test the site the way people reach it, sign-in and certificate included:

```bash
sudo ./deploy/wildfire.sh check
```

Do not invite anybody before every line says `ok`. A line that says `wait` is
somebody else's service that did not answer; run the check again a little later.

Then look at it yourself, on a computer and on a phone. Two things could not be seen
where this was built, because the network there blocks them:

- Open the **3D map** and zoom in on a town: is there a map under the fires?
- Type a town into the **map's own search box**: does it fly there? (The search on the
  fires page is a different one, and `check` covers it.)

## Invite people

Sign in, open **People**, write their names (an email address works well), and
send each person their link. The link works once, for 7 days, and they choose
their own password. Nobody can see it, you included.

A forgotten password is the same thing again: a new link for the same name.
**Remove** ends a login at once, on every device.

**For researchers**, point them to **For researchers** at the top of the page: what is
measured, how far to trust it, every column, scripts, and how to cite it. Begin with
three to five people, and ask each after a week: _what did you want to know that it
could not tell you?_ Tell them plainly that nothing in it was compared with the ground
yet (`docs/wildfire/VALIDATION.md`), and that this is the help you want from them.

## Day to day

| What                         | Command (after `sudo ./deploy/wildfire.sh`) |
| ---------------------------- | ------------------------------------------- |
| Is everything all right?     | `check`                                     |
| Get the newest version       | `update`                                    |
| That was a mistake           | `rollback`                                  |
| Save logins and daily tables | `backup`                                    |
| Put them back                | `restore deploy/backups/wildfire-….tar.gz`  |
| Who has a login              | `people`                                    |
| You are locked out yourself  | `invite YOUR-NAME --admin`                  |
| What is it saying?           | `logs`                                      |

`update` builds the new version while the old one keeps running, starts it on
the side to see whether it can, and only then switches. People wait about three
seconds and stay signed in. If the new version does not start, nothing changes.

**Back up** after inviting people and then every week or so, and keep a copy off
the server. Two things cannot be fetched again: the logins (the backup holds no
passwords, only their hashes) and the table of every past day, which researchers
build on. A year of tables is about 220 MB. Everything else (fires, cameras,
weather) comes from the sources within a minute of starting.

## When something is wrong

- **The browser warns about the certificate, or nothing answers.** The address
  must lead to this server (`getent hosts fires.example.org`), and ports 80 and
  443 must be open. Caddy keeps trying by itself; `logs` shows why it fails.
- **"NASA is not answering."** The page shows the last good data and says how
  old it is. The server asks again every few minutes.
- **No fire weather.** It comes from NOAA's public files, about 65 MB at the
  start. The server tries again every five minutes and keeps the last forecast for
  up to 12 hours. `logs` says what failed.
- **A day is missing from the tables.** The server was off that day, or had not yet
  read a full week. A past day cannot be made again.
- **Everybody is locked out.** `invite YOUR-NAME --admin` prints a new link.
- **It says `people.json` cannot be read.** Then nobody can sign in, on
  purpose. `restore` a backup.

## What is stored about people

Their login name, a hash of their password, the day they were last here, and
for 30 days the times of their sign-ins and the address they came from. Not what
they look at. Caddy keeps no visitor log. Watchlists stay in their own browser.

## What has been tried, and what has not

Rehearsed on 24 December 2026 with this script, the real containers and live
data, on a machine with 4 processors: setup from an empty server, the check,
invitations, backup and restore, an update and a rollback while somebody was
using the site (399 requests, none failed), an update to a version that cannot
start (nobody noticed), a crash (3 seconds), a restart of the machine's Docker,
NASA not answering, and 100 people at once (no errors, 600 MB of memory). 60
people on a container limited to 1 GB worked too.

**Not tried:** a certificate from the public authority, a rented server, and
running for weeks. That is what `check`, and your own first days with it before
inviting many people, are for.
