# Hosted God's Eye View — runbook

One server, one domain, one instance, one login per person.

Everything is in this folder:

| File | What it is |
| --- | --- |
| `compose.hosted.yaml` | The stack: the app, plus Caddy for TLS and logins. Only Caddy publishes ports. |
| `Caddyfile` | TLS, the login block, security headers, and the proxy to the app. |
| `users.caddyfile` | Who may log in. One line per person, bcrypt hash only. Ignored by git. |
| `users.caddyfile.example` | The format, and why the file may not be empty. |
| `make-users.mjs` | Add, list and remove people without hand-writing a hash. |
| `.env.example` | The two values you must supply: `DOMAIN` and `ACME_EMAIL`. |

The app image, `Dockerfile` and root `compose.yaml` were already in the
repository; this folder adds the public, authenticated edge around them.

---

## 1. What you are deploying

- **One shared instance.** Everybody who logs in sees the same live data, the
  same layers and the same map. There is no per-person account inside the app.
- **Named logins at the edge.** Caddy holds a bcrypt hash per person and asks
  for a username and password before any request reaches the app. A browser
  keeps that in its password manager, so in practice people log in once.
- **Watchlists are personal and local.** The star list lives in each person's
  browser storage, so it follows the person's browser, not the account. A
  watchlist cannot be seen by, or shared with, another user. That is a deliberate
  limit of a one-instance design, not an oversight.
- **Keys stay on the server.** Provider keys live in the repository's `.env` on
  the server. Provider Settings in the browser is switched off for everybody
  (`GEV_KEY_SETUP_TRUSTED_PEERS=none`), so no visitor can read or change keys.
- **Everything is behind the login.** Send people to `https://<domain>/wildfire`:
  the Wildfire Watch finder is the front door, and the 3D globe at `/` is one
  click away. A public, no-login finder is an opt-in (section 5b).
- **The built app is served, not the development server.** The app container
  runs `npm run build` and then `vite preview`, so it serves only the build
  output and never files from the checkout where `.env` lives. The first start
  takes a few minutes while it builds.

## 2. Prerequisites

1. **A server.** 2 vCPU, 2 GB RAM, 20 GB disk is ample; the app is a Node process
   and the heavy imagery is drawn by the visitor's browser.
2. **Docker Engine with the compose plugin.**
3. **Node 20 or newer.** Only to run `deploy/make-users.mjs`: it is the thing
   that turns a password into the hash Caddy wants. It hands the hashing itself
   to the `caddy` image, but it still needs Node to run.
4. **A DNS `A` record** (and `AAAA` if the server has IPv6) pointing the name at
   the server, already propagated. Caddy asks Let's Encrypt for a certificate on
   first start and cannot prove ownership if the name does not resolve yet.
5. **Ports 80 and 443 open** in the cloud firewall *and* the host firewall.
   Port 80 is not optional: it is where the certificate challenge lands.
6. **The repository on the server**, cloned as the user that will run compose.

## 2b. Outbound network

The server fetches these on behalf of users, so a firewalled host must allow them:
`firms.modaps.eosdis.nasa.gov` (worldwide fires), `services3.arcgis.com` (US perimeters),
`noaa-gfs-bdp-pds.s3.amazonaws.com` (wind), `api.open-meteo.com` (fire weather),
`nominatim.openstreetmap.org` (place search), `www.rfs.nsw.gov.au` (NSW official alerts), and the camera operators' hosts (for example
`data.livetraffic.com` and `webcams.transport.nsw.gov.au` for New South Wales,
`cwwp2.dot.ca.gov` for California). Readers' browsers load satellite frames from
`gibs.earthdata.nasa.gov` and wildfire cameras from `cameras.alertcalifornia.org` directly.
Behind an outbound HTTP proxy, start Node with `NODE_USE_ENV_PROXY=1` so its `fetch` uses it.

## 3. First deploy

