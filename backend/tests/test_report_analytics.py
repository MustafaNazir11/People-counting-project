from datetime import date

from app.services import report_analytics
from app.services.report_analytics import _sum_buckets, _sum_totals, summarise, traffic_distribution

START, END = date(2026, 11, 29), date(2026, 12, 2)  # Sun..Wed: spans two ISO weeks


def _totals(entries=0, exits=0, male=0, groups=0):
    return {"entries": entries, "exits": exits, "male": male, "group_arrivals": groups,
            "age_dist": [0] * 8, "readings": 1 if entries or exits else 0}


def test_empty_period_has_no_divide_by_zero():
    m = summarise(_totals(), {}, {}, 0, {"entries": 0, "exits": 0, "readings": 0}, START, END)
    assert m["male_pct"] is None and m["avg_entries_per_active_hour"] is None
    assert m["peak_hour"] is None and m["busiest_day"] is None
    assert m["previous"]["entries_growth_pct"] is None
    assert len(m["hourly"]) == 24 and len(m["daily"]) == 4


def test_metrics():
    hourly = {11: (5, 1), 12: (5, 9), 20: (0, 3)}  # tie 11/12 -> earliest
    daily = {date(2026, 11, 29): (4, 2, 3), date(2026, 12, 1): (6, 11, 5)}
    m = summarise(_totals(10, 13, male=4, groups=2), hourly, daily, 3,
                  {"entries": 8, "exits": 0, "readings": 3}, START, END)
    assert m["female_unclassified"] == 6 and m["male_pct"] == 40.0
    assert m["peak_hour"] == {"hour": 11, "label": "11:00–12:00", "entries": 5}
    assert m["busiest_day"] == {"date": "2026-12-01", "entries": 6}
    assert m["daily"][1] == {"date": "2026-11-30", "entries": 0, "exits": 0, "readings": 0}
    assert m["avg_entries_per_active_hour"] == 3  # 10 / 3, whole number
    half = summarise(_totals(9), {}, {}, 2, {"entries": 0, "exits": 0, "readings": 0}, START, END)
    assert half["avg_entries_per_active_hour"] == 5  # 4.5 rounds up, not to even
    assert m["previous"]["entries_growth_pct"] == 25.0
    assert [(w["week_start"], w["entries"], w["days_in_period"]) for w in m["weekly"]] == [
        ("2026-11-29", 10, 4)]


def test_traffic_distribution():
    # Sun 29 Nov: 4, Tue 1 Dec: 6; Mon/Wed zero; Fri/Sat (weekend) zero.
    daily = {date(2026, 11, 29): (4, 2, 3), date(2026, 12, 1): (6, 11, 5)}
    td = summarise(_totals(10), {}, daily, 1, {"entries": 0, "exits": 0, "readings": 0}, START, END)["traffic_distribution"]
    assert td["total_entries"] == 10 and td["weekend_days"] == ["friday", "saturday"]
    assert [d["key"] for d in td["day_of_week"]][0] == "sunday" and len(td["day_of_week"]) == 7
    by = {d["key"]: (d["entries"], d["percentage"]) for d in td["day_of_week"]}
    assert by["sunday"] == (4, 40.0) and by["tuesday"] == (6, 60.0) and by["friday"] == (0, 0.0)
    assert sum(d["entries"] for d in td["day_of_week"]) == td["total_entries"]
    ww = {d["key"]: d for d in td["weekday_weekend"]}
    assert ww["weekdays"]["entries"] + ww["weekend"]["entries"] == 10 and ww["weekdays"]["percentage"] == 100.0


def test_traffic_distribution_zero_and_weekend_config(monkeypatch):
    empty = traffic_distribution([{"date": "2026-12-04", "entries": 0}])
    assert empty["total_entries"] == 0 and all(d["percentage"] == 0.0 for d in empty["day_of_week"])
    rows = [{"date": "2026-12-04", "entries": 3}, {"date": "2026-12-06", "entries": 1}]  # Fri, Sun
    assert traffic_distribution(rows)["weekday_weekend"][1]["entries"] == 3
    monkeypatch.setattr(report_analytics, "WEEKEND_DAYS", frozenset({5, 6}))  # Sat+Sun
    alt = traffic_distribution(rows)
    assert alt["weekday_weekend"][1]["entries"] == 1  # split changes...
    assert alt["day_of_week"] == traffic_distribution(rows)["day_of_week"]  # ...seven-day shares do not


