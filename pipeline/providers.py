"""One adapter per provider, and the retry policy they share.

Four providers answer with storage readings -- Reclamation, the Natural
Resources Conservation Service, the California Department of Water Resources,
and the Colorado Division of Water Resources -- and each has its own URL, its
own paging, its own idea of a missing value and its own date convention.
Everything specific to a provider belongs here, so that the rest of the
pipeline sees one shape: a frame of `date` and `storage_af`, cleaned, sorted
and deduplicated.
"""

import datetime as dt
import functools
import math
import os
import time

import pandas as pd
import requests
from requests.adapters import HTTPAdapter
from urllib3.util.retry import Retry

from .constants import (
    ADMITTED_CDEC_RESERVOIRS_PATH, ADMITTED_CWMS_RESERVOIRS_PATH, ADMITTED_RESERVOIRS_PATH,
    ADMITTED_RISE_RESERVOIRS_PATH, AWDB_DATA_URL, RISE_RESULT_URL,
    local_today,
)
from .roster import load_excluded_readings


RETRY_ATTEMPTS = 3
RETRY_BACKOFF_SECONDS = 2  # doubles each retry: 2s, 4s
MAX_PAGES = 50  # ~100k daily rows; a stop so a bad meta block can't spin forever

#: Statuses worth asking again about. A 404 is not here on purpose: the
#: Colorado service answers one for a station with no rows, and that is an
#: empty series rather than a fault (see `_get_cdss_json`).
RETRY_STATUSES = (429, 500, 502, 503, 504)


def _build_session() -> requests.Session:
    """One pooled session for every provider, and the transport retry policy.

    Two things were wrong with a bare `requests.get()` per reading.

    **Every request paid a fresh handshake.** Nothing here reuses a
    connection, so each of the roster's readings opened a new TCP and TLS
    session to a host the last reading had just finished talking to.
    Measured against the Conservation Service's station endpoint, eight
    samples each after a warm-up: 0.675 s median without a session against
    0.338 s with one. That is about 340 ms a reading, and the roster is in
    the hundreds.

    **The retry was hand-written nine times.** Each provider carried its own
    copy of the same attempt loop, and every copy ignored `Retry-After` --
    so a provider that answered 429 and said when to come back was asked
    again on our schedule instead of theirs. `urllib3` has done this
    correctly for years; the adapter below is that policy, once.

    What the adapter cannot do is judge a body. A 200 carrying an empty or
    non-JSON body is a successful request as far as the transport is
    concerned, and that is exactly the failure that stopped a run on
    2026-08-03. `_retry_unreadable_body` stays for those.
    """
    session = requests.Session()
    retry = Retry(
        total=RETRY_ATTEMPTS - 1,
        backoff_factor=RETRY_BACKOFF_SECONDS,
        status_forcelist=RETRY_STATUSES,
        allowed_methods=frozenset(["GET"]),
        # The point of moving this to the adapter: a provider that says when
        # to come back is obeyed rather than guessed at.
        respect_retry_after_header=True,
        # Exhausted retries hand the response back so the callers' own
        # `raise_for_status()` raises the `HTTPError` they already expect,
        # rather than a `RetryError` none of them were written for.
        raise_on_status=False,
    )
    adapter = HTTPAdapter(max_retries=retry)
    session.mount("https://", adapter)
    session.mount("http://", adapter)
    return session


#: Module-level, so connections stay warm across a whole refresh. The daily
#: job is single-threaded (`refresh_reservoirs.py` walks the providers in
#: turn), which is the condition for sharing one session safely.
SESSION = _build_session()


def _retry_unreadable_body(read):
    """Retry the answers a transport retry cannot see.

    The adapter retries connections, timeouts and the statuses above. It
    cannot retry a 2xx whose body will not parse, or one carrying a
    provider's own error field, because at the transport layer those
    requests succeeded. Both happen here:

    - Reclamation occasionally returns a non-JSON (often empty) body on an
      otherwise-2xx response, which stopped the whole run on 2026-08-03.
    - Montana's service reports failures in an `error` key inside a 200.

    The request itself must be inside the try. On 2026-08-08 a bare read
    timeout raised before the try block was entered and the retry never
    engaged, so `read` covers the call as well as the parse.

    **Only `ValueError`.** This caught `RequestException` too while the
    retry loops were hand-written and there was no adapter underneath. There
    is one now, and it retries connections, read timeouts and the statuses in
    `RETRY_STATUSES` itself -- so catching them again here multiplied the two
    budgets instead of layering them. A provider answering 429 got three
    transport attempts, then `raise_for_status()` raised, then this loop
    asked for three more: nine requests where the policy says three, and the
    outer three ignored the `Retry-After` the adapter exists to obey. A
    provider that says "come back in a minute" should not be told it will be
    asked nine times on our schedule.

    `ValueError` still covers both faults above. `resp.json()` raises
    `requests.exceptions.JSONDecodeError`, which subclasses
    `json.JSONDecodeError` and so `ValueError`, and Montana's and the
    Central Arizona Project's own checks raise `ValueError` directly.
    """
    for attempt in range(RETRY_ATTEMPTS):
        try:
            return read()
        except ValueError:
            if attempt == RETRY_ATTEMPTS - 1:
                raise
            time.sleep(RETRY_BACKOFF_SECONDS * 2**attempt)
    raise AssertionError("unreachable")  # keeps type checkers honest

def _get_json(params: dict) -> dict:
    """GET a page from RISE over the shared session.

    Connections, timeouts and retryable statuses are the adapter's job; the
    empty-body and read-timeout faults this provider taught us about are
    `_retry_unreadable_body`'s, and both incidents are recorded there.
    """
    def read():
        resp = SESSION.get(RISE_RESULT_URL, params=params, timeout=60)
        resp.raise_for_status()
        return resp.json()
    return _retry_unreadable_body(read)


def fetch_rise_series(item_id: int, start: str, end: str, *,
                      column: str = "storage_af") -> pd.DataFrame:
    """Pull one RISE catalog item's daily results, paginating as needed.

    Returns a date-sorted frame with columns [date, column], already
    cleaned: null/non-numeric results dropped, duplicate dates collapsed to
    the last reading, future-dated rows removed. `column` names the value: a
    storage item is `storage_af`, and a surface-elevation item read for the
    reviewed elevation roster is `elevation_ft` (ADR-135). The cleaning is
    the same for both.
    """
    rows = []
    page = 1
    while page <= MAX_PAGES:
        params = {
            "itemsPerPage": 2000,
            "order[dateTime]": "ASC",
            "itemId": item_id,
            "dateTime[after]": start,
            "dateTime[strictly_before]": end,
            "page": page,
        }
        payload = _get_json(params)
        data = payload.get("data") or []
        rows.extend(data)

        meta = payload.get("meta") or {}
        per_page = meta.get("itemsPerPage") or 0
        total = meta.get("totalItems")
        # Stop on an empty page even if meta says there should be more --
        # otherwise a bad/missing meta block pages forever.
        if not data or not per_page or total is None:
            break
        if page * per_page >= total:
            break
        page += 1

    if not rows:
        return pd.DataFrame({"date": pd.Series(dtype="datetime64[ns]"),
                             column: pd.Series(dtype="float64")})

    df = pd.DataFrame([r["attributes"] for r in rows])
    df["date"] = pd.to_datetime(df["dateTime"], format="mixed", utc=True).dt.tz_localize(None).dt.normalize()
    # RISE returns null `result` for days the gage didn't report. Those used
    # to flow straight through: a trailing null became the "latest" reading
    # and poisoned every downstream metric with NaN.
    df[column] = pd.to_numeric(df["result"], errors="coerce")
    df = df.dropna(subset=[column])

    # A reviewed exclusion is applied where RISE readings are read (ADR-116).
    gone = [excluded_reading(str(item_id), stamp, reading, RISE_EXCLUDED_READINGS)
            for stamp, reading in zip(df["dateTime"], df[column])]
    if any(found is not None for found in gone):
        dropped = [found for found in gone if found is not None]
        print(f"  item {item_id}: {len(dropped)} reviewed reading(s) excluded "
              f"(ADR-116)")
        for record in dropped:
            print(f"    {record['stamp']}  {record['value']:,.2f} acre-feet  "
                  f"{record['issue_url']}")
        df = df[[found is None for found in gone]]

    df = df[df["date"] <= local_today()]
    df = df.sort_values("date").drop_duplicates(subset="date", keep="last")
    return df[["date", column]].reset_index(drop=True)


