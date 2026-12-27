# /// script
# requires-python = ">=3.10"
# dependencies = []
# ///
"""Download the source data for the flood clocks. Finished files are skipped, so it is safe to run again.

uv run fetch.py                     gauges, basins, reports and the four Paria terrain tiles (about 2 GB at most)
uv run fetch.py gauges              one part: gauges, basins, reports, terrain
uv run fetch.py terrain-all         10 m terrain for the rest of southern Utah (about 4.5 GB more)
uv run fetch.py rain 2023-08-13     radar rain for one flood day and the day before (about 80 MB), October 2020 or later

Uses the same USGS key as the Western Water Dashboard, from the environment variable USGS_API_KEY.
If that is not set, it asks once and keeps the key in memory only. Without a key, USGS allows about 50 requests an hour.
"""
import csv, datetime as dt, getpass, gzip, io, json, os, re, shutil, sys, time
import urllib.error, urllib.parse, urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
SRC = Path(os.environ.get("FLOOD_CLOCKS", HERE)) / "source"
CFG = json.loads((HERE / "config.json").read_text())
API = os.environ.get("USGS_API_BASE", "https://api.waterdata.usgs.gov/ogcapi/v1")
S3 = "https://prd-tnm.s3.amazonaws.com/StagedProducts/Elevation/13/TIFF/current/{0}/USGS_13_{0}.tif"
NCEI = "https://www.ncei.noaa.gov/pub/data/swdi/stormevents/csvfiles/"
NLDI = "https://api.water.usgs.gov/nldi/linked-data/nwissite/USGS-{}/basin?f=json"
MRMS = "https://noaa-mrms-pds.s3.amazonaws.com/CONUS/RadarOnly_QPE_15M_00.00/{0:%Y%m%d}/MRMS_RadarOnly_QPE_15M_00.00_{0:%Y%m%d-%H%M%S}.grib2.gz"
UTC = dt.timezone.utc


def opened(url, headers=None, tries=6):
    """Open a URL. Waits out rate limits and server errors; any other refusal stops."""
    h = {"User-Agent": "flood-clocks (personal research)"} | (headers or {})
    if url.startswith(API) and os.environ.get("USGS_API_KEY"):
        h["X-Api-Key"] = os.environ["USGS_API_KEY"]
    for i in range(tries):
        try:
            return urllib.request.urlopen(urllib.request.Request(url, headers=h), timeout=120)
        except urllib.error.HTTPError as e:
            if e.code not in (429, 500, 502, 503, 504) or i == tries - 1:
                raise
            after = e.headers.get("Retry-After", "")
            wait = int(after) if after.isdigit() else (900 if e.code == 429 else 2 ** i * 3)
            print(f"  {e.code}, waiting {wait} s", flush=True)
        except (urllib.error.URLError, TimeoutError):
            if i == tries - 1:
                raise
            wait = 2 ** i * 3
        time.sleep(wait)


def get(url, headers=None):
    with opened(url, headers) as r:
        return r.read()


