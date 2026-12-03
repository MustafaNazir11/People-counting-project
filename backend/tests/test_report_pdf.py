import re
from datetime import date

from app.services.pdf_service import (
    FEMALE_COLOR, MALE_COLOR, clock, comparable, heat_months, hour_range, insights, month_grid, period_text,
    distribution_insights, pictogram, render_html, visible_days, visible_weeks,
)
from app.services.report_analytics import METRICS, select_metrics, summarise

D = date(2026, 11, 16)


def _report(metrics, lines=1, prev_readings=0, start=D, end=D, today="2026-12-01", status=None):
    m = lambda: summarise({"entries": 10, "exits": 9, "male": 4, "group_arrivals": 1, "age_dist": [1] * 8,
                           "readings": 5}, {12: (10, 9)}, {D: (10, 9, 5)}, 2,
                          {"entries": 8, "exits": 7, "readings": prev_readings}, start, end)
    rep = {"start_date": start.isoformat(), "end_date": end.isoformat(), "previous_start_date": "2026-11-15",
           "previous_end_date": "2026-11-15", "timezone": "Asia/Kuwait", "report_name": "Test <b>",
           "generated_at": "2026-12-01T10:00:00+00:00", "generated_at_local": "2026-12-01T13:00:00",
           "today_local": today, "period_status": status, "data_through": "2026-11-16T17:00:00",
           "client_name": "Acme Retail", "downloaded_by": "Sara Ali",
           "lines": [{"sensor_id": 1, "line_uuid": f"u{i}", "line_name": f"Door {i}", "sensor_name": "S",
                      "store_id": 1, "store_name": "Main", "store_location": "Salmiya",
                      "latest_reading_at": "2026-11-16T17:00:00",
                      "metrics": m()} for i in range(lines)],
           "combined": {"label": "Total Line Entries", "note": "", "metrics": m()} if lines > 1 else None}
    rep = select_metrics(rep, metrics)
    rep["insights"] = insights(rep, "en")
    return rep


def test_age_distribution_is_hidden_everywhere():
    rep = _report(list(METRICS))
    assert "age_distribution" not in rep["selected_metrics"]
    assert "age_dist" not in rep["lines"][0]["metrics"]
    assert "4–12" not in render_html(rep, "en")


def test_only_selected_sections_render_and_text_is_escaped():
    html = render_html(_report(["entries", "peak_hour"]), "en")
    assert "Visitors by hour" not in html and "Demographic Report" not in html and "Walked out" not in html
    assert "Test &lt;b&gt;" in html and "Test <b>" not in html
    assert "12 PM – 1 PM" in html and "10 visitors recorded" in html
    # Client identity and explicit dates; single line is "People In", never "Total Line Entries".
    assert "Acme Retail" in html and "Sara Ali" in html and "Main · Salmiya" in html
    assert "16 November 2026 – 16 November 2026" in html
    assert "People In" in html and "Total Line Entries" not in html


def test_multi_line_total_is_never_called_unique_visitors_and_arabic_is_rtl():
    rep = _report(list(METRICS), lines=2, prev_readings=4)
    html = render_html(rep, "en")
    assert "Total Line Entries" in html and "One person may be counted on more than one line." in html and "Door 1" in html
    assert "Line Crossings" not in html and "Total Footfall" not in html and "Average per Active Hour" in html
    assert "unique visitors" not in html.lower() and "Total Lines" in html
    assert 'dir="rtl"' in render_html(rep, "ar")


def test_previous_period_without_readings_is_na_not_zero():
    no_prev = _report(["entries", "period_comparison"])
    assert not comparable(no_prev, no_prev["lines"][0]["metrics"])
    assert "Comparison: N/A" in render_html(no_prev, "en")
    with_prev = _report(["entries", "period_comparison"], prev_readings=3)
    assert comparable(with_prev, with_prev["lines"][0]["metrics"])
    assert "+25.0%" in render_html(with_prev, "en")


