"""Tests for refresh_reservoirs.py, run against synthetic series.

Deliberately does not touch the network: RISE is slow, rate-limited and
occasionally wrong, and none of that should decide whether CI is green.
_get_json is stubbed where the HTTP path itself is under test.

Run with `pytest tests/` or directly with `python tests/test_refresh.py`.
"""

import gzip
import json
import random
import sys
from pathlib import Path

import numpy as np
import pandas as pd
import pytest
import requests

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import huc  # noqa: E402
import refresh_reservoirs as R  # noqa: E402
from pipeline.constants import LOW_WINDOW_DAYS  # noqa: E402

# The provider adapters live in `pipeline.providers`, re-exported through R.
# A stub has to replace the name the fetcher actually calls, so these tests
# patch `R.providers._get_json` rather than `R._get_json` -- patching the
# re-exported copy would leave the fetcher calling the real service.
PROVIDERS = R.providers


# A fixed day, not the clock. Seasonal windows reach seven days either side,
# so a real date after 24 December reaches into next January, and a series
# that starts on 1 June of this year is empty before June.
TODAY = pd.Timestamp("2026-10-15")


def test_committed_payload_uses_the_current_structure_version():
    """The checked file and the writer must advertise the same contract."""
    root = Path(__file__).resolve().parent.parent
    payload = json.loads((root / "reservoirs.json").read_text())
    assert payload["schema_version"] == R.RESERVOIR_SCHEMA_VERSION


def synthetic_series(stale_days: int = 0, start: str = "2015-01-01",
                     seed: int = 7, with_nulls: bool = False) -> pd.DataFrame:
    """A seasonal, gently declining daily storage series through today-stale_days."""
    rng = np.random.default_rng(seed)
    idx = pd.date_range(start, TODAY - pd.Timedelta(days=stale_days), freq="D")
    doy = idx.day_of_year.to_numpy()
    base = 50000 + 20000 * np.sin((doy - 100) / 365 * 2 * np.pi)
    trend = np.linspace(0, -12000, len(idx))
    values = base + trend + rng.normal(0, 300, len(idx))

    rows = [{"dateTime": d.isoformat(), "result": float(v)} for d, v in zip(idx, values)]
    if with_nulls:
        rows[-1]["result"] = None                 # trailing null
        rows[-2]["result"] = None
        rows.append(dict(rows[-1]))               # duplicate date, also null
    return _clean(rows)


def _clean(rows: list[dict]) -> pd.DataFrame:
    """Mirror of fetch_rise_series' cleaning, minus the HTTP."""
    df = pd.DataFrame(rows)
    df["date"] = pd.to_datetime(df["dateTime"], format="mixed", utc=True) \
                   .dt.tz_localize(None).dt.normalize()
    df["storage_af"] = pd.to_numeric(df["result"], errors="coerce")
    df = df.dropna(subset=["storage_af"])
    df = df[df["date"] <= TODAY]
    df = df.sort_values("date").drop_duplicates(subset="date", keep="last")
    return df[["date", "storage_af"]].reset_index(drop=True)


# --- cleaning -------------------------------------------------------------

def test_trailing_nulls_and_duplicate_dates_are_dropped():
    """A trailing null used to become the 'latest' reading and NaN every metric."""
    df = synthetic_series(with_nulls=True)
    assert df["storage_af"].notna().all()
    assert df["date"].is_unique


# --- headline metrics -----------------------------------------------------

def test_summarize_produces_a_complete_json_serializable_record():
    rec = R.summarize("Testwater", 999, 40.0, -111.0, synthetic_series(), TODAY)
    json.dumps(rec)  # no NaN/Infinity may leak into the output
    assert rec["days_stale"] == 0
    assert rec["is_stale"] is False
    assert rec["fetch_ok"] is True
    assert 0 <= rec["pct_of_record_max"] <= 100
    assert 0 <= rec["seasonal_percentile"] <= 100
    assert rec["change_30d_af"] is not None
    assert rec["change_365d_af"] is not None
    assert rec["pct_of_seasonal_normal"] is not None
    assert rec["peak_this_year_date"] is not None
    assert len(rec["monthly"]) == 12
    assert all(m["mean_af"] is not None for m in rec["monthly"])
    assert rec["monthly"][0]["normal_af"] is not None


def test_stale_series_is_flagged():
    rec = R.summarize("Frozen", 998, 40.0, -111.0, synthetic_series(stale_days=11), TODAY)
    assert rec["days_stale"] == 11
    assert rec["is_stale"] is True


def test_fresh_boundary_is_not_flagged():
    rec = R.summarize("Edge", 997, 40.0, -111.0,
                      synthetic_series(stale_days=R.STALE_AFTER_DAYS), TODAY)
    assert rec["is_stale"] is False


def test_monthly_source_uses_monthly_freshness_and_provenance():
    idx = pd.date_range("2015-01-31", TODAY - pd.offsets.MonthEnd(1), freq="ME")
    df = pd.DataFrame({"date": idx, "storage_af": np.linspace(5000, 4000, len(idx))})
    rec = R.summarize(
        "Monthly", None, 40.0, -111.0, df, TODAY,
        {"capacity_af": 10000, "capacity_basis": "awdb_reservoir_metadata"},
        source_key="awdb", source_label="USDA NRCS AWDB",
        data_frequency="monthly", stale_after_days=R.AWDB_MONTHLY_STALE_AFTER_DAYS,
        change_tolerance_days=45, source_station_id="TEST:UT:BOR")
    assert rec["source_key"] == "awdb"
    assert rec["source_station_id"] == "TEST:UT:BOR"
    assert rec["data_frequency"] == "monthly"
    assert rec["change_7d_af"] is None
    assert rec["change_30d_af"] is not None
    assert rec["is_stale"] is False


# --- metric corrections ---------------------------------------------------

def test_seasonal_percentile_excludes_the_current_year():
    """A record low for this week must be able to read as 0.

    When the current year was part of the comparison population, the value
    was being compared against itself, so the floor was above zero no matter
    how bad the year got.
    """
    idx = pd.date_range("2015-01-01", TODAY, freq="D")
    # Every prior year sits at 1000; the current year collapses to 10.
    values = np.where(idx.year < TODAY.year, 1000.0, 10.0)
    series = pd.Series(values, index=idx)
    assert R.seasonal_percentile(series, TODAY, 10.0) == 0.0


def test_seasonal_percentile_is_none_without_prior_years():
    """A first-year reservoir has nothing to rank against; say so, don't invent."""
    idx = pd.date_range(f"{TODAY.year}-01-01", TODAY, freq="D")
    series = pd.Series(np.linspace(100, 50, len(idx)), index=idx)
    assert np.isnan(R.seasonal_percentile(series, TODAY, 50.0))

    df = pd.DataFrame({"date": idx, "storage_af": series.to_numpy()})
    rec = R.summarize("Brand New", 996, 40.0, -111.0, df, TODAY)
    assert rec["seasonal_percentile"] is None
    assert rec["seasonal_normal_af"] is None
    assert rec["seasonal_sample_years"] == 0
    json.dumps(rec)


def test_seasonal_normal_uses_prior_years_only():
    """The normal is a climatology; this year must not drag it down."""
    idx = pd.date_range("2015-01-01", TODAY, freq="D")
    values = np.where(idx.year < TODAY.year, 1000.0, 10.0)
    series = pd.Series(values, index=idx)
    df = pd.DataFrame({"date": idx, "storage_af": series.to_numpy()})
    rec = R.summarize("Collapsed", 995, 40.0, -111.0, df, TODAY)
    assert rec["seasonal_normal_af"] == 1000.0
    assert rec["pct_of_seasonal_normal"] == 1.0
    assert rec["seasonal_sample_years"] == TODAY.year - 2015


def test_seasonal_window_wraps_correctly_across_a_leap_year():
    """The wrap-around used a flat 365, shifting the window in leap years."""
    idx = pd.date_range("2024-12-20", "2025-01-10", freq="D")  # 2024 is a leap year
    series = pd.Series(1.0, index=idx)
    window = R.seasonal_window(series, pd.Timestamp("2025-01-01"), window_days=3)
    assert set(window.index.date) == {
        d.date() for d in pd.date_range("2024-12-29", "2025-01-04", freq="D")
    }


# --- one calendar date, one position in every year -------------------------

def test_the_same_calendar_date_matches_in_every_year():
    """A window centred on 19 August must hold every 19 August.

    It did not. `dayofyear` makes 19 August day 231 in an ordinary year and
    232 in a leap year, so a zero-width window centred on 19 August 2026
    excluded 19 August 2024 outright, and a seven-day one was centred on 18
    August for every leap year in the record. Every date after February was
    affected, which is most of the year and all of the melt season.
    """
    dates = pd.DatetimeIndex(
        [f"{year}-08-19" for year in range(2015, 2027)])
    series = pd.Series(1.0, index=dates)
    window = R.seasonal_window(series, pd.Timestamp("2026-08-19"), window_days=0)
    assert set(window.index.date) == set(dates.date)


def test_the_canonical_year_is_the_same_length_every_year():
    """Every year has 365 positions, which is what makes the wrap one constant."""
    for year in (2023, 2024, 2100, 2000):
        days = pd.date_range(f"{year}-01-01", f"{year}-12-31", freq="D")
        positions = R.canonical_day(days)
        assert positions.min() == 1
        assert positions.max() == R.CANONICAL_YEAR_DAYS


def test_february_29_takes_february_28s_position():
    """It has to take one. Nothing is dropped and nothing else moves."""
    leap = pd.DatetimeIndex(["2024-02-28", "2024-02-29", "2024-03-01"])
    positions = R.canonical_day(leap)
    assert positions[0] == positions[1], "29 February shares 28 February's slot"
    assert positions[2] == positions[0] + 1, "1 March is still the next position"

    # And both February days reach a window centred on 28 February.
    series = pd.Series([1.0, 2.0, 3.0], index=leap)
    window = R.seasonal_window(series, pd.Timestamp("2026-02-28"), window_days=0)
    assert sorted(window.to_numpy().tolist()) == [1.0, 2.0]


def test_a_single_timestamp_and_an_index_agree():
    """The two forms are one rule; a reader of either must get the same answer."""
    dates = pd.date_range("2024-01-01", "2025-12-31", freq="D")
    from_index = R.canonical_day(dates)
    for offset in (0, 58, 59, 60, 200, 365, 366, 500):
        moment = dates[offset]
        assert R.canonical_day(moment) == from_index[offset], str(moment.date())


def test_the_normal_table_is_read_at_the_position_it_was_built_at():
    """The table and the lookup were one day apart for most of the year.

    The table was built by iterating a leap year and read by `dayofyear`, so
    entry 231 was built from 18 August and read for every 19 August in an
    ordinary year. Built here from a flat series so the medians cannot hide a
    shift, and checked on the position rather than the value.
    """
    import tools.build_normal_baselines as B
    index = pd.date_range("1991-01-01", "2020-12-31", freq="D")
    # A ramp, so every position has a different value and an off-by-one shows.
    series = pd.Series(range(len(index)), index=index, dtype="float64")
    table = B.day_of_year_normals(series)

    for date in ("2026-08-19", "2026-03-01", "2026-12-31", "2026-01-01"):
        moment = pd.Timestamp(date)
        day = R.canonical_day(moment)
        expected = R.annual_seasonal_values(series, moment).median()
        assert table["median_af"][day] == round(float(expected), 2), date


def test_seasonal_window_default_comes_from_the_published_constant():
    idx = pd.date_range("2025-06-01", "2025-06-30", freq="D")
    series = pd.Series(1.0, index=idx)
    default_window = R.seasonal_window(series, pd.Timestamp("2026-06-15"))
    explicit_window = R.seasonal_window(
        series, pd.Timestamp("2026-06-15"), R.SEASONAL_WINDOW_DAYS)
    pd.testing.assert_series_equal(default_window, explicit_window)


def test_normal_period_follows_the_configured_start_and_run_year():
    assert R.normal_period(pd.Timestamp("2026-08-14")) == {
        "start_year": pd.Timestamp(R.START_DATE).year,
        "end_year": 2025,
    }


def test_local_today_is_mountain_time():
    """days_stale is compared against local dates, so today must be local too."""
    expected = pd.Timestamp.now(R.LOCAL_TZ).normalize().tz_localize(None)
    assert R.local_today() == expected


# --- capacity -------------------------------------------------------------

def test_capacity_produces_percent_full():
    capacity = {"capacity_af": 200000.0, "capacity_basis": "normal_storage"}
    idx = pd.date_range("2015-01-01", TODAY, freq="D")
    series = np.full(len(idx), 100000.0)
    df = pd.DataFrame({"date": idx, "storage_af": series})
    rec = R.summarize("Halffull", 1, 40.0, -111.0, df, TODAY, capacity)
    assert rec["capacity_af"] == 200000.0
    assert rec["capacity_basis"] == "normal_storage"
    assert rec["pct_of_capacity"] == 50.0
    # record max is the observed series, so the two denominators differ
    assert rec["pct_of_record_max"] == 100.0
    json.dumps(rec)


def test_missing_capacity_is_null_not_guessed():
    """No capacity must mean no percent-full, not a silent fallback number."""
    rec = R.summarize("Unknown", 1, 40.0, -111.0, synthetic_series(), TODAY, None)
    assert rec["capacity_af"] is None
    assert rec["pct_of_capacity"] is None
    assert rec["pct_of_record_max"] is not None
    json.dumps(rec)


# --- a partial refresh and a removed reservoir (ADR-113) -------------------

def previous_payload() -> dict:
    return {
        "LRA": {"name": "Leroy Anderson", "source_key": "cdec", "source_station_id": "LRA"},
        "SHA": {"name": "Shasta", "source_key": "cdec", "source_station_id": "SHA"},
        "509": {"name": "Lake Powell", "source_key": "rise", "source_station_id": "509"},
        "old": {"name": "Legacy row", "source_station_id": "old"},
    }


def test_a_partial_refresh_keeps_the_sources_it_did_not_read():
    """The reason the merge exists: one slow feed must not empty the map."""
    kept = R.carry_unrefreshed(previous_payload(), {"SHA"}, "cdec")
    assert sorted(r["name"] for r in kept) == ["Lake Powell", "Legacy row"]


def test_a_partial_refresh_does_not_republish_a_withheld_reservoir():
    """A reviewed removal must not depend on which command someone ran.

    `--source cdec` never fetches a station the California roster no longer
    names, so without this the reservoir republishes itself out of the last
    payload and a withholding under ADR-113 silently does nothing.
    """
    kept = R.carry_unrefreshed(previous_payload(), {"SHA"}, "cdec")
    assert "Leroy Anderson" not in [r["name"] for r in kept]


def test_a_record_older_than_mixed_source_provenance_is_reclamations():
    """No `source_key` means RISE, the same default the envelope applies."""
    kept = R.carry_unrefreshed(previous_payload(), {"509"}, "rise")
    assert sorted(r["name"] for r in kept) == ["Leroy Anderson", "Shasta"]


def test_leroy_anderson_is_withheld_with_its_evidence_stated():
    """ADR-113 requires the disagreement stated, not a bare flag."""
    document = json.loads(R.ADMITTED_CDEC_RESERVOIRS_PATH.read_text(encoding="utf-8"))
    assert "LRA" not in document["reservoirs"]
    assert "LRA" not in R.ADMITTED_CDEC_RESERVOIRS
    reason = document["withheld"]["LRA"]
    for figure in ("89,073", "90,373", "52,553", "3,159", "48,547", "2017-05-08"):
        assert figure in reason, f"the withheld reason should name {figure}"
    assert "ADR-113" in reason
    assert "3,485" in reason
    assert "does not by itself disprove" in reason


def test_public_hold_notices_contain_no_measurements(tmp_path):
    path = tmp_path / "roster.json"
    notice = {"name": "Test", "reason": "The full level needs review.",
              "reviewed_on": "2026-09-04", "source_url": "https://example.gov/review"}
    document = {"reservoirs": {}, "withheld": {"TEST": "Review"},
                "publication_holds": {"TEST": notice}}
    path.write_text(json.dumps(document))
    assert R.reviewed_hold_notices({"cdec": path}) == [
        {**notice, "source_key": "cdec", "source_station_id": "TEST"}]
    notice["current_storage_af"] = 123
    path.write_text(json.dumps(document))
    with pytest.raises(ValueError, match="only identity"):
        R.reviewed_hold_notices({"cdec": path})


def test_capacity_lookup_refuses_dates_before_known_history():
    with pytest.raises(ValueError, match="before the earliest"):
        R.effective_capacity({"capacity_versions": [
            {"capacity_af": 100, "capacity_basis": "normal_storage", "effective_from": "2026-01-01"}
        ]}, "2025-12-31")


# --- dated full levels (ADR-111) ------------------------------------------

def restricted_evidence(**overrides) -> dict:
    """A full level an owner currently operates to, with its citation."""
    version = {
        "capacity_af": 31395.0,
        "capacity_basis": R.RESTRICTED_BASIS,
        "effective_from": "2019-07-01",
        "effective_to": None,
        "authority": "Rancho California Water District",
        "source_url": "https://www.ranchowater.com/DocumentCenter/View/1869",
        "source_checked": "2026-09-04",
    }
    version.update(overrides)
    return version


def dated_capacity(**overrides) -> dict:
    """Capacity evidence whose full level changed once, restriction-style."""
    capacity = {
        "capacity_af": 31395.0,
        "capacity_basis": R.RESTRICTED_BASIS,
        "physical_capacity_af": 45207.0,
        "capacity_versions": [
            {"capacity_af": 45207.0, "capacity_basis": "max_storage",
             "effective_from": None, "effective_to": "2019-06-30"},
            restricted_evidence(),
        ],
    }
    capacity.update(overrides)
    return capacity


def test_a_reading_is_divided_by_what_full_meant_when_it_was_taken():
    """The point of ADR-111: a restriction does not rewrite earlier months."""
    capacity = dated_capacity()
    before = R.effective_capacity(capacity, "2019-06-30")
    after = R.effective_capacity(capacity, "2019-07-01")
    assert before["capacity_af"] == 45207.0
    assert before["capacity_basis"] == "max_storage"
    # The day the limit takes effect is inside it, not before it.
    assert after["capacity_af"] == 31395.0
    assert after["capacity_basis"] == R.RESTRICTED_BASIS
    assert R.effective_capacity(capacity, "2015-01-01")["capacity_af"] == 45207.0
    assert R.effective_capacity(capacity, TODAY.date().isoformat())["capacity_af"] == 31395.0


def test_one_undated_full_level_is_still_the_answer():
    """Every reservoir published so far has exactly one, and keeps it."""
    capacity = {"capacity_af": 200000.0, "capacity_basis": "normal_storage"}
    assert R.effective_capacity(capacity, "2015-01-01") == capacity
    assert R.effective_capacity(None, "2015-01-01") == {
        "capacity_af": None, "capacity_basis": None}


def test_a_restricted_reservoir_publishes_its_limit_and_keeps_its_capacity():
    idx = pd.date_range("2015-01-01", TODAY, freq="D")
    df = pd.DataFrame({"date": idx, "storage_af": np.full(len(idx), 15697.5)})
    rec = R.summarize("Restricted", 1, 33.5, -117.0, df, TODAY, dated_capacity())
    assert rec["capacity_af"] == 31395.0
    assert rec["capacity_basis"] == R.RESTRICTED_BASIS
    assert rec["pct_of_capacity"] == 50.0
    # The structure's own figure survives the restriction it is under.
    assert rec["physical_capacity_af"] == 45207.0
    assert [version["capacity_af"] for version in rec["capacity_history"]] \
        == [45207.0, 31395.0]
    assert rec["capacity_history"][1]["authority"] == "Rancho California Water District"
    json.dumps(rec)