def _get_awdb_json(params: dict):
    """GET AWDB JSON with the same transient-failure policy as RISE."""
    def read():
        resp = SESSION.get(AWDB_DATA_URL, params=params, timeout=60)
        resp.raise_for_status()
        return resp.json()
    return _retry_unreadable_body(read)


def fetch_awdb_series(station_triplet: str, cadence: str,
                      start: str, end: str) -> pd.DataFrame:
    """Pull an AWDB RESC storage series and normalize it to [date, storage_af].

    Daily values carry an ISO date. Monthly values carry only year/month;
    with periodRef=END they represent the end of that month, so we assign the
    calendar month-end date. The original cadence remains on the published
    reservoir record and drives its freshness threshold.
    """
    payload = _get_awdb_json({
        "stationTriplets": station_triplet,
        "elements": "RESC",
        "duration": cadence.upper(),
        "beginDate": dt.datetime.strptime(start, "%Y%m%d").date().isoformat(),
        "endDate": dt.datetime.strptime(end, "%Y%m%d").date().isoformat(),
        "periodRef": "END",
    })
    stations = payload if isinstance(payload, list) else [payload]
    values = []
    for station in stations:
        for block in (station.get("data") or []):
            values.extend(block.get("values") or [])

    rows = []
    dropped = []
    for value in values:
        if cadence == "monthly":
            year, month = value.get("year"), value.get("month")
            date = (pd.Timestamp(year=int(year), month=int(month), day=1) +
                    pd.offsets.MonthEnd(0)) if year and month else pd.NaT
            stamp = f"{int(year)}-{int(month)}" if year and month else None
        else:
            date = pd.to_datetime(value.get("date"), errors="coerce")
            stamp = value.get("date")
        reading = value.get("value")
        # A reviewed exclusion is applied where NRCS readings are read
        # (ADR-116), matched on the station key and the raw value.
        if stamp is not None and isinstance(reading, (int, float)):
            found = excluded_reading(station_triplet, stamp, reading,
                                     AWDB_EXCLUDED_READINGS)
            if found is not None:
                dropped.append(found)
                continue
        rows.append({"date": date, "storage_af": reading})

    if dropped:
        print(f"  {station_triplet}: {len(dropped)} reviewed reading(s) excluded "
              f"(ADR-116)")
        for record in dropped:
            print(f"    {record['stamp']}  {record['value']:,.0f} acre-feet  "
                  f"{record['issue_url']}")

    if not rows:
        return pd.DataFrame({"date": pd.Series(dtype="datetime64[ns]"),
                             "storage_af": pd.Series(dtype="float64")})
    df = pd.DataFrame(rows)
    df["date"] = pd.to_datetime(df["date"], errors="coerce").dt.normalize()
    df["storage_af"] = pd.to_numeric(df["storage_af"], errors="coerce")
    df = df.dropna(subset=["date", "storage_af"])
    df = df[df["date"] <= local_today()]
    return (df.sort_values("date").drop_duplicates(subset="date", keep="last")
              [["date", "storage_af"]].reset_index(drop=True))


#: California's own service. The station id and sensor number are the identity
#: (ADR-066); sensor 15 is reservoir storage, published in acre-feet.
CDEC_DATA_URL = "https://cdec.water.ca.gov/dynamicapp/req/JSONDataServlet"
CDEC_STORAGE_SENSOR = 15

#: The value this service writes where it has no reading.
#:
#: It is a number rather than a null, which makes it the most dangerous fact
#: about this source: a reader of `value` that treats it as a measurement
#: subtracts ten thousand acre-feet from whatever total it lands in. Measured
#: on 2026-08-20 across a week and all 238 storage stations, 537 of 1,435
#: values were this and none were null -- 37%, which is the ordinary shape of
#: the data and not an edge case.
#:
#: `fetch_cdec_series` is the only place the field is read, and it drops these
#: rather than converting them. A missing reading and an empty reservoir are
#: different facts; ADR-056 already turns on that distinction.
CDEC_MISSING_VALUE = -9999


#: Readings a reviewer has excluded, by station (ADR-116).
#:
#: Loaded and validated once, from the same committed file the California
#: roster is read from, and applied in `fetch_cdec_series` -- the one place a
#: reading of this service is read. Anywhere downstream would be a second
#: definition of what the series is.
#:
#: The sensor is named here rather than in the roster because the sensor is
#: this adapter's fact: an exclusion that named some other measurement of the
#: same station would be refused at load.
CDEC_EXCLUDED_READINGS = load_excluded_readings(
    ADMITTED_CDEC_RESERVOIRS_PATH, CDEC_STORAGE_SENSOR)


#: Reviewed exclusions of NRCS readings, by station triplet (ADR-116). The
#: triplet is the roster's key and the record's own `sensor`.
AWDB_EXCLUDED_READINGS = load_excluded_readings(ADMITTED_RESERVOIRS_PATH, None)

#: Reviewed exclusions of RISE results, by item (ADR-116). The item is the
#: station key, so a record names the item as its own `sensor`.
RISE_EXCLUDED_READINGS = load_excluded_readings(ADMITTED_RISE_RESERVOIRS_PATH, None)

#: Reviewed exclusions of Corps readings, by location (ADR-116). The roster
#: pins one series per location, so a record names the location as its
#: `sensor` and its stamp as the service's UTC instant.
CWMS_EXCLUDED_READINGS = load_excluded_readings(ADMITTED_CWMS_RESERVOIRS_PATH, None)

#: The zone the admitted Corps series report. A fetch reads it from the
#: response; a retained observation no longer carries it.
CWMS_TIME_ZONE = "US/Pacific"


def exclude_cached_storage_readings(days: dict, record: dict) -> None:
    """Apply the same reviewed identities to observations retained in a cache.

    A newly excluded day is absent from the fetch, which must not leave its
    old cached value published. Monthly stamps name the month; the retained
    observation already carries the month-end date. Corps stamps are UTC
    instants; the retained observation carries the local day.
    """
    source = record["source_key"]
    table = {"rise": RISE_EXCLUDED_READINGS, "cdec": CDEC_EXCLUDED_READINGS,
             "awdb": AWDB_EXCLUDED_READINGS, "cwms": CWMS_EXCLUDED_READINGS}.get(source, {})
    for excluded in table.get(str(record["source_station_id"]), ()):
        day = pd.Timestamp(excluded["stamp"])
        if source == "cwms":
            day = day.tz_convert(CWMS_TIME_ZONE)
        day = day.normalize()
        if source in {"cdec", "awdb"} and record["data_frequency"] == "monthly":
            day += pd.offsets.MonthEnd(0)
        row = days.get(day.date().isoformat())
        if row is not None and row.get("values") == excluded["value"]:
            row["values"] = None


