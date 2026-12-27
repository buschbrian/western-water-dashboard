# /// script
# requires-python = ">=3.10,<3.14"
# dependencies = ["numpy"]
# ///
"""Paria test: can the travel time of a flood between two gauges be predicted from its size?

Reads source/gauge, writes work/lag.json and work/floods.csv. The pass rule below was set before any real data was seen.
"""
import csv, datetime as dt, json, os
from pathlib import Path
import numpy as np

ROOT = Path(os.environ.get("FLOOD_CLOCKS", Path(__file__).resolve().parent))
UP, DOWN = "09381800", "09382000"
MIN_CFS = 200.0             # smallest peak counted as a flood
RISE = 3.0                  # peak must be this many times the flow in the hours before
APART_H = 12.0              # peaks closer than this are one flood
WINDOW_H = (2.0, 30.0)      # where to look for the same flood downstream
MIN_FLOODS = 20
PASS = dict(cover=(0.70, 0.90), better_than_constant=0.15, chance_ratio=2.0)


def load(site):
    t, q, prov, series = [], [], 0, {}
    for p in sorted((ROOT / "source/gauge").glob(f"{site}_*.csv")):
        for r in csv.DictReader(open(p, newline="")):
            if r["cfs"] in ("", "None") or float(r["cfs"]) < 0:
                continue
            t.append(dt.datetime.fromisoformat(r["time"].replace("Z", "+00:00")).timestamp() / 3600)
            q.append(float(r["cfs"]))
            prov += r["status"].lower().startswith("prov")
            series[r["series"]] = series.get(r["series"], 0) + 1
    if not t:
        raise SystemExit(f"No readings for {site}. Run fetch.py gauges first.")
    if len(series) > 1:
        print(f"note: {site} has {len(series)} flow records: {series}. Check that they are the same sensor.")
    t, i = np.unique(np.array(t), return_index=True)
    return t, np.array(q)[i], prov


def floods(t, q):
    """Separate flood peaks, each with the time its front passed: first crossing of half the rise."""
    out, last = [], -1e9
    for i in np.argsort(-q, kind="stable"):
        if q[i] < MIN_CFS:
            break
        if any(abs(t[i] - o["t"]) < APART_H for o in out):
            continue
        a, b = np.searchsorted(t, [t[i] - 6, t[i]])
        if b - a < 6 or np.diff(t[a:b + 1]).max() > 1.0:        # gap in the record on the rise
            continue
        base = float(q[a:b].min())
        if q[i] < RISE * max(base, 1.0):
            continue
        half = base + (q[i] - base) / 2
        k = b
        while k > a and q[k - 1] >= half:
            k -= 1
        out.append(dict(t=float(t[i]), q=float(q[i]), front=float(t[k])))
    return sorted(out, key=lambda o: o["t"])


def pair(up, down, td, shift=0.0):
    """Match a flood to the one downstream only if both are alone in the window."""
    fu, fd = np.array([f["front"] for f in up]) + shift, np.array([f["front"] for f in down])
    rows, why = [], dict(none_downstream=0, several_downstream=0, crowded_upstream=0, record_gap=0)
    lo, hi = WINDOW_H
    for i, a in enumerate(fu):
        if ((np.abs(fu - a) < hi - lo) & (np.arange(fu.size) != i)).any():
            why["crowded_upstream"] += 1
            continue
        s = td[(td >= a) & (td <= a + hi)]
        if s.size < 2 or np.diff(s).max() > 2 or s[0] - a > 2 or a + hi - s[-1] > 2:
            why["record_gap"] += 1
            continue
        k = np.nonzero((fd >= a + lo) & (fd <= a + hi))[0]
        if k.size != 1:
            why["none_downstream" if k.size == 0 else "several_downstream"] += 1
            continue
        d = down[k[0]]
        rows.append((a, up[i]["q"], d["q"], d["front"] - a))
    return np.array(rows).reshape(-1, 4), why