def test_an_unchanged_full_level_carries_no_history():
    """A history repeating one figure is a second way to write capacity_af."""
    capacity = {"capacity_af": 200000.0, "capacity_basis": "normal_storage"}
    idx = pd.date_range("2015-01-01", TODAY, freq="D")
    df = pd.DataFrame({"date": idx, "storage_af": np.full(len(idx), 100000.0)})
    rec = R.summarize("Steady", 1, 40.0, -111.0, df, TODAY, capacity)
    assert "capacity_history" not in rec
    assert "physical_capacity_af" not in rec
    assert R.published_capacity_history(capacity) is None


@pytest.mark.parametrize("capacity, complaint", [
    (dated_capacity(capacity_versions=[
        {"capacity_af": 45207.0, "capacity_basis": "max_storage",
         "effective_from": None, "effective_to": "2019-06-30"},
        restricted_evidence(source_url=None)]),
     "names the authority"),
    (dated_capacity(capacity_versions=[
        {"capacity_af": 45207.0, "capacity_basis": "max_storage",
         "effective_from": None, "effective_to": "2019-06-30"},
        restricted_evidence(source_url="http://www.ranchowater.com/x")]),
     "HTTPS source"),
    (dated_capacity(capacity_versions=[
        restricted_evidence(effective_from=None, effective_to="2019-06-30"),
        {"capacity_af": 31395.0, "capacity_basis": R.RESTRICTED_BASIS,
         "effective_from": "2019-07-01", "effective_to": None,
         "authority": "a", "source_url": "https://x.example", "source_checked": "2026-09-04"}]),
     "cannot be the level the record opens with"),
    (dated_capacity(capacity_versions=[restricted_evidence(effective_from=None)]),
     "name the date it began"),
    (dated_capacity(capacity_af=45207.0, capacity_basis="max_storage"),
     "must be the version in force"),
    (dated_capacity(capacity_versions=[
        {"capacity_af": 45207.0, "capacity_basis": "max_storage",
         "effective_from": None, "effective_to": "2019-06-29"},
        restricted_evidence()]),
     "ends the day before the next begins"),
    (dated_capacity(physical_capacity_af=None), "keeps what it can physically hold"),
    (dated_capacity(physical_capacity_af=20000.0), "cannot be below a level"),
    ({"capacity_af": 31395.0, "capacity_basis": R.RESTRICTED_BASIS},
     "needs the dated versions around it"),
    ({"capacity_af": 45207.0, "capacity_basis": "max_storage",
      "physical_capacity_af": 45207.0},
     "without saying when"),
])
def test_incomplete_dated_evidence_is_refused(capacity, complaint):
    """Each refusal names the evidence a reviewer has to supply."""
    with pytest.raises(ValueError, match=complaint):
        R.validate_capacity_versions("Vail", capacity)


def test_a_restriction_older_than_the_record_keeps_its_real_date():
    """Tinemaha has been restricted since 1993 and reports only from 2015.

    The reviewed date is not rounded to the first reading to satisfy a rule;
    the file says when the limit began and the coverage check confirms every
    reading falls inside it (ADR-111).
    """
    capacity = {
        "capacity_af": 12000.0,
        "capacity_basis": R.RESTRICTED_BASIS,
        "physical_capacity_af": 16405.0,
        "capacity_versions": [restricted_evidence(
            capacity_af=12000.0, effective_from="1993-03-03",
            authority="California Division of Safety of Dams",
            source_url="https://water.ca.gov/example.pdf")],
    }
    R.validate_capacity_versions("Tinemaha", capacity)
    assert R.effective_capacity(capacity, "2015-01-01")["capacity_af"] == 12000.0
    assert R.effective_capacity(capacity, "2026-09-04")["capacity_af"] == 12000.0
    # Every published reading is inside it, which is what makes one version
    # a history rather than a duplicate of the headline figure.
    R.check_capacity_versions_cover("Tinemaha", capacity, "2015-01-01")


def test_a_reading_older_than_every_full_level_is_refused():
    """The other half of letting a version carry a date before the record."""
    capacity = {
        "capacity_af": 12000.0,
        "capacity_basis": R.RESTRICTED_BASIS,
        "physical_capacity_af": 16405.0,
        "capacity_versions": [restricted_evidence(
            capacity_af=12000.0, effective_from="2017-05-08")],
    }
    R.check_capacity_versions_cover("Anderson", capacity, "2017-05-08")
    with pytest.raises(ValueError, match="readings begin 2015-01-01"):
        R.check_capacity_versions_cover("Anderson", capacity, "2015-01-01")
    # An undated reservoir has nothing to fall outside of.
    R.check_capacity_versions_cover(
        "Plain", {"capacity_af": 100.0, "capacity_basis": "normal_storage"}, "2015-01-01")


def test_the_refresh_refuses_a_series_its_full_levels_do_not_cover():
    """Committed evidence that stops covering the record fails the run."""
    capacity = {
        "capacity_af": 12000.0,
        "capacity_basis": R.RESTRICTED_BASIS,
        "physical_capacity_af": 16405.0,
        "capacity_versions": [restricted_evidence(
            capacity_af=12000.0, effective_from="2017-05-08")],
    }
    idx = pd.date_range("2015-01-01", TODAY, freq="D")
    df = pd.DataFrame({"date": idx, "storage_af": np.full(len(idx), 6000.0)})
    with pytest.raises(ValueError, match="before the earliest full level"):
        R.summarize("Anderson", 1, 37.1, -121.6, df, TODAY, capacity)


def test_committed_capacity_table_covers_every_reservoir():
    """Guards the table the dashboards divide by."""
    path = Path(__file__).resolve().parent.parent / "capacities.json"
    payload = json.loads(path.read_text())
    caps = payload["capacities"]
    assert set(R.BASE_RISE_RESERVOIRS) <= set(caps), (
        "capacity table does not cover every original RISE site")
    reviewed_ids = (R.ALL_RESERVOIR_IDS - set(R.BASE_AWDB_RESERVOIRS))
    assert reviewed_ids <= set(R.load_capacities()), (
        "reviewed capacity evidence does not cover every reviewed reservoir")
    assert "National Inventory of Dams" in payload["source"]

    published = R.load_previous(R.OUTPUT_PATH)
    for station, entry in caps.items():
        name = entry.get("name", station)
        assert entry["capacity_af"] > 0
        assert entry["capacity_basis"] in {"normal_storage", "max_storage", "nid_storage"}
        assert entry["nid_id"], f"{name} has no NID id to trace back to"
        # The check that catches a mis-matched dam: we have watched these
        # reservoirs since 2015, so a capacity below the storage we have
        # actually seen in one means the wrong row got attached. Looked up by
        # station since ADR-066, so a name shared with another reservoir
        # cannot bring that one's record max to this one's capacity.
        observed = (published.get(station) or {}).get("record_max_af")
        if observed:
            assert entry["capacity_af"] >= observed * 0.9, (
                f"{name}: capacity {entry['capacity_af']:,.0f} af is below the "
                f"observed record max {observed:,.0f} af")


def test_awdb_inventory_has_traceable_capacity_and_cadence():
    assert len(R.BASE_AWDB_RESERVOIRS) == 25
    # 15 before R1; +133 admitted from the AWDB-west pool (137 the rules
    # admitted, minus Lake Mead -- a tool bug, already published -- Lemon
    # Reservoir CO -- D10, self-contradicting source record -- Eden WY and
    # Fruitland Reservoir CO -- both excluded dam matches -- minus Elkhead
    # Reservoir, already on the roster and not a new admission) - 5 retired
    # 2026-08-22 (issue #24): Lower Willow Creek Reservoir, Lower Jocko Lake,
    # Montpelier Reservoir, Whitney and Elkhead Reservoir -- each withdrawn
    # for a quiet feed, and every provider checked held nothing newer. The
    # findings are recorded in the `retired` block of
    # admitted_reservoirs.json.
    assert len(R.ADMITTED_RESERVOIRS) == 143
    assert len(R.AWDB_RESERVOIRS) == 168
    assert len(R.ADMITTED_RISE_RESERVOIRS) == 25
    assert len(R.RESERVOIRS) == 55
    # R3's first source: 137 the rules admitted, plus five a person admitted
    # against a screen -- Lake Mohave and San Luis on reviewed dam evidence,
    # Martis Creek and Seven Oaks as flood-control dams held empty on
    # purpose, and Morena as a real reservoir that is simply low. The
    # 2026-08-28 re-audit admitted five more after the California audit began
    # applying ADR-072 to the inventory's own larger pool, as the Colorado
    # audit already did. Each reviewed exception carries the screen it was
    # admitted against in the file itself.
    # 146 after ADR-113 withheld Anderson; Vail and Grant Lake bring it to 148.
    # Vail uses a dated limit; Grant passed after its reviewed exclusion.
    # Eastman Lake (BUC) makes 149, admitted after its reviewed exclusion too.
    # The 2026-11-10 re-audit admits eleven that ADR-150 surfaced and left
    # for review.
    # Fairmont (FMT) on a reviewed match to Fairmont No. 2 makes 161 (2026-11-11).
    assert len(R.ADMITTED_CDEC_RESERVOIRS) == 161
    assert len(R.CDEC_RESERVOIRS) == 161
    assert sum(1 for row in R.ADMITTED_CDEC_RESERVOIRS.values()
               if row.get("review")) == 7
    cdec_document = json.loads(R.ADMITTED_CDEC_RESERVOIRS_PATH.read_text())
    assert set(cdec_document["withheld"]) == {
        "BMP", "CLA", "GDR",
        "HVS", "LRA", "MAT", "ONF", "RLC", "SCC",
    }, "every unresolved California candidate must keep its finding"
    # An exclusion is not an admission (ADR-116): removing a reading answers
    # one screen and nothing else, so an excluded station is either still
    # withheld or was admitted afterwards on its own review -- Grant Lake was,
    # once the excluded reading turned out to be the only thing holding it.
    assert set(cdec_document["excluded_readings"]) <= (
        set(cdec_document["withheld"]) | set(cdec_document["reservoirs"]))
    # R3's second state source: ten of the thirteen in-scope candidates the
    # Colorado audit screened -- three held with findings in the file itself
    # (Ivanhoe and Trout Lake above their own record's largest pool; Garnet
    # Mesa without a usable history yet), and one more candidate refused by
    # the same screens before review. Ninety-four of the service's storage
    # stations sit east of the drawn drainages and are nobody's candidate
    # until the drawn scope reaches the Missouri basin.
    assert len(R.ADMITTED_CDSS_RESERVOIRS) == 10
    assert len(R.CDSS_RESERVOIRS) == 10
    # Seven more with the U.S. Geological Survey's admission (ADR-080):
    # Horseshoe, Bartlett, Weber, Wynoochee, Alder, Mud Mountain, Lake Tapps.
    usgs_document = json.loads(R.ADMITTED_USGS_RESERVOIRS_PATH.read_text())
    assert set(usgs_document["withheld"]) == {
        "10288500", "10348800", "13087900",
    }, "every unresolved USGS candidate must keep its finding"
    # 387 after the California re-audit, then four additive SRP reservoirs,
    # one in-scope DNRC reservoir, twelve Columbia Basin locations from the
    # Corps of Engineers (ADR-102) and Lake Pleasant from the Central
    # Arizona Project (ADR-104), less Leroy Anderson, withheld for
    # irreconcilable full levels (ADR-113), plus Vail, Grant Lake and Topaz,
    # and Galesville and Bennington Lake from the Corps' 2026-10-31 re-audit,
    # and Eastman Lake from California's, then eleven more from California's
    # 2026-11-10 re-audit, and Bear, Big Dry Creek and Mojave from the Corps'
    # other offices (ADR-155).
    assert len(R.ALL_RESERVOIR_IDS) == 425
    assert not (set(R.RESERVOIRS) & set(R.AWDB_RESERVOIRS))
    # Nine providers, nine disjoint sets of station ids. An id in two of
    # them is one reservoir fetched twice and summed twice (ADR-069).
    assert not (set(R.CDEC_RESERVOIRS)
                & (set(R.RESERVOIRS) | set(R.AWDB_RESERVOIRS)))
    assert not (set(R.CDSS_RESERVOIRS)
                & (set(R.RESERVOIRS) | set(R.AWDB_RESERVOIRS)
                   | set(R.CDEC_RESERVOIRS)))
    assert len(R.SRP_RESERVOIRS) == 4
    assert len(R.DNRC_RESERVOIRS) == 1
    # Bear, Big Dry Creek and Mojave from the 2026-11-10 widening (ADR-155).
    assert len(R.CWMS_RESERVOIRS) == 17
    assert len(R.CAP_RESERVOIRS) == 1
    # Every Corps location the audit kept out names its finding, and the
    # ones already published through another provider are listed as
    # deduplicated rather than silently dropped (ADR-069).
    cwms_document = json.loads(R.ADMITTED_CWMS_RESERVOIRS_PATH.read_text())
    assert len(cwms_document["withheld"]) == 54
    assert all(entry["finding"] for entry in cwms_document["withheld"].values())
    assert len(cwms_document["deduplicated"]) == 76
    provider_ids = [set(rows) for rows in (
        R.RESERVOIRS, R.AWDB_RESERVOIRS, R.CDEC_RESERVOIRS,
        R.CDSS_RESERVOIRS, R.USGS_RESERVOIRS, R.SRP_RESERVOIRS,
        R.DNRC_RESERVOIRS, R.CWMS_RESERVOIRS, R.CAP_RESERVOIRS)]
    assert sum(map(len, provider_ids)) == len(set().union(*provider_ids))
    for triplet, (name, lat, lon, capacity, cadence) in R.AWDB_RESERVOIRS.items():
        assert name
        assert triplet.count(":") == 2
        # west-huc6's own box (`DRAWN_BOUNDS`, src/viz/extent.ts), not the
        # narrower Utah-connected one this bound used before R1: the AWDB
        # west pool reaches Puget Sound and the Upper Sacramento.
        assert 29.5 <= lat <= 53 and -125 <= lon <= -105
        assert capacity > 0
        assert cadence in {"daily", "monthly"}

    # Keyed by station, and every station is its own row: a name-keyed roster
    # silently collapsed two reservoirs sharing one (ADR-066).
    assert len(R.RESERVOIR_NAMES) == len(R.ALL_RESERVOIR_IDS)

    for station, row in R.ADMITTED_RESERVOIRS.items():
        name = row["name"]
        assert row["station_triplet"] == station
        evidence = row["capacity"]
        assert evidence["nid_id"], f"{name} has no dam inventory identifier"
        assert evidence["nid_dam_name"], f"{name} has no matched dam name"
        assert evidence["match_distance_km"] <= 25
        assert evidence["match_confirmed_by"] in {"position", "name and position"}
        assert evidence["capacity_basis"] in {
            "normal_storage", "max_storage", "nid_storage"
        }

    for item_id, row in R.ADMITTED_RISE_RESERVOIRS.items():
        assert str(row["rise_item_id"]) == item_id
        assert row["cadence"] == "daily"
        evidence = row["capacity"]
        assert evidence["nid_id"], f"{row['name']} has no dam inventory identifier"
        assert evidence["nid_dam_name"]
        assert evidence["match_distance_km"] <= 25
        assert evidence["capacity_basis"] in {
            "normal_storage", "max_storage", "nid_storage",
            "reclamation_project_record",
        }
        if evidence["capacity_basis"] == "reclamation_project_record":
            assert evidence["capacity_source_url"].startswith("https://www.usbr.gov/")

    overrides = {
        row["name"]: row["capacity"]
        for row in R.ADMITTED_RISE_RESERVOIRS.values()
        if row["capacity"]["capacity_basis"] == "reclamation_project_record"
    }
    assert set(overrides) == {"Billy Clapp Lake", "Keswick Reservoir", "Lake Cachuma"}
    for evidence in overrides.values():
        assert evidence["capacity_source"]
        assert evidence["capacity_source_checked"] == "2026-08-20"


def test_reviewed_water_report_requires_missing_inventory_and_semantics():
    evidence = {
        "capacity_af": 59440,
        "capacity_basis": "authoritative_water_report",
        "nid_id": None,
        "nid_dam_name": None,
        "dam_lon": None,
        "dam_lat": None,
        "match_distance_km": 0,
        "match_confirmed_by": "authoritative_water_report",
        "capacity_source": "U.S. Geological Survey water-data report",
        "capacity_source_url": "https://wdr.water.usgs.gov/example.pdf",
        "capacity_source_checked": "2026-09-04",
        "capacity_semantics": "Usable storage above the outlet tunnel.",
        "nid_match_finding": "No corresponding NID record was found.",
        "controlled_works": "Outlet tunnel and earthfill levee.",
    }

    R.validate_capacity_evidence("Topaz Lake", evidence)

    for field in ("capacity_semantics", "nid_match_finding", "controlled_works"):
        incomplete = {**evidence, field: ""}
        with pytest.raises(ValueError, match="complete source and semantic evidence"):
            R.validate_capacity_evidence("Topaz Lake", incomplete)

    with pytest.raises(ValueError, match="documented missing NID"):
        R.validate_capacity_evidence("Topaz Lake", {**evidence, "nid_id": "NV00000"})


def test_admitted_inventory_lands_at_its_reviewed_dam_point():
    """Every admitted station's stored drainage area has to match where its
    reviewed dam point actually sits -- a roster entry with the wrong huc6
    is a reservoir the map opens away from (`src/viz/extent.ts`), and the
    only way to notice is to check the geography directly rather than trust
    a hand-copied field. San Carlos Reservoir (AZ) is why this checks the
    raw assignment rather than `describe()`'s divide-aware one: its dam
    point sits 66 m from the Upper Gila/Middle Gila line, inside `huc.
    MIN_ASSIGNMENT_MARGIN_KM`, and its published point is too close to the
    same line for the fallback to resolve it either -- see BOUNDARY_MARGIN_
    EXCEPTIONS in tests/test_huc.py.

    Before R1 this fit in one dict: three areas, fifteen reservoirs, matching
    the admission review word for word (ADR-023). R1's AWDB-west pool spans
    dozens of areas across five hydrologic regions, so a literal count per
    area would just be a second copy of the roster -- the per-row assignment
    check above is what actually catches a wrong huc6, and the area count
    below is a loose regression guard rather than a re-statement of the
    roster.
    """
    units = R.huc.load_units()
    seen_areas = set()
    for roster in (R.ADMITTED_RESERVOIRS, R.ADMITTED_RISE_RESERVOIRS):
        for row in roster.values():
            capacity = row["capacity"]
            assigned = R.huc.assign_huc(
                (capacity["dam_lon"], capacity["dam_lat"]), units)
            assert assigned and assigned["huc6"] == row["huc6"], row["name"]
            seen_areas.add(row["huc6"])
    # 3 areas before R1; 36 after, well above this bound -- a drop back
    # toward the old count would mean the admitted pool stopped being
    # western, not that the roster shrank a little.
    assert len(seen_areas) >= 30


# --- degenerate inputs ----------------------------------------------------

def test_short_series_has_no_year_over_year_change_and_no_normals():
    df = synthetic_series()
    df = df[df["date"] >= TODAY - pd.Timedelta(days=120)]
    rec = R.summarize("Newish", 994, 40.0, -111.0, df, TODAY)
    json.dumps(rec)
    assert rec["change_365d_af"] is None
    assert len(rec["monthly"]) <= 5
    assert all(m["normal_af"] is None for m in rec["monthly"])


def test_single_observation_series_does_not_crash():
    df = synthetic_series().tail(1).reset_index(drop=True)
    rec = R.summarize("OnePoint", 993, 40.0, -111.0, df, TODAY)
    json.dumps(rec)
    assert rec["pct_of_record_max"] == 100.0
    assert len(rec["monthly"]) == 1