@functools.lru_cache(maxsize=None)
def _reading_day(stamp):
    """One stamp's own calendar day, or None where it does not parse.

    The service writes `2026-8-10 00:00` -- unpadded, so two spellings of one
    day do not compare as strings. Both sides of an exclusion go through this,
    so a reviewed stamp matches the reading it names however the service pads
    it. Cached: a station with 34 exclusions and 4,300 daily readings parsed
    each record's stamp once per reading, which took 80 seconds. The stamps
    are a few thousand calendar days, so the cache stays small.
    """
    parsed = pd.to_datetime(stamp, errors="coerce")
    return None if pd.isna(parsed) else parsed.normalize()


def excluded_reading(station_id: str, stamp, reading,
                     table: dict | None = None) -> dict | None:
    """The reviewed exclusion this reading is, or None (ADR-116).

    A reading is excluded only where the station, the day and the **raw
    value** all match the reviewed record. The value is part of the identity
    on purpose: an exclusion names one reading that cannot be true, so a
    corrected figure at the same stamp is a different reading and flows
    through untouched. Nothing here substitutes a value for another.
    """
    if table is None:
        table = CDEC_EXCLUDED_READINGS
    records = table.get(station_id, ())
    if not records:
        return None
    day = _reading_day(stamp)
    if day is None:
        return None
    for record in records:
        if _reading_day(record["stamp"]) == day \
                and float(record["value"]) == float(reading):
            return record
    return None


def _get_cdec_json(params: dict):
    """GET CDEC JSON with the same transient-failure policy as the others."""
    def read():
        resp = SESSION.get(CDEC_DATA_URL, params=params, timeout=60)
        resp.raise_for_status()
        return resp.json()
    return _retry_unreadable_body(read)


def fetch_cdec_series(station_id: str, cadence: str,
                      start: str, end: str) -> pd.DataFrame:
    """Pull a CDEC storage series and normalize it to [date, storage_af].

    The same contract the other two providers answer with: a date-sorted frame
    with nulls dropped, duplicate dates collapsed to the last reading, and
    nothing dated after today.

    Two differences this service brings:

    **`-9999` means no reading** and is dropped here (`CDEC_MISSING_VALUE`).
    This is the only place `value` is read.

    **A reviewed exclusion is applied here too** (ADR-116), for the same
    reason: this is the one place a reading of this service is read. An
    excluded reading is dropped from the series and named on the console; it
    is never replaced by a calmer one.

    **The dates are not ISO.** They arrive as `2026-8-10 00:00`, unpadded, and
    there are two of them -- `date` is the reading's own day and `obsDate` is
    when the service recorded it. The reading date is the one a storage series
    is indexed by, the same choice the other two providers' fetchers make.

    **A monthly reading is stamped at the start of the month it measures, and
    the water was measured at the end of it.** Verified against the same
    station's daily series: Oroville's monthly value dated `2026-6-1` is
    3,082,292 acre-feet, which is the daily reading for **30 June**; 1 June
    was 3,327,054. So the stamp names the month and the value is its last day,
    and the date is moved to the end of the month here -- the calendar is
    corrected, never the reading.

    It matters for more than tidiness. Every date this pipeline publishes
    means "when the water was measured": `days_stale` is computed from it and
    ADR-056 withdraws a record 60 days past it. Left at the month's start, all
    33 monthly California stations read 50 days late on the day they were
    admitted and would have been withdrawn as quiet feeds before September,
    while reporting perfectly normally. The month-end feed this project
    already had -- the Conservation Service's -- stamps the last day, so this
    also makes one convention of two.
    """
    payload = _get_cdec_json({
        "Stations": station_id,
        "SensorNums": str(CDEC_STORAGE_SENSOR),
        "dur_code": "M" if cadence == "monthly" else "D",
        "Start": dt.datetime.strptime(start, "%Y%m%d").date().isoformat(),
        "End": dt.datetime.strptime(end, "%Y%m%d").date().isoformat(),
    })
    rows = []
    dropped = []
    for value in (payload if isinstance(payload, list) else []):
        reading = value.get("value")
        # Dropped, never converted: see CDEC_MISSING_VALUE.
        if not isinstance(reading, (int, float)):
            continue
        if reading == CDEC_MISSING_VALUE or reading < 0:
            continue
        # The one place a reviewed exclusion is applied (ADR-116). It is here
        # rather than downstream because this is the one place a reading of
        # this service is read, and a series that is filtered in two places
        # has two definitions.
        found = excluded_reading(station_id, value.get("date"), reading)
        if found is not None:
            dropped.append(found)
            continue
        rows.append({"date": value.get("date"), "storage_af": float(reading)})

    if dropped:
        # Named, not counted alone: a reader of the morning's log has to be
        # able to see which readings this project decided not to publish.
        print(f"  {station_id}: {len(dropped)} reviewed reading(s) excluded "
              f"(ADR-116)")
        for record in dropped:
            print(f"    {record['stamp']}  {record['value']:,.0f} acre-feet  "
                  f"{record['issue_url']}")

    if not rows:
        return pd.DataFrame({"date": pd.Series(dtype="datetime64[ns]"),
                             "storage_af": pd.Series(dtype="float64")})
    df = pd.DataFrame(rows)
    df["date"] = pd.to_datetime(df["date"], errors="coerce").dt.normalize()
    df["storage_af"] = pd.to_numeric(df["storage_af"], errors="coerce")
    df = df.dropna(subset=["date", "storage_af"])
    if cadence == "monthly":
        # See the docstring: the stamp names the month, the value is its last
        # day. `MonthEnd(0)` moves a date inside a month to that month's end
        # and leaves one already there alone, so this is idempotent if the
        # service ever changes its convention. The today filter below then
        # drops a month still in progress rather than publishing a date in
        # the future -- which costs at most the current month's row, and only
        # if the service ever begins stamping one before the month is over.
        df["date"] = df["date"] + pd.offsets.MonthEnd(0)
    df = df[df["date"] <= local_today()]
    return (df.sort_values("date").drop_duplicates(subset="date", keep="last")
              [["date", "storage_af"]].reset_index(drop=True))


#: Colorado's own service. The telemetry `abbrev` is the identity (ADR-066);
#: storage is published in acre-feet and the daily endpoint folds each day's
#: readings behind one row (`measCount` says how many stood behind it).
CDSS_BASE_URL = "https://dwr.state.co.us/Rest/GET/api/v2"
CDSS_STATIONS_URL = f"{CDSS_BASE_URL}/telemetrystations/telemetrystation"
CDSS_SERIES_URL = f"{CDSS_BASE_URL}/telemetrystations/telemetrytimeseriesday"


def _get_cdss_json(url: str, params: dict):
    """GET a CDSS envelope, with the same transient-failure policy as the others.

    Two things are this service's own. The answer is always an *envelope* --
    `{PageNumber, PageCount, ResultCount, ResultList}` -- never a bare list,
    so the caller reads `ResultList`. And **a station or window with no rows
    is an HTTP 404 carrying a text body** ("returns zero records from CDSS"),
    which for every other service means a failure. Here it means "no data":
    a reservoir whose telemetry stopped in 2021 answers its whole recent
    history that way. A 404 whose body says zero records is therefore an
    empty answer, returned as `[]`; any other 404 is still raised, because a
    reshaped route is a failure and must look like one.

    The service also publishes its own quota -- 1,000 requests and 600,000
    rows per day, resetting at midnight Mountain -- on `x-rate-*` response
    headers. Nothing here reads them yet; the refresh's ~400k rows fit, and
    the audit tools that approach the limit report their own consumption.
    """
    def read():
        resp = SESSION.get(url, params=params, timeout=60)
        if resp.status_code == 404 and b"zero records" in resp.content:
            return []
        resp.raise_for_status()
        payload = resp.json()
        if isinstance(payload, dict) and "ResultList" in payload:
            return payload["ResultList"] or []
        return payload
    return _retry_unreadable_body(read)