def test_combined_sums_lines():
    a, b = _totals(3, 1, male=1), _totals(4, 2, male=2)
    a["age_dist"][0], b["age_dist"][0] = 1, 2
    t = _sum_totals([a, b])
    assert (t["entries"], t["exits"], t["male"], t["age_dist"][0]) == (7, 3, 3, 3)
    assert _sum_buckets([{9: (1, 2)}, {9: (3, 4), 10: (1, 0)}]) == {9: (4, 6), 10: (1, 0)}


# --- counting-line selection: a line is (sensor_id, line_uuid) ---
import pytest
from fastapi import HTTPException

from app.services.report_analytics import _store_access, filter_lines

# Two sensors with the same uuid (e.g. a cloned device configuration).
_LINES = [{"sensor_id": 1, "line_uuid": "u1"}, {"sensor_id": 2, "line_uuid": "u1"},
          {"sensor_id": 2, "line_uuid": "u2"}]


def test_line_keys_pick_exactly_one_sensor():
    assert filter_lines(_LINES, line_keys=[(2, "u1")]) == [{"sensor_id": 2, "line_uuid": "u1"}]


def test_legacy_line_uuids_still_match_every_sensor():
    assert len(filter_lines(_LINES, line_uuids=["u1"])) == 2


def test_no_selection_keeps_all_and_unknown_key_is_404():
    assert filter_lines(_LINES) == _LINES
    with pytest.raises(HTTPException) as e:
        filter_lines(_LINES, line_keys=[(1, "u2")])  # u2 exists, but not on sensor 1
    assert e.value.status_code == 404


def test_store_access_rule():
    sql = lambda u: " ".join(str(c) for c in _store_access(u))
    admin = sql({"id": 5, "role": "org_admin", "organization_id": 9})
    user = sql({"id": 5, "role": "store_user", "organization_id": 9})
    assert "organization_id" in admin and "is_active" not in admin and "user_store_access" not in admin
    assert "user_store_access" in user and "organization_id" in user and "is_active" in user


def test_report_request_line_keys():
    from pydantic import ValidationError
    from app.routers.reports import ReportRequest
    base = {"start_date": "2026-11-01", "end_date": "2026-11-30", "metrics": ["entries"]}
    req = ReportRequest(**base, line_keys=[{"sensor_id": 2, "line_uuid": "u1"}])
    assert [(k.sensor_id, k.line_uuid) for k in req.line_keys] == [(2, "u1")] and req.line_uuids == []
    for bad in ({"sensor_id": 2, "line_uuid": ""}, {"sensor_id": 2}, {"sensor_id": 2, "line_uuid": "u", "x": 1}):
        with pytest.raises(ValidationError):
            ReportRequest(**base, line_keys=[bad])


def test_hour_day_counts():
    from datetime import datetime
    from app.services.report_analytics import hour_day_counts
    now = datetime(2026, 12, 4, 14, 30)  # local Kuwait wall clock
    # Past week: every hour of all 7 days counts, zero-traffic ones included.
    assert hour_day_counts(date(2026, 11, 26), date(2026, 12, 2), now) == [7] * 24
    # Today only: hours 00..14 have started, later hours have not.
    assert hour_day_counts(date(2026, 12, 4), date(2026, 12, 4), now) == [1] * 15 + [0] * 9
    # Month to date: 3 full days + today's started hours; future days never count.
    assert hour_day_counts(date(2026, 12, 1), date(2026, 12, 31), now) == [4] * 15 + [3] * 9
    # Entirely in the future.
    assert hour_day_counts(date(2026, 12, 10), date(2026, 12, 12), now) == [0] * 24