# --- carry-forward --------------------------------------------------------

def test_carry_forward_preserves_values_and_marks_the_failure():
    """A reservoir we can't fetch keeps its last record instead of vanishing."""
    previous = R.summarize("Frozen", 992, 40.0, -111.0,
                           synthetic_series(stale_days=11), TODAY)
    carried = R.carry_forward(previous, TODAY, "fetch failed: boom")
    assert carried["current_storage_af"] == previous["current_storage_af"]
    assert carried["fetch_ok"] is False
    assert carried["is_stale"] is True
    assert carried["days_stale"] == 11
    assert "boom" in carried["fetch_error"]


def test_a_carried_month_end_record_stays_on_time_inside_its_own_limit():
    """ADR-173: a failed request to a month-end feed loses no reading."""
    previous = {"name": "Monthly", "as_of": "2026-10-31", "data_frequency": "monthly",
                "stale_after_days": R.AWDB_MONTHLY_STALE_AFTER_DAYS,
                "is_stale": False, "fetch_ok": True, "current_storage_af": 10.0}
    inside = R.carry_forward(previous, pd.Timestamp("2026-11-16"), "502")
    assert inside["fetch_ok"] is False and inside["is_stale"] is False
    assert inside["days_stale"] == 16
    past = R.carry_forward(previous, pd.Timestamp("2026-12-16"), "502")
    assert past["days_stale"] == 46 and past["is_stale"] is True


def test_a_carried_daily_record_is_late_at_once():
    previous = {"name": "Daily", "as_of": "2026-11-15", "data_frequency": "daily",
                "stale_after_days": R.STALE_AFTER_DAYS,
                "is_stale": False, "fetch_ok": True, "current_storage_af": 10.0}
    carried = R.carry_forward(previous, pd.Timestamp("2026-11-16"), "502")
    assert carried["days_stale"] == 1 and carried["is_stale"] is True


# --- withdrawal for age (ADR-056) ----------------------------------------

def test_a_record_inside_the_window_is_published_and_one_past_it_is_not():
    """The boundary is exclusive: exactly WITHDRAW_AFTER_DAYS still counts."""
    window = R.WITHDRAW_AFTER_DAYS
    records = [
        {"name": "Fresh", "days_stale": 0},
        {"name": "Late", "days_stale": window - 1},
        {"name": "On the line", "days_stale": window},
        {"name": "A season behind", "days_stale": window + 1},
    ]
    published, withdrawn = R.partition_by_age(records)
    assert [r["name"] for r in published] == ["Fresh", "Late", "On the line"]
    assert [r["name"] for r in withdrawn] == ["A season behind"]


def test_withdrawal_sorts_the_worst_first():
    records = [{"name": "A", "days_stale": 70}, {"name": "B", "days_stale": 400},
               {"name": "C", "days_stale": 90}]
    _, withdrawn = R.partition_by_age(records)
    assert [r["name"] for r in withdrawn] == ["B", "C", "A"]


def test_a_reservoir_that_never_fetched_is_published_not_withdrawn():
    """A missing age is a different fault with a different remedy.

    Withdrawing on a null would hide a configuration error behind the
    mechanism built for a quiet feed, and `fetch_ok` already reports it.
    """
    published, withdrawn = R.partition_by_age([{"name": "Never", "days_stale": None}])
    assert [r["name"] for r in published] == ["Never"]
    assert withdrawn == []


def test_the_withdrawal_notice_carries_no_measurement():
    """The whole point is that this figure is not published."""
    record = R.summarize("Gone", 993, 40.0, -111.0,
                         synthetic_series(stale_days=200), TODAY)
    notice = R.withdrawal_notice(record)
    assert notice["name"] == "Gone"
    assert notice["days_stale"] == 200
    for key in ("current_storage_af", "pct_of_record_max", "monthly",
                "record_max_af", "baselines"):
        assert key not in notice, key


# --- previous-output loading ---------------------------------------------


# --- carrying a withdrawal through a partial refresh (ADR-056) -----------

RISE = "Bureau of Reclamation RISE"
AWDB = "USDA NRCS AWDB"

AWDB_NOTICE = {
    "name": "Montpelier Reservoir",
    "as_of": "2025-04-30",
    "days_stale": 477,
    "source_label": AWDB,
    "reason": "no reading inside the publication window",
}


def _previous_payload(path, reservoirs, withdrawn):
    """Write the shape a morning's run leaves behind: roster, then notices."""
    path.write_text(json.dumps({
        "withdraw_after_days": R.WITHDRAW_AFTER_DAYS,
        "withdrawn_count": len(withdrawn),
        "withdrawn": withdrawn,
        "reservoirs": reservoirs,
    }))
    return path


def _carry(path, records, withdrawn, refreshed, today, roster):
    """main()'s carry step, with the same `answered` main() computes."""
    held = records + withdrawn
    answered = {str(r["source_station_id"]) for r in held
                if r.get("source_station_id") is not None}
    answered_names = {r.get("name") for r in held}
    roster_ids, roster_names = roster if isinstance(roster, tuple) else (roster, roster)
    withdrawn.extend(R.carry_withdrawals(
        R.load_previous_withdrawals(path), refreshed, today,
        answered=answered, roster=roster_ids,
        answered_names=answered_names, roster_names=roster_names))
    withdrawn.sort(key=lambda r: -(r.get("days_stale") or 0))
    return records, [R.withdrawal_notice(r, with_station=True)
                     for r in withdrawn]


def _single_source_run(path, fetched, refreshed=(RISE,), today=TODAY, roster=None):
    """Replay what `--source <one>` does: merge, partition, carry, state.

    These are main()'s own steps in main()'s order, ending where the envelope
    does -- with notices rather than records -- so a failure here is the
    failure the pipeline would publish. `refreshed` is what main() reads off
    the records it fetched: the labels of the feeds it actually spoke to.
    `roster` stands in for `ALL_RESERVOIR_IDS` and `ALL_RESERVOIR_NAMES`: a
    set serves as both, a (ids, names) tuple names each; None means unknown.
    """
    previous = R.load_previous(path)
    stations = {r["source_station_id"] for r in fetched}
    records = list(fetched)
    records.extend(record for station, record in previous.items()
                   if station not in stations)
    records, withdrawn = R.partition_by_age(records)
    return _carry(path, records, withdrawn, set(refreshed), today, roster)


def _full_run(path, fetched, failed=(), today=TODAY, roster=None):
    """Replay a full run: every source fetched, and a failed fetch carried
    forward from the previous payload when -- and only when -- there is a
    previous record to carry. `failed` names the stations that failed."""
    previous = R.load_previous(path)
    records = list(fetched)
    for station in failed:
        if station in previous:
            records.append(R.carry_forward(previous[station], today, "refused"))
    records, withdrawn = R.partition_by_age(records)
    return _carry(path, records, withdrawn, None, today, roster)


def test_a_single_source_merge_keeps_the_other_sources_withdrawal_notices(tmp_path):
    """ADR-056: a withdrawal is always stated, partial refresh or not.

    A withdrawn reservoir is not in `reservoirs`, so the merge that carries
    the unrefreshed source cannot see it, and `partition_by_age` cannot
    re-derive the notice from a record that is not there -- the notice holds
    no reading, which is the point of it. Until it was carried here, a
    single-source run wrote `withdrawn_count: 0` and silently stopped naming
    five reservoirs with nothing having happened to them, which is precisely
    the silence ADR-056 exists to prevent.
    """
    path = _previous_payload(
        tmp_path / "reservoirs.json",
        reservoirs=[{"name": "Deer Creek", "source_station_id": "919",
                     "source_label": RISE, "days_stale": 1}],
        withdrawn=[AWDB_NOTICE])

    records, withdrawn = _single_source_run(
        path,
        fetched=[{"name": "Deer Creek", "source_station_id": "919",
                  "source_label": RISE, "days_stale": 0, "fetch_ok": True}],
        refreshed=[RISE])

    assert [r["name"] for r in records] == ["Deer Creek"]
    assert [n["name"] for n in withdrawn] == ["Montpelier Reservoir"]
    assert withdrawn[0]["source_label"] == AWDB
    assert withdrawn[0]["days_stale"] > R.WITHDRAW_AFTER_DAYS


def test_a_carried_notice_still_carries_no_measurement(tmp_path):
    """Carrying it forward must not smuggle back what withdrawing removed."""
    path = _previous_payload(
        tmp_path / "reservoirs.json", reservoirs=[],
        withdrawn=[{**AWDB_NOTICE, "current_storage_af": 1200.0,
                    "pct_of_record_max": 12.0}])

    _, withdrawn = _single_source_run(path, fetched=[])

    assert withdrawn[0]["name"] == "Montpelier Reservoir"
    for key in ("current_storage_af", "pct_of_record_max"):
        assert key not in withdrawn[0], key


def test_the_refreshed_sources_own_notices_are_not_carried_off_the_roster(tmp_path):
    """A refreshed source's notice is carried only for a reservoir the run
    left unanswered *and* the roster still names.

    This test used to say every station of a refreshed feed "has been answered
    for", and so asserted these notices were never carried. A failed fetch
    proved that wrong (see the Lake Hemet test below). What still holds is
    ADR-113: a reservoir the reviewed roster no longer names must not state
    itself forever. Here neither reservoir is on the roster.
    """
    path = _previous_payload(
        tmp_path / "reservoirs.json", reservoirs=[],
        withdrawn=[AWDB_NOTICE, {**AWDB_NOTICE, "name": "Elkhead Reservoir",
                                 "source_label": RISE}])

    _, only_awdb = _single_source_run(path, fetched=[], refreshed=[RISE], roster=set())
    _, only_rise = _single_source_run(path, fetched=[], refreshed=[AWDB], roster=set())

    assert [n["name"] for n in only_awdb] == ["Montpelier Reservoir"]
    assert [n["name"] for n in only_rise] == ["Elkhead Reservoir"]


def test_a_reservoir_this_run_republished_is_not_also_withdrawn(tmp_path):
    """The station came back, so its old notice is history, not news."""
    path = _previous_payload(
        tmp_path / "reservoirs.json", reservoirs=[], withdrawn=[AWDB_NOTICE])

    records, withdrawn = _single_source_run(
        path,
        fetched=[{"name": "Montpelier Reservoir", "source_label": AWDB,
                  "source_station_id": "10069500:ID:BOR", "days_stale": 0,
                  "fetch_ok": True}],
        refreshed=[AWDB])

    assert [r["name"] for r in records] == ["Montpelier Reservoir"]
    assert withdrawn == []


def test_a_reservoir_this_run_refetched_and_still_withdrew_is_stated_once(tmp_path):
    """Re-derived from today's reading, not stated twice from two places."""
    path = _previous_payload(
        tmp_path / "reservoirs.json", reservoirs=[], withdrawn=[AWDB_NOTICE])

    age = R.WITHDRAW_AFTER_DAYS + 9
    records, withdrawn = _single_source_run(
        path,
        fetched=[{"name": "Montpelier Reservoir", "source_label": AWDB,
                  "source_station_id": "10069500:ID:BOR",
                  "as_of": str((TODAY - pd.Timedelta(days=age)).date()),
                  "days_stale": age}],
        refreshed=[AWDB])

    assert records == []
    assert [n["name"] for n in withdrawn] == ["Montpelier Reservoir"]
    assert withdrawn[0]["days_stale"] == age


def test_a_carried_notice_names_the_age_its_own_date_implies(tmp_path):
    """`as_of` and `days_stale` are one fact printed twice.

    Left at the value the notice was written with, a reservoir carried for a
    week says it is 477 days late beside a date 484 days ago. Recomputing is
    a subtraction over a date the notice already publishes; the reading it
    was withdrawn for is still not published.
    """
    path = _previous_payload(
        tmp_path / "reservoirs.json", reservoirs=[], withdrawn=[AWDB_NOTICE])

    _, withdrawn = _single_source_run(path, fetched=[])

    expected = int((TODAY - pd.Timestamp("2025-04-30")).days)
    assert withdrawn[0]["days_stale"] == expected
    assert withdrawn[0]["as_of"] == "2025-04-30"


def test_the_worst_withdrawal_is_stated_first_however_it_arrived(tmp_path):
    """A carried notice and a re-derived one sort together, not in blocks."""
    path = _previous_payload(
        tmp_path / "reservoirs.json", reservoirs=[],
        withdrawn=[{**AWDB_NOTICE, "name": "Carried far",
                    "as_of": "2016-09-30"},
                   {**AWDB_NOTICE, "name": "Carried near",
                    "as_of": "2025-04-30"}])

    # Measured from the near notice's own date rather than written down, so
    # the ordering this asserts cannot come apart as the calendar moves.
    between = int((TODAY - pd.Timestamp("2025-04-30")).days) + 1
    _, withdrawn = _single_source_run(
        path,
        fetched=[{"name": "Refetched", "source_station_id": "c",
                  "source_label": RISE,
                  "as_of": str((TODAY - pd.Timedelta(days=between)).date()),
                  "days_stale": between}],
        refreshed=[RISE])

    assert [n["name"] for n in withdrawn] == [
        "Carried far", "Refetched", "Carried near"]


HEMET_NOTICE = {
    "name": "Lake Hemet",
    "as_of": "2026-07-31",
    "days_stale": 73,
    "source_label": "California Data Exchange Center",
    "reason": "no reading inside the publication window",
}


def test_a_withdrawn_reservoir_whose_fetch_failed_is_still_stated(tmp_path):
    """ADR-056 on a full run during an outage.

    On 2026-10-13 CDEC refused the request for Lake Hemet, withdrawn since
    July. A withdrawn reservoir has no previous record to carry forward, so it
    got no record at all, and a full run never carried notices. It fell out of
    both lists, and `test_committed_reservoirs_json_is_well_formed` caught the
    roster no longer adding up.
    """
    path = _previous_payload(
        tmp_path / "reservoirs.json",
        reservoirs=[{"name": "Deer Creek", "source_station_id": "919",
                     "source_label": RISE, "days_stale": 1}],
        withdrawn=[HEMET_NOTICE])

    records, withdrawn = _full_run(
        path,
        fetched=[{"name": "Deer Creek", "source_station_id": "919",
                  "source_label": RISE, "days_stale": 0, "fetch_ok": True}],
        failed=["HMT"], roster={"Deer Creek", "Lake Hemet"})

    assert [r["name"] for r in records] == ["Deer Creek"]
    assert [n["name"] for n in withdrawn] == ["Lake Hemet"]
    assert withdrawn[0]["days_stale"] == int(
        (TODAY - pd.Timestamp("2026-07-31")).days)
    for key in ("current_storage_af", "pct_of_record_max", "monthly"):
        assert key not in withdrawn[0], key


def test_a_full_run_does_not_carry_a_reservoir_the_roster_removed(tmp_path):
    """ADR-113: a reviewed removal is final on the next run, full or not."""
    path = _previous_payload(
        tmp_path / "reservoirs.json", reservoirs=[], withdrawn=[HEMET_NOTICE])

    _, withdrawn = _full_run(path, fetched=[], roster={"Deer Creek"})

    assert withdrawn == []


def test_a_full_run_states_a_refetched_withdrawal_once(tmp_path):
    """Re-derived from today's reading, the carried notice is not added."""
    path = _previous_payload(
        tmp_path / "reservoirs.json", reservoirs=[], withdrawn=[HEMET_NOTICE])
    age = R.WITHDRAW_AFTER_DAYS + 20

    records, withdrawn = _full_run(
        path,
        fetched=[{"name": "Lake Hemet", "source_station_id": "HMT",
                  "source_label": "California Data Exchange Center",
                  "as_of": str((TODAY - pd.Timedelta(days=age)).date()),
                  "days_stale": age}],
        roster={"Lake Hemet"})

    assert records == []
    assert [n["name"] for n in withdrawn] == ["Lake Hemet"]
    assert withdrawn[0]["days_stale"] == age


# --- a notice is keyed by its station, not its name (ADR-126) ------------

OR_LOST_CREEK = {
    "name": "Lost Creek", "source_station_id": "14335040:OR:BOR",
    "as_of": "2026-06-01", "days_stale": 100, "source_label": AWDB,
    "reason": "no reading inside the publication window",
}
UT_LOST_CREEK = {"name": "Lost Creek", "source_station_id": "544",
                 "source_label": RISE, "days_stale": 0, "fetch_ok": True}


def test_a_notice_states_its_station_and_still_no_measurement():
    record = {"name": "Lost Creek", "source_station_id": 14335040,
              "as_of": "2026-06-01", "days_stale": 100, "source_label": AWDB,
              "current_storage_af": 5.0}
    notice = R.withdrawal_notice(record, with_station=True)
    assert notice["source_station_id"] == "14335040"
    assert "current_storage_af" not in notice
    assert "source_station_id" not in R.withdrawal_notice(record)


def test_a_same_name_reservoir_from_another_source_does_not_answer_for_a_withdrawal(tmp_path):
    """Oregon's Lost Creek is withdrawn; a RISE run publishes Utah's.

    Matched on name, "Lost Creek" was answered and Oregon's notice dropped.
    The roster holds both, so the dropped one was still a real reservoir.
    """
    path = _previous_payload(
        tmp_path / "reservoirs.json", reservoirs=[], withdrawn=[OR_LOST_CREEK])

    records, withdrawn = _single_source_run(
        path, fetched=[UT_LOST_CREEK], refreshed=[AWDB],
        roster={"14335040:OR:BOR", "544"})

    assert [r["source_station_id"] for r in records] == ["544"]
    assert [n["source_station_id"] for n in withdrawn] == ["14335040:OR:BOR"]


def test_two_same_name_same_source_reservoirs_are_told_apart(tmp_path):
    """Both Clear Lakes are AWDB, so name plus source label cannot do it."""
    ca = {**OR_LOST_CREEK, "name": "Clear Lake", "source_station_id": "11470001:CA:BOR"}
    oregon = {**OR_LOST_CREEK, "name": "Clear Lake", "source_station_id": "14097310:OR:BOR"}
    path = _previous_payload(
        tmp_path / "reservoirs.json", reservoirs=[], withdrawn=[ca, oregon])
    roster = {"11470001:CA:BOR", "14097310:OR:BOR"}
    back = {"name": "Clear Lake", "source_station_id": "11470001:CA:BOR",
            "source_label": AWDB, "days_stale": 0, "fetch_ok": True}

    _, withdrawn = _full_run(path, fetched=[back], roster=roster)

    assert [n["source_station_id"] for n in withdrawn] == ["14097310:OR:BOR"]


def test_a_withdrawal_that_this_run_re_derives_is_stated_once_by_station(tmp_path):
    path = _previous_payload(
        tmp_path / "reservoirs.json", reservoirs=[], withdrawn=[OR_LOST_CREEK])
    age = R.WITHDRAW_AFTER_DAYS + 5
    again = {"name": "Lost Creek", "source_station_id": "14335040:OR:BOR",
             "source_label": AWDB, "days_stale": age,
             "as_of": str((TODAY - pd.Timedelta(days=age)).date())}

    _, withdrawn = _full_run(path, fetched=[again],
                             roster={"14335040:OR:BOR", "544"})

    assert [n["source_station_id"] for n in withdrawn] == ["14335040:OR:BOR"]
    assert withdrawn[0]["days_stale"] == age