def fetch_cdss_series(abbrev: str, start: str, end: str) -> pd.DataFrame:
    """Pull a CDSS daily storage series and normalize it to [date, storage_af].

    The same contract the other three providers answer with: a date-sorted
    frame with nulls dropped, duplicate dates collapsed to the last reading,
    and nothing dated after today.

    What this service adds:

    **Dates carry no time zone** (`2026-07-01T00:00:00`) and need no
    correction: unlike California's monthly stamp, the value behind a day's
    row is that day's reading (its own `measCount` readings folded together),
    so the date is kept as written. The calendar needs no repair here.

    **No sentinel has been observed** -- dead stations answer 404 rather than
    publishing a filler value -- but a negative or null `measValue` is dropped
    anyway, on the same principle as every other provider: no reading and an
    empty reservoir are different facts.
    """
    rows = _get_cdss_json(CDSS_SERIES_URL, {
        "abbrev": abbrev,
        "parameter": "STORAGE",
        "startDate": dt.datetime.strptime(start, "%Y%m%d").date().isoformat(),
        "endDate": dt.datetime.strptime(end, "%Y%m%d").date().isoformat(),
        "format": "json",
    })
    cleaned = []
    for value in rows if isinstance(rows, list) else []:
        reading = value.get("measValue")
        if not isinstance(reading, (int, float)) or reading < 0:
            continue
        cleaned.append({"date": value.get("measDate"), "storage_af": float(reading)})
    if not cleaned:
        return pd.DataFrame({"date": pd.Series(dtype="datetime64[ns]"),
                             "storage_af": pd.Series(dtype="float64")})
    df = pd.DataFrame(cleaned)
    df["date"] = pd.to_datetime(df["date"], errors="coerce").dt.normalize()
    df["storage_af"] = pd.to_numeric(df["storage_af"], errors="coerce")
    df = df.dropna(subset=["date", "storage_af"])
    df = df[df["date"] <= local_today()]
    return (df.sort_values("date").drop_duplicates(subset="date", keep="last")
              [["date", "storage_af"]].reset_index(drop=True))


#: The U.S. Geological Survey's modern OGC daily-values collection. Parameter
#: 00054 is the agency's own code for reservoir storage in acre-feet. The API
#: key is deliberately supplied in a header so it cannot enter a requested URL
#: or a provider log (ADR-098).
USGS_DV_URL = "https://api.waterdata.usgs.gov/ogcapi/v1/collections/daily/items"
USGS_API_KEY_ENV = "USGS_API_KEY"
USGS_STORAGE_PARAMETER = "00054"
#: 00062 is reservoir (or lake) surface elevation above the site datum, in
#: feet. Read only for the terminal lakes (ADR-112).
USGS_ELEVATION_PARAMETER = "00062"
USGS_PAGE_LIMIT = 10000

SRP_BASE_URL = "https://streamflow.watershedconnection.com/api/watershedconnectiondata"
SRP_STATIONS_URL = f"{SRP_BASE_URL}/getstationlist"
SRP_SERIES_URL = f"{SRP_BASE_URL}/getmeasurementdata"
DNRC_STAGE_URL = "https://gis.dnrc.mt.gov/arcgis/rest/services/WRD/WMB_StAGE/MapServer"
DNRC_SERIES_URL = f"{DNRC_STAGE_URL}/2/query"


def _usgs_api_key() -> str:
    """Return the pipeline-only API key or fail before making a request.

    Checked for shape, not just for presence. A header value has to encode as
    latin-1, so a key carrying anything else fails inside the HTTP client with
    a `UnicodeEncodeError` and a stack trace ending in `putheader` -- which
    names neither this provider nor the variable that is wrong. ADR-098 says a
    key problem is visible as a provider failure; a traceback from the fourth
    library down is not that.

    The case that found this was a placeholder pasted verbatim into a shell,
    so the value never has to be a plausible key for the refresh to hit it.
    Never log the key itself: the message says what is wrong with it, and
    nothing about what it is.
    """
    api_key = os.environ.get(USGS_API_KEY_ENV, "").strip()
    if not api_key:
        raise RuntimeError(
            f"{USGS_API_KEY_ENV} is required for the USGS OGC daily service")
    try:
        api_key.encode("latin-1")
    except UnicodeEncodeError:
        raise RuntimeError(
            f"{USGS_API_KEY_ENV} holds characters that cannot be sent in a "
            "request header, so it is not the key. A placeholder pasted from "
            "documentation is the usual cause.") from None
    return api_key


def _get_usgs_json(url: str, params: dict | None = None):
    """GET one OGC page with the shared transient-failure policy."""
    def read():
        resp = SESSION.get(url, params=params, timeout=60,
                           headers={
                               "User-Agent":
                                   "western-water-dashboard/refresh "
                                   "(+https://github.com/buschbrian)",
                               "X-Api-Key": _usgs_api_key(),
                           })
        resp.raise_for_status()
        return resp.json()
    return _retry_unreadable_body(read)


def fetch_usgs_series(site_no: str, statistic_id: str,
                      start: str, end: str) -> pd.DataFrame:
    """Pull a USGS daily 00054 series, normalized to [date, storage_af].

    The same contract every provider answers with. What this one adds:

    **The reply is an OGC feature collection.** Storage sites do not all use
    one daily statistic, and one admitted site exposes two. The reviewed
    statistic id is therefore part of the roster and of every request rather
    than inferred from response order.

    **The calendar needs no repair.** Each reading is stamped with the day
    it belongs to -- the collection's `time` property, one date per row -- and
    the value behind that stamp is that day's figure, so dates are kept as
    written. This provider is already daily, so nothing here reduces by day.

    **A quiet site answers with an empty series**, not an error: no blocks,
    no readings, an empty frame -- the same "no usable rows" state every
    other adapter produces.
    """
    return fetch_usgs_parameter_series(
        site_no, USGS_STORAGE_PARAMETER, statistic_id, "Acre-ft",
        start, end, column="storage_af")


def fetch_usgs_parameter_series(site_no: str, parameter_code: str,
                                statistic_id: str, unit: str,
                                start: str, end: str, *,
                                column: str) -> pd.DataFrame:
    """One USGS daily series of any parameter, normalized to [date, column].

    `fetch_usgs_series` is this with the storage parameter filled in; the
    terminal-lake path (ADR-112) asks the same collection for a lake's surface
    elevation (parameter 00062, in feet) beside its volume, and the two
    requests must screen their rows the same way. Every accepted row repeats
    the site, parameter, statistic *and* unit it was asked for, so a response
    that answers with another series -- or the right series in another unit
    -- contributes nothing rather than a wrong number.

    Values below zero are refused for storage, which cannot be negative. An
    elevation is a level above the site's datum and could in principle read
    below it; none of the admitted lakes' datums allow it, and a negative
    level would be a fault worth refusing rather than publishing, so the same
    screen applies to every parameter.
    """
    cleaned = []
    next_url: str | None = USGS_DV_URL
    params: dict | None = {
        "monitoring_location_id": f"USGS-{site_no}",
        "parameter_code": parameter_code,
        "statistic_id": statistic_id,
        "datetime": (
            f"{dt.datetime.strptime(start, '%Y%m%d').date().isoformat()}/"
            f"{dt.datetime.strptime(end, '%Y%m%d').date().isoformat()}"
        ),
        "limit": USGS_PAGE_LIMIT,
        "f": "json",
    }
    page = 0
    while next_url and page < MAX_PAGES:
        payload = _get_usgs_json(next_url, params)
        params = None  # every OGC next link is already a complete URL
        page += 1
        for feature in payload.get("features") or []:
            reading = feature.get("properties") or {}
            if reading.get("monitoring_location_id") != f"USGS-{site_no}" \
                    or reading.get("parameter_code") != parameter_code \
                    or reading.get("statistic_id") != statistic_id \
                    or reading.get("unit_of_measure") != unit:
                continue
            raw = reading.get("value")
            try:
                number = float(raw)
            except (TypeError, ValueError):
                continue
            if number >= 0:
                cleaned.append({"date": reading.get("time"), column: number})
        next_url = next((link.get("href") for link in payload.get("links") or []
                         if link.get("rel") == "next" and link.get("href")), None)
    if next_url:
        raise RuntimeError(f"USGS OGC pagination exceeded {MAX_PAGES} pages")
    if not cleaned:
        return pd.DataFrame({"date": pd.Series(dtype="datetime64[ns]"),
                             column: pd.Series(dtype="float64")})
    df = pd.DataFrame(cleaned)
    df["date"] = pd.to_datetime(df["date"], errors="coerce").dt.normalize()
    df[column] = pd.to_numeric(df[column], errors="coerce")
    df = df.dropna(subset=["date", column])
    df = df[df["date"] <= local_today()]
    return (df.sort_values("date").drop_duplicates(subset="date", keep="last")
              [["date", column]].reset_index(drop=True))


