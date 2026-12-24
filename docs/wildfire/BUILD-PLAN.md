# Wildfire Watch: build plan

What is built, what comes next, and what is left out on purpose. The other documents are
listed in `PROJECT-BRIEF.md`.

## 1. The goal

> A globe eye watch on wildfires, live. While scanning the Earth you see a red area, say in
> Australia, zoom in, reach the cameras around it, and watch the fire develop, with simple
> guidance and few features.

In practice: a person with a login finds a fire that matters to them within a minute and
without help, sees how it is changing, and sees as much of it live as public sources allow.

## 2. Where it stands (24 December 2026)

| Part of the goal | State |
| --- | --- |
| See where the Earth burns, worldwide | Done: 5,500 fire areas on a December day |
| Zoom in and reach cameras | Done for about 8,000 public cameras. **Most fires have none near them**: 39 did that day |
| Watch it develop | Done as a trend per day and, over the Americas, Asia and Australia, a picture every ten minutes |
| Growing or shrinking, in percent | Done, with the range it could really have |
| Rising or falling fire weather, in percent | Done for every fire and any place |
| See a fire *before* it starts | **Not possible with this data.** Tested; no skill (`VALIDATION.md`, section 3) |
| The effect of climate change | **Not covered.** Needs decades of data, not a live list |
| Many users with logins | Done: invitations, one login each, keys for scripts |
| Hosted | Ready and rehearsed. **Not on a server yet** |

| Phase | What | State |
| --- | --- | --- |
| 0–1 | One simple page, share links, CSV, help | Done |
| 1b–1c | Worldwide fires, cameras, official alerts, loops | Done, then corrected in the audit |
| Audit | New trend method, fire weather from NOAA, logins in the app, hosting script, researcher guide, daily tables. Findings in `AUDIT.md` | Done |
| **2** | **A server, then 3 to 5 people, then the corrections they ask for** | **Next. Needs the operator** |
| 3 | Choose from section 4, by what those people ask for | Later |

## 3. Launch: what only the operator can do

0. **Walk through it yourself** first: `TRY-IT.md`, one link and ten minutes.
1. **Rent a server** (Ubuntu 24.04; 2 GB of memory is enough, 4 GB is comfortable) and
   point an address at it.
2. **Run one script**: `deploy/RUNBOOK.md`, about ten minutes, then its `check`.
3. **Let it run for a few days** before inviting many people. Weeks of running have never
   been tried.
4. **Name the first 3 to 5 researchers**, invite them from the **People** page, and ask each
   one question after a week: *what did you want to know that it could not tell you?*
5. **Take a backup** after inviting people.

## 4. Candidates for phase 3

In the order in which they would help researchers:

1. **Is this season unusual?** Compare today with the same week in the FIRMS archive since
   2012, by country. The nearest honest answer to the climate question.
2. **Check statuses against fire services**: US daily incident reports, the NSW feed.
3. **Ten-minute fire power** from GOES and Himawari, to see between the passes.
4. **Alerts by email** for watched places, and watchlists that follow the login.
5. **More official feeds**: Victoria, Queensland, Western Australia, Portugal, Greece,
   Chile, Canada, each after checking that it is public and may be used.
6. **People and homes** near a fire, from a worldwide population grid.
7. **Weights of the US score** fitted to the incident archive.

## 5. Left out on purpose

Payments, self-service sign-up, spread forecasts, a "will ignite" list, phone apps, more
layers. Fewer features, better explained.

## 6. Decisions taken, all reversible

1. The page is the front door, the globe the second view.
2. **The whole site is behind the login.** An earlier decision left `/wildfire` public; the
   login now covers it, because the page asks the server for much more than it did then.
3. Logins live in the application, not in the web server in front of it.
4. A percentage is shown only when the data can carry it.
5. Fire weather is shown as weather, never as a prediction.
6. No key and no paid service is needed to run it.

## 7. Open decisions

1. Which server and address.
2. Who the first researchers are, and which region matters most to them.
3. Whether to move this branch to `main`.
4. Whether money is ever asked for it: then the sources in `MONETISATION.md` come first.

## 8. Known risks

- **Nothing was compared with the ground**, and the tests cover one season.
- **It leans on services it does not control.** When NASA, NOAA or a camera operator stops
  answering, the page says so and shows the last good data.
- **Satellite heat is not a confirmed wildfire.** Farm burning dominates in Africa and South
  Asia. A land-cover mask would help.
- **The base map and the map's own place search were not seen working** where this was
  built, because the network there blocks them. Look at both on the first day.
- **A small audience can still hurt itself**: a list like this invites people to act on it.
  The page says on every view what it is not.