def test_a_notice_without_a_station_falls_back_to_its_name_and_is_not_dropped(tmp_path):
    """Transition: a payload written before ADR-126 has no station ids."""
    old = {k: v for k, v in OR_LOST_CREEK.items() if k != "source_station_id"}
    path = _previous_payload(
        tmp_path / "reservoirs.json", reservoirs=[], withdrawn=[old])
    roster = ({"14335040:OR:BOR", "544"}, {"Lost Creek"})

    # Unanswered and on the roster: carried, as before the station id.
    _, kept = _single_source_run(path, fetched=[], refreshed=[AWDB], roster=roster)
    assert [n["name"] for n in kept] == ["Lost Creek"]
    assert "source_station_id" not in kept[0]

    # Answered by name: the legacy behaviour, for this notice only.
    _, answered = _single_source_run(
        path, fetched=[{**UT_LOST_CREEK, "source_label": AWDB}],
        refreshed=[AWDB], roster=roster)
    assert answered == []

    # A source this run did not refresh: kept whole.
    _, other = _single_source_run(path, fetched=[], refreshed=[RISE], roster=set())
    assert [n["name"] for n in other] == ["Lost Creek"]


def test_a_notice_naming_a_source_this_run_cannot_see_is_kept(tmp_path):
    """An older payload, or a feed since renamed.

    Kept, because the cost of holding one notice too long is a reader told
    about a reservoir that is not there, and the cost of dropping it is the
    silence ADR-056 was written against.
    """
    path = _previous_payload(
        tmp_path / "reservoirs.json", reservoirs=[],
        withdrawn=[{**AWDB_NOTICE, "source_label": "A feed since renamed"},
                   {k: v for k, v in AWDB_NOTICE.items() if k != "source_label"}])

    _, withdrawn = _single_source_run(path, fetched=[], refreshed=[RISE, AWDB])

    assert len(withdrawn) == 2


def test_the_partial_refresh_path_actually_carries_the_notices():
    """The helper above replays main()'s steps; this holds main() to them.

    Every test in this section drives the functions rather than the run, which
    is what makes them fast and free of the network -- and would let the whole
    behaviour be correct while `main` never called it. A source check, for the
    same reason `deploy.test.ts` reads a workflow: the property is that the
    partial-refresh branch reaches the carry, and nothing else can see it.
    """
    source = (Path(__file__).resolve().parent.parent
              / "refresh_reservoirs.py").read_text(encoding="utf-8")
    body = source[source.index("def main("):]
    partial = body[body.index("records, withdrawn = partition_by_age(records)"):]

    assert "carry_withdrawals(" in partial
    assert "load_previous_withdrawals(OUTPUT_PATH)" in partial
    # Every run carries, not only partial ones: a full run whose fetch fails
    # for a withdrawn reservoir has nothing else to state it with.
    carry_line = partial[:partial.index("carry_withdrawals(")].splitlines()[-1]
    assert carry_line.startswith("    withdrawn.extend("), carry_line
    assert "roster={str(s) for s in ALL_RESERVOIR_IDS}" in partial
    assert "roster_names=set(ALL_RESERVOIR_NAMES)" in partial
    assert "answered=answered" in partial
    # Sorted after the carry, or the worst withdrawal is not stated first
    # whenever a carried notice is the worst one.
    assert partial.index("carry_withdrawals(") < partial.index("withdrawn.sort(")


def test_load_previous_withdrawals_survives_every_shape_it_may_meet(tmp_path):
    """It reads the file `load_previous` reads, and fails the same way."""
    broken = tmp_path / "broken.json"
    broken.write_text("{not json")
    array_shaped = tmp_path / "array.json"
    array_shaped.write_text(json.dumps([{"name": "A"}]))
    pre_adr = tmp_path / "old.json"
    pre_adr.write_text(json.dumps({"reservoirs": []}))
    stated = tmp_path / "stated.json"
    _previous_payload(stated, reservoirs=[], withdrawn=[AWDB_NOTICE])

    assert R.load_previous_withdrawals(tmp_path / "missing.json") == []
    assert R.load_previous_withdrawals(broken) == []
    assert R.load_previous_withdrawals(array_shaped) == []
    assert R.load_previous_withdrawals(pre_adr) == []
    assert [n["name"] for n in R.load_previous_withdrawals(stated)] == [
        "Montpelier Reservoir"]

def test_load_previous_accepts_both_file_shapes_and_survives_garbage(tmp_path):
    """Indexed by station id since ADR-066. This is what `carry_forward`
    reads, so a name index would republish one reservoir's last reading under
    another reservoir's name the morning a same-named station failed."""
    array_file = tmp_path / "array.json"
    array_file.write_text(json.dumps(
        [{"name": "A", "source_station_id": "1", "as_of": "2026-01-01"}]))
    envelope_file = tmp_path / "envelope.json"
    envelope_file.write_text(json.dumps({"reservoirs": [
        {"name": "B", "source_station_id": "2:UT:BOR", "as_of": "2026-01-01"}]}))
    broken_file = tmp_path / "broken.json"
    broken_file.write_text("{not json")

    assert set(R.load_previous(array_file)) == {"1"}
    assert set(R.load_previous(envelope_file)) == {"2:UT:BOR"}
    assert R.load_previous(broken_file) == {}
    assert R.load_previous(tmp_path / "missing.json") == {}


def test_two_reservoirs_sharing_a_name_keep_their_own_last_reading(tmp_path):
    """The failure a name index cannot even represent: both records survive,
    and each carries its own storage rather than the last one written."""
    payload = tmp_path / "both.json"
    payload.write_text(json.dumps({"reservoirs": [
        {"name": "Lost Creek", "source_station_id": "544",
         "current_storage_af": 22510.0},
        {"name": "Lost Creek", "source_station_id": "14335040:OR:BOR",
         "current_storage_af": 465000.0},
    ]}))

    previous = R.load_previous(payload)

    assert set(previous) == {"544", "14335040:OR:BOR"}
    assert previous["544"]["current_storage_af"] == 22510.0
    assert previous["14335040:OR:BOR"]["current_storage_af"] == 465000.0


# --- pagination -----------------------------------------------------------

def test_pagination_stops_on_an_empty_page_despite_lying_meta(monkeypatch):
    """meta claiming a million rows must not out-vote an empty page."""
    calls = {"n": 0}

    def fake_get(params):
        calls["n"] += 1
        data = [] if params["page"] > 3 else [
            {"attributes": {"dateTime": f"2015-01-{i + 1:02d}T00:00:00Z", "result": 1.0}}
            for i in range(3)
        ]
        return {"data": data, "meta": {"itemsPerPage": 2000, "totalItems": 999999}}

    monkeypatch.setattr(R.providers, "_get_json", fake_get)
    frame = R.fetch_rise_series(1, "20150101", "20260810")
    assert calls["n"] == 4
    assert len(frame) == 3


def run_rise_only(monkeypatch, capsys, fetch):
    """`main` over two RISE reservoirs, returning what it would publish."""
    stations = list(R.RESERVOIRS)[:2]
    names = [R.RESERVOIRS[station][0] for station in stations]
    asked = []

    def fake(item_id, start, end, **kwargs):
        asked.append(str(item_id))
        return fetch(str(item_id), asked.count(str(item_id)))

    monkeypatch.setattr(R, "fetch_rise_series", fake)
    monkeypatch.setattr(R, "refresh_elevations", lambda *args, **kwargs: {})
    monkeypatch.setattr(R.time, "sleep", lambda seconds: None)
    monkeypatch.setattr(sys, "argv", ["refresh_reservoirs.py", "--only", *names])
    assert R.main() == 0
    out = capsys.readouterr().out
    records = json.loads(out[out.index("[\n"):])
    return stations, asked, {str(r["source_station_id"]): r for r in records}


def rise_frame():
    days = pd.date_range("2026-01-01", "2026-06-01", freq="D")
    return pd.DataFrame({"date": days, "storage_af": 1000.0})


def test_a_rise_reservoir_that_failed_is_asked_again_after_the_rest(monkeypatch, capsys):
    first = list(R.RESERVOIRS)[0]

    def fetch(station, attempt):
        if station == first and attempt == 1:
            raise ConnectionError("reset")
        return rise_frame()

    stations, asked, records = run_rise_only(monkeypatch, capsys, fetch)
    assert asked == [stations[0], stations[1], stations[0]]
    assert len(records) == 2 and all(r["fetch_ok"] for r in records.values())


def test_a_rise_reservoir_that_fails_twice_keeps_its_previous_reading(monkeypatch, capsys):
    first = list(R.RESERVOIRS)[0]

    def fetch(station, attempt):
        if station == first:
            raise ConnectionError("reset")
        return rise_frame()

    stations, asked, records = run_rise_only(monkeypatch, capsys, fetch)
    assert asked.count(first) == 2
    assert records[first]["fetch_ok"] is False and "reset" in records[first]["fetch_error"]


def test_the_second_rise_pass_stops_when_the_service_is_still_down(monkeypatch):
    asked = []

    def down(item_id, start, end, **kwargs):
        asked.append(item_id)
        raise ConnectionError("reset")

    monkeypatch.setattr(R, "fetch_rise_series", down)
    targets = {str(n): (f"Lake {n}", 0.0, 0.0) for n in range(10)}
    records, failed = R.read_rise(targets, "20261216", None, give_up_after=3)
    assert records == [] and len(asked) == 3 and list(failed) == ["0", "1", "2"]


def test_pagination_stops_when_meta_is_missing(monkeypatch):
    calls = {"n": 0}

    def fake_get(params):
        calls["n"] += 1
        return {"data": [{"attributes": {"dateTime": "2015-01-01T00:00:00Z", "result": 5.0}}]}

    monkeypatch.setattr(R.providers, "_get_json", fake_get)
    R.fetch_rise_series(1, "20150101", "20260810")
    assert calls["n"] == 1


def test_pagination_is_bounded(monkeypatch):
    """Even a server that always claims more must not loop forever."""
    calls = {"n": 0}

    def fake_get(params):
        calls["n"] += 1
        return {
            "data": [{"attributes": {"dateTime": "2015-01-01T00:00:00Z", "result": 5.0}}],
            "meta": {"itemsPerPage": 1, "totalItems": 10 ** 9},
        }

    monkeypatch.setattr(R.providers, "_get_json", fake_get)
    R.fetch_rise_series(1, "20150101", "20260810")
    assert calls["n"] == R.MAX_PAGES


def test_awdb_monthly_values_become_month_end_rows(monkeypatch):
    monkeypatch.setattr(R.providers, "_get_awdb_json", lambda params: [{
        "stationTriplet": "TEST:UT:BOR",
        "data": [{"values": [
            {"year": 2026, "month": 6, "value": 1234},
            {"year": 2026, "month": 7, "value": 1100},
        ]}],
    }])
    frame = R.fetch_awdb_series("TEST:UT:BOR", "monthly", "20260101", "20260810")
    assert frame["date"].dt.strftime("%Y-%m-%d").tolist() == ["2026-06-30", "2026-07-31"]
    assert frame["storage_af"].tolist() == [1234, 1100]


# --- California Data Exchange Center --------------------------------------

def cdec_row(date, value, dur="D"):
    return {"stationId": "SHA", "durCode": dur, "SENSOR_NUM": 15,
            "sensorType": "STORAGE", "date": date, "obsDate": date,
            "value": value, "dataFlag": " ", "units": "AF"}


def test_cdec_drops_the_missing_sentinel_rather_than_reading_it(monkeypatch):
    """`-9999` is a number, and it is the most dangerous fact about this source.

    Measured on 2026-08-20 across a week and all 238 storage stations, 537 of
    1,435 values were this and none were null -- 37%, the ordinary shape of
    the data. A reader that treats the field as a measurement subtracts ten
    thousand acre-feet from whatever total it lands in.
    """
    monkeypatch.setattr(R.providers, "_get_cdec_json", lambda params: [
        cdec_row("2026-8-10 00:00", 2897658),
        cdec_row("2026-8-11 00:00", R.CDEC_MISSING_VALUE),
        cdec_row("2026-8-12 00:00", 2865715),
    ])
    frame = R.fetch_cdec_series("SHA", "daily", "20260801", "20260821")

    assert frame["date"].dt.strftime("%Y-%m-%d").tolist() == ["2026-08-10", "2026-08-12"]
    assert frame["storage_af"].tolist() == [2897658.0, 2865715.0]
    # Dropped, never converted: a row for the 11th at any value would mean the
    # sentinel had been read as a measurement.
    assert R.CDEC_MISSING_VALUE not in frame["storage_af"].tolist()
    assert 0 not in frame["storage_af"].tolist()


def test_cdec_keeps_a_true_zero(monkeypatch):
    """An empty reservoir is a reading. Only the sentinel is not."""
    monkeypatch.setattr(R.providers, "_get_cdec_json", lambda params: [
        cdec_row("2026-8-10 00:00", 0),
    ])
    frame = R.fetch_cdec_series("SHA", "daily", "20260801", "20260821")
    assert frame["storage_af"].tolist() == [0.0]


def test_cdec_reads_the_unpadded_dates_this_service_writes(monkeypatch):
    """They arrive as `2026-8-10 00:00`, which is neither ISO nor padded.

    Both a one-digit and a two-digit month, because an unpadded format is
    where a fixed-width parse quietly reads the wrong field. Dated in the past
    on purpose -- a future row is dropped by a different rule, asserted below.
    """
    monkeypatch.setattr(R.providers, "_get_cdec_json", lambda params: [
        cdec_row("2025-1-5 00:00", 100),
        cdec_row("2025-11-5 00:00", 200),
    ])
    frame = R.fetch_cdec_series("SHA", "daily", "20250101", "20251231")
    assert frame["date"].dt.strftime("%Y-%m-%d").tolist() == ["2025-01-05", "2025-11-05"]


def test_cdec_answers_the_same_contract_as_the_other_providers(monkeypatch):
    """Sorted, deduplicated to the last reading, and nothing after today."""
    later = (R.local_today() + pd.Timedelta(days=3)).strftime("%Y-%-m-%-d 00:00")
    monkeypatch.setattr(R.providers, "_get_cdec_json", lambda params: [
        cdec_row("2026-8-12 00:00", 300),
        cdec_row("2026-8-10 00:00", 100),
        cdec_row("2026-8-10 00:00", 111),
        cdec_row(later, 999),
    ])
    frame = R.fetch_cdec_series("SHA", "daily", "20260801", "20261231")
    assert frame["date"].dt.strftime("%Y-%m-%d").tolist() == ["2026-08-10", "2026-08-12"]
    assert frame["storage_af"].tolist() == [111.0, 300.0], "last reading wins"


def test_a_cdec_monthly_reading_is_dated_the_end_of_the_month_it_measures(monkeypatch):
    """The stamp names the month; the value is that month's last day.

    Verified against the service itself: Oroville's monthly value dated
    `2026-6-1` is 3,082,292 acre-feet, which is its daily reading for 30 June
    -- 1 June was 3,327,054. Every date this pipeline publishes means when the
    water was measured, and ADR-056 withdraws a record 60 days past it, so
    left at the month's start all 33 monthly California stations read 50 days
    late on the day they were admitted and would have been withdrawn as quiet
    feeds inside a fortnight.
    """
    monkeypatch.setattr(R.providers, "_get_cdec_json", lambda params: [
        cdec_row("2026-5-1 00:00", 3331618, "M"),
        cdec_row("2026-6-1 00:00", 3082292, "M"),
        cdec_row("2026-7-1 00:00", 2512790, "M"),
    ])
    frame = R.fetch_cdec_series("ORO", "monthly", "20260501", "20260821")
    assert frame["date"].dt.strftime("%Y-%m-%d").tolist() == [
        "2026-05-31", "2026-06-30", "2026-07-31"]
    assert frame["storage_af"].tolist() == [3331618.0, 3082292.0, 2512790.0], \
        "the calendar is corrected, never the reading"


def test_a_cdec_daily_reading_keeps_its_own_day(monkeypatch):
    """The correction is the monthly convention's and must not reach a day."""
    monkeypatch.setattr(R.providers, "_get_cdec_json", lambda params: [
        cdec_row("2026-8-10 00:00", 100),
    ])
    frame = R.fetch_cdec_series("SHA", "daily", "20260801", "20260821")
    assert frame["date"].dt.strftime("%Y-%m-%d").tolist() == ["2026-08-10"]


# --- reviewed reading exclusions (ADR-116) --------------------------------

def exclusion(**overrides) -> dict:
    """One reviewed exclusion, with every field a loader requires."""
    record = {
        "sensor": R.CDEC_STORAGE_SENSOR,
        "stamp": "2023-3-1 00:00",
        "value": 82410,
        "reason": "About 1.7 times the capacity two publishers agree on.",
        "source_url": "https://wsoweb.ladwp.com/aqueduct/operations/reservoir.htm",
        "reviewed_on": "2026-09-04",
        "issue_url": "https://github.com/buschbrian/western-water-dashboard/issues/47",
    }
    record.update(overrides)
    return record


def exclusion_file(tmp_path, records, station="GNT", withheld=True) -> Path:
    document = {
        "reservoirs": {} if withheld else {station: {"name": "Test"}},
        "withheld": {station: "Test finding"} if withheld else {},
        "excluded_readings": {station: records},
    }
    path = tmp_path / "roster.json"
    path.write_text(json.dumps(document), encoding="utf-8")
    return path


def test_the_reviewed_readings_are_committed_with_their_evidence():
    """ADR-116 keeps the raw value, not a replacement for it.

    Grant Lake was admitted on its own review once the exclusion answered its
    only screen. Buchanan's December 2022 month was added on 2026-10-31,
    against the station's own daily series. The same day added the daily
    readings that had set nine published reservoirs' record high or low:
    the counts below are the whole of them. Each names the issue the
    provider is being asked on.
    """
    named = {
        station: sorted((record["stamp"], record["value"])
                        for record in records)
        for station, records in R.CDEC_EXCLUDED_READINGS.items()
    }
    monthly = {station: named.pop(station)
               for station in ("BRT", "BUC", "GNT", "HVS", "ONF", "RLC")}
    assert monthly == {
        "BRT": [("2024-7-1 00:00", 1607)],
        "BUC": [("2022-12-1 00:00", 172105)],
        "GNT": [("2023-3-1 00:00", 82410)],
        "HVS": [("2024-11-1 00:00", 5775421), ("2025-5-1 00:00", 5913000)],
        "ONF": [("2017-5-1 00:00", 443348)],
        "RLC": [("2026-2-1 00:00", 58508)],
    }
    assert {station: len(records) for station, records in named.items()} == {
        "ALM": 22, "BCL": 34, "BTV": 24, "CGS": 4, "CHV": 3, "CTG": 9,
        "LVY": 16, "MHW": 2, "SLC": 3,
        # The ADR-158 batch of 2026-11-11, one reading each but Lower Bear's two.
        "ELC": 1, "HNT": 1, "HTH": 1, "LKF": 1, "LPY": 1, "LWB": 2, "LYS": 1,
        "NAT": 1, "PT6": 1, "PT7": 1,
    }
    assert ("2020-4-4 00:00", 8918440) in named["ALM"]
    assert ("2026-12-21 00:00", 282271) in named["ALM"]
    assert ("2016-7-30 00:00", 955539) in named["BCL"]
    assert ("2017-12-26 00:00", 935746) in named["BTV"]
    assert ("2021-5-27 00:00", 364768) in named["CHV"]
    document = json.loads(R.ADMITTED_CDEC_RESERVOIRS_PATH.read_text(encoding="utf-8"))
    for station, records in R.CDEC_EXCLUDED_READINGS.items():
        withheld = station in document["withheld"]
        admitted = station in R.CDEC_RESERVOIRS
        assert withheld != admitted, \
            "an excluded station is exactly one of withheld or admitted"
        if withheld:
            assert "ADR-116" in document["withheld"][station], \
                "the withheld note must say the reading is excluded and why it is still held"
        for record in records:
            assert record["issue_url"].startswith("https://github.com/")
            assert "replacement" not in record