def fit(q, lag):
    """log lag = a + b log flow, fitted so a few wrong matches do not steer it (iterative reweighting)."""
    X, y, w = np.c_[np.ones(q.size), np.log(q)], np.log(lag), np.ones(q.size)
    for _ in range(50):
        c = np.linalg.lstsq(X * np.sqrt(w)[:, None], y * np.sqrt(w), rcond=None)[0]
        r = y - X @ c
        s = max(1.4826 * np.median(np.abs(r - np.median(r))), 1e-3)
        w = np.minimum(1, 1.345 * s / np.maximum(np.abs(r), 1e-9))
    return c, r


def held_out(rows):
    """Predict each year's floods from the other years only."""
    yr = np.array([dt.datetime.fromtimestamp(h * 3600, dt.timezone.utc).year for h in rows[:, 0]])
    q, lag = rows[:, 1], rows[:, 3]
    p, lo, hi, const = (np.full(lag.size, np.nan) for _ in range(4))
    for y in np.unique(yr):
        tr, te = yr != y, yr == y
        if tr.sum() < 10:
            continue
        c, r = fit(q[tr], lag[tr])
        m = c[0] + c[1] * np.log(q[te])
        p[te], const[te] = np.exp(m), np.median(lag[tr])
        lo[te], hi[te] = np.exp(m + np.quantile(r, 0.1)), np.exp(m + np.quantile(r, 0.9))
    k = np.isfinite(p)
    return dict(n=int(k.sum()), err=float(np.median(np.abs(p - lag)[k])), err_const=float(np.median(np.abs(const - lag)[k])),
                cover=float(((lag >= lo) & (lag <= hi))[k].mean()), width=float(np.median((hi - lo)[k])))


def main():
    (tu, qu, pu), (td, qd, pd) = load(UP), load(DOWN)
    up, down = floods(tu, qu), floods(td, qd)
    rows, why = pair(up, down, td)
    # chance matches: move the upstream floods by whole days and match again
    chance = float(np.mean([len(pair(up, down, td, 24.0 * s)[0]) for s in (-9, -7, -5, 5, 7, 9)]))
    out = dict(readings=[int(tu.size), int(td.size)], provisional=[int(pu), int(pd)], floods=[len(up), len(down)],
               matched=len(rows), left_out=why, chance_matches=chance)
    (ROOT / "work").mkdir(exist_ok=True)
    with open(ROOT / "work/floods.csv", "w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["front_upstream_utc", "peak_upstream_cfs", "peak_downstream_cfs", "hours_between"])
        for a, q, d, h in rows:
            w.writerow([dt.datetime.fromtimestamp(a * 3600, dt.timezone.utc).strftime("%Y-%m-%d %H:%M"), round(q), round(d), round(h, 2)])
    if len(rows) < MIN_FLOODS:
        out["verdict"] = f"NOT ENOUGH DATA: {len(rows)} clean floods, {MIN_FLOODS} needed"
    else:
        c, _ = fit(rows[:, 1], rows[:, 3])
        out["hours_at_cfs"] = {str(q): round(float(np.exp(c[0] + c[1] * np.log(q))), 1) for q in (300, 1000, 3000)}
        out["flow_range_cfs"] = [round(float(rows[:, 1].min())), round(float(rows[:, 1].max()))]
        h = out["held_out"] = held_out(rows)
        checks = dict(more_than_chance=len(rows) >= PASS["chance_ratio"] * chance,
                      range_honest=PASS["cover"][0] <= h["cover"] <= PASS["cover"][1],
                      size_helps=h["err"] <= (1 - PASS["better_than_constant"]) * h["err_const"])
        out["checks"] = {k: bool(v) for k, v in checks.items()}
        out["verdict"] = "PASS" if all(checks.values()) else "FAIL: " + ", ".join(k for k, v in checks.items() if not v)
    (ROOT / "work/lag.json").write_text(json.dumps(out, indent=1))
    print(json.dumps(out, indent=1))
    return out


if __name__ == "__main__":
    main()
