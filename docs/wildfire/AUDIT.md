# The audit of 24 December 2026

Everything built up to that day was checked before anybody was invited: whether the
numbers are true, whether each function works for a person who clicks it, and whether a
server survives being used. This is what was wrong, what was done, and what is still
open. How the numbers were tested is in `VALIDATION.md`, how the hosting was tested in
`../../deploy/RUNBOOK.md`.

**In one sentence:** the site worked, but its most important number, how fast a fire is
growing, was wrong, and its forecast had no value. The first was replaced, the second
removed.

## 1. What the page said and was not true

| Found | Effect | Now |
| --- | --- | --- |
| Growth compared the last 24 hours with the 24 before by the clock, while satellites pass at fixed times | One unchanged fire read +235% or −37%, depending on the hour | The same satellite passes, one day apart, with the range the figure could really have |
| "New today" looked back one day only | 36% of these fires had burned three to seven days before | A week of history |
| Volcanoes and gas flares counted as fires | 59–66% of them "growing" or "easing" | Set aside. Tried on them, the new method says "no clear change" in 86–89% |
| An "outlook" said which fires would intensify | Right 43% of the time, against 41% for any fire | Removed |
| "19 US fires burning now" | 9 records were older than two months, 3 were planned burns | Active ones only: 3 that day |
| Rising fire weather counted the present hour twice | A fall was hidden while the day was at its worst | Fixed |
| "Busy, try again in a minute" for fire weather | The free daily allowance was used up, until midnight | NOAA's own files, read once for the whole world |
| Official alerts listed incidents that are not wildfires | Fallen trees, road crashes and house fires beside a wildfire | Wildfires only |
| A dead camera showed a drawn picture | It looked like a live one | It says that it sends nothing |
| Our own claim that fire weather agrees with stations 61 and 96% of the time | True of one index, not of the class on the page | 57 and 95%, corrected everywhere |

## 2. What did not work

| Found | Now |
| --- | --- |
| "Near a place" did not work on a hosted server | A search over 234,892 towns that asks nobody else |
| Every link from a fire to the 3D map looked 35 km past it | The fire is in the middle |
| The satellite loop over Asia and Australia said "no usable frame" nearly always | It plays, and marks the fire |
| Filters, search and export saw only the few hundred fires already loaded | Every fire in the world |
| Each camera network dropped the cameras farthest from cities first, which is where fires are | Limits above what California, Washington, British Columbia and rural Texas publish |
| On a phone, choosing what to look for seemed to do nothing | The list comes into view |
| A list someone was reading jumped when new data arrived | An open fire stays where it is |
| Camera pictures were cut to fit, small, and did not say how old they were | Whole, a click fills the screen, and the age stands under each |
| Cameras could only be reached through a fire, and few fires have any | **Near a place** shows them for any place |
| A nearer road camera came before the mountain lookout that sees the smoke | Lookouts that face the fire come first |
| The bare address opened the globe, not the fires | It opens the fires |
| Nobody could look at it before renting a server | One link or one command: `TRY-IT.md` |

## 3. What would have gone wrong with other people on it

| Found | Now |
| --- | --- |
| The hosting files had never been built or run, and had no way back from a bad update | One script, rehearsed from an empty server |
| Limits counted everybody as one person | Each login has its own |
| Thirty viewers of a road camera meant thirty requests to its operator | One |
| The daily table for researchers could be saved half empty, for good | Waits for all its columns; a test proves it |
| An update could refuse visitors for ten seconds | They wait three to five seconds. Only a new version of the web front still refuses them, for half a second |
| Setup stopped on a server busy with its own first updates | It waits |
| The link for the owner's password died when the server restarted before it was opened, which a new Ubuntu often asks for | A restart leaves it alone |
| What every build and every backup leaves behind would have filled a small disk within a year | Cleared at every update; the last five backups stay |
| The site check said "ok" to old tables, and ten riddles when there was no certificate | It notices, and says what to do |
| Known security holes in Vite (critical, in a part the site does not run), Node, vue-i18n, DOMPurify and ws. Repaired versions had been out since November | All raised. Nothing the server installs has a known hole on this day; the runbook says to look again every month |

## 4. What is still open

| Open | Why | Who can close it |
| --- | --- | --- |
| No status was compared with the ground. The list was, once: 3 of 10 fires of a fire service were on it | Needs reports from fire services, over a season | Researchers: `VALIDATION.md`, sections 6 and 7 |
| One week of December was tested | There was no other | Repeat in July |
| Rising fire weather is shown too large (+64% for +36%) | The model exaggerates change; the direction is right 78% of the time | Us: shrink it by the measured factor once a second season confirms it |
| Fire weather does not foretell fires | Tested; it is nearly chance | Nobody, with this data. The page says so |
| Most fires have no camera near them: 34 of 5,522 had one, and 28 of 5,347 later that day | Where fires burn there are few public cameras | More networks help a little |
| Twelve camera networks were never seen answering (Norway, Finland, Estonia, northern Italy, London, Toronto, Calgary, Seattle, Austin, Delaware, Taiwan, Hong Kong) | Blocked where this was built | A server on the open internet |
| The base map under the 3D fires, and the map's own search | Blocked where this was built | The operator, on the first day |
| Official alerts come from the US and New South Wales only | Each service needs its own reader and permission | Us, by demand |
| No ten-minute satellite pictures over Europe and Africa | The source used has none | Another source |
| The US score's weights were chosen, not fitted | Nobody has compared it with outcomes | A researcher |
| Several sources forbid commercial use | `MONETISATION.md` lists them | The operator, before charging |
| A public certificate, a rented server, weeks of running | Not possible here | The operator, in the first days |
| The site is served by Vite's preview server | Its makers do not offer it for production. It sits behind Caddy and the login, and held 100 people | Us, if it grows |
| Watchlists stay in one browser | Simpler, and nothing about people to store | By demand |
| The wildfire panel's words in other languages are machine-made; the fires page and the guide are in English only | No native reader has seen them | Native readers |
| Seven known weaknesses in tools used only for testing | Repairs need new major versions | Us; none reaches the server |

## 5. How it was checked at the end

- 10,824 automatic tests: 10,821 pass, none fails, 3 are skipped because they need
  Windows or IPv6.
- Every page in a real browser, on a desktop and a phone. An accessibility check of all
  pages but the 3D map found nothing.
- The way of the first people, from the operator's link to a researcher's script, on a
  server set up from nothing (`../../deploy/RUNBOOK.md`, last section).
