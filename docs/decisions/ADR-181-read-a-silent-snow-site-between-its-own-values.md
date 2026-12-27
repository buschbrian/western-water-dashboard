# ADR-181: Read a silent snow site between its own values

- Status: Proposed
- Date: 2026-12-26
- Extends: ADR-165 (snow water against earlier seasons), only for a day on
  which some sites in the set sent no value
- Qualifies: ADR-116 (never repair a reading), for this one chart line

## Context

ADR-165 draws a day of this season only when every site in the set has a
value. On 2026-12-26 that left the season line broken for the whole West, in 4
of 11 states, in 5 of 49 HUC 6 areas and in 6 of 172 HUC 8 areas.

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
2. **At most one site in ten is filled on a day**, the share that already
   chooses the set day (`SET_SHARE`). A set of fewer than ten sites may fill
   one, and a set of one site is never filled. Past that the day is not drawn.
3. **A site is never read before its first value.** That day is not drawn.
4. **The card says so.** A sentence counts the days, and the chart's readout
   gives the number of sites with no value on the day.

After this, one place of the 233 still has a day not drawn: the Lower Green,
where 2 of 18 sites sent no value for 23 December.

Measured on the 2026-12-26 payload by hiding real values at the most sites the
rule allows, then filling them. The figure is the error in the place's mean, in
inches, at the 95th percentile, with the largest error after it:

| Place | Sites | 1 day | 3 days | 13 days |
|---|---|---|---|---|
| The West | 358 | 0.01, 0.02 | 0.02, 0.03 | 0.04, 0.09 |
| Utah | 74 | 0.02, 0.05 | 0.03, 0.09 | 0.07, 0.14 |
| Colorado | 46 | 0.02, 0.04 | 0.02, 0.07 | 0.04, 0.12 |
| Nevada | 24 | 0.02, 0.09 | 0.03, 0.17 | 0.09, 0.24 |
| Wyoming | 24 | 0.02, 0.04 | 0.02, 0.07 | 0.05, 0.12 |
| New Mexico | 4 | 0.03, 0.15 | 0.04, 0.22 | 0.08, 0.28 |
| HUC 8 areas | 4 to 9 | 0.06, 0.33 | 0.10, 0.65 | 0.19, 1.09 |
| HUC 8 areas | 2 or 3 | 0.13, 0.67 | 0.18, 1.04 | 0.38, 1.71 |

The card prints tenths of an inch. The fill is weakest in an area of two or
three sites. There is no limit on how long one site may be silent.

**This is an estimate, and ADR-116 refuses estimates.** That record covers a
published reading: a replaced value would divide, rank and sum as if a gauge
had measured it. Here nothing replaces a reading, no file holds the estimate,
and no rank, percent or headline uses it. It places a line between two
measured values, and the card says so. The rule stands everywhere else.

## Rejected alternatives

- **Join the drawn days with a dashed line.** It fills every site instead of
  the silent one, so it discards the values the other sites did send. For the
  West it would dash three weeks because of one site in 358.
- **Mean over the sites that reported.** The line would move when a high or a
  low site drops out. A fixed set exists to prevent that.
- **Leave the silent site out of the set.** One missing day would remove a
  site's whole season and change every figure on the card.
- **Fill up to half the set.** It would leave no gap on 2026-12-26. With half
  the sites hidden for 13 days, the error was 0.14 to 0.49 inches at the 95th
  percentile in the six places measured, which the card's tenths would show.

## Consequences

- Days that were already drawn keep their values. Only days that showed no
  value change.
- The first-of-month table can show a value where it showed a dash. The table
  does not mark it; the sentence on the card counts the days.
- `snow_history.json`, `snowpack.json` and `SNOW_METHOD_VERSION` do not
  change. The arithmetic is in `src/snow-history-model.ts`.
- The precipitation card has the same every-site rule (ADR-125) and is not
  changed here.
