/*
 * Every string in this file is inside a JavaScript template literal, so a
 * backtick anywhere -- including in an HTML comment -- ends it and turns the
 * rest of the markup into code. Write names in plain words here.
 */
import "@esri/calcite-components/components/calcite-action";
import "@esri/calcite-components/components/calcite-button";
import "@esri/calcite-components/components/calcite-label";
import "@esri/calcite-components/components/calcite-loader";
import "@esri/calcite-components/components/calcite-option";
import "@esri/calcite-components/components/calcite-select";
import "@esri/calcite-components/components/calcite-slider";
import "@esri/calcite-components/components/calcite-switch";
import "@esri/calcite-components/components/calcite-navigation";
import "@esri/calcite-components/components/calcite-panel";
import "@esri/calcite-components/components/calcite-sheet";
import "@esri/calcite-components/components/calcite-shell";
import "@esri/calcite-components/components/calcite-shell-panel";
import "@esri/calcite-components/components/calcite-tooltip";

import { brandMarkup, pageLinksMarkup } from "./page-header";

function panelContents(suffix: string): string {
  return `
    <div class="panel-copy">
      <!-- The data state is a place for a problem to appear, not a receipt
           for a successful load: it carries the loading message and any
           error, and takes itself out of the panel once the data is in.
           Empty here on purpose: setDataState fills it from
           describeDataState, so the words a reader sees have one source.
           They used to be written here as well, which left the state
           machine's own loading copy unreachable and free to drift. -->
      <div class="data-state" data-suffix="${suffix}" role="status" aria-live="polite"></div>
      <!-- Mountain snow, ahead of storage in winter (ADR-182). Hidden until
           the small file the build writes is in, on a past month, and from
           May through November. -->
      <section class="snow-now" aria-labelledby="snow-summary-${suffix}" hidden>
        <h3 id="snow-summary-${suffix}" data-snow="heading">Mountain snow</h3>
        <div class="summary">
          <div class="summary-stat">
            <span>Compared with normal</span><strong data-snow="percent">—</strong>
            <small data-snow="percentNote">—</small>
          </div>
          <div class="summary-stat">
            <span>Change in seven days</span><strong data-snow="week">—</strong>
            <small data-snow="weekNote">—</small>
          </div>
          <p class="summary-week" data-snow="rank" hidden></p>
        </div>
        <a data-page-link="snow" href="./snow.html">Open the snowpack page</a>
      </section>
      <section class="summary" aria-label="Current storage summary" hidden>
        <div class="summary-stat">
          <span data-value="storage-label">Storage</span><strong data-value="percent">—</strong>
          <small data-value="storage">—</small>
        </div>
        <div class="summary-stat">
          <span>Reservoirs</span><strong data-value="count">—</strong>
          <small data-value="updated">—</small>
        </div>
        <!-- Whether that is low for the date (ADR-153). The note names the
             years the figure was measured against, and the Compare against
             control below changes them. Its own row, so a long note cannot
             squeeze the two figures above. -->
        <div class="summary-stat summary-stat-wide">
          <span>Compared with normal</span><strong data-value="normal">—</strong>
          <small data-value="normal-note">—</small>
        </div>
        <p class="summary-week" data-value="week" hidden></p>
        <!-- Seasonal storage apart from steady pools and flood-control
             basins (ADR-156). Written only where the place holds them. -->
        <p class="summary-split" data-value="area-split" hidden></p>
        <!-- The rows the analysis controls leave, totalled on their own. The
             figures above stay the wider total (ADR-029, ADR-095); this
             says what the filtered rows add up to beside it. -->
        <div class="summary-subtotal" data-summary="subtotal" hidden>
          <span>Subtotal for the filtered reservoirs</span>
          <p data-value="subtotal"></p>
        </div>
      </section>
      <!-- What the figures cover, under them and closed: the answer comes
           first (ADR-179), and the detail is one press away. The label gives
           the on-time share, which stays in view (ADR-180). -->
      <details class="panel-note">
        <summary data-value="scope-label">What these figures cover</summary>
        <p class="scope-copy" data-value="scope"></p>
      </details>
      <!-- Before the list, not after it. The list scrolls inside its own
           box, so controls placed below it sat behind a nested scroller --
           238px below the fold on a desktop panel and 815px down a phone
           sheet. Controls come before the thing they control. -->
      <section class="filters" aria-labelledby="analysis-${suffix}">
        <h3 id="analysis-${suffix}">Filters</h3>
        <!-- Storage follows the shared place sequence (ADR-095): State,
             County after a state is chosen, Area size, then exactly the
             hydrologic tier Area size names. These slots arrive after first
             paint; fixed slots keep their order above the list in both panel
             copies. County and the final area are still analysis filters:
             they grey the rest and leave every total alone. -->
        <div class="control-slot" data-slot="state"></div>
        <div class="control-slot" data-slot="county"></div>
        <div class="control-slot" data-slot="level"></div>
        <div class="control-slot" data-slot="area"></div>
        <calcite-label>
          Storage level
          <calcite-select data-filter="storage"
            label="Filter reservoirs by storage level"></calcite-select>
        </calcite-label>
        <calcite-label>
          Reporting
          <calcite-select data-filter="reporting"
            label="Filter reservoirs by reporting status"></calcite-select>
        </calcite-label>
        <!-- Reader-chosen roster controls. The former Utah-waterbody scope
             was retired by ADR-087; only the two reservoirs large enough to
             change every regional total retain explicit choices. -->
        <fieldset class="large-reservoirs" data-large-reservoirs>
          <legend>Very large reservoirs</legend>
          <calcite-label data-large-reservoir="powell" layout="inline-space-between">
            Include Lake Powell
            <calcite-switch data-scope="powell" checked
              label="Include Lake Powell in every total"></calcite-switch>
          </calcite-label>
          <!-- Its own control, for the reason Powell has one: at 28 million
               acre-feet Mead is larger still, and a total with it and one
               without are both true and are not the same measurement
               (ADR-062). Both switches open on: the map's subject is western
               water, and the two largest reservoirs in the west belong in
               the view it opens on. The panel says which way each is set,
               and the summary sentence says it again. -->
          <calcite-label data-large-reservoir="mead" layout="inline-space-between">
            Include Lake Mead
            <calcite-switch data-scope="mead" checked
              label="Include Lake Mead in every total"></calcite-switch>
          </calcite-label>
        </fieldset>
        <!-- Which period "normal" means. Not a filter and not a scope: it
             changes nothing about which reservoirs are drawn, only what the
             details panel compares them against. It lives here because it is
             the reader's choice and this is where the reader's choices are,
             and it carries its own sentence because the two periods answer
             genuinely different questions. -->
        <calcite-label>
          Compare against
          <calcite-select data-baseline="period"
            label="Which years to compare each reservoir against"></calcite-select>
        </calcite-label>
        <details class="panel-note">
          <summary>About these years</summary>
          <p class="baseline-note" data-baseline="note"></p>
        </details>
        <p class="filter-summary" data-filter="summary" role="status" aria-live="polite"></p>
        <calcite-button data-filter="reset" appearance="outline" icon-start="erase"
          width="full" hidden>
          Show all reservoirs
        </calcite-button>
        <calcite-button data-share="copy" appearance="outline" width="full">
          Copy link to this view
        </calcite-button>
      </section>
      <!-- The twelve months already in the payload. A Calcite slider rather
           than the SDK's time slider: that component drives time-enabled
           layer features, and this layer is one feature per reservoir with
           the months in a side lookup, because neither engine will carry a
           nested array on a feature. -->
      <section class="months" aria-labelledby="months-${suffix}">
        <h3 id="months-${suffix}">Storage over the last year</h3>
        <p class="month-current" data-month="label" role="status" aria-live="polite"></p>
        <calcite-slider data-month="slider" min="0" max="12" step="1" value="12"
          label="Month to show on the map"></calcite-slider>
        <calcite-button data-month="now" appearance="outline" icon-start="rotate"
          width="full" scale="s" hidden>
          Back to the newest reading
        </calcite-button>
      </section>
      <section class="reservoir-list" aria-labelledby="list-${suffix}">
        <h3 id="list-${suffix}">Reservoirs</h3>
        <div class="list-host" data-list="reservoirs" role="group"
          aria-labelledby="list-${suffix}"></div>
      </section>
      <footer class="app-footer"><a href="./data.html">Use the public data API</a> ·
        <a href="./reporters.html">For reporters</a> ·
        <a href="./terms.html">Terms and license</a></footer>
    </div>`;
}