```bash
# 1. Docker (skip if already installed)
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker "$USER"   # then log out and back in

# 2. Node, for make-users.mjs only (skip if `node -v` already answers)
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt-get install -y nodejs

# 2. The code
git clone <your fork> gev
cd gev

# 3. Who we are
cp deploy/.env.example deploy/.env
$EDITOR deploy/.env               # DOMAIN=fires.example.org, ACME_EMAIL=you@example.org

# 4. Keys (the root .env, inside the bind mount, so the container reads it)
cp .env.example .env
$EDITOR .env                      # optional keys, see section 5 (none needed to start)

# 5. The first person
node deploy/make-users.mjs alice

# 6. Start
docker compose -f deploy/compose.hosted.yaml up -d --build
```

Then check, in this order:

```bash
docker compose -f deploy/compose.hosted.yaml ps        # both services Up, app healthy
curl -sI https://fires.example.org | head -1           # HTTP/2 401 - the login is working
curl -sI https://fires.example.org/wildfire | head -1  # HTTP/2 401 too: nothing is public
docker compose -f deploy/compose.hosted.yaml logs caddy | grep -i -E 'certificate|acme'
```

Open `https://<domain>/wildfire`, log in as `alice`, and confirm the finder
lists fires, that **Fires near a place** finds a town and shows its fire
weather, and that **Open on the 3D map** opens the globe on that fire.
If the list is empty but the map works, the FIRMS key is missing — see section 5.

**Do not open the app port to the world.** Only Caddy publishes 80 and 443. The
app is on the compose network as `app:4173` and is unreachable from outside, so
the login is the only way in. If you publish the app port "just for a moment",
you have published the key broker with no authentication at all.

## 4. Adding and removing people

```bash
node deploy/make-users.mjs bob            # asks for a password twice, writes the hash
node deploy/make-users.mjs --list         # usernames only, never hashes
node deploy/make-users.mjs --remove bob
docker compose -f deploy/compose.hosted.yaml restart caddy
```

`make-users.mjs` needs a bcrypt hasher and Node has none, so it asks Caddy to do
it: the `caddy` binary if it is on `PATH`, otherwise the `caddy:2.11-alpine`
image the stack already runs. The password goes in on stdin, is never an
argument, is never printed, and is never written anywhere but as a hash.

Rules worth keeping:

- **Twelve characters minimum**, enforced. It is the only thing guarding the
  site, and there is no rate limit or lockout at this layer. That is a deliberate
  trade: a lockout is another way to lock your own team out, and Caddy's log makes
  failed attempts visible (`grep 401`). If the log ever shows someone guessing,
  put fail2ban (or Caddy rate limiting) in front rather than shortening the
  passwords further.
- **One login per person, never shared.** The username in the Caddy log is the
  only record of who was looking.
- **Removing someone is a line and a restart.** Their browser keeps its
  watchlist; it stops being able to reach the site.
- Restarting **Caddy only** is enough. The app does not restart and no data
  moves.

## 5. Keys

The wildfire panel needs one key; everything else is optional.

| Key | Where | Needed for |
| --- | --- | --- |
| `FIRMS_MAP_KEY` | root `.env` | Optional. Worldwide live fires work without it, from NASA's public world files. A free key (<https://firms.modaps.eosdis.nasa.gov/api/map_key/>) switches to the FIRMS area API. |
| `CCTV_CALTRANS_DISTRICTS`, `CCTV_*_MAX_SOURCES`, `CCTV_MAX_SOURCES` | `compose.hosted.yaml` (override in `.env`) | The hosted stack sets a wildfire camera profile: all 12 Caltrans districts and raised per-network caps, about 5,000 cameras in total, so "Watch live" finds cameras near rural fires, not only city centres. Lower them if the globe feels heavy. |
| `GOOGLE_MAPS_API_KEY` | root `.env` | Google photorealistic 3D and place search. **Client-exposed by design** — restrict it by HTTP referrer in Google Cloud. |
| `CESIUM_ION_TOKEN` | root `.env` | Cesium world imagery and terrain. Also client-exposed; restrict it. |
| `GOOGLE_MAPS_SERVER_API_KEY` | root `.env` | Optional separate server-side Google key (Places, Street View static). Never reaches the browser. |