#: The v1 OGC collections, read only for river flow (ADR-136). The reservoir
#: and lake adapters above stay on v0 until that move is reviewed on its own.
USGS_OGC_V1_URL = "https://api.waterdata.usgs.gov/ogcapi/v1/collections"
USGS_FLOW_PARAMETER = "00060"
USGS_DAILY_MEAN_STATISTIC = "00003"
USGS_FLOW_UNIT = "ft^3/s"


def usgs_flow_metadata_url(site_no: str) -> str:
    return (f"{USGS_OGC_V1_URL}/time-series-metadata/items?f=json"
            f"&monitoring_location_id=USGS-{site_no}"
            f"&parameter_code={USGS_FLOW_PARAMETER}"
            f"&statistic_id={USGS_DAILY_MEAN_STATISTIC}")


def usgs_flow_daily_url(time_series_id: str) -> str:
    return (f"{USGS_OGC_V1_URL}/daily/items?f=json"
            f"&time_series_id={time_series_id}")


def _get_usgs_v1_json(url: str, params: dict | None = None):
    """GET one v1 page, keyed whenever a key is configured (ADR-098).

    The daily job always has the key. Without one -- a contributor's
    machine -- the request is anonymous, as the gauge-review tools' are:
    eight requests a day are inside the anonymous allowance (ADR-136).
    """
    headers = {"User-Agent": "western-water-dashboard/refresh "
                             "(+https://github.com/buschbrian)"}
    if os.environ.get(USGS_API_KEY_ENV, "").strip():
        headers["X-Api-Key"] = _usgs_api_key()

    def read():
        resp = SESSION.get(url, params=params, timeout=60, headers=headers)
        resp.raise_for_status()
        return resp.json()
    return _retry_unreadable_body(read)


def _usgs_v1_features(url: str, params: dict | None = None) -> list[dict]:
    features: list[dict] = []
    next_url: str | None = url
    page = 0
    while next_url and page < MAX_PAGES:
        payload = _get_usgs_v1_json(next_url, params)
        params = None
        page += 1
        features.extend(payload.get("features") or [])
        next_url = next((link.get("href") for link in payload.get("links") or []
                         if link.get("rel") == "next" and link.get("href")), None)
    if next_url:
        raise RuntimeError(f"USGS OGC pagination exceeded {MAX_PAGES} pages")
    return features


#: The survey's discrete readings: a person or an instrument visit, not a
#: computed daily value. Pyramid Lake's level is published only here, about
#: once a month (ADR-172).
USGS_FIELD_MEASUREMENTS_URL = f"{USGS_OGC_V1_URL}/field-measurements/items"


def fetch_usgs_field_measurements(site_no: str, parameter_code: str, unit: str,
                                  start: str, end: str, *, column: str,
                                  features: list[dict] | None = None) -> pd.DataFrame:
    """One site's field readings of one parameter, normalized to [date, column].

    The same screen as the daily adapter: a row that names another site,
    parameter or unit contributes nothing, a value that is not a number or is
    below zero is not used, and a date after today is dropped. Two readings
    on one day keep the later one. `start` and `end` are `YYYYMMDD`, as the
    lake refresh passes them.
    """
    first = dt.datetime.strptime(start, "%Y%m%d").date()
    last = dt.datetime.strptime(end, "%Y%m%d").date()
    if features is None:
        features = _usgs_v1_features(USGS_FIELD_MEASUREMENTS_URL, {
            "monitoring_location_id": f"USGS-{site_no}",
            "parameter_code": parameter_code,
            "limit": USGS_PAGE_LIMIT,
            "f": "json",
        })
    cleaned = []
    for feature in features:
        reading = feature.get("properties") or {}
        if reading.get("monitoring_location_id") != f"USGS-{site_no}" \
                or reading.get("parameter_code") != parameter_code \
                or reading.get("unit_of_measure") != unit:
            continue
        try:
            number = float(reading.get("value"))
            day = dt.date.fromisoformat(str(reading.get("time"))[:10])
        except (TypeError, ValueError):
            continue
        if number < 0 or not first <= day <= last:
            continue
        cleaned.append({"date": day.isoformat(), "time": str(reading.get("time_of_day") or ""),
                        column: number})
    if not cleaned:
        return pd.DataFrame({"date": pd.Series(dtype="datetime64[ns]"),
                             column: pd.Series(dtype="float64")})
    df = pd.DataFrame(cleaned).sort_values(["date", "time"])
    df["date"] = pd.to_datetime(df["date"]).dt.normalize()
    df = df[df["date"] <= local_today()]
    return (df.drop_duplicates(subset="date", keep="last")[["date", column]]
              .reset_index(drop=True))


def confirm_usgs_flow_series(site_no: str, time_series_id: str, *,
                             features: list[dict] | None = None) -> None:
    """Refuse a reviewed series id that is no longer the primary daily mean.

    The roster commits the id a person checked. If the survey retires it or
    names another series primary, the gauge fails this run and its last
    record is carried forward as late, rather than reading the wrong series.
    """
    if features is None:
        features = _usgs_v1_features(usgs_flow_metadata_url(site_no))
    primary = [f for f in features
               if (f.get("properties") or {}).get("primary") == "Primary"
               and (f.get("properties") or {}).get("unit_of_measure") == USGS_FLOW_UNIT]
    ids = [f.get("id") for f in primary]
    if ids != [time_series_id]:
        raise ValueError(
            f"{site_no}: expected primary daily mean flow series {time_series_id}, "
            f"the survey lists {ids}")


