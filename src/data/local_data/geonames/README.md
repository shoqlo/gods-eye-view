# GeoNames towns

`towns.tsv.gz` is the list behind "Near a place" in the wildfire finder: 234,892
places with more than 500 people, read by `server/providers/townSearch.js`.

**Source:** [GeoNames](https://www.geonames.org), through two packages that
redistribute it, each pinned by SHA-256 in
`scripts/wildfire/build-place-search.mjs`:

| Used for                   | Package                                       |
| -------------------------- | --------------------------------------------- |
| Towns (`cities500.json`)   | `geonamescache` 3.0.2 on PyPI (July 2026)     |
| Region names (`admin1.json`) | `cities.json` 1.1.67 on npm (December 2026) |

**License:** [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
Attribution is required and is given on the page ("Where the data comes from")
and in `DATA_SOURCES.md`. Changes made: most fields dropped, coordinates rounded
to 3 decimals (about 100 m), names simplified for searching.

**Format:** one line of JSON (`meta`, `regions`), then one line per town, the most
people first:

    |lisbon|lisboa|lissabon|<TAB>Lisbon<TAB>38.725<TAB>-9.150<TAB>region<TAB>517802

Towns with 15,000 people or more are also listed under the Latin-script names
other languages give them. Other scripts (Arabic, Greek, Cyrillic) are not
searchable.

**Rebuild:** `node scripts/wildfire/build-place-search.mjs`. The same pinned
sources give the same file.
