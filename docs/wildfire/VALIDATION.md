# What was tested, and what it showed

Wildfire Watch puts a word and a percentage beside every fire. This document
says how each was tested, what came out, and what the tests cannot see. The
results were made on 24 December 2026; four scripts make them again.

| Claim on the page | Verdict |
| --- | --- |
| A fire is growing or easing | **Holds partly.** A second satellite agrees 7 times in 10; guessing gives 5 |
| The status does not depend on when you look | **Holds** |
| Volcanoes and gas flares do not pass for growing fires | **Holds mostly.** 86–89% are "no clear change" |
| The status says what the fire does tomorrow | **No**, and the page says so |
| The fire-weather class | **Holds mostly.** Same class as a weather station 57% of the time, within one class 95% |
| Fire weather is rising or falling | **Direction holds** (78%), **the percentage runs high** (we show +64% where stations show +36%) |
| Fire weather says which fires will grow, or where one starts | **No**, and the page says so |
| The US risk score | **Never tested.** Its weights are judgement |
| The list holds the fires that a fire service attends | **Not all.** 3 of 10 on one evening in one state, but both that were not yet under control (section 6) |

No status was compared with what people saw on the ground. That is the largest gap,
and the best place for a researcher to start (section 7).

## 1. The change of a fire

Method: `DATA-AND-METHOD.md`, part A. Test: `scripts/wildfire/validate-trend.mjs`,
on the seven days of NASA detections up to 24 December 2026, 756,000 of them.

**Does the hour matter?** Fires burn harder in the afternoon, so a careless
comparison says "easing" every night. The median change of all fires was −7, −8,
+1 and −6% for readers in four quarters of the day. Reading the same data three
and six hours later changed none of 8,212 statuses.

**Does it cry wolf?** Gas flares and volcanoes hardly change from day to day, so
"growing" there is a false alarm.

| Permanent sources | Growing | Easing | No clear change |
| --- | --- | --- | --- |
| Under 40 readings (4,968) | 1% | 2% | 89% |
| 40 or more (464) | 6% | 8% | 86% |

**Do two witnesses agree?** NOAA-20 judged each fire alone. Where it said growing
(2,161 fires), NOAA-21 alone also saw a rise 72% of the time; where it said easing
(2,207), a fall 73% of the time. Chance is 50%.

**Does it say anything about tomorrow?** Fires of 5 MW or more, four days:

| Status today | Burned harder next day | Not seen again |
| --- | --- | --- |
| Any (12,580) | 29% | 22% |
| New (2,168) | 7% | 47% |
| Burning again (1,881) | 15% | 35% |
| Growing (1,953) | 26% | 12% |
| No clear change (5,655) | 39% | 15% |
| Easing (923) | 58% | 9% |

A fire marked growing is *less* likely than the average to burn harder still, and
one marked easing is more likely to flare up. Strong days are followed by weaker
ones and weak days by stronger ones: that is what noise and burning out look like,
not a forecast. The status describes the last day, no more.

**How strict should "growing" be?** A stricter rule names fewer fires and is right
more often. Agreement of the second satellite (growing/easing) was 70/69% at a
score of 1.0, 71/70% at 1.28, 75/73% at 1.64 and 77/77% at 2.0. The page uses 1.64.

### The method this replaced was wrong

Until 24 December 2026 the page compared the last 24 hours with the 24 before by
the clock. On the same data that method gave a median change of −76% to +2%
depending on the reader's hour; 27% of its statuses flipped when the single
strongest detection was removed; it called gas flares and volcanoes growing or
easing 59–66% of the time; and 36% of its "new today" fires had burned three to
seven days earlier. Any percentage copied from the page before that date should
not be used.

## 2. Fire weather against weather stations

Method: `DATA-AND-METHOD.md`, part B. Test: `scripts/wildfire/validate-weather.mjs`.
The forecast files the server would have read on eight mornings of 2025, against
the hourly reports of NOAA's Integrated Surface Database: at most five stations
from every 5-degree square, picked at random. 2,399 stations in 187 countries,
16,693 station-days.

**The worst hour of the next 24.** Error and correlation are of the Fosberg index, 0 to
100; the class is the one the page shows, without rain and gusts, which few stations
report.

| | Station-days | Typical error | Correlation | Same class | Within one |
| --- | --- | --- | --- | --- | --- |
| All | 16,693 | 5.2 points | 0.69 | 57% | 95% |
| United States | 1,538 | 4.7 | 0.80 | 62% | 98% |
| Australia | 1,038 | 5.3 | 0.80 | 59% | 98% |
| Above 1,000 m | 1,823 | 7.7 | 0.63 | 51% | 91% |

The eight dates lie between 54 and 63% for the same class. On average the model is
1.1 points too high; at that hour humidity is off by −0.7 points, wind by
+0.3 km/h and temperature by −0.6 °C.

**At the dangerous end** it said Very high or Extreme 1,498 times. The station had High
or above in 87% of them, but Very high or Extreme itself in only 52%. The other way
round, stations reached Very high or Extreme 1,072 times, and the model had said so in
73%: it missed one in four. Read Very high as "at least High", and do not read High as
the all-clear for a dry ridge.

**Rising and falling.** When the page would have said rising (3,452 times), the
station's index went up 78% of the time, and between 75 and 83% on each date. When
it said falling (2,924), it went down 77% of the time. The size is too large:
rising stood for +64% in the model and +36% at the station, falling for −40% and
−27%.

**Against doing nothing.** "Tomorrow will be like today at this station" has a
typical error of 4.2 points: *better* than the model's 5.2. The best of all is the
station today plus 0.6 of the model's change (3.9). So where there is a weather
station, use it; the model adds the change, and covers places without one.

