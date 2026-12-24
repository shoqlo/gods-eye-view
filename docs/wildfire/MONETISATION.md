# Monetisation

A proposal, not a commitment. Every number here is an assumption to be tested;
the mechanics are the part that has to be right first.

**Where this stands on 24 December 2026: nothing may be charged for yet.** Three
reasons, any one of which is enough: sources that forbid commercial use are still in
the site (see *Sources to remove or license*), the US score has never been compared
with an outcome (`VALIDATION.md`), and there is no customer who asked. Research use
without payment is what the site is ready for.

## The product

Three things can be sold from one index, in increasing order of effort:

1. **Watch access** — the panel and the map, as a paid tier of the app.
2. **Risk-area reports** — a per-area document (PDF or DOCX) built from the same
   JSON, issued to a client on a schedule or on demand.
3. **API access** — `/api/fire-risk` as a metered endpoint for someone else's
   product.

They share one engine, so the marginal cost of the second and third is
integration and support, not new science.

## Who buys

The index is interesting to anyone whose job changes when a fire appears near
something they own.

| Buyer | What they do with it | What they would pay for |
| --- | --- | --- |
| Insurer / reinsurer risk teams | Screen accumulations of insured property against live fire | A defensible, versioned score with an audit trail |
| Utility and telecom resilience | Decide where to pre-position crews and generators | Downwind asset exposure at 25–40 km |
| Data-centre operators | Site-level watch across a portfolio | Per-site alerting and history |
| Infrastructure funds / asset managers | Quarterly risk commentary for holdings | A scheduled report, not a live map |
| Local government / emergency planning | Situational awareness above the public feed | Population exposure (not yet built) |
| Researchers and journalists | Reproducible ranking for publication | Citable numbers and a free tier |

The strongest near-term fit is the one whose exposure the index already models:
**datacenter and dam proximity**. That is 5,048 assets today and it is exactly the
question a datacentre operator or an infrastructure fund asks.

## Tiers

| Tier | Price (assumption) | Includes |
| --- | --- | --- |
| Free | £0 | The panel, public bands, 5-minute refresh, no history, no export |
| Watch | £25–40 / month | Alerts on watched areas, email digests, 30-day history |
| Analyst | £150–300 / month | API key, 10,000 calls/month, CSV export, per-area summaries |
| Enterprise | £800–2,000 / month | Portfolio watchlist, scheduled PDF reports, SLA on data freshness |
| Report (one-off) | £400–1,200 per area | A written risk-area assessment with the index as its quantitative spine |

The one-off report is the cheapest thing to sell and the fastest way to learn what
buyers actually value: it prices a document, not a subscription, so it can be
sold before any billing infrastructure exists.

## The report product

The index already produces everything a short report needs: score, band, the four
components, reasons, confidence, flags and the limitations. A generator that
renders that into a branded PDF for one area is a day of work on top of the API,
and it is the deliverable that turns a research toy into an invoice.

Minimum contents: the area and its assets, the score with its component
breakdown, the evidence and its gaps, the method in one page, and the limitation
statement in the buyer's language — *ranking, not forecast; not life-safety*.

## What has to be true before charging

1. **Validation.** The score's weights are judgement. An insurer's first question
   will be how it did on past fires, and today the answer is that nobody has looked.
   The US incident archive has final sizes and costs to test it against. Fire weather
   and trends are tested, and neither foretells a fire: do not sell them as if they
   did.
2. **Population exposure.** Selling "risk" while scoring only datacenters and dams
   is a credibility problem, not a product gap. A census pack with population per
   tract, weighted by distance and downwind position, is the first build.
3. **History.** A single score is a data point; a trend is a product. A hosted
   server now keeps one table of every fire area a day. It cannot be made for days
   that are past, so its value grows from the day the server starts, not from the day
   somebody pays.
4. **Alerting.** "Tell me when a watched area crosses ELEVATED" is the feature
   people pay for; the panel's local watchlist is the seed of it, not the thing.
5. **Licensing review.** See the table below. The bundled asset packs are ODbL 1.0:
   attribution is required and share-alike applies to derived databases. A commercial
   report needs the credit in its footer, and the share-alike question needs a
   lawyer's answer before any derived database is sold.
6. **Liability framing.** The product must not read as an evacuation or
   life-safety tool. That language is already in the panel and in
   `limitations[]`; contracts need it too.
7. **A native translation review** for any non-English release.

### Sources to remove or license

What the wildfire pages themselves use:

| Source | Used for | Commercial use |
| --- | --- | --- |
| NASA FIRMS and GIBS, NOAA GFS, NIFC, Natural Earth | Fires, pictures, weather, US incidents, names | Yes, public domain |
| GeoNames, NSW Rural Fire Service, Live Traffic NSW | Place search, alerts, cameras | Yes, with credit (CC BY 4.0) |
| OpenStreetMap | Datacenters and dams | Yes, with credit and share-alike |
| **ALERTCalifornia** | Fire cameras | **No.** Ask UC San Diego |
| **Open-Meteo** (free service) | Stand-in when NOAA fails | **No.** Pay for a key or switch it off |
| Other camera operators | Road cameras | Differs; read each entry in `DATA_SOURCES.md` |

The globe carries more: **OpenSky, TeleGeography cables, the Bhote Koshi pack, Google
News and Cesium ion's free plan** do not allow it or need an agreement. The simplest
commercial version leaves the globe's other layers out. The map tiles and Photon
search are run by others for light use; a site with many visitors should pay for its
own.

## Costs

- No upstream API keys or fees for research use: every feed is public.
- Hosting is one server with 4 GB of memory.
- The real cost is data curation — population, verified infrastructure, and the
  QA that makes a number defensible.

## Sequencing

1. Sell one-off reports by hand, using the panel as the analysis tool. No billing,
   no infra. Learn what the buyer asks for.
2. Add history and alerting; move the watchlist into an account.
3. Open the API to the first two or three Analyst customers under a manual key.
4. Only then build the tier machinery.

The failure mode to avoid is building a subscription product before knowing which
sentence in the report the buyer actually acted on.

## Alternatives considered

- **Advertising or sponsorship on a free map.** Rejected: the audience is small and
  professional, and the credibility cost is high.
- **Selling the raw fire feed.** No moat: the feed is public.
- **Consultancy only.** Works, but does not compound; the index is the asset.
- **Per-asset risk scores as a data product.** The most valuable long-term option,
  but it needs the exposure model first.