After changing the root `.env`:

```bash
docker compose -f deploy/compose.hosted.yaml restart app
```

A client-exposed key is visible to anyone who logs in and opens devtools. Since
every user is named, that is a known audience, but the keys should still be
restricted at the provider.

**How spend is controlled: at the provider, not in the app.** There is no hard
cap inside God's Eye View, and an in-app cap would be the wrong place for one —
the billed calls are made by Google and Cesium, not by this server. Before you
hand out a login:

- **Google Cloud:** Billing → Budgets & alerts, set a monthly budget with alerts
  at 50/90/100%; and APIs & Services → Quotas, cap the Maps Tiles, Geocoding and
  Places quotas at what the instance should ever need. A budget alert only
  emails; the quota is what actually stops the spend.
- **Cesium ion:** watch the asset and tile request counters in the ion dashboard,
  and keep the token scoped to the assets the instance uses.
- **NASA FIRMS:** free, no quota worth defending.

## 5b. Publishing the finder without a login (optional)

By default every path needs a login. To let anyone read the finder, paste the
block from `deploy/public-page.caddyfile.example` into `deploy/Caddyfile` and
`docker compose -f deploy/compose.hosted.yaml restart caddy`. It exempts exactly
the page, its two scripts and `/api/fire-risk`.

Know what that means before you do it:

- **Anonymous readers get the list, the filters and the location view.** Place
  search and fire weather stay behind the login, so for them those parts say
  they need a sign-in.
- **Everyone shares one rate-limit bucket.** Behind Caddy every visitor arrives
  from Caddy's address. Cached answers are not counted, so ordinary reading is
  fine, but a burst of uncached requests from the public also slows logged-in
  users.
- **The location view embeds ALERTCalifornia camera frames.** Check their terms
  before showing them to the public.

To close it again, delete the block and restart Caddy.

### Imagery in the location view

Each fire in the finder has a **View location** button. It shows the
official perimeter on a satellite frame from NASA GIBS, plus the nearest live
cameras from ALERTCalifornia.

- **Both are fetched by the reader's browser directly.** No key, no proxy, no new
  route, and this server never carries
  the imagery traffic.
- **Their availability is theirs, not ours.** If NASA or ALERTCalifornia is down,
  the list still works and the view says the imagery is unavailable.
- **Readers' IP addresses reach NASA and ALERTCalifornia.** That is ordinary for
  embedded public imagery, but it is a disclosure worth knowing.
- **ALERTCalifornia covers California only.** A fire in another state shows the
  satellite frame and a truthful "no camera within 60 km" line.
- **Check ALERTCalifornia's terms before a public launch.** The page attributes
  the frames to UC San Diego and links back, but embedding another
  organisation's camera frames is the operator's call, not a technical detail.
- **Satellite is not live video.** HLS (Sentinel-2/Landsat) is about 30 m and
  arrives a day or more late; VIIRS is daily at 375 m. The page skips days with
  no usable frame, and says when it did.

## 6. Backups

Four things are worth keeping. Everything else can be rebuilt from git.

```bash
sudo tar czf gev-backup-$(date +%F).tar.gz \
  deploy/.env deploy/users.caddyfile .env
```

- `deploy/.env` — the domain and ACME address.
- `deploy/users.caddyfile` — who can log in. Losing it locks everybody out;
  hashes cannot be recovered, so each person would need a new password.
- `.env` — the keys.
- The **`caddy_data` volume** — the certificate and the ACME account key. Losing
  it costs a new certificate, which counts against Let's Encrypt's rate limits,
  so back it up occasionally rather than often. The volume is
  `gev-hosted_caddy_data` (the `name:` pinned in the compose file); `docker
  volume ls` confirms it:

