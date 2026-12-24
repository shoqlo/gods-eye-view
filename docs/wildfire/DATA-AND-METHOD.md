# Data and method

How every number in Wildfire Watch is made, as the code does it. Part A is the
worldwide list of fires, part B the fire weather, part C the score of US
incidents. What was tested and how it did is in `VALIDATION.md`; every column of
the downloads is explained on the site itself, at `/wildfire/guide`.

None of this forecasts where a fire will spread, and none of it is a life-safety
product.

# Part A. Fires worldwide

Code: `src/wildfire/detections.js`, `src/wildfire/areas.js` (pure: no network, no
clock), `server/providers/fireHistory.js`, `fireWatch.js`, `firePlaces.js`.

## A1. Input

NASA FIRMS publishes every pixel in which a satellite saw heat, about three hours
after the pass. The server reads the public world files, without a key: the last 48
hours about every half hour, and the last seven days when it starts.

| Sensor | Satellites | Pixel | Used for |
| --- | --- | --- | --- |
| VIIRS | NOAA-20, NOAA-21 | 375 m | Finding fires, and their change |
| MODIS | Terra, Aqua | 1 km | Finding fires only |

All confidence levels are kept. Suomi NPP is read when it reports; in December 2026
its files were empty.

## A2. From detections to fire areas

1. Detections of the last 58 hours go on a grid of 0.05° (about 5 km). Cells that
   touch, corners included, are one area.
2. A group wider than 1° is cut into tiles of 0.5°. Without that, touching cells
   chain across a whole savanna.
3. A group with fewer than 3 detections and none of 20 MW or more is left out.
4. Older detections of the week add history to the areas found this way. They
   never add an area.
5. The name of the country and state comes from Natural Earth, and the nearest town
   from its populated places.

Each 5-km cell remembers for 14 days which area it belonged to, so a fire keeps its
`area_id` as it moves. When two join, the more powerful keeps its name.

## A3. Change

A satellite passes at about 13:30 and 01:30 local solar time, and fires burn far
harder in the afternoon. So time is cut into half days that each hold one round of
passes (07:30–19:30 and 19:30–07:30 local solar time), and the latest day round and
night round are compared with the same two rounds a day earlier.

- Only VIIRS counts: one kind of instrument, one pixel size.
- Only satellites that reported in both rounds count. An outage does not read as a
  fire dying down.
- Fire radiative power is averaged for each pass, so a place that two swaths cover
  does not read as twice the fire.

With `now` and `before` in MW per pass, and 2 MW (about the faintest pixel) added to
both:

```
change  = ln((now + 2) / (before + 2))
spread  = sqrt( Σf² / (now + 2)²  +  Σf² / (before + 2)²  +  0.3² )
```

`Σf²` is the sum of the squared contributions of the single detections (plus 2²): a
sum made of two or three detections is uncertain, one made of fifty is not. 0.3 is
the day-to-day spread seen on gas flares and volcanoes, which do not change.

| Status | Rule |
| --- | --- |
| `quiet` | Nothing in the latest day and night rounds |
| `new` | Burning now, no heat here in the week before |
| `back` | Burning now, nothing the day before, seen earlier in the week |
| `growing` | Up by 25% or more **and** `change > 1.64 × spread` |
| `easing` | Down by 20% or more **and** `change < −1.64 × spread` |
| `steady` | Everything else; shown as "No clear change" |

The percentage and its 90% range appear only with at least 5 readings on both days.

## A4. Permanent sources

Volcanoes, gas flares and steelworks burn in one spot. An area is set aside when at
least 60% of its power comes from spots of 2 km that were lit on 5 or more of the
last 7 days, or when it lies at sea. It is listed apart, never dropped.

## A5. Cameras, official alerts, satellite pictures

- **Cameras** come from the application's catalogue and ALERTCalifornia: within
  60 km for mountain lookouts, 25 km for road and public webcams. Those known to
  point at the fire come first. Nobody checks that a fire is in the picture.
- **Official alerts**: the NSW Rural Fire Service, matched within 25 km. Incidents in
  its feed that are not fires are left out.
