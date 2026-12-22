# Documentation guide

Checked 2026-11-02 against the release at `0b55f91`
([PR #112](https://github.com/buschbrian/western-water-dashboard/pull/112)).
Entries for the streamflow, terminal-lake and census documents were corrected
on 2026-11-22.

## Which file is the current truth?

One authority per question. Nothing else needs to be consulted to answer it.

| Question | Authority |
|---|---|
| How does the system work today? | [`architecture/`](architecture/README.md) |
| Why is it that way, and what superseded it? | [`decisions/`](decisions/README.md) |
| How do I run a recurring procedure? | [`operations/`](operations/) |
| What was tried during the modernization? | [`history/`](history/README.md) |
| What must an agent obey on every task? | [`../AGENTS.md`](../AGENTS.md) |
| What must an agent obey in one subsystem? | the nearest `AGENTS.md`, plus [`../.claude/rules/`](../.claude/rules/) |
| What is the step-by-step for a recurring task? | [`../.claude/skills/`](../.claude/skills/) |
| What is actually enforced? | the tests, validators, types and scripts |
| What does the product do, and how do I run it? | [`../README.md`](../README.md) |
| What changed for readers? | [`../CHANGELOG.md`](../CHANGELOG.md) |

**Executable truth outranks prose.** Where prose and a passing test disagree,
the test is right and the prose is the bug.

## Current architecture

| Document | Owns |
|---|---|
| [Architecture index](architecture/README.md) | Product shape, generated-versus-source ownership, the authority map. |
| [Frontend](architecture/frontend.md) | SDK boundaries, layers, colour, readiness, accessibility, solved layout constraints. |
| [Pipeline](architecture/pipeline.md) | Pipeline modules, runtime-data contract, payload cost, freshness, drought coverage. |
| [Hydrology methods](architecture/hydrology-methods.md) | The seasonal estimator, method version, change intervals, area measurement. |
| [Scopes](architecture/scopes.md) | Drawn, roster, opening and selected scope; levels; URL state; dominant reservoirs. |

## Operations

| Document | Procedure |
|---|---|
| [Verification](operations/verification.md) | Which verify target to run, and what each suite can and cannot see. |
| [Data refresh](operations/data-refresh.md) | The daily job, its failure behaviour, and the long-lived rebuilds. |
| [Source admission](operations/source-admission.md) | Adding, replacing or reviewing a reservoir provider. |
| [Esri register](operations/esri-register.md) | Every Esri SDK or Calcite defect we pin or work around, its reproduction, and what to ask Esri. |
| [Landscape photographs](operations/landscape-photographs.md) | Adding a photograph to the drought-on-the-ground page, metadata first. |

## Maintained references

[Recent conditions pilot](RECENT-CONDITIONS-PILOT.md) records the authorized
Utah pilot, measured API sample, implementation sequence and environment setup.

[Product review plan, November 2026](PRODUCT-REVIEW-PLAN.md) tracks the
2026-11-09 review work: where each item was published, the remaining
follow-ups and what is not yet measured.

| Document | Role |
|---|---|
| [Source inventory](AUTHORITATIVE-SOURCE-INVENTORY.md) | Source ownership, endpoints, copy rules, failure behaviour. Read by `src/source-inventory.test.ts`. |
| [Data transfer](data-transfer.md) | Measured payload and hosted-layer costs. Re-measure after payload or layer changes. |
| [Western source candidates](WESTERN-SOURCE-CANDIDATES.md) | Survey of non-federal and additional federal services, fetched live. |
| [Colorado and California API review](CDSS-CDEC-API-REVIEW.md) | Measured source value, limits and integration cost. |
| [Operating-restriction review](OPERATING-RESTRICTION-REVIEW.md) | Published reservoirs affected by current dam-safety operating limits and the evidence still needed. |
| [Operating-character census](OPERATING-CHARACTER-CENSUS.md) | Proposed operating characters (ADR-114) for all 424 published reservoirs (rerun 2026-11-15), from dam-inventory and hydrography evidence. Candidates for review; ADR-171 applied the Columbia and Snake rulings and nothing else. Written by `tools/build_operating_character_census.py`. |
| [Upstream trace scoping](UPSTREAM-TRACE-SCOPING.md) | What it would take to say what drains to a reservoir. Measured against the U.S. Geological Survey network index. Built as ADR-077, except the ordering slice. |
| [Streamflow scoping](STREAMFLOW-SCOPING.md) | What a river-flow page would take, and what it would make this site. The data is the same service, key and collection the reservoir provider already reads; written before ADR-078 was superseded (ADR-112). The river flow page it scoped has shipped (ADR-136, ADR-148); read it as history. |
| [Water-body and navigation scoping](WATER-BODY-AND-NAVIGATION-SCOPING.md) | Name normalization, lake-versus-reservoir type, nested navigation, reopening the chooser, and the states still unsourced. Four of its five items are closed; the state survey is the one that is open. |

## Historical material

Every plan, phase and admission journal is listed in
[`history/README.md`](history/README.md), which also says which ones stayed in
this directory and why. Each carries a banner at the top of the file. They are
evidence about a date, never a description of the present.

## Current work

The typed ArcGIS application, western geography, the opening choice and its
reopen control, the nine reservoir providers, the mountain snow network, the
upstream sets, four area sizes on every map, accessibility gates and
compatibility redirects are in production. So are precipitation and soil
moisture, river flow, the terminal-lake page, reviewed Powell/Mead levels,
share pictures and the reporter guide. What remains, in the order it
should be worked:

1. **The human visual review** of every page and viewport. The ArcGIS canvas
   can be blank in headless Chromium. Browser suites check readiness, layer
   counts, accessibility, layout and console errors; they cannot establish
   map colour balance, terrain, density or visual hierarchy. The November 2
   release did not complete a manual walkthrough of every map, keyboard path
   and theme.
2. **Resolve the remaining full-level evidence.** ADR-110 permits government
   water reports and owner records where NID has no corresponding dam; ADR-111
   uses a dated operating restriction as full while retaining physical
   capacity. Topaz Lake and Vail Lake are implemented. Success Lake remains
   held for a full level that contains its 2019 water; Guadalupe still needs
   one restricted volume from the operator or state. The current
   restriction impact and remaining source work are measured in
   [`OPERATING-RESTRICTION-REVIEW.md`](OPERATING-RESTRICTION-REVIEW.md).
3. **Keep feed reports and provider discrepancies under review.** The late
   and withdrawn reports and the provider readings that no rule in ADR-152
   explains (#45–47, #100, #103, #104, #106, #107, #123, #124) remain open
   work. Read the refresh log's record-figure warnings as
   referrals, not exclusions; the full log can contain more than GitHub's
   warning annotations show.
4. **The vendor accessibility item and the content policy**, both due on the
   next SDK upgrade: the `aria-prohibited-attr` entry in `AXE_EXCEPTIONS` and
   the `script-src` measurement behind ADR-036. Both were still needed on
   5.2.13 (2026-12-15); the Calcite slider now names its own handle.
5. **The next terminal lakes.** Walker Lake is published end to end: the
   roster and payload (ADR-118) and its own page (ADR-119). ADR-159 made the volume optional and added arms, and
   Great Salt Lake is admitted by arm. Pyramid Lake is published from its monthly
   readings (ADR-172), and Terminal lakes is in the page menu and the bar
   (ADR-166). Mono Lake is held for a daily elevation series; the roster's
   withheld block says exactly what it needs. The current lake payload is
   included in [`data-transfer.md`](data-transfer.md).
6. **The remaining reservoir coverage gaps, now much narrower.** The Corps of
   Engineers' Columbia Basin service (ADR-102) covers Idaho, Oregon and
   Washington, and the Central Arizona Project (ADR-104) closed Arizona's
   largest hole. What is left is not a missing survey: Wyoming's other large
   reservoirs are on the Missouri side, outside the drawn areas by decision;
   Nevada's terminal lakes now have a separate accepted path; Washington keeps
   several utility-owned reservoirs whose
   operators publish nothing a program can read; and Alamo Lake sits under a
   Corps district office this site does not yet read. Item 5 of
   [`WATER-BODY-AND-NAVIGATION-SCOPING.md`](WATER-BODY-AND-NAVIGATION-SCOPING.md)
   carries the survey, and every location kept out names its finding in
   [`admitted_cwms_reservoirs.json`](../admitted_cwms_reservoirs.json).
7. **Two deferred decisions, neither blocking.** Whether to order the upstream
   sets — the flowline-navigation slice
   [`UPSTREAM-TRACE-SCOPING.md`](UPSTREAM-TRACE-SCOPING.md) deliberately left
   out — and whether to give the first-visit chooser its counts, which needs
   three payloads without making the chooser wait on them.

The repository wiki is a reader-oriented summary. The repository remains the
source of truth for implementation details, measurements and decisions.