def fetch_usgs_flow_series(site_no: str, time_series_id: str,
                           start: dt.date, end: dt.date, *,
                           features: list[dict] | None = None) -> list[dict]:
    """One gauge's daily mean flow, one dict per reported day, oldest first.

    Unlike the storage adapter, a row is kept with its approval status and
    qualifiers, and a reported day with no value stays a day with no value.
    A row naming another site, series, parameter, statistic or unit refuses
    the whole series: a flow is published or it is not, never patched.
    """
    if features is None:
        features = _usgs_v1_features(
            f"{USGS_OGC_V1_URL}/daily/items",
            {"f": "json", "time_series_id": time_series_id,
             "datetime": f"{start.isoformat()}/{end.isoformat()}",
             "limit": USGS_PAGE_LIMIT})
    expected = {"monitoring_location_id": f"USGS-{site_no}",
                "time_series_id": time_series_id,
                "parameter_code": USGS_FLOW_PARAMETER,
                "statistic_id": USGS_DAILY_MEAN_STATISTIC,
                "unit_of_measure": USGS_FLOW_UNIT}
    rows: dict[str, dict] = {}
    for feature in features:
        p = feature.get("properties") or {}
        for key, value in expected.items():
            if p.get(key) != value:
                raise ValueError(f"{site_no}: a daily row has {key} {p.get(key)!r}")
        stamp = p.get("time")
        try:
            day = dt.date.fromisoformat(stamp)
        except (TypeError, ValueError):
            raise ValueError(f"{site_no}: a daily row has no calendar date") from None
        if day.isoformat() != stamp or not start <= day <= end:
            raise ValueError(f"{site_no}: {stamp} is outside the requested window")
        raw = p.get("value")
        if raw is None:
            cfs = None
        else:
            if isinstance(raw, bool):
                raise ValueError(f"{site_no}: {stamp} has a non-numeric flow")
            try:
                cfs = float(raw)
            except (TypeError, ValueError):
                raise ValueError(f"{site_no}: {stamp} has a non-numeric flow") from None
            if not math.isfinite(cfs) or cfs < 0:
                raise ValueError(f"{site_no}: {stamp} has an impossible flow {raw!r}")
        approval = p.get("approval_status")
        if approval is not None and not isinstance(approval, str):
            raise ValueError(f"{site_no}: {stamp} has an unreadable approval status")
        qualifier = p.get("qualifier")
        if qualifier is None:
            qualifiers: list[str] = []
        elif isinstance(qualifier, str):
            qualifiers = [qualifier]
        elif isinstance(qualifier, list) and all(isinstance(q, str) for q in qualifier):
            qualifiers = list(qualifier)
        else:
            raise ValueError(f"{site_no}: {stamp} has an unreadable qualifier")
        row = {"date": stamp, "cfs": cfs, "approval": approval, "qualifiers": qualifiers}
        if stamp in rows and rows[stamp] != row:
            raise ValueError(f"{site_no}: two different flows for {stamp}")
        rows[stamp] = row
    return [rows[key] for key in sorted(rows)]


#: The survey's statistics service (beta), read only for the natural river
#: gauges' day-of-year percentiles (ADR-144). Its percentiles are computed
#: from approved daily means alone, over the whole approved record.
USGS_STATISTICS_NORMALS_URL = "https://api.waterdata.usgs.gov/statistics/v0/observationNormals"
#: Every calendar day of a leap year, the set the service answers with.
DAYS_OF_YEAR = tuple(
    (dt.date(2024, 1, 1) + dt.timedelta(days=offset)).strftime("%m-%d")
    for offset in range(366))


def usgs_flow_normals_url(site_no: str) -> str:
    return (f"{USGS_STATISTICS_NORMALS_URL}?monitoring_location_id=USGS-{site_no}"
            f"&parameter_code={USGS_FLOW_PARAMETER}&computation_type=percentile"
            f"&normal_type=DOY&page_size=1000")


def fetch_usgs_flow_normals(site_no: str, time_series_id: str, percentiles: tuple[int, ...],
                            *, payload: dict | None = None) -> dict[str, dict]:
    """One gauge's day-of-year flow percentiles, keyed by "MM-DD".

    Each day is `{"years": n, "p10": value, ...}` for the asked percentiles;
    a percentile the service answers as "nan" is None, so the caller can
    withhold that day. Anything else unexpected refuses the gauge whole: the
    wrong series, a missing day, an unapproved or non-percentile value, or
    percentiles out of order.
    """
    if payload is None:
        payload = _get_usgs_v1_json(usgs_flow_normals_url(site_no))
    if payload.get("next"):
        raise ValueError(f"{site_no}: the percentiles span more than one page")
    features = [f for f in payload.get("features") or []
                if (f.get("properties") or {}).get("monitoring_location_id") == f"USGS-{site_no}"]
    if len(features) != 1 or len(payload.get("features") or []) != 1:
        raise ValueError(f"{site_no}: expected one monitoring location in the percentiles")
    series = [d for d in features[0]["properties"].get("data") or []
              if d.get("parameter_code") == USGS_FLOW_PARAMETER]
    if len(series) != 1:
        raise ValueError(f"{site_no}: expected one flow series in the percentiles")
    data = series[0]
    if (data.get("parent_time_series_id"), data.get("parent_statistic_id"),
            data.get("unit_of_measure")) != (time_series_id, USGS_DAILY_MEAN_STATISTIC,
                                             USGS_FLOW_UNIT):
        raise ValueError(
            f"{site_no}: the percentiles belong to series {data.get('parent_time_series_id')!r} "
            f"({data.get('parent_statistic_id')!r}, {data.get('unit_of_measure')!r}), "
            f"not the reviewed daily mean {time_series_id}")
    wanted = [str(p) for p in percentiles]
    days: dict[str, dict] = {}
    for value in data.get("values") or []:
        day = value.get("time_of_year")
        if (value.get("time_of_year_type"), value.get("computation"),
                value.get("approval_status")) != ("day_of_year", "percentile", "approved"):
            raise ValueError(f"{site_no}: {day} is not an approved day-of-year percentile")
        if day not in DAYS_OF_YEAR or day in days:
            raise ValueError(f"{site_no}: unexpected or repeated day {day!r}")
        labels, numbers = value.get("percentiles"), value.get("values")
        years = value.get("sample_count")
        if not isinstance(labels, list) or not isinstance(numbers, list) \
                or len(labels) != len(numbers) or not set(wanted) <= set(labels) \
                or isinstance(years, bool) or not isinstance(years, int) or years < 0:
            raise ValueError(f"{site_no}: {day} has unreadable percentiles")
        entry: dict = {"years": years}
        for label in wanted:
            raw = numbers[labels.index(label)]
            if isinstance(raw, str) and raw.strip().lower() == "nan":
                entry[f"p{label}"] = None
                continue
            try:
                number = float(raw)
            except (TypeError, ValueError):
                raise ValueError(f"{site_no}: {day} p{label} is {raw!r}") from None
            if not math.isfinite(number) or number < 0:
                raise ValueError(f"{site_no}: {day} p{label} is {raw!r}")
            entry[f"p{label}"] = number
        present = [entry[f"p{label}"] for label in wanted if entry[f"p{label}"] is not None]
        if present != sorted(present):
            raise ValueError(f"{site_no}: {day} percentiles are out of order")
        days[day] = entry
    if set(days) != set(DAYS_OF_YEAR):
        raise ValueError(f"{site_no}: the percentiles cover {len(days)} of 366 days")
    return {day: days[day] for day in DAYS_OF_YEAR}


def reduce_to_daily_last(frame: pd.DataFrame) -> pd.DataFrame:
    """Reduce sub-daily observations to one row per day: the day's last.

    Two providers publish far more often than daily -- the Salt River Project
    every five minutes, Montana's StAGE service every quarter hour -- and the
    estimator downstream wants one figure per date. The day's last reading is
    that figure, the same choice the daily providers' own services make.

    **Sort on the observation time, never on the calendar day.** The obvious
    spelling normalizes first and then sorts, which leaves every reading in a
    day holding an identical sort key. `sort_values` is not stable by default,
    so `keep="last"` then returns an arbitrary reading of the day rather than
    its last: a two-day fetch of five-minute values was observed publishing an
    08:10 reading as the day's storage. The full timestamp orders the readings
    the way the day actually ran, and a stable sort keeps two readings that
    share one timestamp in the order the service sent them.

    Expects `observed_at` and `date` columns; returns only the published two.
    """
    return (frame.sort_values("observed_at", kind="stable")
                 .drop_duplicates("date", keep="last")
                 [["date", "storage_af"]].reset_index(drop=True))


def _get_srp_json(url: str, params: dict):
    """GET an SRP JSON response with the common bounded retry policy."""
    def read():
        response = SESSION.get(url, params=params, timeout=120,
                               headers={"Accept": "application/json"})
        response.raise_for_status()
        return response.json()
    return _retry_unreadable_body(read)