- **Satellite pictures** come from NASA GIBS straight to the reader's browser: VIIRS
  once a day, and GOES-East, GOES-West and Himawari every 10 minutes. Europe and
  Africa have no such layer there.

## A6. API

`GET /api/fire-watch` answers the 300 most powerful areas as JSON, up to 1,000 with
`limit`, or every match with `format=csv`. The parameters are listed in
`server/providers/fireWatch.js` and on the guide page.

- `/api/fire-watch/area?id=…` gives one area with its detections.
- `/api/fire-watch/archive` lists the days a hosted server has kept, and
  `?day=YYYY-MM-DD` gives that day's table: the first full list after midnight UTC,
  about 0.6 MB compressed, never changed later. It waits for the weather and the
  camera lists, three hours at most; after that the column of a source that does not
  answer stays empty in every row. A past day cannot be worked out again, because
  NASA's quick files reach back one week and are corrected afterwards.
- A list is built in the background when new detections arrive, and every request is
  a slice of the last one. When NASA does not answer, the last list stays, with its
  age.

# Part B. Fire weather

Code: `src/data/fireWeather.js` (pure), `server/providers/fireWeatherGrid.js`,
`fireWeatherFields.js`, `fireWeatherWorker.js`.

**Input.** NOAA's Global Forecast System from its public bucket, 0.25° (28 km), one
value every 3 hours from a day ago to a day ahead: temperature and humidity at 2 m,
wind at 10 m, gusts, and the rain of the last 72 hours. A past hour is what the model
said of it 3 to 8 hours before, so both days come from the same instrument. The whole
world is kept in memory: about 65 MB of downloads at the start, little after that.

**Arithmetic**, for every 3-hour step:

- The Fosberg Fire Weather Index (Fosberg 1978), 0 to 100, from temperature, humidity
  and wind: 15 and up is Moderate, 30 High, 50 Very high, 75 Extreme.
- The Hot-Dry-Windy index (Srock and others 2018), here from the surface only:
  50, 120, 250, 400 for the same classes. The original takes the worst of the lowest
  500 m and compares it with the local climate; ours is a rough screen.
- The class is the higher of the two.
- Humidity of 15% or less with wind of 32 km/h or gusts of 56 km/h makes it at least
  Very high.
- 10 mm of rain or more in 72 hours takes one class off.

The page shows the worst step of the next 24 hours. **Rising** and **falling** compare
the highest Fosberg index of the next 24 hours with that of the last 24: at least 5
points and at least 15%.

**When NOAA does not answer**, the last forecast stays for up to 12 hours; after that
a single place is asked from Open-Meteo, and the list says that it has no weather.

**What it leaves out:** fuel, slope, drought and local climate, and everything smaller
than 28 km. An official rating comes first.

# Part C. US incidents and their score

The Wildfire Watch Risk Index (WWRI) scores one active US wildfire incident. This part
records the arithmetic exactly as implemented in `src/wildfire/risk.js`, the inputs as
they actually arrive from the live feeds, and the reasoning behind the choices that
would otherwise look arbitrary. It orders attention; its weights are judgement, and
nobody has compared them with outcomes.

## C1. Inputs

### C1.1 Incidents and perimeters — NIFC WFIGS

Read through the application's own `/api/fire-perimeters` route, not from NIFC
directly. That route already owns its TTL, single-flight, stale-serving and rate
limiting; a second upstream fetch would duplicate all four and could disagree
with the layer drawn on the globe.

**Which incidents count as active.** The feed keeps perimeters for months after a
fire is out. An incident is listed when it was reported in the last 7 days, or when
satellites detected heat inside its perimeter in the last 48 hours (nominal and high
confidence only). The others come with `old=1`, marked `active: false`.

Fields consumed: `id`, `name`, `state`, `acres`, `containedPct`, `behaviour`,
`complexity`, `costToDate`, `discoveredAt`, `updatedAt`, `polygons`.

Live-feed gaps measured on a full pull (111 rows):

| Field | Rows missing | Consequence |
| --- | --- | --- |
| `behaviour` | 61 of 87 scored | Half of hazard's 50% weight is uncreditable |
| `containedPct` | 59 of 87 | Containment deficit scores zero |
| `costToDate` | 59 of 87 | Economic exposure scores zero |