def save(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    part = path.with_name(path.name + ".part")
    part.write_bytes(data)
    part.replace(path)


def readings(site, a, b):
    """Every flow reading from a up to b, following the service's pages."""
    q = dict(f="json", skipGeometry="true", monitoring_location_id=f"USGS-{site}", parameter_code="00060",
             time=f"{a:%Y-%m-%dT%H:%M:%SZ}/{b:%Y-%m-%dT%H:%M:%SZ}", limit=50000)
    url, rows = f"{API}/collections/continuous/items?" + urllib.parse.urlencode(q), []
    while url:
        page = json.loads(get(url))
        for f in page["features"]:
            p = f["properties"]
            rows.append((p["time"], p["value"], p.get("approval_status") or "", p.get("time_series_id") or ""))
        url = next((k["href"] for k in page.get("links", []) if k.get("rel") == "next"), None) if page["features"] else None
    return rows


def key():
    if os.environ.get("USGS_API_KEY", "").strip():
        print("USGS key: found on this computer", flush=True)
        return
    k = getpass.getpass("USGS key (hidden; press Enter to go without): ").strip() if sys.stdin.isatty() else ""
    if k:
        os.environ["USGS_API_KEY"] = k
    print("USGS key: " + ("using it for this run only" if k else "none, so this will be slow"), flush=True)


def gauges():
    key()
    now = dt.datetime.now(UTC)
    for site, name in CFG["gauges"].items():
        for y in range(CFG["first_year"], now.year + 1):
            out = SRC / f"gauge/{site}_{y}.csv"
            if out.exists() and (y < now.year or time.time() - out.stat().st_mtime < 86400):
                continue
            a = dt.datetime(y, 1, 1, tzinfo=UTC)
            b = min(dt.datetime(y, 12, 31, 23, 59, 59, tzinfo=UTC), now)
            rows = sorted(set(readings(site, a, b)))
            s = io.StringIO()
            w = csv.writer(s, lineterminator="\n")
            w.writerow(["time", "cfs", "status", "series"])
            w.writerows(rows)
            save(out, s.getvalue().encode())
            print(f"gauge {site} {y}: {len(rows):,} readings  {name}", flush=True)
        if not any(p.stat().st_size > 100 for p in (SRC / "gauge").glob(f"{site}_*.csv")):
            for p in (SRC / "gauge").glob(f"{site}_*.csv"):
                p.unlink()
            sys.exit(f"No readings at all for {site}: the service may have changed.")


def basins():
    for site in CFG["gauges"]:
        out = SRC / f"basin/{site}.geojson"
        if not out.exists():
            d = get(NLDI.format(site))
            assert json.loads(d)["features"], f"no drainage for {site}"
            save(out, d)
            print(f"drainage {site}", flush=True)


def reports():
    """Flash flood reports from NOAA Storm Events. Places and times are approximate."""
    names = re.findall(r'href="(StormEvents_details-ftp_v1\.0_d(\d{4})_c(\d+)\.csv\.gz)"', get(NCEI).decode())
    newest = {}
    for n, y, c in names:
        if int(y) >= CFG["first_year"] and c > newest.get(y, ("", ""))[1]:
            newest[y] = (n, c)
    assert newest, "the Storm Events folder listing was not understood"
    rows, head = [], None
    for y, (n, _) in sorted(newest.items()):
        out = SRC / "reports" / n
        if not out.exists():
            save(out, get(NCEI + n))
        r = csv.DictReader(io.StringIO(gzip.decompress(out.read_bytes()).decode("utf-8", "replace")))
        head = head or r.fieldnames
        rows += [x for x in r if x["EVENT_TYPE"] == "Flash Flood" and x["STATE"] in CFG["report_states"]]
    s = io.StringIO()
    w = csv.DictWriter(s, head, extrasaction="ignore", lineterminator="\n")
    w.writeheader()
    w.writerows(rows)
    save(SRC / "reports/flash_floods.csv", s.getvalue().encode())
    print(f"reports: {len(rows):,} flash floods, {min(newest)} to {max(newest)}", flush=True)


def big(url, out):
    """Resumable download, checked against the size the server gives."""
    out.parent.mkdir(parents=True, exist_ok=True)
    part = out.with_name(out.name + ".part")
    with opened(url) as r:
        size = int(r.headers["Content-Length"])
    free = shutil.disk_usage(out.parent).free / 1e9
    if free - size / 1e9 < CFG["min_free_gb"]:
        sys.exit(f"Stopped: {free:.0f} GB free, and this file would leave less than {CFG['min_free_gb']} GB.")
    for _ in range(8):
        have = part.stat().st_size if part.exists() else 0
        if have >= size:
            break
        try:
            with opened(url, {"Range": f"bytes={have}-"}) as r, open(part, "ab" if r.status == 206 else "wb") as w:
                shutil.copyfileobj(r, w, 1 << 20)
        except OSError as e:
            print(f"  {e!r}, continuing", flush=True)
            time.sleep(5)
    if part.stat().st_size != size:
        part.unlink()
        sys.exit(f"{out.name}: wrong size. Run again.")
    part.replace(out)


def terrain(tiles=None):
    for t in tiles or CFG["tiles_paria"]:
        name = f"USGS_13_{t}.tif"
        out = SRC / "dem10" / name
        have = HERE.parent / "zion-flood/source/dem10" / name     # reuse, never copy
        if out.exists() or have.exists():
            print(f"terrain {t}: already here", flush=True)
            continue
        big(S3.format(t), out)
        print(f"terrain {t}: {out.stat().st_size / 1e6:.0f} MB", flush=True)


def rain(day):
    a = dt.datetime.fromisoformat(day).replace(tzinfo=UTC) - dt.timedelta(days=1)
    got = missing = 0
    for i in range(1, 60 * 4 + 1):                # 60 hours: the day before, the day, and its evening in Utah
        t = a + dt.timedelta(minutes=15 * i)
        url = MRMS.format(t)
        out = SRC / f"rain/{day}" / url.rsplit("/", 1)[1]
        if out.exists():
            got += 1
            continue
        try:
            save(out, get(url))
            got += 1
        except urllib.error.HTTPError as e:
            if e.code != 404:
                raise
            missing += 1
    print(f"rain {day}: {got} files, {missing} missing", flush=True)


if __name__ == "__main__":
    a = sys.argv[1:] or ["all"]
    if a[0] == "rain" and len(a) == 2:
        rain(a[1])
    elif a[0] == "terrain-all":
        terrain(CFG["tiles_rest"])
    elif a[0] in ("gauges", "basins", "reports", "terrain"):
        globals()[a[0]]()
    elif a[0] == "all":
        bad = []
        for part in (gauges, basins, reports, terrain):
            try:
                part()
            except (Exception, SystemExit) as e:
                bad.append(part.__name__)
                print(f"{part.__name__} FAILED: {e!r}", flush=True)
        sys.exit(f"Not finished: {', '.join(bad)}. Run again." if bad else 0)
    else:
        sys.exit(__doc__)