**What this cannot see.** A forecast square is 28 km wide and a station is a point,
so part of the difference is landscape. In the Los Angeles fires of 8 January 2025
stations in the coastal hills had 47, falling to 35, where the model had 21 and 14.
Stations stand at airports and in towns more than in forests.

## 3. Does fire weather foretell fires?

It does not, as far as this data can tell. Test:
`scripts/wildfire/validate-weather-fires.mjs`, which replays five days (19 to 23
December 2026) and looks at what satellites saw in the next 24 hours.

**Fires already burning**, 26,715 of them, burned harder the next day:

| Fire weather was | All | 5 MW or more | 25 MW or more |
| --- | --- | --- | --- |
| Rising | 30% ±2 | 27% ±2 | 28% ±4 |
| Steady | 33% ±1 | 28% ±1 | 32% ±1 |
| Falling | 28% ±1 | 23% ±2 | 22% ±3 |
| Any | 32% | 27% | 30% |

Falling fire weather goes with slightly fewer fires growing. Rising fire weather
does not go with more. The rank correlation between the change in fire weather and
the change of the fire is 0.02 (0.03 within one country on one day), which is
almost nothing.

**New fires.** Each quarter-degree square that lit was compared with itself on days
it did not. The change in fire weather was higher on the day it lit in 51% (±2) of
cases: chance. The level was higher in 56%, a weak sign. The rain of the last 72
hours was *lower* in 63%: fires start after dry days. That is the clearest signal
here, and part of it may be cloud hiding fires from the satellites.

**Where wildfires rather than farm burning dominate** (5 MW or more), the hint is a
little stronger: in the southern summer 20% ±7 of fires grew under rising fire
weather and 11% ±5 under falling. Australia alone shows no order at all (10, 20 and
16%). These groups are small and cover one week: **not proven either way.**

This is why the page has no "about to ignite" list and no risk percentage that
claims to foretell fire. An earlier version had an "outlook for the next 24 hours".
Tested on 350 fires, the 21 it called "likely to intensify" did so 43% of the time,
against 41% for any fire. It was removed.

## 4. Permanent heat sources

An area is set aside when at least 60% of its power comes from spots of 2 km lit on
five or more of the last seven days, or when it lies at sea. That caught 12 of 15
known sites (volcanoes, gas fields, steelworks); it missed the volcano Fuego, the
gas terminal at Bonny and the steelworks at Scunthorpe. On 24 December it set aside
702 areas out of 8,279.

## 5. US incidents and their score

The list was wrong in a different way: of the 19 records in the official feed, 9 had
not been touched for more than two months and 3 were prescribed burns, and the page
counted them all as burning. It now shows an incident when it was reported in the
last seven days or satellites saw heat inside it in the last 48 hours; on
24 December that left 3.

The score (`DATA-AND-METHOD.md`, part C) is an ordering of attention. Nobody has
compared it with losses, final size or resources sent, and its weights were chosen,
not fitted. Do not price anything with it.

## 6. What no test here can see

- **The ground.** No status was compared with a report from a fire service.
- **Other seasons.** The fire tests cover one week of December, when burning in
  Africa outweighs forest fires.
- **Shared blindness.** Cloud and smoke hide a fire from every satellite at once, so
  two satellites agreeing does not rule them out.
- **Climate.** The live list knows one week. Whether a year is unusual needs the
  long FIRMS and burned-area archives.

### A first look at the ground

`scripts/wildfire/validate-official.mjs` holds a week of detections against the public
list of the New South Wales Rural Fire Service, with its outlines. A fire counts as seen
when a detection lies on it or within 1 km. On the evening of 24 December 2026:

| Bush and grass fires on the official list | Listed | Seen during the week |
| --- | --- | --- |
| Being controlled (2,112 and 342 ha) | 2 | 2 |
| Under control (0 to 917 ha) | 8 | 1 |
| The same places moved 50 km, as a control | | none |

The other way round, 4 of the 8 fires that satellites showed in the state were on the
list. The strongest of all, 118 MW north of Swan Hill, was not.

Read it as a warning, not as a rate: ten fires, one state, one evening. The list does not
say when a fire began, so those under control may have burned before the week that we
looked at, and it leaves out most planned and farm burning. What it does show is that an
empty map is no proof that nothing burns, and that a fire on the map is no proof that
anybody was called to it.

## 7. Questions worth a researcher's time

1. **Do our statuses match the fire services'?** Compare growing and easing with the
   daily sizes in the US incident reports or the NSW feed. Section 6 has a start; run
   its script on every day of an Australian summer.
2. **Does it hold in a northern summer?** Run `validate-trend.mjs` again in July.
3. **What do ten-minute satellites say?** GOES and Himawari publish fire power for
   the Americas and Asia-Pacific; they see between our passes.
4. **Does dryness do better than the forecast?** Section 3 points to the days
   without rain, not to the coming wind.
5. **What should the US score's weights be?** The incident archive has final sizes
   and costs to fit them against.

The daily tables that a server keeps (`/api/fire-watch/archive`) are there for this
kind of work: they hold what the page said on each day, before anybody knew better.

## 8. Doing it again

```bash
node scripts/wildfire/validate-trend.mjs          # 65 MB, a few minutes
node scripts/wildfire/validate-weather.mjs        # 600 MB, about ten minutes
node scripts/wildfire/validate-weather-fires.mjs  # 400 MB, about ten minutes
node scripts/wildfire/validate-official.mjs       # 3 MB, a few seconds
```

They need Node 24, no keys and no account. The second uses fixed dates and gives the
same numbers again; the others use the past week, so theirs will differ from these.
