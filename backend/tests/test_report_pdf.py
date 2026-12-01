import re
from datetime import date

from app.services.pdf_service import (
    FEMALE_COLOR, MALE_COLOR, clock, comparable, heat_months, hour_range, insights, month_grid, period_text,
    pictogram, render_html, visible_days, visible_weeks,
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