```bash
docker compose -f deploy/compose.hosted.yaml exec caddy \
  tar czf - -C /data . > caddy-data-$(date +%F).tar.gz
```

Copy the archive off the server. A backup on the same disk is not a backup.

## 7. Updates

```bash
cd gev
git pull
docker compose -f deploy/compose.hosted.yaml up -d --build
docker compose -f deploy/compose.hosted.yaml ps
```

`--build` matters: the app is served from the bind-mounted checkout, but its
container image pins Node and installs dependencies, so the image is rebuilt when
that changes. New dependencies in `package-lock.json` need the rebuild even when
the code did not change.

`deploy/.env`, `deploy/users.caddyfile` and the root `.env` are ignored by git,
so a pull never overwrites them.

## 8. Logs, health, restart

```bash
docker compose -f deploy/compose.hosted.yaml logs -f app
docker compose -f deploy/compose.hosted.yaml logs -f caddy
docker compose -f deploy/compose.hosted.yaml ps
docker compose -f deploy/compose.hosted.yaml restart app     # after a key change
docker compose -f deploy/compose.hosted.yaml restart caddy   # after a user change
```

`ps` reports the app's healthcheck. The probe is a request to `/` inside the
container: `healthy` means the server answers, `unhealthy` means it does not, and
the container restarts after three failures.

Caddy's log records every request with the authenticated username, which is how
you answer "who was looking at this" later.

## 9. Takedown

```bash
docker compose -f deploy/compose.hosted.yaml down          # stop, keep data
docker compose -f deploy/compose.hosted.yaml down -v       # stop, delete volumes
```

`down` leaves the certificate volume in place, so bringing it back up does not
re-ask Let's Encrypt. `down -v` deletes it. Removing the DNS record first means
nobody can reach the box while it is still running.

## 10. Troubleshooting

| Symptom | Cause and fix |
| --- | --- |
| **502 Bad Gateway** after login | Caddy cannot reach the app. `docker compose ... logs app` to see whether it started. If you are running Caddy outside Docker against a local dev server, note that the dev server binds `::1` only — use `APP_UPSTREAM=localhost:4173`, not `127.0.0.1:4173`. |
| **No certificate**, Caddy log shows ACME errors | DNS not propagated, port 80 blocked, or a CAA record forbids Let's Encrypt. `dig +short fires.example.org` must return the server. Let's Encrypt rate-limits repeated failures, so fix the cause before retrying; to rehearse without spending the limit, add `acme_ca https://acme-staging-v02.api.letsencrypt.org/directory` to the global block of the `Caddyfile`. |
| **401 on a correct password** | The hash and the password disagree, or `users.caddyfile` was not reloaded. Regenerate with `make-users.mjs` and restart Caddy. Never hand-write a hash. |
| **Caddy will not start**: `import` file missing | `deploy/users.caddyfile` does not exist. Docker would create a *directory* at that path, so create the file first: `node deploy/make-users.mjs alice` writes it properly. |
| **403 Blocked request. This host is not allowed.** | The app's Host allowlist. `GEV_ALLOWED_HOSTS` is set from `DOMAIN` by compose; if `DOMAIN` is empty, the public name is not on the list. |
| **Worldwide fires empty, "satellite fires unavailable"** | The server cannot reach `firms.modaps.eosdis.nasa.gov`. Check outbound network (section 2b). |
| **No cameras near any fire** | The camera operators' catalog hosts are unreachable, or their packs are disabled. `curl /api/cctv/sources` lists what loaded. |
| **Provider Settings does nothing** | By design: `GEV_KEY_SETUP_TRUSTED_PEERS=none`. Keys go in the root `.env` and the app restarts. |
| **App `unhealthy` for the first few minutes** | It is building. `docker compose ... logs -f app` shows the build; the health check allows four minutes. |
| **A key change has no effect** | Browser-side keys are built into the app. `docker compose ... restart app` rebuilds it. |
| **Everyone locked out** | `deploy/users.caddyfile` is empty or lost. Re-add each person with `make-users.mjs`. Hashes cannot be recovered. |