def test_month_to_date_is_labelled_and_never_compared_or_padded():
    s, e = date(2026, 12, 1), date(2026, 12, 31)
    rep = _report(list(METRICS), prev_readings=9, start=s, end=e, status="month_to_date")
    m = rep["lines"][0]["metrics"]
    assert period_text(rep, "en") == "December 2026"
    assert not comparable(rep, m)
    assert [d["date"] for d in visible_days(rep, m)] == ["2026-12-01"]
    assert [(w["week_start"], w["week_end"], w["days_in_period"]) for w in visible_weeks(rep, m)] == [
        ("2026-12-01", "2026-12-01", 1)]
    html = render_html(rep, "en")
    assert "Month-to-Date" in html and "period still in progress" in html
    assert "1 December 2026 – 1 December 2026" in html and "31 December" not in html


def test_week_ranges_are_partial_at_the_edges():
    # Nov 2026 starts on a Sunday: ISO weeks give 1–1, 2–8, ..., 30–30.
    rep = _report(["weekly_footfall"], start=date(2026, 11, 1), end=date(2026, 11, 30))
    weeks = visible_weeks(rep, rep["lines"][0]["metrics"])
    assert [(w["week_start"][8:], w["week_end"][8:]) for w in weeks] == [
        ("01", "01"), ("02", "08"), ("09", "15"), ("16", "22"), ("23", "29"), ("30", "30")]
    html = render_html(rep, "en")
    assert "Week 1" in html and "1 Nov – 1 Nov" in html and "30 Nov – 30 Nov" in html and "Total Visitors" in html


def test_hour_labels_and_clock_wedge():
    assert hour_range(0, "en") == "12 AM – 1 AM" and hour_range(12, "en") == "12 PM – 1 PM"
    assert hour_range(23, "en") == "11 PM – 12 AM" and hour_range(15, "ar") == "3 م – 4 م"
    # 3 PM: wedge starts on the 3 o'clock radius (x = centre + radius, y = centre) and the dial says PM.
    svg = str(clock(15, "en"))
    assert re.search(r'L107\.0,60\.0 A47', svg) and ">PM</text>" in svg


def test_heatmap_only_for_three_months_or_less():
    rep = {"start_date": "2026-10-01", "end_date": "2026-12-31"}
    assert heat_months(rep) == [(2026, 10), (2026, 11), (2026, 12)]
    assert heat_months({"start_date": "2026-01-01", "end_date": "2026-12-31"}) is None  # falls back to bars


def test_pictogram_matches_proportions():
    svg = str(pictogram(35, 65, "en"))  # 3.5 figures male
    assert svg.count(f'fill="{FEMALE_COLOR}"') == 2 * 10  # amber base under every figure (head + body)
    assert svg.count(f'fill="{MALE_COLOR}"') == 2 * 4     # 3 full figures + 1 clipped overlay
    assert re.search(r'<clipPath id="p\d+"><rect x="[\d.]+" y="0" width="20\.48"', svg)  # half of a 40.96-wide figure


def test_calendar_marks_no_data_and_upcoming_days():
    rep = _report(["daily_footfall"], start=date(2026, 11, 1), end=date(2026, 11, 30), today="2026-11-20",
                  status="month_to_date")
    svg = str(month_grid(2026, 11, rep, rep["lines"][0]["metrics"], "en", "#1F5FBF"))
    assert svg.count("url(#h") == 19          # Nov 1-20 (today included) = 20 past days, 1 with data
    assert svg.count('fill="#fff" stroke="#CBD5E1"') == 10  # Nov 21-30 are upcoming outlines


