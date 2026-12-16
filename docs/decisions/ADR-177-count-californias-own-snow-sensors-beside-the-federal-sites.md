# ADR-177: Count California's own snow sensors beside the federal sites

- Status: Accepted (Brian Busch, 2026-12-15)
- Date: 2026-12-15
- Extends: ADR-021 (snow sites), ADR-024 (full-resolution assignment), ADR-117
  (new scope needs a record)
- Relates to: ADR-081 (summed ratio), ADR-097 (upstream sets), ADR-116
  (exclude, never repair), ADR-121 (floors and the finished season), ADR-125
  (precipitation at the snow sites), ADR-165 (fixed history set), ADR-176
  (saved weeks)

## Context

The snow pages count 36 sites in California. 27 are on the Truckee, Carson and
Walker rivers, which drain east. The west slope of the Sierra Nevada, which
fills most of the state's large reservoirs, has 3: two in the Lower Sacramento
and one in the San Joaquin. The Tulare and Mono-Owens basins have none. The
San Joaquin cannot publish a percent, because two sites are the minimum.

The state's own snow sensors are in the data service the project already reads.
`build_snotel_inventory.py` asks for network `SNTL` only. California's are
under `MSNT`: 90 active stations with daily snow water (`WTEQ`) in inches.

### What the 90 are worth (read 2026-12-15)

- 66 had a reading on 13 or 14 December. 17 have sent nothing since 1 October
  2025.
- The service returns no quality flag for any of 29,045 readings.
- Some readings are wrong: Meadow Lake falls to −3.5 inches, Rattlesnake to
  −5.4, and Bishop Pass reads 7.1 inches in August or September.
- Readings agree with the state's revised daily sensor to 0.15 inches on 98.5%
  of 1,687 site-days since 20 November. The state dates the same reading one day
  later.
- The day labels match the federal sites'. Daily gains in the Lower Sacramento
  and the Truckee correlate at 0.92 on the same date, and at 0.62 and 0.54 one
  day either side.
- The full-resolution units put all 90 in the basin the provider names. No
  federal site is within 5 km of a sensor that passes the screen below.
- **None of the 60 that pass measures precipitation or soil moisture.**

### The screen

A sensor passes if all five hold: a reading in December 2026; a 1991-2020
median that reaches one inch; at least 300 days of readings in water year 2026;
no more than one inch in August or September 2026; no reading below −1 inch.
60 pass and 30 do not. The screen was written after looking at the same two
seasons it is measured on, so it supports a reviewed list, not an automatic
rule.

### How far the figures move

The site's own model code ran on `snowpack.json` and the water year 2026
archive at `21fbae4`, with and without the 60. Without them, the rebuild gives
the published basin series exactly. Newest headline, 14 December 2026:

| Place | Now | With the 60 | Sites, now and after |
|---|---|---|---|
| West | 79.0% | 82.0% | 637, 697 |
| California | 99.1% | 106.3% | 36, 96 |
| Klamath | 36.6% | 48.4% | 17, 24 |
| Upper Sacramento | 40.0% (10 Dec) | 96.1% | 2, 7 |
| Lower Sacramento | 128.0% | 114.3% | 2, 23 |
| San Joaquin | none | 119.8% | 1, 15 |
| Tulare-Buena Vista Lakes | none | 130.1% | 0, 8 |
| Mono-Owens Lakes | none | 116.0% | 0, 5 |

All days that clear the two-site and one-inch floors. "Moved" is by more than
0.1 point:

| Figures | Season so far: moved, median, largest | Water year 2026: moved, median, largest |
|---|---|---|
| West | 32 of 32 days, 9.2, 23.7 | 203 of 216, 1.7, 5.9 |
| States | 24 of 307, 9.3, 21.3 | 196 of 2,141, 5.6, 23.6 |
| Two-digit regions | 24 of 135, 93.5, 205 | 189 of 968, 12.9, 71.2 |
| Four-digit subregions | 47 of 887, 36.8, 136.7 | 338 of 6,217, 3.3, 19.1 |
| Six-digit basins | 66 of 1,337, 39.2, 228 | 514 of 9,280, 4.9, 57.2 |
| Eight-digit subbasins | 0 of 4,069 | 0 of 26,448 |

California is the only state that moves, and region 18 the only region. The
largest moves this season are in November, when normals are small. 15 subbasins
get a first figure. A few days lose a figure, because more sites bring the mean
normal under one inch: this season 1 day for the West and 4 basin-days; in water
year 2026, 2 days for the West, 11 state-days and 4 basin-days.

The choice of sensors matters too: all 90 would put Tulare at 138.1%, not
130.1%, and the West at 82.5%.

36 reservoirs gain upstream sites, 27 of them their first, including New
Melones, Trinity, Don Pedro, Millerton, Pine Flat and Isabella. Oroville, Folsom
and Almanor gain none because their traced basins are 1, 2 and 5 square miles,
which is an error in the trace and not a finding about snow.

## Decision

**1. Admit the 60 sensors named below, as a dated, reviewed list.** A sensor
joins or leaves by review, not by the screen running each day. The list is
reviewed each October. The 30 held sensors are recorded with the reason.

**2. One site list, and each site says what it measures.** `snow_sites.json`
gains the network and the elements of each site. Precipitation readings and
both history builders take their stations from that. Without it the
precipitation refresh stops: 60 of 699 stations would be missing, and it
refuses at more than 13. The precipitation page counts only the sites that have
a gauge.

**3. The estimator does not change, and `method.version` moves.** The percent is
still ADR-081's. The version moves because it marks files that are not one
series, and a file with 60 more sites is not one series with a file without.

