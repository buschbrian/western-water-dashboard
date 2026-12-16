"""Store the Duchesne River near Randlett (09302000) yearly flow.

It writes the mean discharge of every complete water year to
`data/reference/duchesne-09302000-water-year-flow.json`, which
`tools/build_gauge_review.py` reads for any year the daily service lacks.

    .venv/bin/python tools/fetch_duchesne_flow_reference.py

It first read the legacy USGS WaterServices (2026-10-31, K2), because the OGC v1
daily service then held this gauge only from 2026-07-15. By 2026-12-15 v1 held it
from 1942, with the same values, so this reads v1 and can be run again; the
legacy service shuts down on 2027-02-22. A reply that lacks a water year the
committed file holds is refused, because v1 has served this gauge in part before.
Keyless; `USGS_API_KEY` is sent when the environment holds it.

The file holds one mean a water year, not the daily series: the worksheet's
yearly mean flow is the only thing that reads it, and 84 means are
12 kB where 31,000 days would be about 400 kB. The count of approved ('A') and
provisional ('P') days in each year stays beside the mean, so the approval
status of each figure is not lost.
"""

from __future__ import annotations

import datetime as dt
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))

from build_gauge_review import (  # noqa: E402
    DAILY_MEAN_STATISTIC, DISCHARGE_PARAMETER, annual_means_from_daily,
    daily_flow_pages, daily_flow_url, load_flow_reference, parse_daily_flow)

SITE = "09302000"
OUTPUT_PATH = ROOT / "data" / "reference" / "duchesne-09302000-water-year-flow.json"
APPROVAL = {"Approved": "A", "Provisional": "P"}


def parse_approval(payload: dict) -> dict[dt.date, str]:
    """Each day's approval code: 'A', 'P', or '' when unstated."""
    codes: dict[dt.date, str] = {}
    for feature in payload.get("features") or []:
        properties = feature.get("properties") or {}
        try:
            day = dt.date.fromisoformat(properties["time"])
        except (KeyError, TypeError, ValueError):
            continue
        codes[day] = APPROVAL.get(properties.get("approval_status"), "")
    return codes


def build_reference(days: dict[dt.date, float], approval: dict[dt.date, str],
                    fetched_at: str, url: str) -> dict:
    means = annual_means_from_daily(days)
    years = {}
    for year in sorted(means):
        in_year = [d for d in days if d.year + (d.month >= 10) == year]
        years[str(year)] = {
            "mean_cfs": means[year],
            "days": len(in_year),
            "approved_days": sum(approval.get(d) == "A" for d in in_year),
            "provisional_days": sum(approval.get(d) == "P" for d in in_year),
        }
    return {
        "site": SITE,
        "site_name": "DUCHESNE RIVER NEAR RANDLETT, UT",
        "source": "U.S. Geological Survey Water Data OGC API, daily values",
        "source_url": url,
        "fetched_at": fetched_at,
        "parameter_code": DISCHARGE_PARAMETER,
        "parameter": "Discharge, cubic feet per second",
        "statistic_code": DAILY_MEAN_STATISTIC,
        "statistic": "Daily mean",
        "approval_codes": {"A": "approved for publication", "P": "provisional"},
        "rule": "mean of the daily means in a water year (1 October to 30 "
                "September), kept only when every day of the year has a "
                "value; the same rule as annual_means_from_daily in "
                "tools/build_gauge_review.py",
        "range": {"first_day": min(days).isoformat(), "last_day": max(days).isoformat()},
        "water_years": years,
    }


def main() -> int:
    days: dict[dt.date, float] = {}
    approval: dict[dt.date, str] = {}
    for payload in daily_flow_pages(SITE):
        days.update(parse_daily_flow(payload))
        approval.update(parse_approval(payload))
    if not days:
        print("no daily values returned; nothing written", file=sys.stderr)
        return 1
    fetched_at = dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    reference = build_reference(days, approval, fetched_at, daily_flow_url(SITE))
    kept = load_flow_reference(OUTPUT_PATH).get(SITE, {})
    missing = sorted(set(kept) - {int(year) for year in reference["water_years"]})
    if missing:
        print(f"the reply lacks stored water years {missing}; nothing written", file=sys.stderr)
        return 1
    OUTPUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT_PATH.write_text(json.dumps(reference, indent=2) + "\n", encoding="utf-8")
    print(f"{len(days)} days, {len(reference['water_years'])} complete water years "
          f"({min(reference['water_years'])}-{max(reference['water_years'])}) "
          f"-> {OUTPUT_PATH.relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
