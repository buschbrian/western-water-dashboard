/* The readiness signal both production map pages already publish, extended
 * to the modern shell. The browser smoke test reads it: a page that loads,
 * paints a basemap and draws no reservoirs at all looks fine in a
 * screenshot, and only a counted field catches it.
 *
 * Every field reports one fact, and fields are added, never removed. */
interface DashboardReady {
  engine: string;
  /** How finely the ground is divided, as the reader chose it (ADR-064).
   * `drainageLevel` is the same number by a different route -- what the map
   * drew -- and stays its own field. */
  level?: number;
  /** How many levels the reference export offers. One means the control is
   * absent because there is nothing to choose. */
  levelsOffered?: number;
  /** Reservoirs in the connected scope, as the data provided them. */
  reservoirs: number;
  /** Reservoirs the map actually drew. */
  drawn: number;
  /** Symbols the reservoir renderer holds. One per feature by construction:
   * a smaller number means the renderer dropped some and drew an
   * approximation of the class table rather than the table. */
  symbols: number;
  /** True while the reservoir layer is carrying its names. Not `drawn`: a
   * layer draws its points whether or not it labels them. */
  reservoirLabels: boolean;
  late: number;
  basemap: boolean;
  basemapDegraded: boolean;
  /** Basemap reference layers moved below this project's own layers. A
   * basemap's reference stack draws above every operational layer, so this
   * is what keeps a borrowed boundary off the reservoirs. */
  basemapReferenceSunk: number;
  /** The translucent Utah mask this field used to report on. Retired by
   * ADR-067 -- a dashboard drawing 75 basins across 11 states has no single
   * state left to grey the rest of the map around -- so this is now always
   * `false`. Kept rather than deleted: this field's own header comment says
   * fields are added, never removed, and a permanently-false fact is still
   * a fact a page or a test can read. */
  masked: boolean;
  /** Vertices in the drawn mask boundary. Retired alongside `masked`, for
   * the same reason, and now always `0`. */
  boundaryPoints: number;
  drainageAreas: number;
  /** Drainage-area names configured, one per area. */
  drainageLabels: number;
  /** True while drainage-area text this map placed itself is below the
   * reservoir symbols. False once the label engine places the names, which
   * draws them in its own pass above every layer -- see ADR-047. */
  drainageLabelsUnderReservoirs: boolean;
  /** True while the drainage names are placed by the label engine, which
   * drops a name it cannot fit rather than stacking it on its neighbour.
   * The guarantee that replaced fixed placement at western scale. */
  drainageLabelsDeconflicted: boolean;
  /** How big the drawn drainage areas are, as the length of their code.
   * Read from the published scope rather than assumed, so a scope change
   * that quietly drew the wrong size has somewhere to show up. One surface
   * reports it because all three read the same payload; a second field would
   * be a second assertion about one fact. */
  drainageLevel: number;
  /** The level the map's per-area storage rollup is keyed at -- what the
   * hover card looks a hovered polygon's code up in. Its own field because
   * it came apart from `drainageLevel`: the areas drew at four while the
   * rollup stayed at six, so every lookup missed and each subregion reported
   * no reservoirs while holding nineteen. Equal to `drainageLevel` once both
   * the reservoirs and the areas have drawn. */
  drainageStorageLevel: number;
  /** The drainage area the filter is narrowed to, or null for every area.
   * Not `drainageAreas`, which counts the boundaries the map drew. */
  areaFilter: string | null;
  /** Five-digit waterbody county FIPS selected on Storage, or null. */
  countyFilter: string | null;
  /** The period the details panel is currently measuring against. One fact:
   * what the reader would see, not what the payload prefers. */
  baseline: string;
  /** Periods the baseline control offers. Fewer than two hides it. */
  baselineChoices: number;
  listItems: number;
  /** True when the reader has narrowed the map with the analysis controls. */
  filtered: boolean;
  /** Reservoirs the current filter includes. The rest stay on the map, greyed. */
  shown: number;
  /** True while the selection ring is drawn over the reservoirs, on the
   * first draw and on every redraw the scope control causes. */
  selectionOnTop: boolean;
  /** Rows the table under the map is holding. Not `shown`: that counts what
   * the map effect includes, and the two surfaces answer separately. */
  tableRows: number;
  /** The table's order, as the column and the direction it is sorted by. */
  tableSort: string;
  /** True while the reader has the table open under the map. */
  tableOpen: boolean;
  /** Bars the ranking chart in the bottom row is holding. Not `tableRows`:
   * the chart leaves out a reservoir with no readable percentage, and it is
   * 0 until the reader first opens the row, which is what builds it. */
  rankingBars: number;
  /** True when the map refuses to navigate outside the region. */
  navigationBounds: boolean;
  /** The closest the reader is allowed to zoom out. */
  minZoom: number;
  /** The reservoir a shared link asked for, once resolved against the scope. */
  deepLink: string | null;
  /** Whether Lake Powell is in scope: a comparison control, not a filter. */
  lakePowell: "include" | "exclude";
  /** Lake Mead's own answer to the same question (ADR-062). Its own field,
   * never folded into Powell's: one fact per field. */
  lakeMead?: "include" | "exclude";
  /** How many months the slider offers besides the newest reading. */
  months: number;
  /** The month on screen, or null while the map shows the newest reading. */
  month: string | null;
  selected: string | null;
  /** `?state=`, exactly as requested (S3a,
   * docs/OPENING-SCOPE-AND-THE-WESTERN-ROSTER.md) -- "all", or a USPS code,
   * whether or not it could be honoured. A linked reservoir outside the
   * requested state widens the map's own narrowing back to "all" (see
   * `openingScopeResolved`'s comment for why this field does not follow
   * that widening), so this is the one place a test can tell "asked for
   * Idaho and got it" apart from "asked for Idaho, widened for a link". Not
   * `areaFilter` above: that is this page's own pre-existing drainage-area
   * filter, a different mechanism reading the same `?area=` parameter, and
   * this page's opening scope does not narrow by area a second time. */
  stateFilter?: string;
  /** Whether the opening-scope roster actually loaded roster data, as
   * opposed to the empty fallback a failed fetch leaves `stateFilter`
   * narrowing to run against with no boxes or place names behind it. */
  openingScopeResolved?: boolean;
  /** The build's snow summary (ADR-182): whether its file is in. */
  snowSummaryState?: "loading" | "ready" | "failed";
  /** The percent of normal on screen, or null while the snow summary is
   * hidden: out of winter, on a past month, or with no figure here. */
  snowSummaryPercent?: number | null;
  /** The headline's percent full: the wider total, of today or of the
   * month on the slider. Unmoved by the analysis controls (ADR-095). */
  summaryPercent?: number | null;
  /** The headline's percent of the usual storage for this date, or null on
   * a past month and when no reservoir has the chosen period (ADR-153). */
  summaryNormal?: number | null;
  /** The period `summaryNormal` was measured against, or null when there is
   * no comparison. Not `baseline`: that is what the reader chose. */
  summaryNormalBaseline?: string | null;
  /** True while the filtered rows' subtotal is on screen beside the
   * headline: only when the analysis controls leave fewer rows than the
   * scope holds. */
  subtotalShown?: boolean;
  /** Reservoirs the subtotal was made from, 0 when none is shown. */
  subtotalReservoirs?: number;
  /** The subtotal's percent full, or null when none is shown. */
  subtotalPercent?: number | null;
  /** The subtotal's percent of normal: null with no subtotal, on a past
   * month, and when none of its reservoirs has the chosen period. */
  subtotalNormal?: number | null;
  /** True when the 5.2 keyboard map Focus Region shortcut (`Shift+Alt+O`) is enabled. */
  focusRegionShortcut?: boolean;
  /** Count of reservoirs currently held in the map view's `selectionManager`. */
  mapSelected?: number;
  /** True while the bottom table and ranking chart are limited to the visible map area. */
  tableExtentFilter?: boolean;
}

