# ADR-180: Name every page in the header, and fold the panel's notes

- Status: Proposed
- Date: 2026-12-25
- Extends: ADR-179 (figures first), ADR-148 and ADR-166 (the page links)
- Replaces: the consequence of ADR-016 that puts the SDK's name in the
  navigation. ADR-019 superseded ADR-016 and kept that line in practice.

## Context

The header left out the page the reader was on. Each change of page moved the
other links. From 64rem to 72rem the links were icons alone, and from 72rem to
75rem one of them still was. Above 75rem a third line under the page name said
"ArcGIS Maps SDK for JavaScript" on every page. The visitor review of
December 2026 lists that line as an open question.

The storage summary gives its figures first (ADR-179). Four paragraphs then
stood between the figures and the reservoirs: what the figures cover, why the
largest reservoirs have switches, what the comparison years mean, and how to
choose a reservoir. The controls were headed "Analysis controls", and the map
and table used the same words.

## Decision

**The header lists every page in words, in one order, and marks the current
one.** The links have no icons. The mark is a line under the link and
`aria-current`. Below 72rem the page menu takes over, so no width shows a row
of icons without words. The storage map's bar, the fullest one, needs about
1,050 pixels.

**The header does not name the SDK.** The Methods page names it, and the map
keeps its own Esri attribution.

**What the figures cover, and what the comparison years mean, are closed
disclosures.** They use the `details` element, not a tooltip: a tooltip does
not open by touch, and the accessibility gate (ADR-036) covers a disclosure.
The text is unchanged and stays in the page. The first one's label gives the
share of the full level that has an on-time reading, so that share is always in
view. On 2026-12-25 it was 10.1% for Utah: a reader must not have to open a
note to learn that the headline rests on late readings.

**The controls are headed "Filters"**, and every message that named the
analysis controls now says filters. The sentence about regional totals and the
sentence about how to choose a reservoir are removed.

## Rejected alternatives

- **Keep the icons beside the words.** Eight icons add about 190 pixels to the
  bar and send more readers to the menu. The words are enough.
- **Keep the icon-only row from 64rem to 72rem.** A reader has to hover each
  icon to learn what it is. The menu names every page.
- **Remove the coverage sentence.** It says which readings a public figure
  uses. Its most important part stays in the label.

## Consequences

- No published number, colour, class or address changes.
- Between 1,024 and 1,151 pixels the page links move into the menu.
- The first-visit question (ADR-086, ADR-120) does not change.