def test_an_exclusion_may_not_carry_a_replacement_value(tmp_path):
    """The refusal ADR-056 makes of a measurement, for the same reason.

    A reading this project cannot explain is dropped and named. A repair
    would be a number no gauge produced, summing and ranking like one.
    """
    path = exclusion_file(tmp_path, [dict(exclusion(), corrected_value=9157)])
    with pytest.raises(ValueError, match="never a replacement value"):
        R.load_excluded_readings(path, R.CDEC_STORAGE_SENSOR)


@pytest.mark.parametrize("record, message", [
    ({"stamp": None}, "the stamp the provider writes"),
    ({"stamp": "  "}, "the stamp the provider writes"),
    ({"value": "82410"}, "the raw value it carried"),
    ({"reason": ""}, "needs a reason"),
    ({"sensor": 6}, "must name sensor 15"),
    ({"source_url": "http://wsoweb.ladwp.com/"}, "source_url must be an HTTPS URL"),
    ({"issue_url": "github.com/buschbrian"}, "issue_url must be an HTTPS URL"),
    ({"reviewed_on": "2026-9-4"}, "must be a YYYY-MM-DD date"),
    ({"reviewed_on": "2026-02-30"}, "must be a YYYY-MM-DD date"),
])
def test_an_incomplete_exclusion_is_refused(tmp_path, record, message):
    path = exclusion_file(tmp_path, [exclusion(**record)])
    with pytest.raises(ValueError, match=message):
        R.load_excluded_readings(path, R.CDEC_STORAGE_SENSOR)


def test_a_missing_field_is_refused(tmp_path):
    incomplete = exclusion()
    del incomplete["reason"]
    path = exclusion_file(tmp_path, [incomplete])
    with pytest.raises(ValueError, match="never a replacement value"):
        R.load_excluded_readings(path, R.CDEC_STORAGE_SENSOR)


def test_an_exclusion_for_an_unknown_station_is_refused(tmp_path):
    """A rule that can never fire reads exactly like a rule that is working."""
    path = tmp_path / "roster.json"
    path.write_text(json.dumps({
        "reservoirs": {}, "withheld": {},
        "excluded_readings": {"XXX": [exclusion()]},
    }), encoding="utf-8")
    with pytest.raises(ValueError, match="a station this file knows"):
        R.load_excluded_readings(path, R.CDEC_STORAGE_SENSOR)


def test_an_empty_exclusion_list_is_refused(tmp_path):
    path = exclusion_file(tmp_path, [])
    with pytest.raises(ValueError, match="non-empty list"):
        R.load_excluded_readings(path, R.CDEC_STORAGE_SENSOR)


def test_a_file_with_no_exclusions_loads_as_none(tmp_path):
    path = tmp_path / "roster.json"
    path.write_text(json.dumps({"reservoirs": {}, "withheld": {}}), encoding="utf-8")
    assert R.load_excluded_readings(path, R.CDEC_STORAGE_SENSOR) == {}


def test_the_adapter_drops_exactly_the_stamped_readings(monkeypatch, capsys):
    """Both Lake Havasu readings, and nothing that merely resembles them.

    Three near misses in the same fetch: the same day carrying a different
    value, the same value under another station's stamp, and an ordinary
    month. Each must survive, or the exclusion is a filter on the series
    rather than on five named readings.
    """
    monkeypatch.setattr(R.providers, "_get_cdec_json", lambda params: [
        cdec_row("2019-11-1 00:00", 601300, "M"),
        cdec_row("2024-11-1 00:00", 5775421, "M"),
        cdec_row("2025-5-1 00:00", 5913000, "M"),
        cdec_row("2025-6-1 00:00", 597200, "M"),
        cdec_row("2023-3-1 00:00", 82410, "M"),
    ])
    frame = R.fetch_cdec_series("HVS", "monthly", "20150101", "20260801")
    assert frame["storage_af"].tolist() == [601300.0, 82410.0, 597200.0]
    assert frame["date"].dt.strftime("%Y-%m-%d").tolist() == [
        "2019-11-30", "2023-03-31", "2025-06-30"], \
        "Grant Lake's excluded stamp is not Lake Havasu's reading"

    printed = capsys.readouterr().out
    assert "HVS: 2 reviewed reading(s) excluded (ADR-116)" in printed
    assert "2025-5-1 00:00" in printed and "5,913,000 acre-feet" in printed
    assert "2024-11-1 00:00" in printed and "5,775,421 acre-feet" in printed
    assert "issues/44" in printed


def test_a_corrected_reading_at_an_excluded_stamp_is_published(monkeypatch):
    """The raw value is part of the reading's identity (ADR-116).

    Every one of the four issues asks the provider to correct the record.
    When one does, the corrected figure is a different reading and must not
    go on being dropped by an exclusion nobody has revisited.
    """
    monkeypatch.setattr(R.providers, "_get_cdec_json", lambda params: [
        cdec_row("2025-5-1 00:00", 591300, "M"),
    ])
    frame = R.fetch_cdec_series("HVS", "monthly", "20250101", "20250801")
    assert frame["storage_af"].tolist() == [591300.0]


def test_a_station_with_no_exclusion_is_untouched(monkeypatch, capsys):
    monkeypatch.setattr(R.providers, "_get_cdec_json", lambda params: [
        cdec_row("2025-5-1 00:00", 5913000, "M"),
    ])
    frame = R.fetch_cdec_series("SHA", "monthly", "20250101", "20250801")
    assert frame["storage_af"].tolist() == [5913000.0]
    assert "ADR-116" not in capsys.readouterr().out


#: Lake Almanor's daily series around two of its excluded readings, as the
#: service wrote them: a zero on 22 June 2017 and 8,918,440 on 4 April 2020.
ALMANOR_DAYS = [
    ("2017-6-21 00:00", 1102825), ("2017-6-22 00:00", 0),
    ("2017-6-23 00:00", 1102289), ("2020-4-3 00:00", 888881),
    ("2020-4-4 00:00", 8918440), ("2020-4-5 00:00", 894069),
]


def test_the_record_figures_are_computed_without_the_excluded_readings(monkeypatch):
    """The published record high and low read the series the adapter returns.

    The exclusion is applied in `fetch_cdec_series`, so `summarize` never
    sees the two readings and the record figures are the water's own.
    """
    monkeypatch.setattr(R.providers, "_get_cdec_json",
                        lambda params: [cdec_row(day, value) for day, value in ALMANOR_DAYS])
    frame = R.fetch_cdec_series("ALM", "daily", "20150101", "20201231")
    record = R.summarize("Lake Almanor", None, 40.2, -121.2, frame, TODAY,
                         {"capacity_af": 1140000.0, "capacity_basis": "normal_storage"},
                         source_key="cdec", source_station_id="ALM")
    assert record["record_max_af"] == 1102825
    assert record["record_min_af"] == 888881


def test_an_excluded_newest_reading_leaves_the_day_before_as_the_newest(monkeypatch):
    """The published value and its date are the last accepted reading's.

    Lake Almanor's 282,271 on 21 December 2026 was the newest reading, so it
    was the reservoir's current storage and its seven-day change.
    """
    monkeypatch.setattr(R.providers, "_get_cdec_json", lambda params: [
        cdec_row("2026-12-13 00:00", 830194), cdec_row("2026-12-20 00:00", 827070),
        cdec_row("2026-12-21 00:00", 282271)])
    frame = R.fetch_cdec_series("ALM", "daily", "20261201", "20261223")
    record = R.summarize("Lake Almanor", None, 40.2, -121.2, frame,
                         pd.Timestamp("2026-12-22"),
                         {"capacity_af": 1140000.0, "capacity_basis": "normal_storage"},
                         source_key="cdec", source_station_id="ALM")
    assert record["as_of"] == "2026-12-20"
    assert record["current_storage_af"] == 827070
    assert record["change_7d_af"] == -3124


def test_without_the_exclusions_the_same_series_is_reported_for_review(monkeypatch, capsys):
    """The screen reports both figures, and it removes nothing."""
    monkeypatch.setattr(R.providers, "_get_cdec_json",
                        lambda params: [cdec_row(day, value) for day, value in ALMANOR_DAYS])
    frame = R.fetch_cdec_series("SHA", "daily", "20150101", "20201231")
    record = R.summarize("Testwater", None, 40.2, -121.2, frame, TODAY,
                         {"capacity_af": 1140000.0, "capacity_basis": "normal_storage"},
                         source_key="cdec", source_station_id="SHA")
    assert record["record_max_af"] == 8918440
    assert record["record_min_af"] == 0
    printed = capsys.readouterr().out
    assert "::warning title=Record figure for review::Testwater (SHA) -- " \
        "record high above the full level: 8,918,440" in printed
    assert "record low far below its neighbours: 0 acre-feet on 2017-06-22" in printed


def test_the_record_high_is_compared_with_the_largest_full_level_it_had():
    """A reservoir held below its full level today held more before (ADR-111)."""
    series = pd.Series([900.0, 1000.0, 950.0],
                       index=pd.date_range("2020-01-01", periods=3, freq="D"))
    held = {"capacity_af": 500.0, "capacity_basis": "operating_restriction",
            "physical_capacity_af": 1000.0}
    assert R.report_record_figures("Held", "X", series, held) == []
    versions = {"capacity_af": 500.0, "capacity_versions": [
        {"capacity_af": 1000.0}, {"capacity_af": 500.0}]}
    assert R.report_record_figures("Held", "X", series, versions) == []
    assert R.report_record_figures("Held", "X", series, {"capacity_af": 500.0})


def test_a_cdec_month_still_in_progress_is_not_dated_in_the_future(monkeypatch):
    """Moving the stamp to the month's end must not publish a date ahead of
    today. It costs the current month's row, which is the conservative half of
    the trade and only arises if the service ever stamps one early."""
    today = R.local_today()
    monkeypatch.setattr(R.providers, "_get_cdec_json", lambda params: [
        cdec_row(today.strftime("%Y-%-m-1 00:00"), 500, "M"),
    ])
    frame = R.fetch_cdec_series("ORO", "monthly", "20260801", "20260831")
    assert frame.empty or frame["date"].max() <= today


def test_cdec_with_nothing_to_say_answers_an_empty_frame(monkeypatch):
    """The shape the caller expects, so a quiet station is not a crash."""
    monkeypatch.setattr(R.providers, "_get_cdec_json", lambda params: [
        cdec_row("2026-8-10 00:00", R.CDEC_MISSING_VALUE),
    ])
    frame = R.fetch_cdec_series("SHA", "daily", "20260801", "20260821")
    assert frame.empty
    assert list(frame.columns) == ["date", "storage_af"]


def test_cdec_asks_for_the_cadence_it_was_given(monkeypatch):
    """Monthly stations must not be asked for a daily series."""
    seen = {}
    monkeypatch.setattr(R.providers, "_get_cdec_json",
                        lambda params: seen.update(params) or [])
    R.fetch_cdec_series("SHA", "monthly", "20150101", "20260820")
    assert seen["dur_code"] == "M"
    assert seen["SensorNums"] == str(R.CDEC_STORAGE_SENSOR)
    assert seen["Start"] == "2015-01-01" and seen["End"] == "2026-08-20"
    R.fetch_cdec_series("SHA", "daily", "20150101", "20260820")
    assert seen["dur_code"] == "D"


# --- published output -----------------------------------------------------

def test_committed_reservoirs_json_is_well_formed():
    """Guards the file the dashboards actually read."""
    payload = json.loads((Path(__file__).resolve().parent.parent / "reservoirs.json").read_text())
    assert isinstance(payload, dict), "expected the envelope shape"
    records = payload["reservoirs"]
    assert len(records) == payload["reservoir_count"]
    assert payload["stale_count"] == sum(1 for r in records if r["is_stale"])

    # The roster is conserved: withdrawing a reservoir for old data takes it
    # out of `reservoirs` and puts it in `withdrawn`, and never loses it
    # (ADR-056). Asserting the union rather than the published count is what
    # keeps a silent drop -- a name that falls out of both -- from passing.
    withdrawn = payload.get("withdrawn", [])
    assert len(withdrawn) == payload.get("withdrawn_count", 0)
    published_names = {r["name"] for r in records}
    withdrawn_names = {entry["name"] for entry in withdrawn}
    assert published_names.isdisjoint(withdrawn_names), (
        "a reservoir is both published and withdrawn")
    assert published_names | withdrawn_names == set(R.ALL_RESERVOIR_NAMES)

    for entry in withdrawn:
        assert entry["days_stale"] > payload["withdraw_after_days"], entry["name"]
        # A withdrawn reservoir must not carry the figure it was withdrawn
        # for. Publishing it in a quieter shape is still publishing it.
        assert "current_storage_af" not in entry, entry["name"]
        assert "monthly" not in entry, entry["name"]

    for record in records:
        for key in ("name", "as_of", "days_stale", "is_stale", "fetch_ok",
                    "current_storage_af", "record_max_af", "pct_of_record_max",
                    "lat", "lon", "monthly"):
            assert key in record, f"{record.get('name')} missing {key}"
        assert -180 <= record["lon"] <= 0 and 0 <= record["lat"] <= 90
        assert record["monthly"], f"{record['name']} has no monthly history"

    # Watershed membership, once the refresh has run at least once with it.
    # Asserted on the committed file because a reservoir with no basin
    # silently disappears from every drainage-area total rather than failing.
    watersheds = payload["watersheds"]
    assert watersheds["unassigned"] == 0, "some reservoirs have no drainage area"
    assert watersheds["assigned"] == len(records)
    assert watersheds["intersects_utah"] == sum(
        1 for record in records if record["intersects_utah"])
    for record in records:
        assert record["huc6"], f"{record['name']} has no drainage area"
        assert record["huc6_name"] and record["huc_assignment_source"]
        assert isinstance(record["in_utah"], bool)
        assert isinstance(record["intersects_utah"], bool)


def test_one_export_contains_capacity_and_every_visualization_geography():
    sections = R.build_export_sections()

    # 4 since ADR-067 dropped the state outline. 3 rekeyed the capacity
    # catalog by station id (ADR-066). Both are breaks, versioned rather
    # than slipped in.
    assert sections["schema_version"] == 4
    # Keyed by the station the capacity belongs to, not the name it is called
    # by (ADR-066). Deer Creek is RISE item 290.
    assert sections["capacity_catalog"]["capacities"]["290"]["nid_id"] == "UT10117"
    assert sections["capacity_catalog"]["capacities"]["290"]["name"] == "Deer Creek"
    assert sections["capacity_catalog"]["keyed_by"] == "source_station_id"
    reviewed_ids = (R.ALL_RESERVOIR_IDS - set(R.BASE_AWDB_RESERVOIRS))
    assert reviewed_ids <= set(sections["capacity_catalog"]["capacities"])
    geography = sections["geography"]
    # No state outline here (ADR-067): no map draws a mask from it any more,
    # so `geography` is watersheds and nothing else.
    assert set(geography) == {"watersheds"}
    watersheds = geography["watersheds"]
    assert watersheds["default_scope"] == "west-huc6"
    # R1 moved the roster scope to the whole west (ADR-063's supersession):
    # admitting the AWDB west means the box the storage map opens on has to
    # follow the reservoirs out past the fourteen Utah-connected areas.
    assert watersheds["roster_scope"] == "west-huc6"
    assert watersheds["scopes"]["west-huc6"]["unit_count"] == 75
    assert watersheds["scopes"]["west-huc8"]["unit_count"] == 571
    assert watersheds["scopes"]["utah-connected"]["unit_count"] == 14
    assert watersheds["scopes"]["upper-colorado"]["unit_count"] == 10
    assert watersheds["drawn_scopes"] == {
        "2": "west-huc2", "4": "west-huc4", "6": "west-huc6",
        "8": "west-huc8"}
    assert watersheds["drought_scopes"] == watersheds["drawn_scopes"]


def test_the_committed_reference_export_matches_the_files_it_is_built_from():
    """The published copy is derived data, and derived data drifts.

    reference.json is committed so the deploy needs no Python step, which
    means a change to capacities.json or a boundary file leaves a published
    file describing the previous version of the geography until someone
    remembers to re-run the generator. This is the reminder: it fails until
    the export is rebuilt in the same commit.
    """
    from tools.build_reference_export import render

    committed = R.EXPORT_PATH.read_text(encoding="utf-8")
    assert committed == render(R.build_export_sections()), (
        "reference.json no longer matches its sources; "
        "re-run python tools/build_reference_export.py")


def test_the_export_publishes_the_committed_roster_unchanged():
    """One geography, not a second copy of it that can disagree.

    Two files naming the same areas is how the maps come to disagree about
    which drainage area a reservoir is in. The export is a repackaging of
    the committed boundary files and must name exactly the areas they hold,
    in their order -- that is the ADR-018 guarantee, and it survives the
    polygons leaving the payload because the codes still come out of the
    same file the pipeline assigns reservoirs with.

    The state outline used to be republished whole for the same reason: it
    was 19 KB, both maps masked with it, and no hosted service published the
    reviewed UGRC polygon. ADR-067 retired the mask -- a dashboard drawing 75
    basins across 11 states has no single state to grey the rest of the map
    around -- so `utah-boundary.geojson` stays committed and reviewed for
    Python's own `in_utah` and `intersects_utah` classification and stops
    travelling in this export.
    """
    geography = R.build_export_sections()["geography"]
    root = Path(__file__).resolve().parent.parent

    def roster(path):
        # Reuses `huc.units_from_collection` and `huc.outer_bbox` rather than
        # reimplementing the bounds arithmetic here: this test is checking
        # that the export repackages the committed file, not re-deriving a
        # second answer for what a unit's box is and hoping it agrees.
        boundaries = json.loads((root / path).read_text())
        exact_bounds = {unit["huc6"]: unit["bounds"]
                        for unit in huc.units_from_collection(boundaries)}
        return [{"huc6": feature["properties"]["huc6"],
                 "name": feature["properties"].get("name", ""),
                 "states": feature["properties"].get("states", ""),
                 "bbox": huc.outer_bbox(exact_bounds[feature["properties"]["huc6"]])}
                for feature in boundaries["features"]]

    scopes = geography["watersheds"]["scopes"]
    assert scopes["utah-connected"]["units"] == roster("huc6.geojson")
    assert scopes["upper-colorado"]["units"] == roster(
        "data/watersheds/upper-colorado-huc6.geojson")
    assert scopes["west-huc6"]["units"] == roster(
        "data/watersheds/west-huc6.geojson")

    # Two scopes are named. They stopped being the same name when the
    # coverage moved west (ADR-063) and started being the same name again
    # when R1 admitted the AWDB west and moved the roster scope to match the
    # drawn one. Both must still be scopes this file publishes, or a client
    # following either name has nothing to follow -- and `utah-connected`
    # stays published in its own right: 16 of the 137 R1 candidates land
    # inside it, and an old link naming it must keep resolving.
    watersheds = geography["watersheds"]
    assert watersheds["default_scope"] == "west-huc6"
    assert watersheds["roster_scope"] == "west-huc6"
    assert set(scopes) >= {watersheds["default_scope"], watersheds["roster_scope"]}
    assert scopes["west-huc6"]["unit_count"] == 75
    assert scopes["utah-connected"]["unit_count"] == 14


