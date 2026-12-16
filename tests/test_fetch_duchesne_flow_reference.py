"""The Duchesne reference writer's arithmetic, without the network."""

import datetime as dt
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from tools import fetch_duchesne_flow_reference as F  # noqa: E402


def page(*rows):
    return {"features": [{"properties": {
        "time": day, "value": value, "approval_status": status,
        "parameter_code": "00060", "statistic_id": "00003"}} for day, value, status in rows]}


def whole_year(year, value="10"):
    start = dt.date(year - 1, 10, 1)
    count = (dt.date(year, 9, 30) - start).days + 1
    return [((start + dt.timedelta(n)).isoformat(), value, "Approved") for n in range(count)]


def test_approval_codes_follow_each_day():
    assert F.parse_approval(page(("1991-10-01", "312", "Approved"),
                                 ("1991-10-02", "5", "Provisional"),
                                 ("1991-10-03", "5", None))) == {
        dt.date(1991, 10, 1): "A", dt.date(1991, 10, 2): "P", dt.date(1991, 10, 3): ""}


def test_a_run_reads_every_page_and_never_drops_a_stored_year(tmp_path, monkeypatch, capsys):
    path = tmp_path / "flow.json"
    monkeypatch.setattr(F, "ROOT", tmp_path)
    monkeypatch.setattr(F, "OUTPUT_PATH", path)
    monkeypatch.setattr(F, "daily_flow_pages",
                        lambda site: iter([page(*whole_year(1991)), page(*whole_year(1992, "20"))]))
    assert F.main() == 0
    written = path.read_text()
    assert {year: entry["mean_cfs"] for year, entry in
            json.loads(written)["water_years"].items()} == {"1991": 10.0, "1992": 20.0}

    monkeypatch.setattr(F, "daily_flow_pages", lambda site: iter([page(*whole_year(1992))]))
    assert F.main() == 1
    assert path.read_text() == written
    assert "[1991]" in capsys.readouterr().err


def test_reference_keeps_whole_water_years_with_their_approval_counts():
    start = dt.date(1990, 10, 1)
    days = {start + dt.timedelta(n): 10.0 for n in range(365)}
    days[dt.date(1991, 10, 1)] = 99.0
    approval = {day: "A" for day in days}
    approval[dt.date(1991, 9, 30)] = "P"
    reference = F.build_reference(days, approval, "2026-10-31T00:00:00Z", "https://x")
    assert list(reference["water_years"]) == ["1991"]
    assert reference["water_years"]["1991"] == {
        "mean_cfs": 10.0, "days": 365, "approved_days": 364, "provisional_days": 1}
