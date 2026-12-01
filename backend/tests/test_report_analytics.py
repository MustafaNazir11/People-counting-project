from datetime import date

from app.services.report_analytics import _sum_buckets, _sum_totals, summarise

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
        ("2026-11-29", 4, 1), ("2026-11-30", 6, 3)]


def test_combined_sums_lines():
    a, b = _totals(3, 1, male=1), _totals(4, 2, male=2)
    a["age_dist"][0], b["age_dist"][0] = 1, 2
    t = _sum_totals([a, b])
    assert (t["entries"], t["exits"], t["male"], t["age_dist"][0]) == (7, 3, 3, 3)
    assert _sum_buckets([{9: (1, 2)}, {9: (3, 4), 10: (1, 0)}]) == {9: (4, 6), 10: (1, 0)}