def test_the_export_carries_no_polygons_but_the_state_outline():
    """The 982 KB that used to travel in this file, asserted gone.

    Every map page fetches this file whole on every load, and the drainage
    polygons in it were 98% of its bytes -- then walked coordinate by
    coordinate on the main thread to type-check them. The maps take their
    outlines from the hosted Watershed Boundary Dataset now. This is the
    guard that keeps the geometry from drifting back in: a scope entry that
    quietly regained a `boundaries` key would restore the whole cost without
    changing a single rendered pixel.
    """
    from tools.build_reference_export import render

    sections = R.build_export_sections()
    for name, scope in sections["geography"]["watersheds"]["scopes"].items():
        assert "boundaries" not in scope, f"{name} is publishing polygons again"
        # The code arrives under the attribute the level names, so a HUC-4
        # scope publishes `huc4` (ADR-050). `bbox` joined the roster in S1
        # (OPENING-SCOPE-AND-THE-WESTERN-ROSTER.md) -- four numbers, not a
        # ring, and the length check below is what keeps it that way: a
        # `bbox` that quietly grew into a polygon would restore the whole
        # cost this test exists to keep out, under a name that reads as safe.
        field = f"huc{scope['level']}"
        assert all(set(unit) == {field, "name", "states", "bbox"} for unit in scope["units"])
        assert all(len(unit["bbox"]) == 4
                   and all(isinstance(value, float) for value in unit["bbox"])
                   for unit in scope["units"])

    # Measured on the wire, never raw (ADR-051, ADR-052). GitHub Pages
    # compresses this file and every map page fetches it whole on every
    # load, so the raw count overstates what a reader pays by five and a
    # half times -- 129,607 bytes raw against 23,008 gzipped on 2026-08-20,
    # when R3 put 142 California reservoirs into the capacity catalogue.
    # The budget is what keeps the polygons out: they were 982 KB raw and
    # would not fit under this compressed either, and the structural
    # assertions above are what say so directly.
    assert len(gzip.compress(render(sections).encode("utf-8"), 9)) < 64_000


# --- watershed enrichment -------------------------------------------------

def test_the_cross_border_review_is_keyed_by_stations_on_the_roster():
    """A waterbody review is a fact about one reservoir, so its key is the
    station id the roster is keyed by and its name is that station's label
    (ADR-066). A key that drifts from the roster is a review of nothing:
    the lookup misses and the entry quietly defaults to the point's state,
    which is exactly the wrong answer for every reservoir in this table.
    """
    for station, entry in huc.CROSS_BORDER_WATERBODIES.items():
        assert station in R.ALL_RESERVOIR_IDS, entry.get("name", station)
        assert entry["name"] == R.RESERVOIR_NAMES[station], station


def test_every_record_gets_a_watershed_and_the_summary_agrees():
    # Each record carries the station it was fetched with, which is what the
    # reviewed dam point is looked up by (ADR-066).
    records = [{"name": "Deer Creek", "source_station_id": "290",
                "lat": 40.43511, "lon": -111.50035},
               {"name": "Bear Lake", "source_station_id": "10055500:ID:BOR",
                "lat": 42.11667, "lon": -111.30000}]
    summary = R.attach_watersheds(records)
    # Deer Creek has a dam in the National Inventory of Dams and Bear Lake
    # does not, so exactly one of the two is assigned by its dam -- and each
    # record says which kind of point produced it.
    assert summary == {"unit_count": 75, "assigned": 2, "unassigned": 0,
                       "assigned_by_dam": 1}
    assert records[0]["huc6"] == "160202" and records[0]["in_utah"] is True
    assert records[0]["huc_assignment_source"] == "nid_dam_point"
    # Bear Lake's gage is on the Idaho side, and the dashboard should say so
    # rather than rounding it into the state to keep a tidy count.
    assert records[1]["huc6"] == "160102" and records[1]["in_utah"] is False
    assert records[1]["intersects_utah"] is True
    assert records[1]["huc_assignment_source"] == "published_point"


def test_a_carried_forward_record_still_gets_its_watershed():
    """A reservoir whose feed went quiet has not moved. Leaving it without a
    basin would drop it out of every watershed total on the day it most needs
    to be visible as late data."""
    records = [{"name": "Steinaker", "lat": 40.51456, "lon": -109.53275,
                "fetch_ok": False, "is_stale": True}]
    R.attach_watersheds(records)
    assert records[0]["huc6"] == "140600"
    assert records[0]["fetch_ok"] is False


def test_a_record_without_coordinates_is_counted_not_crashed_on():
    records = [{"name": "Nowhere"}, {"name": "Deer Creek", "lat": 40.43511,
                                     "lon": -111.50035}]
    summary = R.attach_watersheds(records)
    assert summary["assigned"] == 1 and summary["unassigned"] == 1
    assert "huc6" not in records[0]


def test_a_missing_boundary_file_does_not_lose_the_days_data(monkeypatch, tmp_path):
    """HUC fields are optional, but Utah scope does not need the HUC file."""
    monkeypatch.setattr(R.huc, "BOUNDARY_PATH", tmp_path / "absent.geojson")
    records = [{"name": "Deer Creek", "lat": 40.43511, "lon": -111.50035}]
    summary = R.attach_watersheds(records)
    assert summary == {"unit_count": 0, "assigned": 0, "unassigned": 1}
    assert records[0] == {
        "name": "Deer Creek",
        "lat": 40.43511,
        "lon": -111.50035,
        "in_utah": True,
        "intersects_utah": True,
    }


if __name__ == "__main__":
    sys.exit(pytest.main([__file__, "-v"]))


def test_the_refresh_hour_puts_every_western_zone_on_one_date():
    """`LOCAL_TZ` is a safe simplification only because of when this runs.

    Staleness is `today - as_of`, and `today` is decided in one zone while
    the west spans three. That only matters if the refresh runs near a date
    boundary somewhere -- so this asserts it does not, from the workflow's
    own cron rather than from a comment.
    """
    import re
    from datetime import datetime, timezone
    from zoneinfo import ZoneInfo

    workflow = (Path(__file__).resolve().parent.parent
                / ".github/workflows/refresh-data.yml").read_text(encoding="utf-8")
    hours = {int(match) for match in re.findall(r'cron:\s*"\d+\s+(\d+)', workflow)}
    assert hours, "no cron hour found in the refresh workflow"

    western = ("America/Los_Angeles", "America/Denver", "America/Chicago",
               "America/Phoenix")
    # Both sides of the daylight-saving change, since the cron does not move.
    for month, day in ((1, 15), (7, 15)):
        for hour in hours:
            moment = datetime(2026, month, day, hour, tzinfo=timezone.utc)
            dates = {moment.astimezone(ZoneInfo(zone)).date() for zone in western}
            assert len(dates) == 1, (
                f"at {hour:02d}:00 UTC on {month}/{day} the western zones "
                f"disagree about the date ({sorted(dates)}), so LOCAL_TZ "
                "would change how stale a reading looks")
            # And far enough from midnight that a slow start cannot drift over.
            local = moment.astimezone(ZoneInfo("America/Los_Angeles"))
            assert 1 <= local.hour <= 22, (
                f"the refresh starts at {local.hour:02d}:00 Pacific, close "
                "enough to a date boundary that the zone choice matters")


# --- every year gets one vote ---------------------------------------------

def test_a_dense_year_does_not_outvote_a_sparse_one():
    """The estimator's whole point, in the case that motivated it.

    Ten years at 1000 reported once a month, one year at 100 reported every
    day. Pooling the readings gives the dense year about thirty times the
    weight of each sparse one, so it drags the median down and the "normal"
    becomes a fact about who reports often. One value per year puts the median
    back where the years say it is.
    """
    dense_year = TODAY.year - 1
    rows = []
    for year in range(TODAY.year - 11, TODAY.year):
        if year == dense_year:
            for day in pd.date_range(f"{year}-06-08", f"{year}-06-22", freq="D"):
                rows.append((day, 100.0))
        else:
            rows.append((pd.Timestamp(f"{year}-06-15"), 1000.0))
    index = pd.DatetimeIndex([row[0] for row in rows])
    series = pd.Series([row[1] for row in rows], index=index)

    yearly = R.annual_seasonal_values(series, pd.Timestamp(f"{TODAY.year}-06-15"))
    assert len(yearly) == 11
    assert yearly[dense_year] == 100.0
    # Ten years at 1000 and one at 100: the years say 1000.
    assert float(yearly.median()) == 1000.0
    # Pooled, the fifteen daily readings would have pulled it well below.
    window = R.seasonal_window(series, pd.Timestamp(f"{TODAY.year}-06-15"))
    assert float(window.median()) < 1000.0


def test_the_sample_size_is_years_not_readings():
    """`sample_years` must count the sample the statistic actually has."""
    index = pd.date_range("2015-01-01", TODAY, freq="D")
    series = pd.Series(np.linspace(900, 1100, len(index)), index=index)
    frame = pd.DataFrame({"date": index, "storage_af": series.to_numpy()})
    record = R.summarize("Daily", 994, 40.0, -111.0, frame, TODAY)

    prior = R.prior_annual_seasonal_values(series, TODAY)
    assert record["seasonal_sample_years"] == len(prior)
    assert record["seasonal_sample_years"] == TODAY.year - 2015


def test_the_rank_is_ordinal_and_names_what_it_is_of():
    """"Third-lowest of eleven" cannot be read as more precise than it is."""
    index = pd.date_range("2015-01-01", TODAY, freq="D")
    # Each prior year flat at its own level, rising with the year, so the
    # ordering of the annual representatives is known exactly.
    values = np.where(index.year < TODAY.year,
                      (index.year - 2014) * 100.0, 250.0)
    series = pd.Series(values, index=index)

    prior_count = TODAY.year - 2015
    rank = R.seasonal_rank(series, TODAY, 250.0)
    assert rank is not None
    # Prior years sit at 100, 200, 300, ...; 250 is above exactly two of them.
    assert rank == (3, prior_count + 1)

    # The lowest reading ever must read as first of its own population, and
    # the percentile beside it as a true zero.
    lowest = R.seasonal_rank(series, TODAY, 1.0)
    assert lowest == (1, prior_count + 1)
    assert R.seasonal_percentile(series, TODAY, 1.0) == 0.0


def test_a_reservoir_with_no_prior_years_has_no_rank():
    """No years to be ordinal of; say so rather than invent a first place."""
    index = pd.date_range(f"{TODAY.year}-01-01", TODAY, freq="D")
    series = pd.Series(np.linspace(100, 50, len(index)), index=index)
    assert R.seasonal_rank(series, TODAY, 50.0) is None

    frame = pd.DataFrame({"date": index, "storage_af": series.to_numpy()})
    record = R.summarize("Brand New", 993, 40.0, -111.0, frame, TODAY)
    assert record["seasonal_rank"] is None
    assert record["seasonal_rank_of"] is None
    json.dumps(record)


def test_the_rank_and_the_percentile_agree_about_direction():
    """Two forms of one comparison. They may not disagree about which way."""
    index = pd.date_range("2015-01-01", TODAY, freq="D")
    values = np.where(index.year < TODAY.year,
                      (index.year - 2014) * 100.0, 250.0)
    series = pd.Series(values, index=index)
    for current in (50.0, 250.0, 450.0, 10_000.0):
        rank, of = R.seasonal_rank(series, TODAY, current)
        percentile = R.seasonal_percentile(series, TODAY, current)
        assert 1 <= rank <= of
        # Both count the same prior years, so the highest rank and a
        # percentile of 100 have to arrive together.
        assert (rank == of) == (percentile == 100.0)


def test_a_tie_reads_the_same_in_both_forms():
    """A year at exactly the current value counts as not-below in both.

    The percentile counted ties as at-or-below while the rank counted
    strictly below, so a reading that tied the lowest year on record
    published "lowest of 12" beside a percentile of 9.1 -- one comparison,
    two answers, printed in one details-panel row. Thief Valley did exactly
    that in a committed payload.
    """
    index = pd.date_range("2015-01-01", TODAY, freq="D")
    values = np.where(index.year < TODAY.year,
                      (index.year - 2014) * 100.0, 100.0)
    series = pd.Series(values, index=index)
    prior_count = TODAY.year - 2015

    # Current ties the lowest prior year: lowest ever, and a true zero.
    assert R.seasonal_rank(series, TODAY, 100.0) == (1, prior_count + 1)
    assert R.seasonal_percentile(series, TODAY, 100.0) == 0.0

    # Current ties the highest prior year: not above it, so not the highest
    # rank and not the hundredth percentile.
    highest = prior_count * 100.0
    rank, of = R.seasonal_rank(series, TODAY, highest)
    assert rank == of - 1
    assert R.seasonal_percentile(series, TODAY, highest) < 100.0


def test_a_vote_near_the_new_year_is_one_winter():
    """The wrapped window groups by instance, not by calendar year.

    Grouping by calendar year medianed a year's early-January readings --
    the winter before -- with its late-December ones -- the winter after --
    into one vote, and counted the current winter's December as "prior"
    evidence. Each winter here sits at its own constant level, so a vote
    that blends two of them is visible immediately.
    """
    index = pd.date_range("2020-12-01", "2026-01-05", freq="D")
    # Winter W runs December W through January W+1 and holds 1000 + 100*W-ish;
    # the current winter (December 2025 into January 2026) collapses to 55.
    winter = np.where(index.month == 12, index.year, index.year - 1)
    values = np.where(winter == 2025, 55.0, (winter - 2020) * 100.0 + 1000.0)
    series = pd.Series(values, index=index)
    ref = pd.Timestamp("2026-01-02")

    yearly = R.annual_seasonal_values(series, ref)
    # Each instance, labelled by its January year, is exactly its winter's
    # level -- nothing blended from the winter before or after.
    for year, level in ((2021, 1000.0), (2022, 1100.0), (2023, 1200.0),
                        (2024, 1300.0), (2025, 1400.0), (2026, 55.0)):
        assert yearly[year] == level

    # The current winter's December is current-winter evidence, not a prior
    # year, so it is excluded whole -- December half included.
    prior = R.prior_annual_seasonal_values(series, ref)
    assert list(prior.index) == [2021, 2022, 2023, 2024, 2025]
    assert 55.0 not in set(prior.to_numpy())
    assert R.seasonal_rank(series, ref, 55.0) == (1, 6)
    assert R.seasonal_percentile(series, ref, 55.0) == 0.0


def test_the_pipeline_publishes_the_estimator_it_used():
    """A field can keep its name while the statistic under it changes."""
    assert R.METHOD_VERSION
    import tools.build_normal_baselines as B
    assert B.METHOD_VERSION == R.METHOD_VERSION, (
        "the two baselines are published to be compared with each other, so "
        "they must be built by the same estimator")


def test_a_change_says_what_it_is_a_change_from():
    """"30-day change" is the date asked for, not the date used.

    The nearest usable reading is taken within a tolerance -- ten days for a
    daily feed and forty-five for a month-end one -- so a row headed "Change
    in 1 year" has covered anything from 320 days to 410, and the payload
    published no way to tell which.
    """
    index = pd.date_range("2015-01-01", TODAY, freq="D")
    series = pd.Series(range(len(index)), index=index, dtype="float64")
    frame = pd.DataFrame({"date": index, "storage_af": series.to_numpy()})
    record = R.summarize("Daily", 992, 40.0, -111.0, frame, TODAY)

    for label, days in (("7d", 7), ("30d", 30), ("365d", 365)):
        reference = record[f"change_{label}_reference_date"]
        elapsed = record[f"change_{label}_elapsed_days"]
        assert reference is not None, label
        # A daily series has the exact day, so the interval is the named one.
        assert elapsed == days, label
        assert (pd.Timestamp(record["as_of"]) - pd.Timestamp(reference)).days == elapsed


def test_a_gappy_series_reports_the_interval_it_actually_used():
    """The point of the field: the reading used is not the one asked for."""
    # Month-end readings only, so a 30-day target lands between two of them.
    index = pd.DatetimeIndex(
        pd.date_range("2015-01-31", TODAY, freq="ME"))
    series = pd.Series(range(len(index)), index=index, dtype="float64")
    frame = pd.DataFrame({"date": index, "storage_af": series.to_numpy()})
    record = R.summarize("Monthly", 991, 40.0, -111.0, frame, TODAY,
                         data_frequency="monthly", change_tolerance_days=45)

    # A monthly series cannot support a seven-day claim and does not make one.
    assert record["change_7d_af"] is None
    assert record["change_7d_reference_date"] is None
    assert record["change_7d_elapsed_days"] is None

    for label in ("30d", "365d"):
        if record[f"change_{label}_af"] is None:
            continue
        elapsed = record[f"change_{label}_elapsed_days"]
        reference = record[f"change_{label}_reference_date"]
        assert elapsed is not None and reference is not None, label
        # Whatever it is, it is stated rather than assumed from the name.
        assert elapsed > 0, label
        assert (pd.Timestamp(record["as_of"])
                - pd.Timestamp(reference)).days == elapsed


def test_a_change_that_cannot_be_made_names_no_reference():
    """Absent is not zero, and an interval for a change that does not exist
    would be a date with nothing measured from it."""
    index = pd.date_range(f"{TODAY.year}-06-01", TODAY, freq="D")
    series = pd.Series(1.0, index=index)
    frame = pd.DataFrame({"date": index, "storage_af": series.to_numpy()})
    record = R.summarize("Young", 990, 40.0, -111.0, frame, TODAY)

    assert record["change_365d_af"] is None
    assert record["change_365d_reference_date"] is None
    assert record["change_365d_elapsed_days"] is None
    json.dumps(record)



# --- storage gained since the low (ADR-134) --------------------------------

def _daily_frame(values, end=TODAY):
    index = pd.date_range(end=end, periods=len(values), freq="D")
    return pd.DataFrame({"date": index, "storage_af": np.asarray(values, dtype="float64")})


def test_the_gain_is_measured_from_a_low_inside_the_window():
    """Falling for 140 days, then rising for 60: the low is 60 days back."""
    values = list(np.linspace(9000, 2000, 140)) + list(np.linspace(2100, 8000, 60))
    record = R.summarize("Storm", 980, 40.0, -111.0, _daily_frame(values), TODAY)

    assert record["low_120d_af"] == 2000
    assert record["low_120d_date"] == (TODAY - pd.Timedelta(days=60)).date().isoformat()
    assert record["change_since_low_af"] == 6000
    json.dumps(record)


def test_a_low_older_than_the_window_is_not_the_low():
    """The low is this season's: a deeper one 179 days back is outside it."""
    values = [100.0] + [5000.0] * 29 + list(np.linspace(4000, 6000, 150))
    record = R.summarize("Old low", 979, 40.0, -111.0, _daily_frame(values), TODAY)

    start = TODAY - pd.Timedelta(days=LOW_WINDOW_DAYS)
    assert pd.Timestamp(record["low_120d_date"]) > start
    assert record["low_120d_af"] > 100


def test_a_reservoir_at_its_low_today_has_gained_nothing():
    values = list(np.linspace(9000, 3000, 200))
    record = R.summarize("Falling", 978, 40.0, -111.0, _daily_frame(values), TODAY)

    assert record["low_120d_date"] == record["as_of"]
    assert record["change_since_low_af"] == 0


def test_a_tie_takes_the_latest_date():
    """Held flat at the low, the gain is measured from the last day there."""
    values = [6000.0] * 100 + [2500.0] * 10 + [3000.0] * 5 + [2500.0] * 3 + [4000.0] * 2
    record = R.summarize("Flat", 977, 40.0, -111.0, _daily_frame(values), TODAY)

    assert record["low_120d_af"] == 2500
    assert record["low_120d_date"] == (TODAY - pd.Timedelta(days=2)).date().isoformat()
    assert record["change_since_low_af"] == 1500


