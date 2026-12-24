# Wildfire Watch: project brief

Wildfire Watch is a website, built on God's Eye View, for watching wildfires all over
the world and for studying them. A person with a login opens it, sees where the Earth
is burning, picks a fire, and learns in one place how it is changing, what the weather
there will do, what the fire service says and whether a public camera can see it.

| Read | For |
| --- | --- |
| This brief | What it is, what it is not, how it is put together |
| `TRY-IT.md` | How to look at all of it for yourself, without a server |
| `VALIDATION.md` | What was tested, and what the tests showed |
| `AUDIT.md` | What the audit before the launch found, repaired and left open |
| `DATA-AND-METHOD.md` | How every number is made |
| `USER-GUIDE.md` | What a person with a login reads |
| `/wildfire/guide` on the site | For researchers: columns, scripts, limits, how to cite |
| `BUILD-PLAN.md` | What is built, what is next, what is left out |
| `MONETISATION.md` | The commercial plan, and what must be true before charging |
| `../../deploy/RUNBOOK.md` | How it is put on a server and kept running |

## Who it is for

1. **Researchers** who want worldwide fire areas with a documented method, as tables
   they can load, and a table of every day that nobody edits afterwards.
2. **People who watch**: volunteers, journalists, analysts with something near a fire.
3. **Later, customers** who own things that burn. Not before `MONETISATION.md` allows it.

## What a person can do with it

- See every place satellites saw burning, most powerful first, and filter by country,
  power, change or name.
- See for each fire whether it is new, growing, easing or quiet, with a week of history
  and the range a percentage could really have.
- See the fire weather over each fire for the next 24 hours, and at any place on land.
- Watch the picture: live public cameras in reach, ten-minute satellite loops over the
  Americas, Asia and Australia, daily satellite images, and the 3D globe.
- Follow fires and be told on the page when they change.
- Take the data along: CSV, a key for scripts, and past days.

## What it is not

- **Not a forecast of fires.** We tested whether today's status or the fire weather says
  what a fire does next. They do not (`VALIDATION.md`, sections 1 and 3). "Watch it about
  to happen" was part of the original wish and cannot honestly be promised.
- **Not a life-safety tool.** It never replaces an official warning.
- **Not minute by minute.** Satellites pass about twice a day and data arrive three hours
  later. Only cameras and the ten-minute loops are close to live, and most fires have no
  camera near them.
- **Not a climate record.** The live list knows one week.
- **Not a measure of loss.** Nothing counts homes or people. The US score counts
  datacenters and dams, and its weights are judgement.

## How it is put together

| Part | Files | Does |
| --- | --- | --- |
| Fire areas | `src/wildfire/detections.js`, `areas.js` | Groups detections, judges change. Pure functions |
| Their server | `server/providers/firms.js`, `fireHistory.js`, `firePlaces.js`, `fireWatch.js` | Reads NASA, names places, answers `/api/fire-watch` |
| Daily tables | `server/providers/fireArchive.js` | Keeps one table a day, never changed later |
| Fire weather | `src/data/fireWeather.js`, `server/providers/fireWeatherGrid.js` | Reads NOAA's forecast for the whole world into memory |
| US incidents | `src/wildfire/risk.js`, `incidentHeat.js`, `server/providers/fireRisk.js` | Scores official incidents, drops the old ones |
| Cameras, alerts | `server/providers/fireCameras.js`, `fireAlerts.js` | Finds cameras in reach, reads NSW alerts |
| The page | `server/providers/wildfirePage.js`, `src/wildfire/finderPage.js`, `finder.js` | `/wildfire`, one page without a framework |
| The guide | `server/providers/wildfireGuide.js` | `/wildfire/guide`, written from the same lists as the files |
| The globe | `src/ui/fireWatch.js`, `src/layers/`, `src/app/` | The original 3D map, opened on fires |
| Logins | `server/accounts/` | People, invitations, sessions, keys for scripts |
| Hosting | `deploy/` | One script, two containers |

Every number that carries a judgement is made by a pure function, without network and
without a clock, so it can be checked and repeated.

## How it is delivered

One server at one address. Caddy does the encryption; the application itself asks for
the login, before anything else is served. An administrator invites people from the
**People** page with a link that works once.

- **The whole site is behind the login**, `/wildfire` included. An earlier version left
  that page open to everybody.
- **What is kept about people** is their name, a hash of the password, the day of their
  last visit and thirty days of sign-ins. Nothing about what they look at.
- **Watchlists stay in the browser.** They do not follow a person to another computer.
- **No key is needed** for anything on the page: every source is public.

The source code is public (the repository is a public fork). The data of a running site
are not.

## Known limits

- The reasons behind a US score are in English only, and so is the page. The globe is
  translated, by machine.
- Official alerts cover the United States and New South Wales.
- Ten-minute satellite loops do not cover Europe and Africa.
- The globe still carries the name God's Eye View.
- Some layers of the globe use sources that do not allow commercial use
  (`MONETISATION.md`).
