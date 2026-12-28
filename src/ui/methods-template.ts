/*
 * Every word a reader sees on the methods page.
 *
 * It was 453 of the 647 lines of `methods.ts`, which made the page's one piece
 * of behaviour -- read the payload, fill in the live counts, clear aria-busy
 * -- something you found by scrolling past seven sections of prose. The
 * separation is the same one `ui/shell-template.ts` already makes for the
 * storage map: the copy is here, the page is there.
 *
 * ADR-006 applies to every word of it, and `content-language.test.ts` reads
 * this file like any other.
 *
 * Every string here is inside a JavaScript template literal, so a backtick
 * anywhere -- including in an HTML comment -- ends it and turns the rest of
 * the markup into code. Write names in plain words.
 *
 * The publication date and the provider counts are deliberately absent: they
 * are readings rather than rules, so the page fills them from the payload. A
 * page that states a number about the data is a page that can be wrong about
 * it.
 */
import "@esri/calcite-components/components/calcite-action";
import "@esri/calcite-components/components/calcite-navigation";

import { brandMarkup, pageLinksMarkup } from "./page-header";

/** The complete page, less the live figures the payload supplies. */
export function methodsMarkup(search: string): string {
  return `
  <calcite-navigation class="methods-nav" aria-label="Primary navigation">
    ${brandMarkup(2, "methods")}
    ${pageLinksMarkup("methods", search)}
    <calcite-action id="theme-toggle" slot="content-end" text="Theme: system"
      icon="brightness" label="Change color theme"></calcite-action>
  </calcite-navigation>
  <main class="methods-main">
    <header class="methods-intro">
      <p class="eyebrow">Methods and sources</p>
      <h1>How these numbers are made</h1>
      <aside class="methods-disclaimer" aria-labelledby="disclaimer-heading">
        <h2 id="disclaimer-heading">This is not an official product</h2>
        <p>This site is a personal open-source project. It is not made, endorsed, sponsored or checked by any government agency, any
        water district, or any other organization. It does not speak for any of
        them. Nothing on it is
          an official record.</p>
        <p>It reads public data services that anyone can use. It also names every source
        and identifier, so a reader can check any value here against the agency that
        published it. Where this site and an agency disagree, the agency is right.
          Do not use this site for an operating decision, a legal purpose, or anything
          where being wrong would matter — go to the publisher.</p>
        <p>It is also built in the open in another sense: much of the code is written
        by AI agents working from stated requirements. A person reviews every change,
        the change is tested, and the project's decision records keep it. The code, the daily pipeline and every decision behind them are public. A
        reader can follow how each number is made rather than take it on trust.</p>
      </aside>

      <p class="methods-lede">Every value on this site comes from a public agency. Most are
        instrument measurements: a reservoir's storage and a mountain site's snow are both
        read from a gauge. The drought map is different in kind. It is a weekly expert
        assessment, described <a href="#sources">below</a>, and it is labelled as one
        wherever it appears. The rest are figures worked out from those published values,
        by a rule written down below. Nothing here is predicted or smoothed.</p>
      <p class="methods-lede">Four things are worth reading before the numbers. These
        reservoirs are <a href="#limits">operated</a>, so storage reflects releases
        as well as weather. Snow and storage use
        <a href="#limits">different periods</a>. "Full" can mean
        <a href="#values">more than one kind of full level</a>. And a combined figure is
        <a href="#values">added up across readings taken on different days</a>.</p>
      <p class="methods-status" id="methods-status" role="status" aria-live="polite"
        aria-busy="true">Reading the published data&hellip;</p>
      <p><a href="./data.html">Use the public data API</a> to download the published
        reservoir, snow and reference files directly.</p>
      <p><a href="./reporters.html">For reporters</a>: help with quoting figures, sources and publishing charts.</p>
    </header>

    <nav class="methods-toc" aria-label="On this page">
      <ul>
        <li><a href="#disclaimer-heading">This is not an official product</a></li>
        <li><a href="#sources">Where the numbers come from</a></li>
        <li><a href="#collection">How the data is collected</a></li>
        <li><a href="#values">How each value is worked out</a></li>
        <li><a href="#scope">Which reservoirs are included</a></li>
        <li><a href="#coverage">How complete this is</a></li>
        <li><a href="#limits">What this data cannot tell you</a></li>
        <li><a href="#credit">Credit</a></li>
      </ul>
    </nav>

    <section class="methods-section" id="sources" aria-labelledby="sources-heading">
      <h2 id="sources-heading">Where the numbers come from</h2>
      <p>Storage readings come from the publishers below: federal agencies, state agencies
        and water operators. Each reservoir record names its publisher, with the identifier that
        requested it. Any value on this site therefore traces back to its publisher.</p>
      <dl class="methods-list">
        <dt>Bureau of Reclamation</dt>
        <dd>Daily storage for the larger reservoirs, through the agency's public data
          service. Read the source at
          <a href="https://data.usbr.gov/" target="_blank" rel="noreferrer">data.usbr.gov</a>.</dd>
        <dt>Natural Resources Conservation Service</dt>
        <dd>Daily and month-end storage for the rest of the statewide inventory, through
          the agency's public water and climate service. Read the source at
          <a href="https://wcc.sc.egov.usda.gov/awdbRestApi/swagger-ui.html"
            target="_blank" rel="noreferrer">the water and climate data service</a>.</dd>
        <dt>California Department of Water Resources</dt>
        <dd>Daily and month-end storage for the California reservoirs, through the
          state's Data Exchange Center. Read the source at
          <a href="https://cdec.water.ca.gov/" target="_blank"
            rel="noreferrer">cdec.water.ca.gov</a>.</dd>
        <dt>Colorado Division of Water Resources</dt>
        <dd>Daily storage for the western Colorado reservoirs, through the state's
          telemetry service. Read the source at
          <a href="https://dwr.state.co.us/Rest/GET/api/v2/" target="_blank"
            rel="noreferrer">dwr.state.co.us</a>.</dd>
        <dt>U.S. Geological Survey</dt>
        <dd>Daily reservoir storage for its published sites, through the agency's
          water data service. Read the source at
          <a href="https://api.waterdata.usgs.gov/" target="_blank"
            rel="noreferrer">api.waterdata.usgs.gov</a>.</dd>
        <dt>Salt River Project</dt>
        <dd>Storage every five minutes for the four Salt River reservoirs the
          operator runs, reduced to each day's last reading. Read the source at
          <a href="https://streamflow.watershedconnection.com/dwr" target="_blank"
            rel="noreferrer">the Salt River Project water report</a>.</dd>
        <dt>Montana Department of Natural Resources and Conservation</dt>
        <dd>Storage about every quarter hour for East Fork Rock Creek, a reservoir
          the department operates, reduced to each day's last reading. Read the source at
          <a href="https://gis.dnrc.mt.gov/apps/stage/" target="_blank"
            rel="noreferrer">the Stream and Gage Explorer</a>.</dd>
        <dt>U.S. Army Corps of Engineers</dt>
        <dd>Hourly and daily storage for the Columbia Basin reservoirs, through the
          Corps' water-management data service, reduced to each day's last reading.
          The service carries the Corps' own projects and the public-utility dams
          on the mainstem. Readings it republishes from the Bureau of Reclamation
          are read from the Bureau instead. Read the source at
          <a href="https://cwms-data.usace.army.mil/cwms-data/" target="_blank"
            rel="noreferrer">the water-management data service</a>.</dd>
        <dt>Central Arizona Project</dt>
        <dd>Today's storage for Lake Pleasant, the reservoir the project operates,
          from the service behind its public lake page. The service publishes one
          current reading and no history, so this site's record of it begins on the
          day it was added. Read the source at
          <a href="https://www.cap-az.com/cap-system/water-operations/lake-pleasant/"
            target="_blank" rel="noreferrer">cap-az.com</a>.</dd>
        <dt>Full level, for most reservoirs</dt>
        <dd>The U.S. Army Corps of Engineers National Inventory of Dams. The repository holds these figures rather than requesting them each morning. A
        full level is a property of the dam and does not change daily. Read the source at
          <a href="https://nid.sec.usace.army.mil/" target="_blank"
            rel="noreferrer">the National Inventory of Dams</a>.
          <br />This is the only full level the U.S. Geological Survey, the U.S.
          Army Corps of Engineers and the Central Arizona Project reservoirs have.
          Those services publish storage and no full level of their own in acre-feet.</dd>
        <dt>Full level, where the provider publishes one</dt>
        <dd>That figure is used in place of the inventory. The operator is the authority
          on what full means for its own reservoir. The California Data Exchange Center
          publishes one for many of its reservoirs. The water and climate service
          publishes one beside some of its readings. A few Bureau of Reclamation
          reservoirs use a project record, where the inventory disagrees with the
          readings. Each reservoir's details name the figure used for it.</dd>
        <dt>Snow measurements</dt>
        <dd>Daily snow water equivalent for the mountain sites on the snowpack page. It
        comes from the same Natural Resources Conservation Service water and climate
        service as the storage readings. Each reading is compared with the middle value for the
          same day in the years 1991 through 2020, the standard comparison period that
          service publishes.
          <br /><strong>A drainage area's snow figure is the snow water of the sites
          reporting in it, added up, divided by their normals added up.</strong> So a site
          with more normal snow counts for more than a site with very little. It is a figure
          about the measuring sites, not a measure of the snow lying across the whole area.
          The sites are placed where snow can be measured reliably. That is neither evenly
          across the land nor evenly up the mountainside. Every area's figure is published
          with the number of sites reporting that day. No area is given a figure until at
          least two sites report.
          <br /><strong>Early and late in the season, a percent of normal means very
          little.</strong> In October the usual amount of snow for the date is close to
          zero. A small amount of new snow divided by it gives a very large percentage. On
          27 October 2025, 147 sites reported and the figure was 266% of normal, against a
          usual amount of about a quarter of an inch. There was almost no snow and almost
          no usual snow. Where the usual amount for the date is below one inch, this site
          leads with the depth of water in the snow instead. The season curve still draws
          the percentage, because that is where the shape of a season is read.</dd>
        <dt>Precipitation</dt>
        <dd>Rain and snow caught by the gauge at the same mountain sites, added up from 1
          October. It comes from the same Natural Resources Conservation Service water and
          climate service. The precipitation page compares it with every water year from 1991 to
          the last one that ended.
          <br /><strong>Every year is measured at the same sites.</strong> Only sites with a
          full gauge record for every one of those years are used. So a wet or dry year in the
          history is a fact about the weather. It is not a fact about which sites were
          reporting. A site with a shorter or broken record, or with late data, is counted on
          the page and is not used.
          <br /><strong>The history is kept once a week.</strong> Each past year is kept on
          1 October and every seventh day after it. On the days between, each year is read
          on a straight line between its two weekly values. That changes a comparison by
          less than one week's precipitation.
          <br /><strong>Inches come first.</strong> The page gives the inches since 1 October
          and the middle value for the date. It gives a percent of that middle value only
          when the middle value is one inch or more. The reason is the same as for the snow
          figure.
          <br /><strong>Precipitation is not snow.</strong> Beside the figures, the page gives
          the snow water at the same sites. It also gives how much more the gauges caught than
          the snow holds. These two values do not show where the rest of the water went.</dd>
        <dt>Snow water against earlier seasons</dt>
        <dd>The snow page also compares this season's snow water equivalent with every
          season from 1990–91 to the last one that ended. It uses the precipitation history's
          rules. Only sites with a full snow water record for every one of those seasons are
          used, so every season is measured at the same sites. The history is kept once a
          week, and each season is read on a straight line between its weekly values.
          In this season, a site that sends no value on a day is read the same way, between
          its own values before and after. The page counts those days.
          <br /><strong>Snow water is not snowfall.</strong> It is the water in the snow on
          the ground on a date. Snow that melts or blows away between two dates is not in it.
          <br />Its percent of normal uses the same rules as the page's other snow figures:
          the sites' snow water added up, over their normal added up. It is given only when
          the normal is one inch or more and the set holds at least half the sites in the
          place.
          <br />From December through April, the storage map opens on these figures for the
          chosen place. Its change in seven days is the mean of each site's change. It uses
          only the sites with a value on both days. It is given only when at least half the
          sites in the place have both.</dd>
        <dt>Soil moisture change</dt>
        <dd>The change in soil moisture over 7 days, in percentage points, at the same
          mountain sites. The Natural Resources Conservation Service measures the water in
          the soil as a percent of its volume. A site's value is the mean of its readings at
          three depths: 2 inches (or 4 inches), 8 inches and 20 inches.
          <br /><strong>Frozen soil reads falsely dry.</strong> This site does not use a
          reading when the soil temperature is 32 degrees Fahrenheit or lower, or when the
          site sends no temperature.
          <br />A drainage area's figure is the mean change of its sites, and needs at least
          two sites. The precipitation map shows it with its "Soil moisture" switch. This site
          does not compare the amount of water between sites. The same percent means
          different wetness in sand and in clay.</dd>
        <dt>Drought conditions</dt>
        <dd>The U.S. Drought Monitor's weekly national map, produced by the National
          Drought Mitigation Center with the U.S. Department of Agriculture and the
          National Oceanic and Atmospheric Administration.
          <br /><strong>The map is a judgement, not a reading.</strong> Authors draw it
          each week by weighing many kinds of evidence together. Those include rain and
          snow records, soil moisture and streamflow. They also include reservoir and
          groundwater levels, satellite pictures of vegetation, and reports from people on
          the ground. The authors then agree on where each class belongs. It is the most careful summary of drought available,
          and it is not a single instrument reading like the other numbers here.
          <br /><strong>The first class is not drought.</strong> D0 means abnormally dry.
          D1 to D4 are the drought classes, from moderate to exceptional. Where this site
          counts areas in drought, it counts D1 and worse, and any figure that includes D0
          says so.
          <br />The drawn areas are downloaded each week. The share of each drainage area's
          land in each class is worked out by this project. It uses the monitor's full-detail
          archive copy of the same map. The shares are kept for every week of the last ten
          years. They are this site's own calculation, not figures the monitor publishes.
          Read the source at
          <a href="https://droughtmonitor.unl.edu/" target="_blank"
            rel="noreferrer">droughtmonitor.unl.edu</a>.</dd>
        <dt>Drainage areas</dt>
        <dd>The U.S. Geological Survey Watershed Boundary Dataset. Every map offers
          four area sizes: regions, subregions, basins and subbasins. Each figure is
          rebuilt from the records inside the areas of the size you choose. Smaller
          areas' percentages are never averaged together. Read the source at
          <a href="https://www.usgs.gov/national-hydrography/watershed-boundary-dataset"
            target="_blank" rel="noreferrer">the Watershed Boundary Dataset</a>.</dd>
        <dt>State outlines</dt>
        <dd>State boundaries drawn on the maps come from Esri's Living Atlas service,
          built from U.S. Census Bureau boundaries. Read the source at
          <a href="https://livingatlas.arcgis.com/" target="_blank"
            rel="noreferrer">livingatlas.arcgis.com</a>.</dd>
      </dl>
    </section>

    <section class="methods-section" id="collection" aria-labelledby="collection-heading">
      <h2 id="collection-heading">How the data is collected</h2>
      <ol class="methods-steps">
        <li><strong>Once every morning.</strong> A scheduled job starts at 12:00
        Coordinated Universal Time. That is 6 in the morning mountain daylight time, and 5
        in the morning mountain standard time. It asks each provider for the newest
        readings for every reservoir in the inventory.</li>
        <li><strong>Each reservoir is requested by a fixed identifier.</strong> The refresh script holds the identifiers and does not discover them at run
        time. It makes the same request every day, so a reservoir cannot quietly
        change meaning between one morning and the next.</li>
        <li><strong>A failed request is retried, then given up on.</strong> If a provider
          cannot be reached, the reservoir keeps its last known reading and is marked as
          having late data. It is never dropped from the map and its old value is never
          presented as today's.</li>
        <li><strong>Every value is checked before it is published.</strong> The complete
          payload is validated against the shape the pages expect. A payload that fails is
          not published, so the site keeps yesterday's numbers rather than showing
          something unchecked.</li>
        <li><strong>The published file is the release.</strong> The checked data is
          committed to the repository, and that commit is what publishes the site. There is
          no separate database, and no step between what was checked and what you are
          reading.</li>
        <li><strong>Reservoirs whose readings stop are reported in public.</strong> When a
          feed goes quiet the refresh opens an issue in the repository listing the affected
          reservoirs, and closes it again when they resume.</li>
      </ol>
      <p>The pages themselves fetch that file when they load. They never receive it as part
        of their own code, which is what lets the numbers change every morning without the
        site being rebuilt.</p>
    </section>

    <section class="methods-section" id="values" aria-labelledby="values-heading">
      <h2 id="values-heading">How each value is worked out</h2>
      <dl class="methods-list">
        <dt>Percent full</dt>
        <dd>Storage now, divided by the full level. The full level is the reservoir's
          capacity where a traceable capacity exists. Where it does not, the site uses the highest storage recorded since 2015
        instead. The reservoir details say which of the two the percentage measures
        against.</dd>
        <dt>Which full level</dt>
        <dd>Full levels reach this site in more than one form, and they do not mean the
          same thing. A <strong>normal full level</strong> is the amount a reservoir is operated
          to hold. A <strong>maximum level</strong> includes storage above that, which is
          kept empty to catch a flood and is not meant to be occupied. Others carry the
          full level the provider publishes beside its own readings. Each
          reservoir's details name the one used for it.
          <br />This matters most where it is least visible. A reservoir measured against
          a maximum level reads lower than the same reservoir measured against a normal
          one. So a combined percentage that adds the three kinds together is slightly
          lower than a single basis would give. Lake Powell is measured against a maximum
          level, which is why its share of any total it enters matters.
          <span data-live="basis-mix"></span>
          We publish the basis rather than silently converting between them, because
          converting would mean inventing numbers the dam owners have not published.</dd>
        <dt>Normal for this week</dt>
        <dd>The middle value of readings taken within seven days before or after the same
          date in earlier years. It answers "is this a normal amount of water for the time
          of year". Percent full on its own cannot: the same percentage means
          different things in April and in September.
          <br /><strong>You choose which years.</strong> The storage map has a "Compare against" control with two periods. Each
        reservoir says which one its number came from, and how many years stand behind
        it.
          <ul>
            <li><strong>1991 through 2020</strong> is the thirty-year period the World
              Meteorological Organization defines as standard, and the same period the
              mountain snow measurements use. The map opens on it. The site builds it once from the full provider records and keeps it in the
        repository. A middle value over a period that ended cannot change.</li>
            <li><strong>2015 through last year</strong> is every year this site collects.
              Those years were unusually dry here, so a reservoir can look ordinary against them and still be low.</li>
          </ul>
          <span data-live="climate-coverage"></span>
          The standard period is built from the full provider record, one reservoir at a
          time. The roster has grown faster than that record has been built. A reservoir
          without it says so in its details. It gives the other period's value instead of a
          middle value taken from three or four years. Some
          reservoirs are simply newer than the period: Jackson Flat's dam dates from
          2017.</dd>
        <dt>History rank</dt>
        <dd>How this reading compares with readings near the same date in earlier years.
          90% means it is higher than 90% of them. The current year is not counted against
          itself. At the lowest or highest position, the details give the position only.
          <br />The record starts in 2015, so every rank rests on eight to eleven earlier
          years. That is a small number to take a position in, and two ranks a few points
          apart are not meaningfully different. Each reservoir's details give the number of
          years its own rank was taken from. Treat a rank as an indication of where a
          reading sits, not as a measurement.</dd>
        <dt>Change</dt>
        <dd>The difference between the newest reading and the reading nearest 7, 30 or 365
        days before it. Shown where the provider publishes often enough to support
        it.</dd>
        <dt>Since the 4-month low</dt>
        <dd>The storage a reservoir gained since its lowest daily reading in the last 120
          days, with the date of that low. Where the newest reading is the low, the details
          say "At its lowest in 4 months".
          <br />This site gives the figure only for reservoirs that report every day. It
          gives no figure for late data, or for fewer than 100 daily readings in the 120
          days. A gap can hide the real low. A total says how many of the daily reservoirs
          give a figure.</dd>
        <dt>Surface level</dt>
        <dd>The height of the water surface, in feet above a named datum. A datum is the
          zero point that a level is measured from. Two national datums are in use, and in
          this region they differ by about 3 feet.
          <br />This site shows a level only where a person checked the datum against
          evidence. Each reservoir page names the datum of its level.</dd>
        <dt>The last 12 months</dt>
        <dd>For each month, the average, lowest, highest and closing storage, and the normal
          value for that month against whichever period is selected. The chart in the
          reservoir details shows the average, and the percentages under it use the same
          full level the map colours by. A monthly normal value is the middle of that calendar month's average storage
        across the years in the period. A reservoir read once a month and one read
        every day therefore carry the same weight.</dd>
        <dt>Combined percentages</dt>
        <dd>Storage added up across reservoirs, divided by their full levels added up. A large reservoir therefore counts for more than a small one. That is why Lake
        Powell has its own control: it is large enough to hide local conditions inside
        a single total. The same is true of Lake Mead, which has its own control for the
        same reason. Both start included, and every page states which of the two the
        figure beside it holds.
          <br /><strong>A combined figure is the newest reading from each reservoir, and
          those readings were not all taken on the same day.</strong> Some providers
          publish every day and some publish once a month. So a total can hold yesterday's
          reading beside a month-end reading several weeks old. It is the newest picture
          available rather than a picture of one moment. Every page that shows a combined
          figure says how many reservoirs are behind it. It also says how much of the
          combined full level was read on time. And it gives the range of dates the
          readings span.
          <br /><strong>The full levels added up do not all mean the same thing.</strong>
          They are the kinds described above, plus the figure a water service publishes
          beside its readings where it publishes one. Which kind stands behind each
          reservoir is recorded in the published data, in the field named
          &quot;capacity_basis&quot;. So the combined figure is storage against the full
          levels this site can trace. It is not storage against one single definition of
          full. Each page that shows one can say how that total divides between the
          kinds.</dd>
        <dt>Late data</dt>
        <dd>A reading is late when it is older than the schedule its provider publishes on.
        That is more than two days for daily readings, and more than 45 days for
        month-end readings.
          Late reservoirs stay on the map, marked, with the date of the reading they
          carry.</dd>
      </dl>
    </section>

    <section class="methods-section" id="terms" aria-labelledby="terms-heading">
      <h2 id="terms-heading">Meaning of terms</h2>
      <dl class="methods-list">
        <dt>Reservoir</dt>
        <dd>Every water on the storage map and in the storage charts is a reservoir.
          Each one holds its water behind a dam and has a known full level. The word
          follows the roster, not the name. Riffe Lake and Bear Lake are reservoirs
          here, and their names stay what they are called locally. Some were natural
          lakes before a dam raised them.</dd>
        <dt>Terminal lake</dt>
        <dd>A natural lake at the end of a closed basin, with no outlet and no dam.
          Water leaves it only by evaporation. This site publishes its surface level,
          and its volume where a published table turns the level into one, on the
          <a href="./lakes.html">terminal lakes page</a>. A lake whose parts are
          measured apart is shown part by part, with no level for the whole lake. It
          never publishes a percent full for a lake, because no full level is defined
          for one. A terminal lake is not counted in any reservoir total. A
          restoration or regulatory level is shown as a target, not as a full
          level.</dd>
        <dt>River flow</dt>
        <dd>The mean flow of a river for one day, in cubic feet per second, at a
          U.S. Geological Survey gauge. The <a href="./rivers.html">river flow page</a>
          shows the last 30 days at reviewed gauges. Each value has its
          review status. Where dams upstream store and release
          water, the flow is not compared with normal. Where little or no water is
          stored upstream, the newest flow is compared with the normal range for the
          same date. That range is the middle half of the daily values the U.S.
          Geological Survey approved, from more than 10 years. When a date has fewer than
          30 years, the page says so. This site never adds two gauges
          together, and never calls a gauge the flow into a reservoir.</dd>
        <dt>Capacity</dt>
        <dd>The amount of water that a reservoir is designed to hold.</dd>
        <dt>Acre-foot</dt>
        <dd>A unit of water volume. One acre-foot covers one acre with water that is one
          foot deep.</dd>
        <dt>Update schedule</dt>
        <dd>How often a source supplies new data.</dd>
        <dt>CSV file</dt>
        <dd>A plain-text file that stores table data.</dd>
      </dl>
    </section>

    <section class="methods-section" id="scope" aria-labelledby="scope-heading">
      <h2 id="scope-heading">Which reservoirs are included</h2>
      <p><strong>A reservoir is placed in a drainage area by its dam or outlet point,
        not by the middle of its water surface.</strong> A large reservoir can cross a
        boundary, and what matters is where the stored water leaves it. That area is
        called the reservoir's <strong>outlet drainage area</strong> on this site.</p>
      <p><strong>An outlet drainage area is not the land that fills the reservoir.</strong>
        It is the area holding the dam, and it is used to put each reservoir in exactly one
        group. Large western reservoirs collect water from many areas upstream, and some
        also receive water carried in from another river system altogether. So this site
        sometimes shows a reservoir beside the snow or drought conditions of its own area.
        Read those as conditions near the dam. They are not a measure of everything that
        fills the reservoir.</p>
      <p>The maps draw every drainage area of the west. That is all the land that drains
        to the Pacific Ocean, and the Great Basin, whose water reaches no ocean at
        all. That is
        75 areas. Drought is measured for all of them.</p>
      <p>Each map offers two area sizes, and the reader chooses. Basins are the smaller
        of the two, 75 of them, and are what a map opens with. Subregions are larger and
        there are 44; each one holds whole basins, so nothing is split by the choice.
        Every figure on the page is measured again at the size chosen. The drought shares cover the larger areas, and the reservoir totals add up
        over them. The snow figures are the mean over the same measurement sites in a
        different grouping. No figure is an average of the smaller areas' figures.</p>
      <p><strong>A reservoir is included when one of the publishers above
        publishes its storage, and this project can trace a full level for it.</strong>
        There is no separate geographic test beyond the west itself. The roster used to be
        narrower — a reservoir had to be connected to Utah by drainage — and it is not any
        more.</p>
      <p data-live="scope-counts" class="methods-live"></p>
      <p><strong>These are the reservoirs this site tracks. They are not all the stored
        water in the west.</strong> The federal agencies cover the large federal
        projects well and cover other reservoirs unevenly. California and Colorado publish
        their own reservoir records and this site reads both. Other states publish records
        this site does not yet read. A drainage area can therefore
        hold much more stored water than the total here shows. Read every combined figure on
        this site as a figure about the reservoirs it names.</p>
      <p>The maps and tables can narrow the list by state, and that filter follows the
        water. Where a reservoir's water reaches a state, it is counted in that state's
        list. That holds even when the provider's published point sits over the border.
        Utah is one of those choices, not the subject of the site.</p>
    </section>

    <section class="methods-section" id="coverage" aria-labelledby="coverage-heading">
      <h2 id="coverage-heading">How complete this is</h2>
      <p>The federal agencies cover the large federal projects well. They cover
        everything else unevenly, so the reservoirs this site tracks and the stored water
        in a state are different quantities. In some states they are very different.</p>
      <p>The table says what this site holds for each state, and what it is known to be
        missing. A state is counted here the way the state filter counts it: where a
        reservoir's water reaches a state, it is in that state's row. So a reservoir on a
        border appears in two rows, and the rows do not add up to the roster.</p>
      <p><strong>"None found" does not mean complete.</strong> It means this project looked
        for another public source of current storage and did not find one. Each source
        below was requested and checked rather than taken from a description of it.</p>
      <div class="table-scroll" tabindex="0" role="region"
        aria-label="Coverage by state, scrolls sideways">
        <table class="methods-table" id="coverage-table">
          <thead><tr>
            <th scope="col">State</th>
            <th scope="col">Tracked</th>
            <th scope="col">Full level</th>
            <th scope="col">Standard period</th>
            <th scope="col">Known to be missing</th>
          </tr></thead>
          <tbody></tbody>
        </table>
      </div>
      <p class="methods-live" data-live="coverage-note"></p>
    </section>

    <section class="methods-section" id="limits" aria-labelledby="limits-heading">
      <h2 id="limits-heading">What this data cannot tell you</h2>
      <ul class="methods-plain">
        <li>These are the reservoirs this dashboard tracks, not all the water in a drainage
          area. Rivers, snowpack, groundwater and untracked reservoirs are not counted.</li>
        <li>Published values are provisional. A provider can revise a reading after the
          fact, and the next morning's refresh will carry the revision.</li>
        <li>A full level taken from the highest storage since 2015 is a floor, not a
        capacity. A reservoir that never filled in that period reads higher than it
        would against its true capacity.</li>
        <li><strong>The years you compare against change the answer, and by a lot.</strong>
          Lake Powell in August 2026 is at 44.6% of normal measured against 2015 through
          2025, and at 35.0% measured against 1991 through 2020. Both are correct. The
          second is the standard period; the first is measured against a decade of drought,
          which is a lower bar. The map opens on the standard period for that reason, and
          every comparison on the site names the years it used.</li>
        <li>The history rank is a separate measure and always uses the years this site
          collects, which start in 2015. It is not affected by the "Compare against"
          control. A rank therefore rests on eight to eleven years however the normal value
          beside it is measured.</li>
        <li>A full level taken from the highest storage since 2015 is still a floor rather
          than a capacity, whichever period the normal value uses. The two are different
          denominators answering different questions.</li>
        <li><strong>These reservoirs are operated, and much of what the numbers show is
          operation rather than weather.</strong> Water is released to meet downstream
          deliveries, power generation, environmental flows and obligations between states.
          A reservoir can fall through a wet month because it is releasing water, and hold
          steady through a dry one because it is not. Storage is the result of what arrived
          and what was let out, and this site publishes only the result. Do not read a
          falling reservoir as a drying watershed without checking what was released.</li>
        <li><strong>Storage and drought are not independent of each other.</strong> The
          Drought Monitor's authors already weigh water-supply conditions, including
          reservoir and streamflow records, when they draw the map. So a chart putting
          storage beside drought class shows how two related pictures line up. It is not a
          test of one against the other.</li>
        <li><strong>Storage and drought can disagree for good reasons.</strong> A reservoir
          holds water that arrived in earlier years, and receives water from land far
          upstream. It is emptied and filled by decisions, not by weather alone. A full
          reservoir in a dry area, or an empty one in a wet area, is an ordinary result
          rather than a contradiction.</li>
        <li><strong>The colours are display bands, not thresholds.</strong> The storage map
          divides percent full into equal bands so the map can be read at a glance. They do
          not mark a drought declaration, a shortage trigger, an operating rule or a safety
          level. The snow map's bands follow the comparison ranges the snow service
          commonly uses. One extra division is added so the highest values can be told
          apart.</li>
        <li><strong>This site measures water supply, not the health of a river or a
          lake.</strong> It shows reservoir storage and surface level, mountain snow,
          precipitation and soil moisture. It also shows daily flow at reviewed river gauges,
          and the weekly drought map. A full reservoir is not a healthy river, and a dry
          drainage area is not a failing one. Water temperature, groundwater, water quality
          and the condition of habitat are not on this site. Do not use these numbers in
          place of them.</li>
        <li>Nothing here is a forecast. Every number is a measurement, a published
          assessment, or an arithmetic comparison of those.</li>
      </ul>
    </section>

    <section class="methods-section" id="credit" aria-labelledby="credit-heading">
      <h2 id="credit-heading">Credit</h2>
      <p><strong>Naming an organization below credits its work. It does not mean the
        organization is involved with this site, has checked it, or endorses it.</strong>
        None of them are, none of them have, and none of them do.</p>
      <p>This dashboard displays public data collected and published by others. The
        measurements are theirs; the presentation is this project's.</p>
      <ul class="methods-plain">
        <li><a href="https://data.usbr.gov/" target="_blank" rel="noreferrer">Bureau of
          Reclamation</a>, for the daily reservoir storage record.</li>
        <li><a href="https://wcc.sc.egov.usda.gov/" target="_blank"
          rel="noreferrer">Natural Resources Conservation Service</a>, for the statewide
          storage inventory and the snow measurements.</li>
        <li><a href="https://cdec.water.ca.gov/" target="_blank"
          rel="noreferrer">California Department of Water Resources</a> and
          <a href="https://dwr.state.co.us/" target="_blank"
          rel="noreferrer">Colorado Division of Water Resources</a>, for their
          states' reservoir storage records.</li>
        <li><a href="https://www.srpnet.com/" target="_blank" rel="noreferrer">Salt
          River Project</a>, the <a href="https://dnrc.mt.gov/" target="_blank"
          rel="noreferrer">Montana Department of Natural Resources and
          Conservation</a> and the <a href="https://www.cap-az.com/" target="_blank"
          rel="noreferrer">Central Arizona Project</a>, for the storage records of
          the reservoirs they operate.</li>
        <li><a href="https://nid.sec.usace.army.mil/" target="_blank"
          rel="noreferrer">U.S. Army Corps of Engineers</a>, for the National Inventory
          of Dams and for the Columbia Basin storage records of its water-management
          data service.</li>
        <li><a href="https://www.usgs.gov/national-hydrography/watershed-boundary-dataset"
          target="_blank" rel="noreferrer">U.S. Geological Survey</a>, for the Watershed
          Boundary Dataset and its reservoir storage records.</li>
        <li><a href="https://droughtmonitor.unl.edu/" target="_blank"
          rel="noreferrer">The National Drought Mitigation Center</a>, with the
          U.S. Department of Agriculture and the National Oceanic and Atmospheric
          Administration, for the U.S. Drought Monitor.</li>
        <li><a href="https://www.census.gov/" target="_blank" rel="noreferrer">U.S.
          Census Bureau</a>, for the state boundaries, published through Esri's Living
          Atlas.</li>
        <li><a href="https://developers.arcgis.com/javascript/" target="_blank"
          rel="noreferrer">Esri</a>, for the ArcGIS Maps SDK for JavaScript, the Calcite
          design system, the basemap services and the Living Atlas.</li>
        <li><a href="https://pandas.pydata.org/" target="_blank"
          rel="noreferrer">pandas</a> and <a href="https://numpy.org/" target="_blank"
          rel="noreferrer">NumPy</a>, for the work that turns the published
          measurements into the map data. Every daily storage record, every
          snow season and the share of each drainage area in each drought class
          are computed with them.</li>
        <li><a href="https://requests.readthedocs.io/" target="_blank"
          rel="noreferrer">Requests</a>, for every call to a data provider, and
          <a href="https://docs.pytest.org/" target="_blank" rel="noreferrer">pytest</a>,
          for the tests that hold the pipeline to its own arithmetic.</li>
        <li>The <a href="https://www.python.org/" target="_blank"
          rel="noreferrer">Python</a> community, whose freely given libraries do the
          part of this project that the maps only show.</li>
      </ul>
      <p>The complete source code, the daily refresh pipeline and every architecture
        decision record are public at
        <a href="https://github.com/buschbrian/western-water-dashboard" target="_blank"
          rel="noreferrer">github.com/buschbrian/western-water-dashboard</a>.
        The code is copyright &copy; 2026 Brian Busch, licensed for
        noncommercial use. The <a href="./terms.html">terms and license page</a>
        states what that means, and how to license the dashboard commercially.</p>
    </section>
  </main>`;
}