def test_a_gap_in_the_window_publishes_no_low():
    """99 readings in 120 days: the missing 21 are where the low could be."""
    frame = _daily_frame(list(np.linspace(9000, 3000, 200)))
    gap = frame["date"].between(TODAY - pd.Timedelta(days=60),
                                TODAY - pd.Timedelta(days=40))
    assert int(gap.sum()) == 21
    record = R.summarize("Gappy", 976, 40.0, -111.0, frame[~gap], TODAY)

    assert record["low_120d_af"] is None
    assert record["low_120d_date"] is None
    assert record["change_since_low_af"] is None
    # One reading fewer missing is enough.
    record = R.summarize("Gappy", 976, 40.0, -111.0,
                         frame[~gap].pipe(lambda f: pd.concat(
                             [f, frame[gap].head(1)]).sort_values("date")), TODAY)
    assert record["change_since_low_af"] is not None


def test_a_monthly_record_publishes_no_low():
    index = pd.DatetimeIndex(pd.date_range("2015-01-31", TODAY, freq="ME"))
    frame = pd.DataFrame({"date": index, "storage_af": np.arange(len(index), dtype="float64")})
    record = R.summarize("Monthly", 975, 40.0, -111.0, frame, TODAY,
                         data_frequency="monthly", change_tolerance_days=45)

    assert record["low_120d_af"] is None
    assert record["low_120d_date"] is None
    assert record["change_since_low_af"] is None


def test_a_late_record_publishes_no_low():
    values = list(np.linspace(9000, 3000, 200))
    late = R.summarize("Late", 974, 40.0, -111.0,
                       _daily_frame(values, end=TODAY - pd.Timedelta(days=5)), TODAY)
    assert late["is_stale"] is True
    assert late["change_since_low_af"] is None

    fresh = R.summarize("Fresh", 973, 40.0, -111.0, _daily_frame(values), TODAY)
    assert fresh["change_since_low_af"] is not None
    carried = R.carry_forward(fresh, TODAY, "fetch failed")
    assert carried["low_120d_af"] is None
    assert carried["low_120d_date"] is None
    assert carried["change_since_low_af"] is None
    assert carried["current_storage_af"] == fresh["current_storage_af"]

# --- the fourth provider: Colorado's telemetry service ----------------------

def cdss_row(day, value):
    """A series row as the service writes it: ISO date, no zone."""
    return {"abbrev": "GRARESCO", "parameter": "STORAGE",
            "measDate": f"{day}T00:00:00", "measValue": value,
            "measUnit": "ACFT", "flagA": "O", "flagB": None, "measCount": 96}


def test_cdss_answers_the_same_contract_as_the_other_providers(monkeypatch):
    """Sorted, deduplicated to the last reading, and nothing after today."""
    later = (R.local_today() + pd.Timedelta(days=3)).strftime("%Y-%m-%d")
    monkeypatch.setattr(R.providers, "_get_cdss_json", lambda url, params: [
        cdss_row("2026-08-12", 300),
        cdss_row("2026-08-10", 100),
        cdss_row("2026-08-10", 111),
        cdss_row(later, 999),
    ])
    frame = R.fetch_cdss_series("GRARESCO", "20260801", "20261231")
    assert frame["date"].dt.strftime("%Y-%m-%d").tolist() == ["2026-08-10", "2026-08-12"]
    assert frame["storage_af"].tolist() == [111.0, 300.0], "last reading wins"


def test_cdss_drops_a_negative_rather_than_reading_it(monkeypatch):
    """No sentinel has been observed on this service -- a quiet station
    answers 404 instead -- but a value below zero is no more a measurement
    here than it is anywhere else."""
    monkeypatch.setattr(R.providers, "_get_cdss_json", lambda url, params: [
        cdss_row("2026-08-10", -1),
        cdss_row("2026-08-11", 0),
        cdss_row("2026-08-12", None),
        cdss_row("2026-08-13", 250),
    ])
    frame = R.fetch_cdss_series("GRARESCO", "20260801", "20260831")
    assert frame["date"].dt.strftime("%Y-%m-%d").tolist() == ["2026-08-11", "2026-08-13"]
    assert frame["storage_af"].tolist() == [0.0, 250.0]


def test_cdss_reads_an_empty_window_as_an_answer_not_a_failure(monkeypatch):
    """A station with no rows answers HTTP 404 whose body says zero records.
    Gross Reservoir's whole recent history arrives that way; it is an empty
    series, not an error to retry three times and raise."""

    class Response:
        status_code = 404
        content = b'"This URL is properly formatted, but returns zero records from CDSS."'

        def raise_for_status(self):
            raise AssertionError("a zero-records 404 must not raise")

    monkeypatch.setattr(R.providers.SESSION, "get",
                        lambda url, params=None, timeout=None: Response())
    rows = R.providers._get_cdss_json(R.providers.CDSS_SERIES_URL,
                                      {"abbrev": "GROSRECO"})
    assert rows == []


def test_the_colorado_roster_is_keyed_by_the_station_and_carries_evidence():
    """The same shape every other admitted file is held to (ADR-066)."""
    for abbrev, row in R.ADMITTED_CDSS_RESERVOIRS.items():
        assert row["station"] == abbrev
        assert row["cadence"] == "daily"
        assert R.REQUIRED_CAPACITY_EVIDENCE <= row["capacity"].keys(), abbrev


def test_every_colorado_admission_names_its_dam():
    """This provider publishes no full level, so every denominator is the
    inventory's -- and a percentage without its dam behind it is not published
    over just because the state changed."""
    for abbrev, row in R.ADMITTED_CDSS_RESERVOIRS.items():
        capacity = row["capacity"]
        assert capacity["nid_id"], abbrev
        assert capacity["capacity_basis"] in {
            "normal_storage", "max_storage", "nid_storage"}, abbrev


# --- the fifth provider: USGS modern daily values -------------------------

def usgs_feature(day, value, *, site="10301700", statistic="32400",
                 unit="Acre-ft"):
    return {"type": "Feature", "properties": {
        "monitoring_location_id": f"USGS-{site}",
        "parameter_code": "00054", "statistic_id": statistic,
        "time": day, "value": value, "unit_of_measure": unit,
        "approval_status": "Approved", "qualifier": None,
    }}


def test_usgs_ogc_answers_the_provider_contract_and_follows_next(monkeypatch):
    later = (R.local_today() + pd.Timedelta(days=3)).strftime("%Y-%m-%d")
    pages = [
        {"features": [usgs_feature("2026-08-12", 300),
                      usgs_feature("2026-08-10", 100)],
         "links": [{"rel": "next", "href": "https://example.test/page-2"}]},
        {"features": [usgs_feature("2026-08-10", 111),
                      usgs_feature("2026-08-11", "bad"),
                      usgs_feature(later, 999)], "links": []},
    ]
    calls = []
    monkeypatch.setattr(R.providers, "_get_usgs_json",
                        lambda url, params=None: calls.append((url, params)) or pages.pop(0))
    frame = R.fetch_usgs_series("10301700", "32400", "20260801", "20261231")
    assert frame["date"].dt.strftime("%Y-%m-%d").tolist() == [
        "2026-08-10", "2026-08-12"]
    assert frame["storage_af"].tolist() == [111.0, 300.0]
    assert calls[0][1]["monitoring_location_id"] == "USGS-10301700"
    assert calls[0][1]["statistic_id"] == "32400"
    assert calls[1] == ("https://example.test/page-2", None)


def test_usgs_ogc_rejects_rows_outside_the_reviewed_series(monkeypatch):
    monkeypatch.setattr(R.providers, "_get_usgs_json", lambda url, params=None: {
        "features": [
            usgs_feature("2026-08-10", 100, statistic="00003"),
            usgs_feature("2026-08-11", 200, site="99999999"),
            usgs_feature("2026-08-12", 300, unit="ft"),
            usgs_feature("2026-08-13", -1),
            usgs_feature("2026-08-14", 400),
        ], "links": [],
    })
    frame = R.fetch_usgs_series("10301700", "32400", "20260801", "20260831")
    assert frame["storage_af"].tolist() == [400.0]


def test_usgs_api_key_is_a_header_and_never_a_query_parameter(monkeypatch):
    seen = {}

    class Response:
        def raise_for_status(self):
            return None

        def json(self):
            return {"features": [], "links": []}

    monkeypatch.setenv("USGS_API_KEY", "secret-value")
    monkeypatch.setattr(R.providers.SESSION, "get",
                        lambda url, **kwargs: seen.update(url=url, **kwargs) or Response())
    R.providers._get_usgs_json(R.USGS_DV_URL, {"limit": 1})
    assert seen["headers"]["X-Api-Key"] == "secret-value"
    assert "api_key" not in seen["params"]
    assert "secret-value" not in seen["url"]


def test_usgs_api_key_is_required_before_a_request(monkeypatch):
    monkeypatch.delenv("USGS_API_KEY", raising=False)
    with pytest.raises(RuntimeError, match="USGS_API_KEY is required"):
        R.providers._usgs_api_key()


def test_a_key_that_cannot_be_a_header_is_refused_by_name(monkeypatch):
    """A placeholder pasted from documentation is a key of the wrong shape.

    Sent as-is it fails four libraries down, in `putheader`, with a
    `UnicodeEncodeError` naming neither this provider nor the variable at
    fault -- and ADR-098 says a key problem reads as a provider failure. The
    refusal has to name the variable, and must not quote the value: a key of
    the wrong shape is still a secret."""
    monkeypatch.setenv("USGS_API_KEY", "\u2026")

    with pytest.raises(RuntimeError, match="cannot be sent in a request header"):
        R.providers._usgs_api_key()

    monkeypatch.setenv("USGS_API_KEY", "an-ordinary-key")
    assert R.providers._usgs_api_key() == "an-ordinary-key"


def test_the_usgs_roster_pins_the_daily_statistic():
    assert {row["statistic_id"] for row in R.ADMITTED_USGS_RESERVOIRS.values()} \
        == {"30800", "32400"}
    assert R.ADMITTED_USGS_RESERVOIRS["10301700"]["statistic_id"] == "32400"


def test_srp_reduces_five_minute_values_to_the_last_reading_of_each_day(monkeypatch):
    monkeypatch.setattr(R.providers, "_get_srp_json", lambda url, params: {
        "timeSeriesData": [
            {"dataId": "expected", "readingDate": "2026-08-28T00:00:00",
             "readingValue": 10, "approval": 800, "grade": -1, "unit": "Acre-ft"},
            {"dataId": "expected", "readingDate": "2026-08-28T23:55:00",
             "readingValue": 12, "approval": 800, "grade": -1, "unit": "Acre-ft"},
            {"dataId": "expected", "readingDate": "2026-08-29T05:05:00",
             "readingValue": 11, "approval": 800, "grade": -1, "unit": "Acre-ft"},
        ]})
    frame = R.fetch_srp_series(355, "expected", "20260828", "20260829")
    assert frame["storage_af"].tolist() == [12.0, 11.0]


def test_srp_refuses_changed_identity_unit_or_quality_fields(monkeypatch):
    monkeypatch.setattr(R.providers, "_get_srp_json", lambda url, params: {
        "timeSeriesData": [{"dataId": "other", "readingDate": "2026-08-28",
                            "readingValue": 10, "approval": 800, "grade": -1,
                            "unit": "Acre-ft"}]})
    with pytest.raises(ValueError, match="identity or unit changed"):
        R.fetch_srp_series(355, "expected", "20260828", "20260829")


def test_srp_drops_explicit_all_null_gap_rows(monkeypatch):
    monkeypatch.setattr(R.providers, "_get_srp_json", lambda url, params: {
        "timeSeriesData": [
            {"dataId": None, "readingDate": "2026-08-28T00:00:00",
             "readingValue": None, "approval": None, "grade": None,
             "unit": None},
            {"dataId": "expected", "readingDate": "2026-08-28T23:55:00",
             "readingValue": 12, "approval": 800, "grade": -1,
             "unit": "Acre-ft"},
        ]})

    frame = R.fetch_srp_series(355, "expected", "20260828", "20260829")

    assert frame["storage_af"].tolist() == [12.0]


def test_srp_station_validation_pins_full_level_and_measurement():
    row = R.ADMITTED_SRP_RESERVOIRS["355"]
    station = {"stationId": 8, "reservoirDatas": [{
        "isReservoirActive": True, "maxConservationStorage": "1631532"}],
        "measurements": [{"measurementId": 355, "dataId": row["data_id"],
                          "units": "Acre-ft", "displayName": "Current Volume"}]}
    R.validate_srp_station(row, [station])


def test_dnrc_reduces_duplicate_timestamps_and_rejects_wrong_sensor(monkeypatch):
    stamp = int(pd.Timestamp("2026-08-28T22:00:00Z").timestamp() * 1000)
    monkeypatch.setattr(R.providers, "_get_dnrc_json", lambda params: {
        "features": [{"attributes": {"SensorID": "sensor", "Timestamp": stamp,
                                      "RecordedValue": 10, "GradeCode": -1,
                                      "ApprovalLevel": 800}},
                     {"attributes": {"SensorID": "sensor", "Timestamp": stamp,
                                      "RecordedValue": 11, "GradeCode": -1,
                                      "ApprovalLevel": 800}}]})
    frame = R.fetch_dnrc_series("sensor", "20260828", "20260829")
    assert frame["storage_af"].tolist() == [11.0]


def test_dense_providers_keep_each_days_last_reading(monkeypatch):
    """Two days of readings, not two readings, because one day never failed.

    Both dense adapters reduce sub-daily observations to one row per day and
    both promise the day's last. Reducing on the calendar day alone leaves
    every reading in a day holding the same sort key, and `sort_values` is not
    stable: with a single day in the frame the arbitrary choice happens to be
    the right one, and with two it is not. This fixture is the smallest one
    that can tell those apart, so it is the size the test has to be.

    The value is the reading's own index, so the assertion names exactly which
    reading of the day was published: 287 is 23:55, and 98 is 08:10.
    """
    srp_rows = []
    for index in range(576):
        stamp = pd.Timestamp("2026-08-28") + pd.Timedelta(minutes=5 * index)
        srp_rows.append({"dataId": "expected", "readingDate": stamp.isoformat(),
                         "readingValue": float(index), "approval": 800,
                         "grade": -1, "unit": "Acre-ft"})
    monkeypatch.setattr(R.providers, "_get_srp_json",
                        lambda url, params: {"timeSeriesData": srp_rows})

    frame = R.fetch_srp_series(355, "expected", "20260828", "20260829")

    assert frame["storage_af"].tolist() == [287.0, 575.0]

    base = int(pd.Timestamp("2026-08-28T00:00:00Z").timestamp() * 1000)
    features = [{"attributes": {"SensorID": "sensor",
                                "Timestamp": base + index * 900_000,
                                "RecordedValue": float(index),
                                "GradeCode": -1, "ApprovalLevel": 800}}
                for index in range(192)]
    monkeypatch.setattr(R.providers, "_get_dnrc_json",
                        lambda params: {"features": features})

    frame = R.fetch_dnrc_series("sensor", "20260828", "20260829")

    assert frame["storage_af"].tolist() == [95.0, 191.0]


def test_a_dense_provider_reduces_by_the_clock_not_by_arrival(monkeypatch):
    """A service is free to answer out of order; the day's last is a fact
    about the clock, not about which row arrived last."""
    rows = []
    for index in range(576):
        stamp = pd.Timestamp("2026-08-28") + pd.Timedelta(minutes=5 * index)
        rows.append({"dataId": "expected", "readingDate": stamp.isoformat(),
                     "readingValue": float(index), "approval": 800,
                     "grade": -1, "unit": "Acre-ft"})
    random.Random(7).shuffle(rows)
    monkeypatch.setattr(R.providers, "_get_srp_json",
                        lambda url, params: {"timeSeriesData": rows})

    frame = R.fetch_srp_series(355, "expected", "20260828", "20260829")

    assert frame["storage_af"].tolist() == [287.0, 575.0]


def test_dense_source_history_merges_by_date():
    old = pd.DataFrame({"date": pd.to_datetime(["2026-08-27", "2026-08-28"]),
                        "storage_af": [9.0, 10.0]})
    new = pd.DataFrame({"date": pd.to_datetime(["2026-08-28", "2026-08-29"]),
                        "storage_af": [11.0, 12.0]})
    merged = R.merge_source_series(old, new)
    assert merged["storage_af"].tolist() == [9.0, 11.0, 12.0]


def test_a_refetched_day_always_replaces_the_cached_one():
    """The overlap is the whole point of re-requesting a tail.

    A provider revises a provisional reading after publishing it, so the
    refresh asks again for the last several days. Every overlapping date is a
    tie between the cached frame and the fetched one, and a tie needs a rule:
    the fetch wins. Three years of cache against a month of fetch is the size
    that shows whether there is a rule, because two rows against two can
    resolve either way and still look correct."""
    days = pd.date_range("2023-08-29", periods=1097, freq="D")
    cached = pd.DataFrame({"date": days, "storage_af": [1.0] * 1097})
    overlap = days[-30:]
    fetched = pd.DataFrame({"date": overlap, "storage_af": [2.0] * 30})

    merged = R.merge_source_series(cached, fetched)

    refetched = merged[merged["date"].isin(overlap)]["storage_af"].tolist()
    assert refetched == [2.0] * 30
    assert len(merged) == 1097


# --- the monthly normal window (ADR-083) ---------------------------------

def monthly_fixture(last_month: str) -> pd.Series:
    """A daily series whose value is the year it was read in.

    Every month's readings are flat, so each month's resampled mean is its
    own calendar year -- which makes a median of month-means a median of
    years, and any change of population visible as an exact number.
    """
    days = pd.date_range("2019-01-01", last_month, freq="D")
    return pd.Series(days.year.astype(float), index=days, name="storage_af")


def test_monthly_history_anchors_the_normal_window_once():
    """Twelve months spanning a year end draw on one baseline.

    The window September 2025 through August 2026 must read every month's
    normal over 2015... no -- here 2019 through 2024: the years strictly
    before the window's own anchor. Cutting each month by its own year
    instead let the 2026 months borrow 2025 -- one extra, recent year --
    and drew two baselines joined at 1 January.
    """
    rows = R.monthly_history(monthly_fixture("2026-08-31"))
    assert len(rows) == 12
    assert rows[0]["month"] == "2025-09"
    assert rows[-1]["month"] == "2026-08"
    # One population behind every normal: median(2019..2024) = 2021.5.
    assert all(row["normal_af"] == 2021.5 for row in rows)
    # And the structure the brief asks for: every row reports the same
    # number of years behind its median.
    assert {row["normal_years"] for row in rows} == {6}


def test_monthly_history_inside_one_year_is_unchanged():
    """A window inside a single calendar year anchors at that year."""
    rows = R.monthly_history(monthly_fixture("2025-12-31"))
    assert [row["month"] for row in rows][-10:] == [
        "2025-03", "2025-04", "2025-05", "2025-06", "2025-07",
        "2025-08", "2025-09", "2025-10", "2025-11", "2025-12"]
    # Anchor 2025: normals come from 2019 through 2024 only.
    assert all(row["normal_af"] == 2021.5 for row in rows)
    assert all(row["normal_years"] == 6 for row in rows)


def test_monthly_history_counts_the_years_behind_each_normal():
    """A median never appears without the number of years behind it."""
    # A record beginning in April 2019: its first January is 2020. The
    # window December 2020 through ... anchors where it starts, so the
    # January and June rows end up with different years behind them.
    days = pd.date_range("2019-04-01", "2021-01-31", freq="D")
    series = pd.Series(days.year.astype(float), index=days, name="storage_af")
    rows = R.monthly_history(series)
    january = next(row for row in rows if row["month"] == "2021-01")
    june = next(row for row in rows if row["month"] == "2020-12")
    # Window February..January anchors at Feb 2020; a January normal has no
    # earlier January behind it.
    assert january["normal_years"] == 0
    assert january["normal_af"] is None
    # A December normal draws on December 2019 alone.
    assert june["normal_years"] == 1
    assert june["normal_af"] == 2019.0