Geometry is `polygons[part][ring][vertex]` with **numeric** `[lon, lat]` pairs.
`parseVertex` also accepts `"lon lat"` strings because some producers emit them.
Area and centroid come from the largest ring, using that ring's own mean latitude
for the longitude scale; if the ring is degenerate the centroid falls back to the
centre of its bounding box. A zone with no usable geometry is still scored and
flagged `no-geometry`, never dropped.

### C1.2 Wind — NOAA GFS

`/api/wind` returns a manifest only; the field itself is a `Float32Array` at
`gridUrl`, u-then-v, on a grid of `{nx: 360, ny: 181, lo1: 0, la1: 90, dx: 1, dy: 1}`.
The engine samples at each incident centroid and derives speed and the direction
the wind blows *towards*; wind is never interpolated across a cell boundary.

### C1.3 Exposure — bundled asset packs

OpenStreetMap-derived packs shipped with the build, ODbL 1.0:

- `src/data/local_data/datacenters/datacenters.geojsonl` — 4,351 features
- `src/data/local_data/dams/dams.geojsonl` — 704 features

5,048 features survive into the index (a handful sit outside the loader's usable
geometry test). The packs are read once per server process. A missing pack yields
`assets-unavailable` and zero exposure credit — never an assumed average.

There is no population layer. `us_census_counties/counties.json` carries no
population field, so people are not in the score. This is the largest gap between
the present index and a commercial risk product, and it is stated in the panel
and in the API's `limitations[]`.

## C2. The score

```
score = clamp( 0.35·hazard + 0.30·exposure + 0.20·wind + 0.15·recency , 0, 100 ) × modifiers
```

Weights are **absolute**. A component whose inputs are absent contributes zero.
They are not renormalised over the parts that happen to be present — that is the
deliberate design decision that motivated the whole engine (see C4).

### C2.1 Hazard (35%)

```
hazard = 0.50·behaviour + 0.30·containmentDeficit + 0.20·size
```

- `behaviour` — a lookup on the published behaviour word (e.g. *Extreme* high,
  *Minimal* low). Unknown behaviour scores 0.
- `containmentDeficit = 100 − containedPct`, clamped to 0–100. Unknown scores 0.
- `size = clamp(log10(acres) / log10(500 000) × 100, 0, 100)` — 500,000 acres
  saturates the term. Logarithmic because the difference between 100 and 1,000
  acres matters more than between 100,000 and 100,900.

### C2.2 Exposure (30%)

```
exposure = 0.65·assets + 0.35·economic
assets   = 100 · (1 − e^(−withinRadius / 1.5))     # 4 assets saturate
economic = clamp((costToDate / acres) / 2000 × 100, 0, 100)
```

`withinRadius` counts assets within 25 km of the centroid. Suppression spend per
acre is a published intensity signal: an incident that has already cost $2,000 an
acre is a different event from one that has cost $20 an acre. No published cost
means no credit.

### C2.3 Wind (20%)

```
wind = clamp(speedMs / 12 × 100, 0, 100)
     + 10 + min(15, downwind × 4)          # only when assets lie downwind
```

`downwind` counts assets inside a 35° cone extending 40 km from the centroid,
along the direction the wind blows towards. Moving air aimed at infrastructure is
the difference between a fire in a valley and a fire with a consequence.

When no wind is available the component is held at a **neutral 45** and flagged
`wind-unavailable`. Treating unknown wind as calm would understate every incident
in the catalogue at once.

### C2.4 Recency (15%)

Age of the published perimeter update, stepped: ≤2 h → 100, ≤6 h → 85, ≤12 h → 70,
≤24 h → 55, ≤48 h → 35, older → 15. No update time → 50 (neutral).

### C2.5 Modifiers

One only. An incident running more than 14 days takes ×0.93 (`long-running`).
Containment deliberately does **not** apply a second multiplier: it already enters
through the hazard deficit, and applying it twice double-counted one fact.

### C2.6 Bands