def fetch_srp_station_list() -> list[dict]:
    payload = _get_srp_json(SRP_STATIONS_URL, {"getLastReadings": "true"})
    if not isinstance(payload, list):
        raise ValueError("SRP station list is not an array")
    return payload


def validate_srp_station(row: dict, stations: list[dict]) -> None:
    station = next((item for item in stations
                    if item.get("stationId") == row["station_id"]), None)
    if station is None:
        raise ValueError(f"SRP station {row['station_id']} is missing")
    if not (station.get("reservoirDatas") or [{}])[0].get("isReservoirActive"):
        raise ValueError(f"SRP station {row['station_id']} is not active")
    measurement = next((item for item in station.get("measurements") or []
                        if item.get("measurementId") == row["measurement_id"]), None)
    if measurement is None or measurement.get("dataId") != row["data_id"] \
            or measurement.get("units") != "Acre-ft" \
            or measurement.get("displayName") != "Current Volume":
        raise ValueError(f"SRP station {row['station_id']} measurement changed")
    capacity = float((station.get("reservoirDatas") or [{}])[0]
                     .get("maxConservationStorage") or 0)
    if capacity != float(row["capacity"]["capacity_af"]):
        raise ValueError(f"SRP station {row['station_id']} full level changed")


def fetch_srp_series(measurement_id: int, history_data_id: str,
                     start: str, end: str) -> pd.DataFrame:
    """Fetch five-minute SRP storage and keep the last reading of each day."""
    payload = _get_srp_json(SRP_SERIES_URL, {
        "measurementId": measurement_id, "units": "Acre-ft",
        "startDate": dt.datetime.strptime(start, "%Y%m%d").date().isoformat(),
        "endDate": dt.datetime.strptime(end, "%Y%m%d").date().isoformat(),
    })
    readings = payload.get("timeSeriesData") if isinstance(payload, dict) else None
    if not isinstance(readings, list):
        raise ValueError("SRP history has no timeSeriesData array")
    rows = []
    for reading in readings:
        # SRP publishes explicit all-null rows for intervals with no reading.
        # They represent absence, not a changed measurement identity. A row
        # with any measurement value still has to pass every pinned check.
        if reading.get("readingValue") is None \
                and reading.get("dataId") is None \
                and reading.get("unit") is None \
                and reading.get("approval") is None \
                and reading.get("grade") is None:
            continue
        if reading.get("dataId") != history_data_id or reading.get("unit") != "Acre-ft":
            raise ValueError(f"SRP measurement {measurement_id} identity or unit changed")
        if not isinstance(reading.get("approval"), int) \
                or not isinstance(reading.get("grade"), int):
            raise ValueError(f"SRP measurement {measurement_id} quality fields changed")
        rows.append({"date": reading.get("readingDate"),
                     "storage_af": reading.get("readingValue")})
    if not rows:
        return pd.DataFrame({"date": pd.Series(dtype="datetime64[ns]"),
                             "storage_af": pd.Series(dtype="float64")})
    frame = pd.DataFrame(rows)
    frame["observed_at"] = pd.to_datetime(frame["date"], errors="coerce")
    frame["storage_af"] = pd.to_numeric(frame["storage_af"], errors="coerce")
    frame = frame.dropna(subset=["observed_at", "storage_af"])
    frame = frame[frame["storage_af"] >= 0]
    frame["date"] = frame["observed_at"].dt.normalize()
    frame = frame[frame["date"] <= local_today()]
    return reduce_to_daily_last(frame)


def _get_dnrc_json(params: dict) -> dict:
    def read():
        response = SESSION.get(DNRC_SERIES_URL, params=params, timeout=120)
        response.raise_for_status()
        payload = response.json()
        if payload.get("error"):
            raise ValueError(str(payload["error"]))
        return payload
    return _retry_unreadable_body(read)


def fetch_dnrc_series(sensor_id: str, start: str, end: str) -> pd.DataFrame:
    """Fetch the owner-operated StAGE storage series and reduce it by day."""
    start_day = dt.datetime.strptime(start, "%Y%m%d").date().isoformat()
    end_day = dt.datetime.strptime(end, "%Y%m%d").date().isoformat()
    rows, offset = [], 0
    while offset // 2000 < MAX_PAGES:
        payload = _get_dnrc_json({
            "f": "json",
            "where": (f"SensorID='{sensor_id}' AND Timestamp >= DATE '{start_day}' "
                      f"AND Timestamp <= DATE '{end_day}'"),
            "outFields": "SensorID,Timestamp,RecordedValue,GradeCode,ApprovalLevel",
            "orderByFields": "Timestamp ASC", "returnGeometry": "false",
            "resultOffset": offset, "resultRecordCount": 2000,
        })
        features = payload.get("features") or []
        for feature in features:
            reading = feature.get("attributes") or {}
            if reading.get("SensorID") != sensor_id:
                raise ValueError(f"DNRC sensor identity changed for {sensor_id}")
            # DNRC publishes an explicit row with all three measurement and
            # quality fields null for a gap. It is absence, not a malformed
            # measurement, and is dropped before validating usable rows.
            if reading.get("RecordedValue") is None:
                continue
            if not isinstance(reading.get("GradeCode"), int) \
                    or not isinstance(reading.get("ApprovalLevel"), int):
                raise ValueError(f"DNRC quality fields changed for {sensor_id}")
            rows.append({"date": reading.get("Timestamp"),
                         "storage_af": reading.get("RecordedValue")})
        if len(features) < 2000 and not payload.get("exceededTransferLimit"):
            break
        offset += len(features)
        if not features:
            break
    if offset // 2000 >= MAX_PAGES:
        raise RuntimeError(f"DNRC pagination exceeded {MAX_PAGES} pages")
    if not rows:
        return pd.DataFrame({"date": pd.Series(dtype="datetime64[ns]"),
                             "storage_af": pd.Series(dtype="float64")})
    frame = pd.DataFrame(rows)
    frame["observed_at"] = pd.to_datetime(frame["date"], unit="ms", utc=True,
                                          errors="coerce").dt.tz_localize(None)
    frame["storage_af"] = pd.to_numeric(frame["storage_af"], errors="coerce")
    frame = frame.dropna(subset=["observed_at", "storage_af"])
    frame["date"] = frame["observed_at"].dt.normalize()
    frame = frame[(frame["storage_af"] >= 0) & (frame["date"] <= local_today())]
    return reduce_to_daily_last(frame)


# --- U.S. Army Corps of Engineers: CWMS Data API -------------------------
#
# One national service, many offices. The Columbia Basin is published under
# the Northwestern Division's Pacific Northwest *region* (`NWDP`), not its
# districts, which is why the 2026-08-20 survey found it empty (see
# docs/WESTERN-SOURCE-CANDIDATES.md, the 2026-08-29 follow-up). A series is
# named `Location.Parameter.Type.Interval.Duration.Version`, and the roster
# commits the whole name beside the office: the version suffix says whose
# number it is, and choosing one by response order would let a published
# figure change with nobody deciding it should.
CWMS_BASE_URL = "https://cwms-data.usace.army.mil/cwms-data"
CWMS_TIMESERIES_URL = f"{CWMS_BASE_URL}/timeseries"
CWMS_CATALOG_URL = f"{CWMS_BASE_URL}/catalog/timeseries"
CWMS_LOCATIONS_URL = f"{CWMS_BASE_URL}/locations"
#: The API versions its JSON by the Accept header; version 2 is the shape
#: with `values` as `[epoch_ms, value, quality]` rows and a `next-page` token.
CWMS_ACCEPT = "application/json;version=2"
CWMS_UNIT = "ac-ft"
CWMS_PAGE_SIZE = 5000
#: Years per request. The service answers an eleven-year hourly range in
#: about three minutes and refuses a thirty-year one outright -- 408, 500
#: and 400 across nine of the twelve Columbia Basin locations when the
#: normals builder asked for 1991 through 2020, while the three locations
#: whose chosen series is daily answered the same range without complaint.
#: The limit is the number of readings, not the number of years, so the
#: range is split rather than the request retried: a refusal that large is
#: an answer about what the service will do, and asking again is asking the
#: same impossible question.
CWMS_WINDOW_YEARS = 5