def test_traffic_distribution_renders_and_matches_analytics_payload():
    short = _report(["entries", "traffic_distribution"], lines=2, end=date(2026, 11, 22))  # exactly 7 days
    assert "Traffic by Day of Week" not in render_html(short, "en")
    assert not any("largest share" in s for s in short["insights"])
    rep = _report(["entries", "traffic_distribution"], lines=2, end=date(2026, 11, 23))  # 8 days
    td = rep["combined"]["metrics"]["traffic_distribution"]  # same dict /reports/preview returns to Analytics
    assert td["day_of_week"][0]["key"] == "monday" and td["total_entries"] == 10
    html = render_html(rep, "en")
    assert "Weekdays vs Weekend" in html and "Traffic by Day of Week" in html
    assert "Monday (100%)" not in html and "Monday" in html and "100%" in html  # 16 Nov 2026 is a Monday
    assert "Monday had the largest share of entries during this period (100%)." in rep["insights"]
    assert "unique visitors" not in html.lower()
    assert "الحركة حسب أيام الأسبوع" in render_html(rep, "ar")


def test_distribution_insights_report_ties_and_skip_empty():
    days = lambda *v: [{"key": k, "entries": n, "percentage": p} for k, n, p in v]
    td = {"total_entries": 4, "weekend_days": ["friday", "saturday"],
          "weekday_weekend": days(("weekdays", 2, 50.0), ("weekend", 2, 50.0)),
          "day_of_week": days(("monday", 2, 50.0), ("tuesday", 0, 0.0), ("wednesday", 0, 0.0), ("thursday", 0, 0.0),
                              ("friday", 2, 50.0), ("saturday", 0, 0.0), ("sunday", 0, 0.0))}
    out = distribution_insights(td, "en")
    assert "Weekdays and weekend days had equal shares of recorded entries." in out
    assert "Monday and Friday were tied for the largest share of entries (50% each)." in out
    assert distribution_insights({**td, "total_entries": 0}, "en") == []


def _zone(name, uuid, visits_by_hour, peak, at="2026-11-16T15:24"):
    from app.services.report_analytics import summarise_zone
    from datetime import datetime
    v = sum(visits_by_hour.values())
    m = summarise_zone({"visits": v, "peak_occupancy": peak, "peak_at": datetime.fromisoformat(at) if peak else None,
                        "readings": 3 if v or peak else 0, "avg_dwell_s": 11},
                       {h: (n, 1) for h, n in visits_by_hour.items()}, {D: (v, peak, 3)}, D, D, 1)
    return {"sensor_id": 3, "region_uuid": uuid, "region_name": name, "sensor_name": "S", "store_id": 1,
            "store_name": "Main", "store_location": None, "metrics": m}


def test_zone_metrics_and_section():
    one = _report(["entries"])
    one["zones"] = [_zone("Cashier <A>", "z1", {12: 46, 15: 24}, 2)]
    m = one["zones"][0]["metrics"]
    assert m["visits"] == 70 and m["avg_daily_visits"] == 70.0 and m["avg_occupancy"] is None
    assert m["busiest_hour"]["hour"] == 12 and m["peak_occupancy_hour"]["hour"] == 15
    html = render_html(one, "en")
    assert "Zone Analysis" in html and "Average occupancy: not available" in html
    assert "Cashier &lt;A&gt;" in html and "Zone Comparison" not in html  # single zone: no comparison
    assert "unique visitors" not in html.lower()
    multi = _report(["entries"], lines=2)
    multi["zones"] = [_zone("A", "z1", {12: 46}, 2), _zone("B", "z2", {13: 1}, 1, "2026-11-16T13:18")]
    multi["insights"] = insights(multi, "en")
    html = render_html(multi, "en")
    assert "Zone Comparison" in html and "Hourly zone activity" in html
    assert "Zone visits (dwell sessions): 47 across 2 zones." in multi["insights"]
    assert "Busiest zone by visits: A (46 visits)." in multi["insights"]
    # Zone visits never leak into line footfall.
    assert multi["combined"]["metrics"]["entries"] == 10
    assert "تحليل المناطق" in render_html(multi, "ar")


def test_no_zones_selected_means_no_zone_section():
    html = render_html(_report(["entries"]), "en")
    assert "Zone Analysis" not in html
