# ADR-182: Open the front page on mountain snow in winter

- Status: Proposed
- Date: 2026-12-27
- Extends: ADR-179 (a page opens on its answer), ADR-153 (the storage summary)
- Relates to: ADR-165 (the snow history and its rank), ADR-176 (one snow
  percent on every page), ADR-129 (change over fixed days), ADR-117 (scope),
  ADR-120 (the first-visit question)

## Context

In winter most readers come to learn how much snow there is. The front page is
the storage map, and it said nothing about snow. The snow page answers the
question, but a reader had to know to open it.

The season's rank needs `snow_history.json`, about 419 KB gzipped, and the
percent needs `snowpack.json`, about 112 KB. The reservoir file, the front
page's own, is about 283 KB.

## Decision

**From December through April, the storage summary opens on mountain snow.**
It gives the percent of normal, the change over seven days and the history
rank, and it links to the snow page with the reader's place. The storage
figures follow, unchanged. On a phone, the control over the map gains one line.

1. **The figures are the snow page's.** The percent is its "Newest value" and
   the rank is its history card's, from the same functions over the same
   files. The browser suite compares the percent on the two pages.
2. **The build writes them.** `src/build/snow-summary.ts` writes
   `data/snow-summary.json` into `dist/`: one entry for the West and one for
   each state with a figure, 641 bytes gzipped. The file is not committed, and
   it is made again with every morning's deploy.
3. **The change is over the sites with a value on both days**, as the storm
   totals are (ADR-129). A loss counts, because snow melts. It is given only
   when those sites are at least half the place's sites.
4. **It follows the state, not the filters.** A county, a drainage area and a
   storage level change which reservoirs show. They do not move the headline.
5. **It leaves with the newest reading.** On a past month it is hidden, because
   its figures are for now.
6. **It never holds the page.** The file is fetched beside the reservoir data
   and not waited for. A failed fetch hides the snow lines. A failed build step
   writes an empty file, so the storage figures still deploy.

The months are a fixed rule on the reading's own date. In November most states
have too little normal snow to compare, and by May the usual high point has
passed.

## Rejected alternatives

- **Make the snow page the front page in winter.** The address a reader saved
  would change its meaning twice a year.
- **Load the snow files on the front page.** It would add about 530 KB
  gzipped, nearly twice the reservoir file, for a few lines of text.
- **Make the file in the Python refresh.** The rank would then have two
  implementations. ADR-165 refused that.
- **Show it whenever there is a fair percent.** It would stay into June, when
  the question is how much water has arrived in the reservoirs.

## Consequences

- No published number, colour or address changes. The seven-day change is a
  new figure, and the methods page describes it.
- The storage figures start lower in the panel in winter.
- A rank can rest on few sites: 4 in New Mexico and 7 in Arizona on
  2026-12-26. The line gives the number, as the snow page does.
- `window.__dashboardReady` gains `snowSummaryState` and
  `snowSummaryPercent`.
