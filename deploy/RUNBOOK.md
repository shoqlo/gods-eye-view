# Running Wildfire Watch for other people

One small server, one script. The script is `deploy/wildfire.sh`; run it
without a word after it to see everything it does.

**Not sure yet?** Look at it yourself before you rent anything:
`docs/wildfire/TRY-IT.md` opens all of it for you alone, in the browser or on your own
computer, without a server.

## Put it on line

You need:

- **A server** with Ubuntu 24.04 and a public address. One processor, 1 GB of
  memory and 20 GB of disk are enough to begin with; on so little, setup and every
  update take about five minutes instead of two. 2 GB is the safer choice, because a
  busy fire season has not been tried. Any provider will do, also with ARM processors.
  (On another Linux, install Docker with its compose plugin first.)
- **An address** such as `fires.example.org`, with an A record that leads to the
  server. Without one the script offers a free address (`….sslip.io`) for a trial
  only: everybody who uses it shares one limit on certificates, so yours can be
  refused, and links you have sent stop working when you change to your own.
- **Ports 80 and 443 open** in the provider's firewall.

Open the server's console on the provider's website, or connect with
`ssh root@ITS-ADDRESS`, and type:

```bash
sudo apt-get update && sudo apt-get install -y git
git clone --branch main-ggnztk https://github.com/shoqlo/gods-eye-view wildfire-watch
cd wildfire-watch
sudo ./deploy/wildfire.sh setup
```

If the first line says that it could not get a lock, the new server is still
installing its own updates: wait a few minutes and repeat it.

The script asks for the address, an email address for people who need help, and your
login name. Then it installs Docker if needed, builds the site, starts it, and
prints a link where you choose your password.

Then test the site the way people reach it, sign-in and certificate included:

```bash
sudo ./deploy/wildfire.sh check
```

Do not invite anybody before every line says `ok`. A line that says `wait` is
somebody else's service that did not answer, or something that is still loading; run
the check again a little later.

Then look at it yourself, on a computer and on a phone. The check runs on the server,
so it cannot see whether the provider's firewall lets other people in. And two things
could not be seen where this was built, because the network there blocks them:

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
the side to see whether it can, and only then switches. People wait three to five
seconds and stay signed in. If the new version does not start, nothing changes.

**Back up** after inviting people and then every week or so, and keep a copy off
the server. Then you do not need the provider's paid backups. From your own computer
(PowerShell on Windows, Terminal on a Mac), in the folder where the copy should go:

```bash
ssh root@ITS-ADDRESS "cd wildfire-watch && ./deploy/wildfire.sh backup"
scp "root@ITS-ADDRESS:wildfire-watch/deploy/backups/*.tar.gz" .
```

Keep the copies to yourself: they hold the logins (no passwords, only their hashes).
They also hold the table of every past day, which this server cannot make again;
[NASA's archive](https://firms.modaps.eosdis.nasa.gov/download/) has only the
detections behind it. A year of tables is about 220 MB. Everything else (fires,
cameras, weather) comes from the sources within a minute of starting.

**Once a month, have the versions renewed.** Node, Caddy and every package are fixed in
the repository, so that an update brings no surprises. A security release therefore
reaches the server only when somebody raises the version there (Node in
`deploy/Dockerfile`, Caddy in `deploy/compose.yaml`, packages where
`npm audit --omit=dev` says so) and you run `update` afterwards. Ubuntu looks after its
own security updates.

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
  read a full week. This server cannot make it again. If only the weather or the
  camera column of a day is empty, that source did not answer for three hours.
- **Everybody is locked out.** `invite YOUR-NAME --admin` prints a new link.
- **It says `people.json` cannot be read.** Then nobody can sign in, on
  purpose. `restore` a backup.

## What is stored about people

Their login name, a hash of their password, the day they were last here, and
for 30 days the times of their sign-ins and the address they came from. Not what
they look at. Caddy keeps no visitor log. Watchlists stay in their own browser.

## What has been tried, and what has not

Rehearsed on 24 December 2026 with this script, the real containers and live data:

- **A clean Ubuntu 24.04**, from the commands above to the link for your password:
  under two minutes, Docker's installation included, also while something else held
  the server's package system.
- **The first hour:** choosing a password, inviting somebody, their sign-in on a
  phone, following a fire, downloading the table, making a key, and the guide's three
  examples as they stand.
- **A small server**, imitated with one processor and 1.65 GB of memory for
  everything, plus swap: 100 people at once (no errors, the slowest answer 8 seconds,
  800 MB of memory), and an update that built everything anew while somebody was
  using the site (1,675 requests, none failed, the longest 5 seconds).
- **The smallest server**, imitated with one processor and 600 MB of memory for
  everything but Ubuntu and Docker themselves (1 GB in all), plus swap: setup in 4
  minutes 20 seconds, 50 people at once (no errors, the slowest answer 1.2 seconds),
  and an update in 4 minutes 51 seconds while somebody was using the site (1,675
  requests, none failed, the longest 4.7 seconds). A cheap provider's processor and
  disk may be slower.
- **An ARM processor**, imitated: it built, started and passed its own check.
- **Trouble:** a crash (back in 5 seconds, no errors), an update to a version that
  cannot start (nobody noticed), a rollback, a restart of the machine's Docker, NASA
  not answering, and lost logins and tables put back from a backup.

When an update also brings a new version of the web front (Caddy), people are refused
for about half a second.

**Not tried:** a certificate from the public authority, a rented server, a month with
many more fires than December, and running for weeks. That is what `check`, and your own
first days with it before inviting many people, are for.
