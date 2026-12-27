# ADR-181: Read a silent snow site between its own values

- Status: Proposed
- Date: 2026-12-26
- Extends: ADR-165 (snow water against earlier seasons), only for a day on
  which some sites in the set sent no value

## Context

ADR-165 draws a day of this season only when every site in the set has a
value. On 2026-12-26 that left the season line broken in 4 of 11 states, 6 of
49 mid-size drainage areas and 8 of 169 small ones, and for the whole West.

- **Utah:** 4 of 74 sites sent no value for 23 December, and one of them none
  for 24 December. The line stopped on 22 December and the newest reading, on
  25 December, stood alone.
- **The West:** 25 of 86 days were not drawn. One Colorado site of 358 sites
  accounts for 22 of them.

The bands behind the line do not have this fault, because every earlier season
is read on a straight line between its weekly values.

## Decision

**A site with no value on a day is read on a straight line between its own
values before and after.** The mean stays over the whole fixed set.

1. **No headline figure is filled.** The set is the sites with a value on the
   set day, so the newest day is complete by construction. The season's inches,
   the median, the rank and the percent do not move.
2. **At least half the set must have a real value that day**
   (`headlineFloor`). Below that the day is not drawn.
3. **A site is never read before its first value.** That day is not drawn.
4. **The card says so.** A sentence counts the days, and the chart's readout
   gives the number of sites with no value on the day.

Measured on the 2026-12-26 payload by hiding real values and filling them. The
figure is the error in the place's mean, in inches, at the 95th percentile:

| Place | Sites | 1 day hidden | 3 days hidden | 13 days hidden, one site |
|---|---|---|---|---|
| The West | 358 | 0.006 | 0.011 | 0.002 |
| Utah | 74 | 0.017 | 0.018 | 0.013 |
| Colorado | 46 | 0.013 | 0.018 | 0.018 |
| Nevada | 24 | 0.013 | 0.020 | 0.046 |
| Wyoming | 24 | 0.010 | 0.015 | 0.029 |
| New Mexico | 4 | 0.025 | 0.038 | 0.080 |

The 1-day and 3-day columns hide about 6 percent of the sites, and at least
one. The card prints tenths of an inch. The largest single error was 0.28
inches, in New Mexico, with one site of four hidden for 13 days.

## Rejected alternatives

- **Join the drawn days with a dashed line.** It fills every site instead of
  the silent one, so it discards the values the other sites did send. For the
  West it would dash three weeks because of one site in 358.
- **Mean over the sites that reported.** The line would move when a high or a
  low site drops out. A fixed set exists to prevent that.
- **Leave the silent site out of the set.** One missing day would remove a
  site's whole season and change every figure on the card.
- **Fill with no floor.** In a place of two or three sites, a long outage would
  draw a line that is mostly not measured.

## Consequences

- Days that were already drawn keep their values. Only days that showed no
  value change.
- The first-of-month table can show a value where it showed a dash.
- `snow_history.json`, `snowpack.json` and `SNOW_METHOD_VERSION` do not
  change. The arithmetic is in `src/snow-history-model.ts`.
- The precipitation card has the same every-site rule (ADR-125) and is not
  changed here.