**4. Finished files stay as published.** The water year 2026 archive and the
saved weeks are not rebuilt. Those figures were right for the sites they named,
so ADR-176's correction rule does not apply. This season's file carries every
day since 1 October for every site, so its own line has no step.

**5. The season comparison uses the sites in both files.** Both lines and both
columns of the month table are computed from the shared sites, and a note says how
many. They can differ from the headline, which uses every site. Where fewer than
half of a place's sites are shared, there is no comparison and the page says why:
the West (637 of 697) and Klamath (17 of 24) keep theirs, and California (36 of 96)
and the Sacramento basins lose theirs. It is whole again when water year 2027 is
the earlier season.

**6. The history card counts federal sites only, and says so.** None of the 60
has every water year since 1991 (58 of them fail in 1991). If they counted
toward the card's floor of half the sites, California and the Sacramento
subregion would lose their percents, and the West would keep its by two sites
(351 against a floor of 349).

**7. Credit the state.** The pages say the Natural Resources Conservation
Service measures the snow. For these sites it carries readings from the
California Department of Water Resources, and the text must say that.

**8. No rule for readings below zero.** Small ones (−0.1 to −0.2 inches) remain
at five of the 60. Leaving them out would move 11 of 9,890 basin-days in water
year 2026, all in Tulare and by at most 2.7 points, and none this season. But those
sites would show a depth below zero on their own curve and in the export, which no
federal site does in that file. The history builder already leaves them out.

### Admitted, 60

- **Klamath, 7:** Bonanza King (BNK), Middle Boulder 3 (MB3), Mumbo Basin (MUM), Peterson Flat (PET), Red Rock Mountain (RRM), Scott Mountain (SCT), Shimmy Lake (SHM).
- **Lower Sacramento, 21:** Alpha (ALP), Blue Canyon (BLC2), Bucks Lake (BKL), Forni Ridge (FRN), Four Trees (FOR), Gold Lake (GOL), Greek Store (GKS), Grizzly Ridge (GRZ), Harkness Flat (HRK), Humbug (HMB), Huysink (HYS), Kettle Rock (KTL), Lake Lois (LOS), Noel Spring (NLS), Pilot Peak (PLP), Robbs Powerhouse (BLC), Robbs Saddle (RBB), Robinson Cow Camp (RCC), Schneiders (SCN), Silver Lake (SIL), Van Vleck (VVL).
- **Mono-Owens Lakes, 5:** Cottonwood Lakes (CWD), Mammoth Pass (MHP), Rock Creek Lakes (RCK), Sawmill (SWM), South Lake (SLK).
- **San Joaquin, 14:** Black Springs (BLS), Bloods Creek (BLD), Deadman Creek (DDM), Gianelli Meadow (GNL), Green Mountain (GRM), Highland Meadow (HHM), Horse Meadow CDWR (HRS), Huntington Lake (HNT), Kaiser Point (KSP), Lower Kibbie Ridge (KIB), Lower Relief Valley (REL), Poison Ridge (PSR), Tamarack Summit (TMR), White Wolf (WHW).
- **Tulare-Buena Vista Lakes, 8:** Beach Meadows (BCH), Giant Forest (GNF), Mitchell Meadow (MTM), Pascoes (PSC), Quaking Aspen (QUA), State Lakes (STL), Upper Burnt Corral (UBC), Upper Tyndall Creek (UTY).
- **Upper Sacramento, 5:** Blacks Mountain (BLA), Medicine Lake (MED), Slate Creek (SLT), Snow Mountain (SNM), Stouts Meadow (STM).

Each identifier is followed by `:CA:MSNT`. Alpha and Forni Ridge are published
0.2 km apart but read 6.3 and 5.3 inches on 14 December. Both stay.

### Held, 30

- **Nothing since 1 October 2025, 17:** AGP, CAP, CHM, DAN, DPO, FRW, GEM, GIN,
  HIG, STR, PDS, SLI, SLM, TNY, TES, TUM, VLC.
- **No reading in December, 5:** BFL, BGP, CSV, CHP, TUN.
- **Under 300 days in water year 2026, 5:** BIM, BSH, RTL, WWC, WTM.
- **No usable median, 3:** LLP, MDW, SDF.

## Rejected

- **All 90.** 18 have no reading this season. The snow refresh tolerates 14 of
  729, so it would refuse every day.
- **A wider missing-site tolerance.** It guards every other state against a real
  outage.
- **Run the screen every day.** Sites would join and leave during a season, and
  a percent could move with no change in the snow.
- **Leave the season comparison as it is, with a note.** It would show a change in
  sites as a change in snow. On 1 January 2026 California reads 95.0% in the
  archive and 83.0% with the 60; region 18 reads 42.7% and 69.8%.
- **Read the state's own service.** A second provider to maintain for the same
  readings, without the 1991-2020 median in the same answer.
- **Wait for 1 October 2027.** Both seasons would then match, but the west slope
  would have no fair figure for this winter.
- **Rebuild the water year 2026 archive.** ADR-121 makes it write-once.

## Consequences

- The West's newest percent rises 3 points on the day this ships, with no new
  snow. The change needs a dated note on the page and in that week's figures.
- `upstream_index.json` is rebuilt. The Oroville, Folsom and Almanor traces are
  separate work.
- `snowpack.json` grows from 103 to 112 KB compressed.
- The drought map's snow-site layer gains 60 points.
- Not measured: how often the 60 go quiet in a wet winter. Water year 2026 was
  dry, and all 60 had readings by 1 October in both seasons.

## Order of work

1. Site list and readers (decision 2), with the failing precipitation test
   first and no change to a published figure.
2. The 60 sensors, the version, the upstream rebuild, the comparison and history
   card rules, the credit and the dated note, in one change.
3. `docs/architecture/hydrology-methods.md`, with step 2.
