# ADR-176: Correct the weekly snow percent and announce it

- Status: Accepted (Brian Busch, 2026-12-15)
- Date: 2026-12-15
- Extends: ADR-081 (summed ratio), ADR-121 (denominator floor), ADR-163 (saved weeks)

## Context

The weekly figures gave the region's snow percent as the mean of each site's
own percent. ADR-081 had replaced that estimator everywhere else with summed
snow water over summed normals, because a site with a small normal outvotes a
site with a large one. The weekly figures also left out sites whose normal was
zero, which raised the mean normal that the one-inch floor tests.

Five saved weeks carried the wrong figures. The old code, run on the
`snowpack.json` in the commit that saved each week, gives the published numbers
exactly, so the method is the whole difference.

| Week saved | Published | Summed ratio, same data |
|---|---|---|
| Nov 9 | no comparison | no comparison |
| Nov 16 | 72.1% to 74.9%, gained | no comparison: the mean normal on Nov 7 was 0.67 inches |
| Nov 23 | 63.7% to 129.5%, gained | 51.5% to 87.2%, gained |
| Nov 30 | 129.2% to 84.8%, lost | 87.1% to 75.8%, lost |
| Dec 7 | 83.6% to 93.9%, gained | 75.6% to 79.5%, gained |
| Dec 14 | 94.2% to 90.1%, lost | 79.8% to 79.8%, held |

ADR-163 says a later model change does not rewrite a saved entry, and rules out
an unannounced edit. It does not say what to do when a saved figure was wrong
on the day it was saved.

## Decision

`weeklySnow` reads `regionCurve` and `percentIsMeaningful`, the functions the
snowpack page uses. There is no second estimator to drift.

The saved weeks are corrected once, in the open:

- Each week is recomputed from the snow payload it was captured from, never
  from today's data. A payload whose `as_of` differs is refused.
- Only the snow section, the picture's snow line and the caption change.
- A note in the entry gives the correction date, quotes the first published
  sentence and says what was wrong. The page, the caption and both feeds show it.
- The entry gains an optional `corrected` time. Atom `updated` and JSON Feed
  `date_modified` use it. The address, identity and `published` time stay.

`node scripts/build-weekly-digest.mjs --correct-snow` does this. The weekly
workflow does not run it.

Saved weeks otherwise stay frozen. A provider revision or a change of wording
still does not touch them. A figure that was wrong by the project's own
published method when it was saved may be corrected this way, with its own
record.

## Rejected

- **Correct new weeks only.** The feed would keep stating 129.5% of normal for a
  week that stood at 87.2%.
- **Recompute from today's payload.** Provider revisions would move the figures
  too, and the correction would no longer measure one thing.
- **Replace the figures without a note.** ADR-163 rejects it, and a reader who
  copied the first caption could not tell why the page differs.

## Consequences

Feed readers may show the five weeks again as updated. The count of reporting
sites rises, because a site with a reading and a zero normal now counts, as it
does on the snowpack page. Pictures are redrawn from the corrected entries at
the next build; copies already shared elsewhere keep the first figures.
`SNOW_METHOD_VERSION` does not move: no published snow payload changes.
