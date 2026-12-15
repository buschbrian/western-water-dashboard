"""The compact snow index names each reading's calendar date."""

import datetime as dt

from tools import build_assistant_indexes as builder


def test_a_site_reading_carries_its_date_and_not_its_position():
    dates = ["2026-12-12", "2026-12-13", "2026-12-14"]
    site = {"series_days": [0, 1, 2], "series_values": [4.4, 4.5, None],
            "series_normals": [7.0, 7.2, 7.4]}
    assert builder.latest_value(site, dates) == {
        "date": "2026-12-13", "snow_water_equivalent_inches": 4.5, "normal_inches": 7.2}


def test_a_site_with_no_reading_has_no_date():
    assert builder.latest_value({"series_days": [0], "series_values": [None]}, ["2026-12-12"]) == {
        "date": None, "snow_water_equivalent_inches": None, "normal_inches": None}


def test_the_committed_sources_date_every_site_as_the_snowpack_payload_does():
    latest = {site["station"]: site["latest_date"] for site in builder.read("snowpack.json")["sites"]}
    for site in builder.snow_index()["sites"]:
        if site["date"] is not None:
            dt.date.fromisoformat(site["date"])
            assert site["date"] == latest[site["station"]], site["station"]
