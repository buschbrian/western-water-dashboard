# ADR-179: Put the figures and the map ahead of the controls

- Status: Accepted (Brian Busch, 2026-12-22)
- Date: 2026-12-21
- Extends: ADR-084, ADR-093 and ADR-094 (the place controls), ADR-153 and
  ADR-156 (the storage map's summary)
- Supersedes: ADR-094, only for where the Site options pane sits

## Context

On 2026-12-21, at 1440 by 900 pixels, the snowpack and drought pages gave most
of the first screen to filter cards, and their maps started below it. The
snowpack card held two sets of controls. The first changes every figure. The
second, Site options, narrows only the table of sites, which is two screens
further down. ADR-094 gave it a pane of its own and kept it in the same card.

The storage map's summary opened with a paragraph in bold about what its
figures cover, before any figure.

## Decision

**A page opens on its answer.** The place controls are one compact row. The
figures follow it, then the map. Every control keeps its name, order, meaning
and address parameter.

**Site options sits directly above the table it narrows.** It keeps its own
heading, its three controls and its own reset action.

**The block of figures to copy follows the map**, because it repeats figures
the reader has already seen.

**The storage summary gives its figures first** and what they cover under them.
It also gives the change over seven days. That line counts the same waters as
the figure above it: seasonal reservoirs only, where the place also holds
steady pools or flood-control basins. The weekly summary pages count every
reservoir that reports each day, and say so, so the two numbers can differ.
Late readings are left out of this line, because their seven days ended in an
earlier week. The scope sentence names Lake Powell and Lake Mead in the words
the Storage tile uses (ADR-153).

## Rejected alternatives

- **Hide the place controls behind a button on a wide screen.** The place is
  the first thing a reader changes, and one row costs little.
- **Give the seven-day change of every water, as the weekly pages do.** Under a
  figure named seasonal storage it would add the movement of river pools that
  the figure leaves out.

## Consequences

- No published number, colour, class or address changes.
- When this is accepted, ADR-094's status line names this record for the
  position of Site options.