## 11. Local dry run (no Docker)

This is how the edge was validated on a machine without Docker. It proves the
login and the proxy; it does not exercise the containers.

```bash
# Terminal 1 - the app, from the repository root
npm run dev -- --port 4174 --strictPort

# Terminal 2 - Caddy, plain HTTP on :8080, proxying to the dev server.
# `caddy` here is the binary, not the container; make-users finds it on PATH.
node deploy/make-users.mjs tester
DOMAIN=:8080 ACME_EMAIL=ops@example.org APP_UPSTREAM=localhost:4174 \
  caddy run --config deploy/Caddyfile --adapter caddyfile

# Terminal 3 - prove it
curl -sI http://localhost:8080/                        # 401 + WWW-Authenticate
curl -sI http://localhost:8080/wildfire                # 401: the finder needs a login too
curl -s  -u tester:<password> http://localhost:8080/wildfire | head -c 80  # the finder
curl -sI http://localhost:8080/api/wind                # 401: the exemption is two paths
curl -s  -u tester:<password> http://localhost:8080/   # the app's HTML
```

`DOMAIN=:8080` is the Caddy shorthand for "serve plain HTTP on this port", which
is why no certificate is involved locally. `localhost` rather than
`127.0.0.1` for `APP_UPSTREAM` because the dev server listens on `::1` only.

## 12. What has actually been tested

**Since the finder rebuild (this revision), in the build environment:** the
finder's logic and page are covered by unit tests and a happy-dom run; the page
was driven in Chromium against sample data (desktop and phone, no console or
policy errors); `vite build` + `vite preview` serves `/wildfire`, its scripts and
the APIs. Not exercised: live feeds (the build environment cannot reach them),
Caddy, and Docker. The list below is from the earlier Windows dry run, when the
finder was still public; the login-only Caddyfile has not been run yet.

Stated plainly, because a runbook that overstates its evidence is worse than none.

**Proven**, with Caddy 2.11.7 on Windows against the local dev server:

- `caddy fmt` and `caddy validate` both pass on this `Caddyfile`.
- Anonymous `GET /` returns **401** with `WWW-Authenticate: Basic realm="restricted"`.
- Anonymous `GET /wildfire` and `/wildfire/` return **200**, `text/html`, the page.
- Anonymous `GET /api/fire-risk?limit=100` returns **200** with 77 zones.
- Anonymous `GET /api/wind` and `/api/fire-perimeters` return **401** — the public
  matcher covers the fire list and nothing else.
- Anonymous `GET /wildfire/deep` returns **401** (it falls through to the login
  handler rather than serving the page from a deeper path).
- Authenticated `GET /` returns **200**, `text/html`, the real application shell;
  authenticated `/api/wind` returns live GFS JSON.
- `X-Content-Type-Options: nosniff` and `Referrer-Policy` are present; no `Server`
  header is sent.
- A hash generated by `deploy/make-users.mjs` authenticates; a wrong password and
  an unknown username both return **401**.
- `make-users.mjs` adds, lists, removes, and rejects duplicates, short passwords,
  mismatched passwords and invalid usernames.
- The public page renders 77 rows live, searches a name down to one row, shows
  the empty-filter sentence for a miss and for a band nothing reaches, and opens
  a row to its reasons, components and evidence line. Zero console errors.

**Not proven here:** `compose.hosted.yaml` has never been built or run, because
Docker is not installed on the machine this was written on — and there is no WSL
or Podman to borrow either. The file does parse as YAML, its service, volume and
port structure is what this runbook describes, and the image tag
(`caddy:2.11-alpine`) matches the binary that was validated, but the first real
`up -d --build` is the first real test. Expect to spend ten minutes on section 3
and section 10 the first time.