def _get_cwms_json(url: str, params: dict):
    def read():
        response = SESSION.get(url, params=params, timeout=120,
                               headers={"Accept": CWMS_ACCEPT})
        response.raise_for_status()
        return response.json()
    return _retry_unreadable_body(read)


def fetch_cwms_series(office: str, timeseries: str, start: str, end: str) -> pd.DataFrame:
    """Fetch one Corps storage series in acre-feet and keep each day's last reading.

    The service stamps every value with an instant in UTC and names the
    series' own time zone in the response. A day is the day the water was
    measured where it stands (ADR-100 and the calendar rule in
    `pipeline/AGENTS.md`), so the instant is converted to that zone before
    the date is read from it; a reading at 23:00 Pacific belongs to that
    evening, not to the next morning in Greenwich.

    The range is asked for in windows of `CWMS_WINDOW_YEARS` rather than in
    one request, because an hourly series will not answer a range as long as
    the standard climate period.

    Nulls are gaps and are dropped. A response whose office, name or unit is
    not the one asked for is refused rather than read, because the roster
    pins all three and a silent substitution would publish someone else's
    number under this reservoir's name.
    """
    begin_day = dt.datetime.strptime(start, "%Y%m%d")
    final_day = dt.datetime.strptime(end, "%Y%m%d")
    rows: list[dict] = []
    zone = None
    window_start = begin_day
    while window_start <= final_day:
        window_end = min(
            window_start + dt.timedelta(days=365 * CWMS_WINDOW_YEARS), final_day)
        params: dict = {
            "office": office, "name": timeseries, "unit": CWMS_UNIT,
            "begin": window_start.strftime("%Y-%m-%dT00:00:00Z"),
            "end": window_end.strftime("%Y-%m-%dT23:59:59Z"),
            "page-size": CWMS_PAGE_SIZE,
        }
        pages = 0
        while pages < MAX_PAGES:
            payload = _get_cwms_json(CWMS_TIMESERIES_URL, params)
            pages += 1
            if payload.get("office-id") != office or payload.get("name") != timeseries:
                raise ValueError(
                    f"CWMS answered for a different series than {office}/{timeseries}")
            if payload.get("units") != CWMS_UNIT:
                raise ValueError(
                    f"CWMS unit changed for {timeseries}: {payload.get('units')!r}")
            zone = zone or payload.get("time-zone")
            for value in payload.get("values") or []:
                if not isinstance(value, list) or len(value) < 2 or value[1] is None:
                    continue
                rows.append({"epoch_ms": value[0], "storage_af": value[1]})
            token = payload.get("next-page")
            if not token:
                break
            params = {**params, "page": token}
        else:
            raise RuntimeError(f"CWMS pagination exceeded {MAX_PAGES} pages")
        window_start = window_end + dt.timedelta(days=1)
    if not rows:
        return pd.DataFrame({"date": pd.Series(dtype="datetime64[ns]"),
                             "storage_af": pd.Series(dtype="float64")})
    frame = pd.DataFrame(rows)
    # A reviewed exclusion is applied where Corps readings are read (ADR-116),
    # matched on the UTC instant the service writes and the raw value.
    location = timeseries.split(".", 1)[0]
    if CWMS_EXCLUDED_READINGS.get(location):
        instants = pd.to_datetime(frame["epoch_ms"], unit="ms", utc=True, errors="coerce")
        gone = [None if pd.isna(instant) else excluded_reading(
                    location, instant.isoformat(), reading, CWMS_EXCLUDED_READINGS)
                for instant, reading in zip(instants, frame["storage_af"])]
        dropped = [found for found in gone if found is not None]
        if dropped:
            print(f"  {location}: {len(dropped)} reviewed reading(s) excluded (ADR-116)")
            for record in dropped:
                print(f"    {record['stamp']}  {record['value']:,.2f} acre-feet  "
                      f"{record['issue_url']}")
            frame = frame[[found is None for found in gone]].reset_index(drop=True)
    observed = pd.to_datetime(frame["epoch_ms"], unit="ms", utc=True, errors="coerce")
    if zone:
        try:
            observed = observed.dt.tz_convert(zone)
        except (TypeError, ValueError):
            pass
    frame["observed_at"] = observed.dt.tz_localize(None)
    frame["storage_af"] = pd.to_numeric(frame["storage_af"], errors="coerce")
    frame = frame.dropna(subset=["observed_at", "storage_af"])
    frame["date"] = frame["observed_at"].dt.normalize()
    # Bounded by what the caller asked for, not by what the windows returned.
    # The instants are stamped in UTC and read in the series' own zone, so
    # the first reading of a requested range belongs to the evening before
    # it: asking for 1991 through 2020 otherwise puts one reading from 1990
    # into a standard-period normal.
    frame = frame[(frame["date"] >= pd.Timestamp(begin_day))
                  & (frame["date"] <= pd.Timestamp(final_day))
                  & (frame["storage_af"] >= 0) & (frame["date"] <= local_today())]
    return reduce_to_daily_last(frame)


# --- Central Arizona Project: Lake Pleasant operations endpoint ------------
#
# One reservoir, one endpoint, one current record (ADR-104). The service
# behind CAP's public Lake Pleasant graphic answers a bare GET with the
# present elevation, volume in acre-feet, surface area and a record time; it
# holds no history and addresses nothing by date or id, so the pipeline keeps
# what it has read in the dense-history cache and the series grows from the
# day of admission. Identity is the endpoint itself: the roster pins its
# path, and a response missing the pinned fields is refused rather than read.
CAP_BASE_URL = "https://azr-prod-rsg-dmz-app-waterqualityweb.azurewebsites.net"
CAP_LAKE_PLEASANT_URL = f"{CAP_BASE_URL}/api/opslakepleasant"
#: CAP stamps `RecordTime` in Arizona's own clock, which does not observe
#: daylight saving; the zone name says exactly that.
CAP_TIME_ZONE = "America/Phoenix"


def _get_cap_json(url: str) -> dict:
    def read():
        response = SESSION.get(url, timeout=60, headers={"Accept": "application/json"})
        response.raise_for_status()
        payload = response.json()
        if not isinstance(payload, dict):
            raise ValueError("CAP answered something other than one record")
        return payload
    return _retry_unreadable_body(read)


def fetch_cap_reading(url: str = CAP_LAKE_PLEASANT_URL) -> pd.DataFrame:
    """The one current CAP storage reading, as a one-row daily frame.

    The volume field is the reading and the record time is its date, read
    in Arizona's clock. A record with no volume, a volume that is not a
    number, or a time that does not parse is a changed service rather than
    a gap, and is refused so the roster's identity check fails loudly.
    """
    payload = _get_cap_json(url)
    for field in ("LP_Volume", "RecordTime", "LP_Elev", "LP_PercentFull"):
        if field not in payload:
            raise ValueError(f"CAP record is missing {field}")
    volume = pd.to_numeric(payload.get("LP_Volume"), errors="coerce")
    observed = pd.to_datetime(payload.get("RecordTime"), errors="coerce")
    if pd.isna(volume) or pd.isna(observed) or volume < 0:
        raise ValueError("CAP record carries no usable volume or time")
    frame = pd.DataFrame({"observed_at": [observed], "storage_af": [float(volume)]})
    frame["date"] = frame["observed_at"].dt.normalize()
    frame = frame[frame["date"] <= local_today()]
    return reduce_to_daily_last(frame)