def test_cwms_reads_each_days_last_reading_in_the_series_own_zone(monkeypatch):
    """The service stamps instants in UTC and names the series' zone. A
    reading at 23:00 Pacific on the 28th is the 28th's last reading, not the
    29th's first (ADR-100; the calendar rule in pipeline/AGENTS.md)."""
    def stamp(text):
        return int(pd.Timestamp(text).timestamp() * 1000)
    payload = {
        "office-id": "NWDP", "name": "GCL.Stor.Inst.1Hour.0.CBT-REV",
        "units": "ac-ft", "time-zone": "US/Pacific",
        "values": [[stamp("2026-08-28T12:00:00Z"), 100.0, 0],
                   [stamp("2026-08-29T06:00:00Z"), 101.0, 0],   # 23:00 Pacific, 28th
                   [stamp("2026-08-29T08:00:00Z"), None, 5],    # a gap, dropped
                   [stamp("2026-08-29T09:00:00Z"), 102.0, 0]],  # 02:00 Pacific, 29th
    }
    monkeypatch.setattr(R.providers, "_get_cwms_json", lambda url, params: payload)
    frame = R.fetch_cwms_series("NWDP", "GCL.Stor.Inst.1Hour.0.CBT-REV",
                                "20260828", "20260830")
    assert frame["date"].dt.strftime("%Y-%m-%d").tolist() == ["2026-08-28", "2026-08-29"]
    assert frame["storage_af"].tolist() == [101.0, 102.0]


def test_cwms_refuses_another_series_or_another_unit(monkeypatch):
    base = {"office-id": "NWDP", "name": "GCL.Stor.Inst.1Hour.0.CBT-REV",
            "units": "ac-ft", "values": [[1_700_000_000_000, 1.0, 0]]}
    for change in ({"units": "m3"}, {"name": "CHJ.Stor.Inst.1Hour.0.CBT-REV"},
                   {"office-id": "NWDM"}):
        monkeypatch.setattr(R.providers, "_get_cwms_json",
                            lambda url, params, c=change: {**base, **c})
        with pytest.raises(ValueError):
            R.fetch_cwms_series("NWDP", "GCL.Stor.Inst.1Hour.0.CBT-REV",
                                "20230101", "20230102")


def test_cwms_follows_next_page_tokens_and_stops_without_one(monkeypatch):
    calls = []
    def answer(url, params):
        calls.append(params.get("page"))
        if params.get("page") is None:
            return {"office-id": "NWDP", "name": "X.Stor.Inst.1Hour.0.Best",
                    "units": "ac-ft", "next-page": "t2",
                    "values": [[1_700_000_000_000, 1.0, 0]]}
        return {"office-id": "NWDP", "name": "X.Stor.Inst.1Hour.0.Best",
                "units": "ac-ft", "values": [[1_700_086_400_000, 2.0, 0]]}
    monkeypatch.setattr(R.providers, "_get_cwms_json", answer)
    frame = R.fetch_cwms_series("NWDP", "X.Stor.Inst.1Hour.0.Best", "20230101", "20231231")
    assert calls == [None, "t2"]
    assert frame["storage_af"].tolist() == [1.0, 2.0]


def test_cwms_roster_refuses_forecast_and_republished_series(tmp_path):
    row = dict(next(iter(R.ADMITTED_CWMS_RESERVOIRS.values())))
    for bad in ("FCST", "USBR-RAW"):
        broken = {**row, "timeseries": f"{row['station']}.Stor.Inst.1Hour.0.{bad}"}
        path = tmp_path / f"{bad}.json"
        path.write_text(json.dumps({"reservoirs": {row["station"]: broken}}))
        with pytest.raises(ValueError):
            R.roster.load_admitted_cwms_reservoirs(path)
    mismatched = {**row, "timeseries": "OTHER.Stor.Inst.1Hour.0.Best"}
    path = tmp_path / "other.json"
    path.write_text(json.dumps({"reservoirs": {row["station"]: mismatched}}))
    with pytest.raises(ValueError):
        R.roster.load_admitted_cwms_reservoirs(path)


def test_cap_reads_the_one_current_record_in_arizonas_clock(monkeypatch):
    monkeypatch.setattr(R.providers, "_get_cap_json", lambda url: {
        "RecordID": 1, "LP_Elev": "1649.12", "LP_Volume": "421560.0031",
        "LP_PercentFull": "47.27", "RecordTime": "2026-08-29T21:16:03"})
    frame = R.fetch_cap_reading("https://example.test/api/opslakepleasant")
    assert frame["date"].dt.strftime("%Y-%m-%d").tolist() == ["2026-08-29"]
    assert frame["storage_af"].tolist() == [421560.0031]


def test_cap_refuses_a_record_missing_its_pinned_fields(monkeypatch):
    for broken in ({"LP_Volume": "1", "RecordTime": "2026-08-29T00:00:00"},
                   {"LP_Volume": "x", "RecordTime": "2026-08-29T00:00:00",
                    "LP_Elev": "1", "LP_PercentFull": "1"},
                   {"LP_Volume": "1", "RecordTime": "not a time",
                    "LP_Elev": "1", "LP_PercentFull": "1"}):
        monkeypatch.setattr(R.providers, "_get_cap_json", lambda url, b=broken: b)
        with pytest.raises(ValueError):
            R.fetch_cap_reading("https://example.test/api/opslakepleasant")


def test_cap_roster_pins_an_endpoint_named_for_its_key(tmp_path):
    row = dict(next(iter(R.ADMITTED_CAP_RESERVOIRS.values())))
    broken = {**row, "endpoint_url": "https://example.test/api/other"}
    path = tmp_path / "cap.json"
    path.write_text(json.dumps({"reservoirs": {row["station"]: broken}}))
    with pytest.raises(ValueError):
        R.roster.load_admitted_cap_reservoirs(path)


def test_cwms_splits_a_long_range_and_keeps_only_what_was_asked_for(monkeypatch):
    """A thirty-year hourly request is refused by the service, so the range
    is split; and the first reading of a range belongs to the evening before
    it once the UTC instant is read in the series' own zone, so the frame is
    bounded by what the caller asked for rather than by what came back."""
    asked = []

    def answer(url, params):
        asked.append((params["begin"][:10], params["end"][:10]))
        stamp = int(pd.Timestamp(params["begin"]).timestamp() * 1000)
        return {"office-id": "NWDP", "name": "X.Stor.Inst.1Hour.0.Best",
                "units": "ac-ft", "time-zone": "US/Pacific",
                "values": [[stamp, 10.0, 0]]}

    monkeypatch.setattr(R.providers, "_get_cwms_json", answer)
    frame = R.fetch_cwms_series("NWDP", "X.Stor.Inst.1Hour.0.Best",
                                "19910101", "20210101")

    assert len(asked) == 7, f"a thirty-year range asked in one window: {asked}"
    assert asked[0][0] == "1991-01-01" and asked[-1][1] == "2021-01-01"
    # Each window begins the day after the last one ended, so no reading is
    # asked for twice and none is skipped between them.
    for (_, previous_end), (next_begin, _) in zip(asked, asked[1:]):
        assert pd.Timestamp(next_begin) == pd.Timestamp(previous_end) + pd.Timedelta(days=1)
    # Every window's first instant reads as the evening before in Pacific
    # time; only the ones inside the requested range survive.
    assert frame["date"].min() >= pd.Timestamp("1991-01-01")
    assert frame["date"].max() <= pd.Timestamp("2021-01-01")


class TestTheSharedProviderSession:
    """One pooled session and one retry policy, in place of nine copies.

    The saving that motivated this is a handshake per reading: measured
    against the Conservation Service's station endpoint, 0.675 s median
    without a session against 0.338 s with one. That is not something a test
    can assert without going to the network, so what is pinned here is the
    arrangement that produces it.
    """

    def test_every_provider_reads_through_the_one_session(self):
        """A provider that opens its own connection is the bug coming back."""
        source = (Path(__file__).resolve().parent.parent
                  / "pipeline" / "providers.py").read_text(encoding="utf-8")
        body = "\n".join(line for line in source.splitlines()
                          if not line.lstrip().startswith("#"))
        assert "requests.get(" not in body.replace("`requests.get()`", "")

    def test_the_transport_retry_is_mounted_on_both_schemes(self):
        for prefix in ("https://", "http://"):
            adapter = R.providers.SESSION.get_adapter(prefix + "example.gov")
            assert adapter.max_retries.total == R.providers.RETRY_ATTEMPTS - 1

    def test_a_provider_that_says_when_to_come_back_is_obeyed(self):
        """The whole point of moving this to the adapter: nine hand-written
        loops all ignored `Retry-After`, so a provider asking for a pause got
        our schedule instead of its own."""
        retry = R.providers.SESSION.get_adapter("https://example.gov").max_retries
        assert retry.respect_retry_after_header is True
        assert 429 in retry.status_forcelist

    def test_a_station_with_no_rows_is_not_a_retryable_status(self):
        """Colorado answers 404 for an empty series. Retrying it would turn
        an empty answer into three requests and a raise."""
        retry = R.providers.SESSION.get_adapter("https://example.gov").max_retries
        assert 404 not in retry.status_forcelist

    def test_an_unreadable_body_is_still_retried(self, monkeypatch):
        """The adapter cannot see this: a 2xx whose body will not parse is a
        successful request to the transport, and it stopped a run once."""
        monkeypatch.setattr(R.providers.time, "sleep", lambda _seconds: None)
        calls = {"n": 0}

        def read():
            calls["n"] += 1
            if calls["n"] < R.providers.RETRY_ATTEMPTS:
                raise ValueError("empty body")
            return {"ok": True}

        assert R.providers._retry_unreadable_body(read) == {"ok": True}
        assert calls["n"] == R.providers.RETRY_ATTEMPTS

    def test_a_transport_failure_is_not_retried_a_second_time(self, monkeypatch):
        """The two retry budgets layer; they must not multiply.

        The adapter already retries connections, read timeouts and every
        status in `RETRY_STATUSES`. While this loop also caught
        `RequestException` it asked again after the adapter had given up --
        so a provider answering 429 got three transport attempts, then three
        more, and the outer three ignored the `Retry-After` the adapter
        exists to obey.
        """
        monkeypatch.setattr(R.providers.time, "sleep", lambda _seconds: None)
        calls = {"n": 0}

        def read():
            calls["n"] += 1
            raise requests.exceptions.HTTPError("429 Too Many Requests")

        with pytest.raises(requests.exceptions.HTTPError):
            R.providers._retry_unreadable_body(read)
        assert calls["n"] == 1

    def test_a_refused_connection_is_left_to_the_adapter_too(self, monkeypatch):
        monkeypatch.setattr(R.providers.time, "sleep", lambda _seconds: None)
        calls = {"n": 0}

        def read():
            calls["n"] += 1
            raise requests.exceptions.ConnectionError("refused")

        with pytest.raises(requests.exceptions.ConnectionError):
            R.providers._retry_unreadable_body(read)
        assert calls["n"] == 1

    def test_the_empty_body_that_stopped_a_run_is_still_retried(self):
        """The narrowing must not drop the fault it was written for.

        `resp.json()` on an empty 2xx raises `requests.exceptions.
        JSONDecodeError`, which subclasses `json.JSONDecodeError` and so
        `ValueError` -- the 2026-08-03 fault stays inside the one exception
        this loop still catches. Asserted rather than assumed, because it is
        a detail of the library that this narrowing rests on entirely.
        """
        assert issubclass(requests.exceptions.JSONDecodeError, ValueError)
        assert not issubclass(requests.exceptions.HTTPError, ValueError)
        assert not issubclass(requests.exceptions.ConnectionError, ValueError)
        empty = requests.Response()
        empty._content = b""
        empty.status_code = 200
        with pytest.raises(ValueError):
            empty.json()

    def test_an_unreadable_body_that_never_parses_still_raises(self, monkeypatch):
        monkeypatch.setattr(R.providers.time, "sleep", lambda _seconds: None)

        def read():
            raise ValueError("empty body")

        with pytest.raises(ValueError):
            R.providers._retry_unreadable_body(read)


def rise_page(rows):
    return {"data": [{"attributes": {"dateTime": stamp, "result": result}}
                     for stamp, result in rows],
            "meta": {"itemsPerPage": 2000, "totalItems": len(rows)}}


def test_rise_exclusions_drop_the_named_readings_and_nothing_else(tmp_path, monkeypatch, capsys):
    """ADR-116 for a RISE item: the item is the station and its own sensor.

    The same value on another item, and a corrected value at an excluded
    stamp, both survive; the series simply ends at the last reading nobody
    has excluded and the freshness rules take it from there.
    """
    path = exclusion_file(
        tmp_path, [exclusion(
            sensor=134092, stamp="2026-10-24T07:00:00+00:00", value=253.47)],
        station="134092", withheld=False)
    table = R.load_excluded_readings(path, None)
    monkeypatch.setattr(R.providers, "RISE_EXCLUDED_READINGS", table)
    rows = [("2026-10-22T07:00:00+00:00", 1204.13),
            ("2026-10-23T07:00:00+00:00", 1250.26),
            ("2026-10-24T07:00:00+00:00", 253.47),
            ("2026-10-25T07:00:00+00:00", 1300.0)]
    monkeypatch.setattr(R.providers, "_get_json", lambda params: rise_page(rows))
    frame = R.fetch_rise_series(134092, "20260101", "20261101")
    assert frame["storage_af"].tolist() == [1204.13, 1250.26, 1300.0]
    assert "item 134092: 1 reviewed reading(s) excluded (ADR-116)" in capsys.readouterr().out

    monkeypatch.setattr(R.providers, "_get_json", lambda params: rise_page(rows))
    other = R.fetch_rise_series(999, "20260101", "20261101")
    assert 253.47 in other["storage_af"].tolist()


def test_rise_exclusions_must_name_their_own_item(tmp_path):
    path = exclusion_file(tmp_path, [exclusion(sensor=1)],
                          station="134092", withheld=False)
    with pytest.raises(ValueError, match="sensor 134092"):
        R.load_excluded_readings(path, None)


def cwms_page(timeseries, rows):
    return {"office-id": "NWDP", "name": timeseries, "units": R.providers.CWMS_UNIT,
            "time-zone": "US/Pacific",
            "values": [[int(pd.Timestamp(stamp).timestamp() * 1000), value, 0] for stamp, value in rows]}


def test_cwms_exclusions_drop_the_named_reading_and_nothing_else(tmp_path, monkeypatch, capsys):
    """ADR-116 for a Corps location: the location is its own sensor, the stamp is the service's UTC instant."""
    series = "BOX.Stor.Ave.~1Day.1Day.CBT-REV"
    path = exclusion_file(tmp_path, [exclusion(sensor="BOX", stamp="2020-06-16T07:00:00+00:00", value=60.0)],
                          station="BOX", withheld=False)
    monkeypatch.setattr(R.providers, "CWMS_EXCLUDED_READINGS", R.load_excluded_readings(path, None))
    rows = [("2020-06-15T07:00:00+00:00", 41880.0), ("2020-06-16T07:00:00+00:00", 60.0),
            ("2020-06-17T07:00:00+00:00", 43220.0)]
    monkeypatch.setattr(R.providers, "_get_cwms_json", lambda url, params: cwms_page(params["name"], rows))
    frame = R.fetch_cwms_series("NWDP", series, "20200614", "20200618")
    assert frame["storage_af"].tolist() == [41880.0, 43220.0]
    assert "BOX: 1 reviewed reading(s) excluded (ADR-116)" in capsys.readouterr().out

    other = R.fetch_cwms_series("NWDP", "CAB.Stor.Ave.~1Day.1Day.CBT-REV", "20200614", "20200618")
    assert 60.0 in other["storage_af"].tolist()


def test_cwms_exclusions_must_name_their_own_location(tmp_path):
    path = exclusion_file(tmp_path, [exclusion(sensor="CAB")], station="BOX", withheld=False)
    with pytest.raises(ValueError, match="sensor BOX"):
        R.load_excluded_readings(path, None)


def awdb_payload(rows):
    return [{"stationTriplet": "09009040:CO:BOR", "data": [{"values": [
        {"date": stamp, "value": value} for stamp, value in rows]}]}]


def test_awdb_exclusions_drop_the_named_reading_and_nothing_else(tmp_path, monkeypatch, capsys):
    """ADR-116 for an NRCS station: the triplet is its own sensor, the stamp is the service's date."""
    triplet = "09009040:CO:BOR"
    path = exclusion_file(tmp_path, [exclusion(sensor=triplet, stamp="2023-06-13", value=0)],
                          station=triplet, withheld=False)
    monkeypatch.setattr(R.providers, "AWDB_EXCLUDED_READINGS", R.load_excluded_readings(path, None))
    rows = [("2023-06-12", 22928), ("2023-06-13", 0), ("2023-06-14", 16511)]
    monkeypatch.setattr(R.providers, "_get_awdb_json", lambda params: awdb_payload(rows))
    frame = R.fetch_awdb_series(triplet, "daily", "20230601", "20230630")
    assert frame["storage_af"].tolist() == [22928.0, 16511.0]
    printed = capsys.readouterr().out
    assert f"{triplet}: 1 reviewed reading(s) excluded (ADR-116)" in printed

    other = R.fetch_awdb_series("14097310:OR:BOR", "daily", "20230601", "20230630")
    assert 0.0 in other["storage_af"].tolist()


def test_awdb_exclusions_match_the_raw_value(tmp_path, monkeypatch):
    triplet = "09009040:CO:BOR"
    path = exclusion_file(tmp_path, [exclusion(sensor=triplet, stamp="2023-06-13", value=0)],
                          station=triplet, withheld=False)
    monkeypatch.setattr(R.providers, "AWDB_EXCLUDED_READINGS", R.load_excluded_readings(path, None))
    rows = [("2023-06-12", 22928), ("2023-06-13", 19000), ("2023-06-14", 16511)]
    monkeypatch.setattr(R.providers, "_get_awdb_json", lambda params: awdb_payload(rows))
    frame = R.fetch_awdb_series(triplet, "daily", "20230601", "20230630")
    assert frame["storage_af"].tolist() == [22928.0, 19000.0, 16511.0]


def test_awdb_exclusions_must_name_their_own_station(tmp_path):
    path = exclusion_file(tmp_path, [exclusion(sensor="14097310:OR:BOR")],
                          station="09009040:CO:BOR", withheld=False)
    with pytest.raises(ValueError, match="sensor 09009040:CO:BOR"):
        R.load_excluded_readings(path, None)


def test_the_committed_awdb_exclusion_is_the_reviewed_homestake_zero():
    named = {station: [(record["stamp"], record["value"]) for record in records]
             for station, records in R.providers.AWDB_EXCLUDED_READINGS.items()}
    assert named == {"09009040:CO:BOR": [("2023-06-13", 0)]}


def test_the_committed_cwms_exclusion_is_the_reviewed_box_canyon_reading():
    named = {location: [(record["stamp"], record["value"]) for record in records]
             for location, records in R.providers.CWMS_EXCLUDED_READINGS.items()}
    assert named == {"BOX": [("2020-06-16T07:00:00+00:00", 60.0)]}


def test_the_committed_rise_exclusions_are_the_reviewed_rifle_gap_readings():
    named = {item: sorted((record["stamp"][:10], record["value"]) for record in records)
             for item, records in R.RISE_EXCLUDED_READINGS.items()}
    assert named == {"134092": [("2026-10-28", 263.24), ("2026-10-29", 263.24),
                                ("2026-10-30", 263.24), ("2026-10-31", 278.55),
                                ("2026-11-01", 400.65)]}