interface Window {
  __dashboardReady?: DashboardReady;
  __overviewReady?: {
    reservoirs: number;
    visible: number;
    charts: number;
    /** Chart hosts holding a chart that drew. For an SDK chart that means its
     * drawing surface was found (`mountChart`); `charts` counts hosts, drawn
     * or not, and is what the page has always reported. */
    chartsDrawn: number;
    /** Chart hosts showing "This chart could not be drawn" in place of a
     * chart. */
    chartsFailed: number;
    /** Hosts showing their empty message, such as a search with no match. */
    chartsEmpty?: number;
    /** Hosts not yet drawn because they are off screen: each chart draws
     * when it comes within a screen of view. */
    chartsDeferred?: number;
    /** Hosts with a draw in progress. drawn + empty + failed + deferred +
     * pending is always `charts`. */
    chartsPending?: number;
    lakePowellExcluded: boolean;
    /** Lake Mead's own control, reported beside Powell's (ADR-062). */
    lakeMeadExcluded: boolean;
    /* The weekly digest, added once its two extra fetches have settled one
     * way or the other. Optional because the charts publish this signal
     * before the digest has run, and a reader gets the charts either way.
     * `lines` as well as `sections`: a section that renders its heading and
     * no sentences is the failure a section count cannot see. */
    weeklySections?: number;
    weeklyLines?: number;
    /** The scope picture "Download picture" offers for the weekly card
     * (`west`, `state-ut`, `region-14`), or null when the view is not one the
     * deploy draws. Absent until the card first renders. */
    sharePicture?: string | null;
  };
  /** The snowpack view finished drawing. `sites` and `basins` are what the
   * payload provided; `tableRows` and `curvePoints` are what the page
   * actually rendered, which is what catches a page that loads its data and
   * draws none of it. `area` is the drainage-area narrowing, or null for the
   * whole region. */
  __snowReady?: {
    /** How finely the ground is divided on this page (ADR-064). */
    level?: number;
    /** How many levels the reference export offers. */
    levelsOffered?: number;
    /** The water year on screen, and how many seasons the control offers
     * (ADR-121). */
    season?: number;
    seasonsOffered?: number;
    /** The season drawn behind the shown one on the season chart, or null
     * when none is published; whether it has loaded; and the days its line
     * drew. It is fetched only once the chart is near the screen. */
    comparisonSeason?: number | null;
    comparisonStatus?: "none" | "waiting" | "loaded" | "failed";
    comparisonPoints?: number;
    /** The finished season the early-season map links to, or null while the
     * shown season has a peak of its own. */
    seasonRoute?: number | null;
    /** Snow water against earlier seasons (ADR-165): the card's load and
     * what it drew. */
    snowHistory?: import("./ui/snow-history-card").SnowHistoryStatus;
    sites: number;
    late: number;
    basins: number;
    curvePoints: number;
    tableRows: number;
    area: string | null;
    /** Reservoir source identifier whose upstream station set was requested. */
    upstream?: string | null;
    /** Current snow sites left after the upstream set and place intersect. */
    upstreamSites?: number | null;
    upstreamStatus?: "applied" | "linked-site-wins" | "unavailable" | null;
    /* The map half, present once the map module has resolved. Added fields,
     * never replacements: the page's figures are complete without a map. */
    mapBasins?: number;
    mapSites?: number;
    /** Basins and sites holding a class colour on the shown day. */
    mapBasinsWithValues?: number;
    mapSitesWithValues?: number;
    /** Basins and sites that reported on the shown day against a normal too
     * small to compare with, drawn apart from any class (ADR-121). */
    mapBasinsBelowFloor?: number;
    mapSitesBelowFloor?: number;
    /** The season's peak by ADR-121's rule, or null while it has none. */
    mapPeak?: string | null;
    mapDay?: string | null;
    /** The station the map is centred on and marks, or null: the site the
     * site card shows. */
    mapSite?: string | null;
    mapBasemap?: boolean;
    mapViewReady?: boolean;
    /** Classes in the snow colour table. The legend draws one chip for each,
     * plus one each for the two ways of having no fair value. */
    mapClasses?: number;
    /** The measurement site whose season is open, or null for none. */
    site?: string | null;
    /** Days the open site's curve drew. 0 while no site is chosen. */
    siteCurvePoints?: number;
    /** The drainage area whose season card is open, or null for none.
     * Separate from `area`, which is the page-wide filter. */
    basin?: string | null;
    /** Days the open area's curve drew. 0 while no area is chosen. */
    basinCurvePoints?: number;
    /** Drainage areas carrying their name on the map, placed by the label
     * engine (ADR-047). */
    mapBasinLabels?: number;
    mapBasinLabelsDeconflicted?: boolean;
  };
  /** The precipitation view (ADR-130). `sites` is how many measurement sites
   * the place holds; the card reports what it drew from them, and is null
   * only when the page itself could not load. */
  __precipReady?: {
    upstream?: string;
    upstreamApplied?: boolean;
    level: number;
    area: string | null;
    sites: number;
    /** The precipitation card (ADR-125): its own load, so its own state. */
    precipitation: {
      state: "loading" | "ready" | "failed";
      /** The recent totals, drawn from the daily file before the history. */
      recent?: "loading" | "ready" | "failed";
      stations: number;
      curveDays: number;
      bandDays: number;
      range: "season" | "year";
      date?: string | null;
      stripYears?: number;
    } | null;
    /** The map of recent totals (ADR-131): waiting until there are totals
     * and the map is near the screen, then loading, ready or failed. */
    map?: {
      state: "waiting" | "loading" | "ready" | "failed";
      stations: number;
      withValue: number;
      notUsed: number;
      /** Drainage areas drawn, and those with a mean for the window. */
      basins: number;
      basinsWithValue: number;
      window: 1 | 3 | 7 | null;
      basemap: boolean;
      basemapDegraded: boolean;
      viewReady: boolean;
      /** The "Rain | Soil moisture" switch (ADR-142), and the soil file it
       * loads on first use: idle until then. */
      mode?: "rain" | "soil" | "years";
      soil?: {
        state: "idle" | "loading" | "ready" | "failed";
        endDate: string | null;
        stations: number;
        withChange: number;
        rows: number;
      };
      /** This water year against past years (ADR-170): waiting until both
       * precipitation files are in. */
      years?: {
        state: "waiting" | "ready" | "failed";
        date: string | null;
        stations: number;
        partialRecord: number;
        areasWithValue: number;
        rows: number;
      };
    };
  };
  /** The drought view finished drawing. `units` is what the coverage file
   * provided; `rows` is what the page rendered; `storageJoined` counts the
   * areas whose reservoir context arrived, 0 when that payload failed. */
  __droughtReady?: {
    units: number;
    rows: number;
    /** How finely the ground is divided on this page: the digit count of the
     * codes every figure here is keyed at (ADR-064). */
    level?: number;
    /** How many levels the reference export offers. One means the control is
     * absent because there is nothing to choose. */
    levelsOffered?: number;
    worstClass: string | null;
    mapDate: string;
    daysOld: number;
    lateData: boolean;
    storageJoined: number;
    /** `?state=`, exactly as requested, whether or not it could be resolved
     * (docs/OPENING-SCOPE-AND-THE-WESTERN-ROSTER.md). "all", or a USPS
     * code -- distinct from `openingScopeResolved` below, which is "could
     * this be acted on at all" rather than "what was asked for". */
    stateFilter?: string;
    /** `?area=`, the same way: a region, subregion, basin or subbasin code, or null,
     * exactly as requested. Not `severityFilter` below, which is a
     * different axis entirely (drought class, not place). */
    areaFilter?: string | null;
    /** Five-digit county FIPS requested on drought, or null. The county
     * narrows whole drainage areas by intersection; it is not a county
     * drought total. */
    countyFilter?: string | null;
    /** Whether a requested county resolved to its intersecting drainage
     * rows. True with no county choice. */
    countyScopeResolved?: boolean;
    /** Whether the opening-scope roster and reference export actually
     * resolved, as opposed to the degraded state a failed fetch leaves
     * `stateFilter`/`areaFilter` narrowing to run against with no boxes or
     * place names behind them. */
    openingScopeResolved?: boolean;
    /** The drought class the reader narrowed to, or null for every area.
     * Not `units`, which counts what the file carried. */
    severityFilter?: string | null;
    /** The order the areas are listed in. */
    sort?: string;
    /** Areas plotted on the storage-against-drought chart. Fewer than `rows`
     * when an area in view has no reservoir reading to compare against. */
    scatterPoints?: number;
    /** The ten-year cards (ADR-123): "waiting" until the archive is asked
     * for, then "loaded", "failed", or "not-kept" at a level with no archive. */
    decadeState?: "waiting" | "loaded" | "failed" | "not-kept";
    /** Weekly slots in the archive's calendar, held or not. */
    decadeWeeks?: number;
    /** The area the ten-year chart is drawing. */
    decadeArea?: string;
    /** Rows in the calendar: every area in view. */
    calendarRows?: number;
    /** Drainage areas carrying their name on the map. Every area in scope
     * since ADR-047 -- which of them fit is the label engine's answer, per
     * frame, and not a fact a readiness field can hold. */
    mapAreaLabels?: number;
    /** True while those names are placed by the label engine rather than at
     * fixed points (ADR-047). */
    mapAreaLabelsDeconflicted?: boolean;
    /** Rows in the ranked comparison: areas that have a reservoir reading. */
    gapRows?: number;
    /** Rows the ranked comparison holds. It is drawn only when its section is
     * opened, so `gapRows` is 0 until then and this says how many there are. */
    gapRowsRanked?: number;
    /** Areas counted by the severity distribution: every published area. */
    severityAreas?: number;
    /* The map half, present once the map module has resolved or failed.
     * Added fields, never replacements. */
    /** Intensity classes the weekly file carried and the map drew. */
    mapClassesDrawn?: number;
    /** Drainage-area outlines drawn over the polygons. */
    mapOutlines?: number;
    /** Reservoirs drawn on the drought map for reference. They carry no
     * storage colour: the monitor's palette owns this map. */
    mapReservoirs?: number;
    /** Whether the reference reservoirs are on screen. A separate fact from
     * how many were placed, so a separate field (ADR-045). */
    mapReservoirsShown?: boolean;
    /** Snow monitoring sites placed as optional map context. */
    mapSnowSites?: number;
    /** Whether those sites are on screen. Separate from how many were placed. */
    mapSnowSitesShown?: boolean;
    /** True while those reference reservoirs are carrying their names. */
    mapReservoirLabels?: boolean;
    /** True when the hosted state boundaries answered and were drawn.
     * False is a supported outcome: they are optional context. */
    mapStateBoundaries?: boolean;
    /** True when the hosted county boundaries answered. They stay hidden
     * until the reader zooms in, so this is about the layer, not the view. */
    mapCountyBoundaries?: boolean;
    mapBasemap?: boolean;
    mapViewReady?: boolean;
    /** Which of the two surfaces the map is drawing (ADR-074). */
    mapMode?: "classes" | "change";
    /** Areas the change surface can colour. Zero is what keeps the mode
     * control off the page: a control that switches to a blank map tells a
     * reader the comparison exists and then shows them nothing. Its own
     * field because "can it compare" and "is it comparing" are two facts. */
    mapChangeAreas?: number;
  };
  /* The methods page settles whether or not the payload can be read: the
   * rules on it do not depend on the data. This reports that it finished,
   * which is the fact a test needs to know the page is not still waiting. */
  __methodsReady?: { published: boolean };
  /** The public data page rendered its three file cards and every field
   * group. These counts distinguish a loaded shell from complete reference
   * documentation. */
  __dataDocsReady?: { files: number; groups: number };
  /** The one-reservoir page settled. `status` is what the link resolved to:
   * "found" (the page shows a published reservoir), "withdrawn" (the roster
   * withdrew the name; the page says so, ADR-056), "held" (a reviewed hold
   * took the reservoir off the roster and the page says why, ADR-115),
   * "unknown" (no such name), or "none" (a bare `reservoir.html` link, which
   * explains itself). */
  __reservoirReady?: {
    storageHistory?: "waiting" | "loading" | "drawn" | "unavailable";
    upstreamConditions?: "waiting" | "loaded" | "unavailable";
    context?: "waiting" | "drawn" | "unavailable";
    /** Whether "Download picture" is offered: true once the share ledger
     * names this station, false when it has no permanent address or the
     * ledger could not be read. Absent until that lookup settles. */
    sharePicture?: boolean;
    status: "found" | "withdrawn" | "held" | "unknown" | "none";
    /** The surface level (ADR-135): "drawn" when the card and the water-year
     * chart are on the page, "card" when the history could not be read and
     * only the card is, "none" for a reservoir with no reviewed level. Absent
     * on every state but "found". */
    elevation?: "drawn" | "card" | "none";
    /** The picture view only (ADR-154): "level" for the reviewed-level frame,
     * "storage" for the storage frame, "none" when neither could be drawn. */
    share?: "level" | "storage" | "none";
  };
  /** The terminal-lakes page settled (ADR-119). `lakes` is what the payload
   * published and `rendered` what the page drew, so a page that loaded its
   * data and drew none of it is visible; `withdrawn` counts the notices. A
   * failed fetch reports zeros with `failed` true. */
  /** A story view settled (ADR-128). `state` is one fact: drawn, failed to
   * load, or a link that names no view or no published place. The counts
   * are the drawn view's; `dropped` is how many blocks were left out to fit
   * the frame, and `fits` whether what is left fits it. */
  __storyReady?: {
    view: string | null;
    state: "loading" | "ready" | "failed" | "invalid";
    theme: "light" | "dark" | "system";
    reason?: string;
    stations?: number;
    curveDays?: number;
    bandDays?: number;
    stripYears?: number;
    reservoir?: string;
    upstreamItems?: number;
    dropped?: number;
    fits?: boolean;
    chartHeight?: number | null;
  };
  __lakesReady?: {
    lakes: number;
    rendered: number;
    withdrawn: number;
    failed: boolean;
  };
  /** The river-flow page (ADR-136): what the payload published and what drew. */
  __riversReady?: {
    gauges: number;
    rendered: number;
    charts: number;
    withdrawn: number;
    /** Natural gauges whose newest flow is compared with normal (ADR-144). */
    compared: number;
    failed: boolean;
    /** How many place menus (Where, Drainage area) the page offers (ADR-168). */
    placeMenus: number;
    /** Gauges in view whose newest reading is late (ADR-178). */
    late: number;
    /** The station number of the gauge whose card is open. */
    selected: string | null;
    /** The map loads only near the screen, after the tables. */
    map: "waiting" | "loading" | "ready" | "failed";
    /** Marks the map draws for the chosen place. */
    mapped: number;
  };
}