function detailContents(suffix: string): string {
  return `
    <div class="panel-copy detail-copy" data-detail="${suffix}" aria-live="polite">
      <div class="detail-placeholder">
        <p class="eyebrow">Reservoir details</p>
        <h2 id="detail-${suffix}">No reservoir selected</h2>
        <p>Choose a reservoir on the map, or in the list in the storage summary.</p>
        <a href="./overview.html">Browse every reservoir in the current overview</a>
      </div>
    </div>`;
}

export function renderShell(root: HTMLElement): void {
  root.innerHTML = `
    <a class="skip-link" href="#map-host">Skip to the reservoir map</a>
    <calcite-shell id="dashboard-shell" content-behind>
      <calcite-navigation slot="header" aria-label="Primary navigation">
        ${brandMarkup(1, "map")}
        ${pageLinksMarkup("map", window.location.search)}
        <!-- Icon only. With their text these were 152px and 145px in a bar
             whose contents have to fit inside the viewport, spent on two
             words each that the panel they open repeats as its own heading.
             The label attribute is what a screen reader announces either way. -->
        <calcite-action id="controls-toggle" slot="content-end" text="Storage summary"
          icon="sliders-horizontal" label="Show or hide the storage summary"></calcite-action>
        <calcite-action id="detail-toggle" slot="content-end" text="Reservoir details"
          icon="information" label="Show or hide the reservoir details"></calcite-action>
        <calcite-action id="table-toggle" slot="content-end" text="Table and chart"
          icon="table" label="Show or hide the reservoir table and chart"></calcite-action>
        <calcite-action id="theme-toggle" slot="content-end" text="Theme: system"
          icon="brightness" label="Change color theme"></calcite-action>
        <calcite-tooltip reference-element="controls-toggle" placement="bottom">Storage summary</calcite-tooltip>
        <calcite-tooltip reference-element="detail-toggle" placement="bottom">Reservoir details</calcite-tooltip>
        <calcite-tooltip reference-element="table-toggle" placement="bottom">Table and chart</calcite-tooltip>
        <calcite-tooltip reference-element="theme-toggle" placement="bottom">Change color theme</calcite-tooltip>
      </calcite-navigation>

      <calcite-shell-panel id="start-panel" slot="panel-start" width="m">
        <calcite-panel heading="Storage summary" heading-level="2">
          <calcite-action id="start-panel-close" slot="header-actions-end" icon="x"
            text="Close storage summary" label="Close storage summary"></calcite-action>
          ${panelContents("desktop")}
        </calcite-panel>
      </calcite-shell-panel>

      <section class="map-stage" aria-labelledby="map-heading">
        <h2 id="map-heading" class="visually-hidden">Reservoir map</h2>
        <div id="map-host" aria-busy="true">
          <div class="map-state" role="status" aria-live="polite">
            <calcite-loader label="Loading map"></calcite-loader>
            <p>Loading the map&hellip;</p>
          </div>
        </div>
        <!-- The key belongs to the map it explains. It used to take a full
             section from both copies of the storage summary, several inches
             from the circles on a wide screen. This one inset copy is filled
             from the class table by renderLegend (ADR-008). It opens on a
             wide map and starts compact on a phone, where the map is short. -->
        <details id="storage-map-legend" class="legend storage-map-legend" open>
          <summary>What the circles mean</summary>
          <div class="legend-host" data-legend="map"></div>
        </details>
        <div id="map-hover" class="map-hover" aria-hidden="true" hidden></div>
        <!-- On a phone the summary is a closed sheet, so the map showed no
             figure at all. This one control carries the place, the count and
             both percentages, and opens the sheet. Shown only below 48rem,
             and after the hover card so a card docked at the top can hide
             it rather than sit on it. -->
        <button id="map-summary" class="map-summary" type="button" hidden></button>
      </section>

      <!-- The numbers behind the circles, under the map rather than beside
           it: the columns need the width, and the map keeps its height
           whenever the row is closed. Closed is the default -- this is a map
           first, and a reader who wants the table asks for it from the
           header, or arrives on a link that already says table=open.

           A shell panel laid out horizontally, not the shell center row the
           Phase 2 sketch named: that component does not exist in Calcite 5.
           The panel-bottom slot is what the shell publishes for this, and it
           takes a shell panel like the two beside the map, which is why this
           one collapses the same way they do rather than needing a rule of
           its own. -->
      <!-- The "resizable" attribute is the component's own, not a handle
           written here. It renders a separator with an accessible name, an
           orientation, and value/min/max, and it answers the arrow keys with
           a larger step on shift -- all of which a hand-rolled divider would
           have had to reimplement and would have got wrong first. It needs
           the "dock" display mode, which is the default.

           No backticks in this file: the whole template is one template
           literal, and a backtick in a comment ends the string. -->
      <calcite-shell-panel id="table-row" slot="panel-bottom" layout="horizontal"
        height="m" position="end" resizable collapsed>
        <calcite-panel heading="Reservoir table and chart" heading-level="2">
          <calcite-action id="table-close" slot="header-actions-end" icon="x"
            text="Close the table and chart" label="Close the table and chart"></calcite-action>
          <div class="table-copy">
            <div class="bottom-row">
              <!-- Phase 4's layer-driven ranking chart. Built from the same
                   rows the table renders and the CSV export writes, so the
                   three surfaces in this row are one filter answered three
                   ways. The chart itself is loaded and drawn only once the
                   reader opens the row: the charts package is the heaviest
                   optional part of the application, and a closed row is not
                   a reason to pay for it. -->
              <section class="ranking-region" aria-labelledby="ranking-heading">
                <div class="ranking-head">
                  <h3 id="ranking-heading">How full each reservoir is</h3>
                  <p class="ranking-caption" data-ranking="caption"></p>
                </div>
                <div class="ranking-scroll" tabindex="0" role="region"
                  aria-label="Ranking chart, scrolls down">
                  <div class="ranking-host" data-ranking="host" aria-busy="false"></div>
                </div>
              </section>
              <section class="table-region" aria-labelledby="table-region-heading">
                <h3 id="table-region-heading" class="visually-hidden">Reservoir table</h3>
                <!-- Before the rows, not after them. The rows scroll inside
                     their own box, so a control placed below them sits behind a
                     nested scroller -- the same trap the analysis controls were
                     moved out of above the reservoir list. -->
                <div class="table-tools">
                  <p class="table-caption" data-table="caption" role="status" aria-live="polite"></p>
                  <div class="table-actions">
                    <calcite-button id="table-map-filter" appearance="outline" kind="neutral"
                      icon-start="extent-filter" scale="s" aria-pressed="false">
                      Only reservoirs on the map
                    </calcite-button>
                    <calcite-button id="table-selection-filter" appearance="outline" kind="brand"
                      icon-start="selection-filter" scale="s" aria-pressed="false" hidden>
                      Only selected on the map
                    </calcite-button>
                    <calcite-button data-table="export" appearance="outline" icon-start="export"
                      scale="s">
                      Download these rows (CSV file)
                    </calcite-button>
                    <calcite-button data-table="geojson" appearance="outline" icon-start="export"
                      scale="s">
                      Download these points (GeoJSON file)
                    </calcite-button>
                  </div>
                </div>
                <!-- Its own scroller. The page is tested at 360px and may not
                     scroll sideways at any width, and six columns of numbers
                     will not fit there however they are styled. -->
                <div class="table-scroll" data-table="rows" tabindex="0" role="region"
                  aria-label="Reservoir table, scrolls sideways"></div>
              </section>
            </div>
          </div>
        </calcite-panel>
      </calcite-shell-panel>

      <calcite-shell-panel id="detail-panel" slot="panel-end" width="m" collapsed>
        <calcite-panel heading="Reservoir details" heading-level="2">
          <calcite-action id="detail-panel-close" slot="header-actions-end" icon="x"
            text="Close reservoir details" label="Close reservoir details"></calcite-action>
          ${detailContents("desktop")}
        </calcite-panel>
      </calcite-shell-panel>

      <calcite-sheet id="start-sheet" slot="sheets" label="Storage summary"
        position="block-end" height="m">
        <calcite-panel heading="Storage summary" heading-level="2">
          <calcite-action id="start-sheet-close" slot="header-actions-end" icon="x"
            text="Close storage summary" label="Close storage summary"></calcite-action>
          ${panelContents("mobile")}
        </calcite-panel>
      </calcite-sheet>
      <calcite-sheet id="detail-sheet" slot="sheets" label="Reservoir details"
        position="block-end" height="m">
        <calcite-panel heading="Reservoir details" heading-level="2">
          <calcite-action id="detail-sheet-close" slot="header-actions-end" icon="x"
            text="Close reservoir details" label="Close reservoir details"></calcite-action>
          ${detailContents("mobile")}
        </calcite-panel>
      </calcite-sheet>
    </calcite-shell>`;
}
