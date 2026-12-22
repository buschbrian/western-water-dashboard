# ADR-178: Map the river gauges and open one card at a time

- Status: Accepted (Brian Busch, 2026-12-22)
- Date: 2026-12-21
- Extends: ADR-136 (the river page), ADR-144 and ADR-145 (the comparison and
  its rounding), ADR-168 (the place menus)
- Relates to: ADR-131 and ADR-132 (heavy maps load near the screen), ADR-169
  (the past-years colours), ADR-175 (flow-only gauges)

## Context

`rivers.html` was designed for four gauges: a summary table, then one card per
gauge. ADR-168 and ADR-175 took the roster past 140. On 2026-12-21 the page was
about 95,000 pixels tall at 1440 wide and 110,000 at 390, with no map, on a site
whose other subjects each open on one.

The summary table's flow column was headed with the newest reading's date,
"Flow on Dec 20". More than a third of the rows were older, some by more than six weeks.
Each carried its own date in small print after the number, but the class beside
it ("Much above normal") carried none. The class was right for the day it was
measured. The table did not say it was that day's.

## Decision

**One map, one card, and tables.** The page draws a map of the gauges in the
chosen place, a card for one gauge, and tables that list every gauge. A mark, a
row and a `#gauge-<station>` link all choose the gauge. Those links existed
before and still work. The page opens on the first gauge compared with normal
on a current reading, else the first current one. That is an opening choice,
not a rank, and it is not written to the address.

**Late readings are kept apart and dated.** Gauges compared with normal come
first, newest readings before late ones. Flow-only gauges follow in two tables:
current readings, and a closed one for late readings with its count. Every row
has its own day, and "late" is written after a late one. A late class names its
day: "Much above normal on Nov 4".

**The marks.** A diamond is a gauge compared with normal; a circle is flow
alone, which includes a natural gauge whose comparison is withheld. Only a current comparison has a class colour, from the soil map's
past-years table (ADR-169), drier brown to wetter blue. Flow alone is one slate.
A late reading is hollow in the storage map's late colour and never takes a
class colour. Three sizes show flow under 100, 100 to 1,000, and over 1,000
cubic feet per second.

**The flow-only tables give the 7-day change** at three significant figures, in
place of a column that said "Not compared: dams upstream" on every row. The
sentence is said once above the table.

**The map loads near the screen**, after the tables. If its code, its background
chain or its view does not finish in time, the page shows a note and the tables.

**A choice replaces the address, as the place menus do.** It does not add a
step to the browser's history, so Back leaves the page.

## Rejected alternatives

- **Keep every card and collapse them.** The page is still a list of 140 names
  with no geography, and find-in-page meets closed cards.
- **Colour late gauges by their class with a late ring.** A colour is read
  before a ring is. On 2026-12-21 ten of the eleven natural gauges were late, so
  the map would mostly show old conditions as if they were current.
- **Leave late gauges off the map.** Their places and their silence are facts.
- **Size marks in proportion to flow.** The Colorado and a creek differ by four
  orders of magnitude; a proportional mark hides one or drowns the other.
- **Draw the gauges on the storage map.** ADR-136 rejected it, and that holds.

## Consequences

- `window.__riversReady` gains `late`, `selected`, `map` and `mapped`. The
  earlier fields keep their meaning; `charts` is now 0 or 1.
- `rivers.json`, its CSV file, the share picture and every published number are
  unchanged.
- The page loads the map SDK, in its own chunk, when the map is near the screen.
- The three size breaks are a drawing choice. They are not published.
