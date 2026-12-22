# Visitor-first review, December 2026

A review of the site on 2026-12-21: its pages in a browser, all 176 decision
records, the 17 open issues and the late feeds. It asked what a
visitor, a meteorologist, a geoscientist and a hydrologist each come to find
out, and how soon the page tells them. This file records what was found on that
date. It is not a specification.

## What a reader could not get quickly

| Reader's question | What stood in the way | Outcome |
|---|---|---|
| Which rivers are high or low, and where? | 141 cards in one column, about 95,000 pixels, no map; old readings under a newer date | `feat/river-flow-map`, ADR-178 (proposed) |
| How much snow, rain or drought is there now? | Filters filled the first screen; the figures and map came after | `feat/answer-first-pages`, ADR-179 (proposed) |
| Is this reservoir low for the date? | "(now at 47.6%)" and "+1.3%" did not say of what | `fix/reader-context` |
| What happened this week? | The weekly pages had no site header, face or dark theme | `feat/weekly-page-shell` |
| What does my state hold? | Topaz, Grant and Vail lakes were in no state | `fix/county-every-roster`. **It changes the California and Nevada totals.** |

## Open issues

Every reading was asked for again from its provider on 2026-12-21.

| Issue | Finding | Action |
|---|---|---|
| #135 Homestake | Unchanged; a zero between 22,928 and 16,511 | Close under ADR-152 |
| #134 California batch | 11 of 11 unchanged; seven zeros, three power-of-ten shifts, one digit dropped | Close under ADR-152 |
| #91 Rifle Gap | Reclamation corrected all five readings | Close; the condition it names is met |
| #124 Box Canyon | 60 unchanged; below the 1,000 the digit rule needs | Keep open |
| #123 Barrett | 1,607 unchanged; the neighbours differ by just over 10 percent | Keep open |
| #107 Cherry | One of three is mechanical | Keep open |
| #106 Cogswell | None of four is mechanical | Keep open |
| #104 Bucks | 28 of 34 are mechanical | Keep open |
| #103 Almanor | 19 of 21 are mechanical | Keep open |
| #100 Buchanan | Neighbours 9,068 and 103,674 do not agree | Keep open |
| #47 Grant, #46 Railroad Canyon, #45 O'Neill | Unchanged; no rule explains them | Keep open |
| #17 script policy, #16 accessibility exceptions | Both still needed on SDK 5.2.13. The slider half of #16 is resolved | Keep open for the next SDK upgrade |
| #67, #2 withdrawn and late feeds | The workflow writes and closes these | Leave alone |

## Late and withdrawn feeds

64 of 421 reservoirs were marked late.

- **Four would have left the site about 31 December.** The daily series for
  Ross, Lake Chelan, Upper Baker and Lake Shannon stopped on 1 November. The
  month-end series at the same stations is current and equals the daily one on
  all 136 shared month-ends. `data/puget-awdb-monthly` changes the four, as
  #76 did for Mayfield.
- **The next refresh should bring back six.** Dillon, Groundhog, Williams Fork
  and Stagecoach have new month-end readings; High Savery and Narraguinnep can
  return from withdrawal.
- **41 are on their normal rhythm.** The two-day limit is shorter than the
  delay their publishers always have. See decision 2.
- **Thirteen more are really late,** among them six Southern California Edison
  reservoirs that all stop on 30 November, and Millerton and Cachuma on 29
  November.
- **Ruth and Irvine** have no other source and will be withdrawn about 31
  December. **Hemet** has met the retirement test set in October.

## Decisions that need the owner

1. **Which states share a reservoir** (ADR-060). Four waters are listed in two
   states. The survey's own polygons put eleven more across a line by at least
   5 percent: Flaming Gorge (WY 66, UT 34), Tahoe (CA 70, NV 30), Mohave (NV 51,
   AZ 49), Navajo (NM 83, CO 17), Topaz (NV 57, CA 43), Brownlee (OR 58, ID 42),
   Hells Canyon (ID 52, OR 48), Palisades (ID 94, WY 6), Wallula (WA 81, OR 19),
   Umatilla (WA 56, OR 44) and Celilo (WA 55, OR 45). A reader who picks Wyoming
   does not see Flaming Gorge. Recommended: add the eleven. It changes state
   totals. Cabinet Gorge is 1 percent in Idaho and is the judgement call.
2. **A late limit for each publisher's rhythm.** Suggested limits: Pacific Gas
   and Electric 9 days, Metropolitan 15, Reclamation's intermittent sites 10 to
   14, short-lag sites 5. Recommended: one record, and the limit in the roster.
   "Late" would then mean late.
3. **Operating characters** (ADR-114, ADR-156). 412 of 421 have no ruling, so
   Morena, Martis Creek and Seven Oaks look almost empty with no reason given.
   Recommended: rule California next; the census already holds the proposals.
4. **A storage below zero.** Green Peter's source says −698 acre-feet, below its
   usable pool. ADR-116 forbids a repair. Recommended: keep the number and say
   in words what it means.
5. **Wynoochee's other source.** The Corps publishes it hourly; the median
   difference over 335 shared days is 10 acre-feet. It needs a record, and the
   new station id may change its share address (not tested).
6. **Three records behind the site.** ADR-173 is carried out but Proposed.
   ADR-045 names the site for Utah. ADR-010 is marked current and excludes the
   Columbia, where 110 published reservoirs are. Recommended: accept the first
   and write one record for the other two.
7. **Smaller page questions.** Every header says "ArcGIS Maps SDK for
   JavaScript" under the page name. The snow tile "Best against normal" gives a
   past day beside today's figure. ADR-105's lowest zoom hides some reservoirs
   on a phone.
8. **Late readings in the weekly net change** (ADR-176 governs a correction).
   The weekly summaries and the storage charts' weekly card add each
   reservoir's last seven-day change, even where that reading is late. On
   2026-12-21 the 58 late reservoirs carried −95,130 of the 224,279 acre-feet,
   and 34,000 of that was Ross for the week that ended on 1 November. The new
   line on the storage map leaves late readings out. Recommended: do the same
   in `weeklyStorage` for the weeks to come, and leave the saved weeks alone.

## Accepted and not yet carried out

- ADR-177, steps 2 and 3: 60 California snow sensors.
- ADR-175: the roster run that adds the planned 81 flow-only gauges.
- ADR-077: `upstream_index.json` lacks 20 published reservoirs.
- ADR-150: a record-figure warning opens no issue.
- ADR-094: no County control on Snowpack until its sites carry county codes.
- ADR-146: no page reads the saved river and soil histories yet.
- ADR-101, ADR-118, ADR-072 and ADR-126: a faster first map, normals for lakes,
  the station audit and a fallback that can go.

## Waiting for a source

Mono Lake's daily level (ADR-159), Mead's daily inflow (ADR-161), 53 datum rows
(ADR-139), the storage basis of several regulated lakes (ADR-157), and dated
limits for restricted reservoirs (ADR-111).