| Band | Score | Colour |
| --- | --- | --- |
| CRITICAL | ≥ 75 | `#ff3b30` |
| HIGH | ≥ 60 | `#ff7a18` |
| ELEVATED | ≥ 45 | `#ffc53d` |
| WATCH | ≥ 30 | `#4aa8ff` |
| LOW | < 30 | `#7c8b94` |

## C3. Confidence and flags

Confidence counts four evidence signals: behaviour known, wind known, at least one
asset inside the radius, perimeter updated within 24 hours. Three or more → `high`,
two → `medium`, fewer → `low`.

It is then **capped by gaps in the inputs the score actually consumes**: two or
more missing among {wind, assets, behaviour, containment} → `low`; one missing and
the signal count said `high` → `medium`. A score built on half a record can never
be advertised as well evidenced.

Flags emitted: `wind-unavailable`, `assets-unavailable`, `behaviour-unknown`,
`containment-unknown`, `cost-unknown`, `stale-perimeter` (older than 48 h),
`no-geometry`.

## C4. Why the score works this way

An early version renormalised the weights over present inputs and applied
containment as a multiplier. It ranked a 40-acre fire with no published behaviour,
no containment, no cost and a 1-day-old perimeter **above** a 67,000-acre Type 1
incident at 90% containment with a current perimeter. The micro-fire was scoring
~100 on the two components it had; the large fire was averaging down over four.

Two changes fixed it, and both are now load-bearing:

1. **Absolute weights.** Absence earns nothing. A sparse record cannot win by
   having few things to be bad at.
2. **No double-counting containment.** It is a hazard input, not a multiplier.

The cost is that a genuinely severe fire with a thin record scores lower than its
severity warrants. That is the right trade: the panel shows *why* the number is
what it is, and the confidence cap and flags make the thinness visible instead of
hiding it inside an optimistic score.

## C5. API

`GET /api/fire-risk`

| Parameter | Values | Default |
| --- | --- | --- |
| `limit` | 1–200 ranked zones returned | 40 |
| `minBand` | `critical` \| `high` \| `elevated` \| `watch` \| `low` | none |
| `includeContained` | `1` \| `true` \| `yes` | off |
| `old` | `1`: also records that are no longer active | off |

Response: `generatedAt`, `riskVersion`, `conditions` (wind status, perimeter row
count, asset total), `counts` (per band, per confidence, acres, scored), `zones[]`,
`limitations[]`. Every zone carries `score`, `band`, `bandLabel`, `bandColour`,
`confidence`, `components`, `reasons[]`, `flags[]`, `modifiers[]`,
`exposureDetail`, `centroid`, `bounds`, `acres`, `ageHours`.

Behaviour:

- TTL cache of 300 s, single-flight, stale-on-failure with the `X-Data-Stale`
  header. A dropped upstream does not blank a picture the operator is reading.
- An answer made without wind, exposure or satellite heat is kept for 30 s only. That
  happens right after a start, and the page asks again after 35 s.
- Rate limited to 60 requests per minute per client, 600 global.
- Incidents at 100% containment are excluded unless `includeContained` is set.
- The aggregator calls its sibling routes on loopback (`localhost` → `127.0.0.1`
  → `[::1]`, because Vite may bind only one) so the existing caches stay the only
  owner of upstream traffic.

## C6. Verification

`src/wildfire/risk.test.mjs` covers the arithmetic, `src/wildfire/display.test.mjs` the
formatting and `server/providers/fireRisk.test.mjs` the route; `npm test` runs them. They
show that the code does what this document says, not that the score is right: for that
see `VALIDATION.md`, section 5.

Live, early in November 2026: 85–89 zones scored from a 111-row feed, 5,048 assets, all
wind-sampled, confidence distributed 1 high / 23 medium / 63 low — the low majority is
the feed's behaviour and containment gaps showing up where the method says they should.
On 24 December 2026 the feed held 19 records, of which 3 were active.

## C7. Reproducing a number

`scoreZone` is a pure function. Given the same zone record, wind sample and asset
list it returns the same score, with no reliance on wall-clock time (`now` is
passed in), no network and no DOM. A published figure can therefore be re-derived
by anyone with the feed snapshot, which is the point.
