"""Render footfall reports to PDF: Jinja2 HTML -> headless Chromium (Playwright).

Fonts (Geist, IBM Plex Sans Arabic; SIL OFL) are bundled in templates/fonts and embedded
as data URIs, so rendering never touches the network.
"""

import asyncio
import base64
import itertools
import math
import sys
from datetime import date, datetime, timedelta
from functools import lru_cache
from pathlib import Path

from jinja2 import Environment, FileSystemLoader, select_autoescape
from markupsafe import Markup, escape

from app.services.report_analytics import METRICS

TEMPLATES = Path(__file__).resolve().parent.parent / "templates"

TEXT = {
    "en": {
        "brand": "People Counting", "kicker": "People Counting & Traffic Analytics Report",
        "store": "Store", "sensor": "Sensor", "lines_label": "Counting lines", "timezone_label": "Timezone",
        "timezone": "Kuwait time", "tz_value": "Kuwait time (Asia/Kuwait)", "period": "Reporting period",
        "data_through": "Data through", "readings": "Sensor readings", "generated": "Generated",
        "page": "Page", "of": "of", "month_to_date": "Month-to-Date", "period_to_date": "Period-to-Date",
        "sec_overview": "Executive Overview", "sec_performance": "Store Performance",
        "sec_lines": "Counting Line Analysis", "sec_notes": "Data Notes",
        "desc_overview": "Headline footfall for the selected scope and period.",
        "desc_single": "Visitor traffic recorded by counting line {name}.",
        "desc_multi": "Combined line crossings across {n} counting lines. A visitor may cross more than one line, so these are not unique visitors.",
        "desc_lines": "Each counting line is analysed independently; line figures are never merged into unique visitors.",
        "insights": "Key insights", "lines_overview": "Counting lines overview",
        "fig_hourly": "Hourly footfall", "fig_hourly_sub": "People In by hour of day, Kuwait time",
        "fig_daily": "Daily footfall", "fig_daily_sub": "People In per day",
        "fig_gender": "Visitor composition", "fig_gender_sub": "Share of People In",
        "fig_inout": "People In vs People Out", "fig_weekly": "Weekly performance",
        "fig_measures": "Additional measures", "measure": "Measure", "this_period": "This period",
        "previous_period": "Previous period", "change": "Change", "key_figures": "Key figures",
        "metric": "Metric", "value": "Value", "context": "Context", "line_of": "Line {i} of {n}",
        "line_id": "Line ID", "no_data": "No readings were recorded for this scope in the selected period.",
        "peak": "Peak", "na": "N/A", "of_in": "of People In", "active_hours": "active hours",
        "week_starting": "Week starting", "days": "Days", "combined_tag": "Combined line crossings",
        "people_in": "People In", "no_lines": "No counting lines match the selected filters.",
        "all_lines": "All selected lines", "line": "Counting line",
    },
    "ar": {
        "brand": "People Counting", "kicker": "تقرير عدّ الزوار وتحليل الحركة",
        "store": "المتجر", "sensor": "المستشعر", "lines_label": "خطوط العدّ", "timezone_label": "المنطقة الزمنية",
        "timezone": "توقيت الكويت", "tz_value": "توقيت الكويت (⁦Asia/Kuwait⁩)", "period": "فترة التقرير",
        "data_through": "البيانات حتى", "readings": "قراءات المستشعر", "generated": "تاريخ الإنشاء",
        "page": "صفحة", "of": "من", "month_to_date": "منذ بداية الشهر حتى تاريخه", "period_to_date": "حتى تاريخه",
        "sec_overview": "الملخص التنفيذي", "sec_performance": "أداء المتجر",
        "sec_lines": "تحليل خطوط العدّ", "sec_notes": "ملاحظات البيانات",
        "desc_overview": "أبرز مؤشرات حركة الزوار للنطاق والفترة المحددين.",
        "desc_single": "حركة الزوار المسجلة عبر خط العدّ {name}.",
        "desc_multi": "إجمالي عبور {n} خطوط عدّ. قد يعبر الزائر أكثر من خط، لذلك لا تمثل هذه الأرقام زواراً فريدين.",
        "desc_lines": "يُحلَّل كل خط عدّ بشكل مستقل، ولا تُدمج أرقام الخطوط في عدد زوار فريدين.",
        "insights": "أبرز النتائج", "lines_overview": "نظرة عامة على خطوط العدّ",
        "fig_hourly": "الحركة بالساعة", "fig_hourly_sub": "الداخلون حسب ساعة اليوم، بتوقيت الكويت",
        "fig_daily": "الحركة اليومية", "fig_daily_sub": "الداخلون في كل يوم",
        "fig_gender": "تركيبة الزوار", "fig_gender_sub": "النسبة من الداخلين",
        "fig_inout": "الداخلون مقابل الخارجين", "fig_weekly": "الأداء الأسبوعي",
        "fig_measures": "مؤشرات إضافية", "measure": "المؤشر", "this_period": "هذه الفترة",
        "previous_period": "الفترة السابقة", "change": "التغيّر", "key_figures": "الأرقام الرئيسية",
        "metric": "المؤشر", "value": "القيمة", "context": "السياق", "line_of": "الخط {i} من {n}",
        "line_id": "معرّف الخط", "no_data": "لم تُسجَّل أي قراءات لهذا النطاق خلال الفترة المحددة.",
        "peak": "الذروة", "na": "غير متاح", "of_in": "من الداخلين", "active_hours": "ساعات نشطة",
        "week_starting": "بداية الأسبوع", "days": "الأيام", "combined_tag": "إجمالي عبور الخطوط",
        "people_in": "الداخلون", "no_lines": "لا توجد خطوط عدّ مطابقة للفلاتر المحددة.",
        "all_lines": "جميع الخطوط المحددة", "line": "خط العدّ",
    },
}
AR_MONTHS = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"]
EN_MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]


def label(metric: str, lang: str) -> str:
    return METRICS[metric][1 if lang == "en" else 2]


def fmt_date(iso: str, lang: str) -> str:
    d = date.fromisoformat(iso[:10])
    return f"{d.day} {(AR_MONTHS if lang == 'ar' else EN_MONTHS)[d.month - 1]} {d.year}"


def fmt_datetime(iso: str | None, lang: str) -> str:
    if not iso:
        return TEXT[lang]["na"]
    return f"{fmt_date(iso, lang)}, {datetime.fromisoformat(iso).strftime('%H:%M')}"


def fmt_num(v) -> str:
    if v is None:
        return "–"
    return f"{v:,}" if isinstance(v, int) else f"{v:,.2f}".rstrip("0").rstrip(".")


def fmt_pct(v) -> str:
    return "–" if v is None else f"{v:g}%"


def fmt_growth(v) -> str:
    return "–" if v is None else f"{v:+.1f}%"


def period_text(r: dict, lang: str) -> str:
    s, e = date.fromisoformat(r["start_date"]), date.fromisoformat(r["end_date"])
    if s.day == 1 and e.replace(day=1) == s and (e + timedelta(days=1)).day == 1:  # one whole calendar month
        return f"{AR_MONTHS[s.month - 1] if lang == 'ar' else EN_MONTHS[s.month - 1]} {s.year}"
    return range_text(r, lang)


def range_text(r: dict, lang: str) -> str:
    """Always the explicit dates, e.g. 1 November 2026 – 30 November 2026; a to-date period ends today."""
    end = min(r["end_date"], r["today_local"]) if r.get("period_status") else r["end_date"]
    return f"{fmt_date(r['start_date'], lang)} – {fmt_date(end, lang)}"


def store_text(r: dict) -> str:
    """Distinct stores in scope, each with its location when set."""
    stores = dict.fromkeys((l["store_name"], l.get("store_location")) for l in r["lines"])
    return ", ".join(f"{n} · {loc}" if loc else n for n, loc in stores) or "–"


def has_previous(m: dict) -> bool:
    return bool(m.get("previous") and m["previous"].get("readings"))


def comparable(r: dict, m: dict) -> bool:
    """Show a period comparison only when like-for-like: previous data exists and the period is complete."""
    return has_previous(m) and not r.get("period_status")


def visible_days(r: dict, m: dict) -> list:
    """Daily rows to chart: a to-date period stops at today (Kuwait) instead of showing future zeros."""
    rows = m.get("daily", [])
    return [d for d in rows if d["date"] <= r["today_local"]] if r.get("period_status") else rows


def visible_weeks(r: dict, m: dict) -> list:
    """Weekly rows with their in-period end date (first/last weeks may be partial);
    for a to-date period, drop future weeks and count only elapsed days."""
    end = date.fromisoformat(r["end_date"])
    if r.get("period_status"):
        end = min(end, date.fromisoformat(r["today_local"]))
    out = []
    for w in m.get("weekly", []):
        ws = date.fromisoformat(w["week_start"])
        last = min(ws + timedelta(days=6), end)
        if last >= ws:
            out.append({**w, "week_end": last.isoformat(), "days_in_period": (last - ws).days + 1})
    return out


DAY_NAMES = {  # keyed by report_analytics.DAY_KEYS
    "en": {"monday": "Monday", "tuesday": "Tuesday", "wednesday": "Wednesday", "thursday": "Thursday",
           "friday": "Friday", "saturday": "Saturday", "sunday": "Sunday", "weekdays": "Weekdays", "weekend": "Weekend"},
    "ar": {"monday": "الاثنين", "tuesday": "الثلاثاء", "wednesday": "الأربعاء", "thursday": "الخميس",
           "friday": "الجمعة", "saturday": "السبت", "sunday": "الأحد", "weekdays": "أيام الأسبوع", "weekend": "عطلة نهاية الأسبوع"},
}
# Mirror DAY_COLORS / WEEKPART_COLORS in frontend analyticsHelpers.js so a weekday has one colour everywhere.
DAY_COLORS = ["#6a4ce2", "#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17"]  # Sunday first
WEEKPART_COLORS = ["#17263C", "#C6A15B"]


def show_distribution(r: dict) -> bool:
    """Same rule as the Analytics page for custom dates: a weekday split needs more than 7 days."""
    return (date.fromisoformat(r["end_date"]) - date.fromisoformat(r["start_date"])).days + 1 > 7


def distribution_insights(td: dict, lang: str) -> list[str]:
    """Data-driven sentences for the traffic distribution; ties are reported as ties."""
    if not td or not td["total_entries"]:
        return []
    ar, n = lang == "ar", DAY_NAMES[lang]
    wd, we = td["weekday_weekend"]
    days = "، ".join(n[d] for d in td["weekend_days"]) if ar else ", ".join(n[d] for d in td["weekend_days"])
    out = []
    if wd["entries"] == we["entries"]:
        out.append("تساوت حصة أيام الأسبوع وعطلة نهاية الأسبوع من الدخول المسجل." if ar else
                   "Weekdays and weekend days had equal shares of recorded entries.")
    else:
        top = wd if wd["entries"] > we["entries"] else we
        out.append(f"معظم الدخول المسجل كان في {n[top['key']]} ({fmt_pct(top['percentage'])})." if ar else
                   f"Most recorded entries occurred on {n[top['key']].lower()} ({fmt_pct(top['percentage'])}).")
    out.append(f"شكّلت أيام عطلة نهاية الأسبوع ({days}) {fmt_pct(we['percentage'])} من الدخول المسجل." if ar else
               f"Weekend days ({days}) accounted for {fmt_pct(we['percentage'])} of recorded entries.")
    peak = max(d["entries"] for d in td["day_of_week"])
    tied = [n[d["key"]] for d in td["day_of_week"] if d["entries"] == peak]
    pct = fmt_pct(td["day_of_week"][[d["entries"] for d in td["day_of_week"]].index(peak)]["percentage"])
    if len(tied) == 1:
        out.append(f"سجّل يوم {tied[0]} أكبر حصة من الدخول خلال هذه الفترة ({pct})." if ar else
                   f"{tied[0]} had the largest share of entries during this period ({pct}).")
    else:
        out.append(f"تعادلت الأيام التالية في أكبر حصة من الدخول ({pct} لكل منها): {'، '.join(tied)}." if ar else
                   f"{', '.join(tied[:-1])} and {tied[-1]} were tied for the largest share of entries ({pct} each).")
    return out


def insights(report: dict, lang: str) -> list[str]:
    """Calculated facts only; never explanations. Zone facts are listed after line facts, never merged."""
    return _line_insights(report, lang) + zone_insights(report, lang)


def zone_insights(report: dict, lang: str) -> list[str]:
    zones = [z for z in report.get("zones") or [] if z["metrics"]["readings"]]
    if not zones:
        return []
    ar, out = lang == "ar", []
    total = sum(z["metrics"]["visits"] for z in zones)
    out.append(f"زيارات المناطق (جلسات مكوث): {fmt_num(total)} عبر {len(zones)} منطقة." if ar else
               f"Zone visits (dwell sessions): {fmt_num(total)} across {len(zones)} zone{'s' if len(zones) != 1 else ''}.")
    if len(zones) > 1 and total:
        top = max(z["metrics"]["visits"] for z in zones)
        tied = [z["region_name"] for z in zones if z["metrics"]["visits"] == top]
        if len(tied) == 1:
            out.append(f"المنطقة الأكثر زيارة: {tied[0]} ({fmt_num(top)} زيارة)." if ar else
                       f"Busiest zone by visits: {tied[0]} ({fmt_num(top)} visits).")
        else:
            out.append(f"تعادلت المناطق في عدد الزيارات ({fmt_num(top)}): {'، '.join(tied)}." if ar else
                       f"Zones tied for the most visits ({fmt_num(top)}): {', '.join(tied)}.")
    peak = max((z for z in zones if z["metrics"]["peak_occupancy"]), key=lambda z: z["metrics"]["peak_occupancy"], default=None)
    if peak:
        pm = peak["metrics"]
        when = fmt_datetime(pm["peak_occupancy_at"], lang)
        out.append(f"أعلى إشغال: {fmt_num(pm['peak_occupancy'])} أشخاص في {peak['region_name']} ({when})." if ar else
                   f"Highest occupancy: {fmt_num(pm['peak_occupancy'])} people at once in {peak['region_name']} ({when}).")
    return out


def _line_insights(report: dict, lang: str) -> list[str]:
    ar, t = lang == "ar", TEXT[lang]
    if not report["lines"]:
        return [t["no_lines"]]
    base = report["combined"] or report["lines"][0]
    m, sel = base["metrics"], set(report["selected_metrics"])
    multi = report["combined"] is not None
    out = []
    if report.get("period_status"):
        status = t[report["period_status"]]
        through = fmt_datetime(report.get("data_through"), lang)
        out.append(f"{status}: الأرقام تشمل البيانات حتى {through} ({t['timezone']})." if ar else
                   f"{status}: figures include data through {through} ({t['timezone']}).")
    if m["readings"] == 0:
        return out + ["لم تُسجَّل أي قراءات خلال الفترة المحددة." if ar else "No readings were recorded for the selected period."]
    if "entries" in sel:
        if multi:
            out.append(f"إجمالي الزوار: {fmt_num(m['entries'])} عبر {len(report['lines'])} خطوط عدّ." if ar else
                       f"Total visitors: {fmt_num(m['entries'])} across {len(report['lines'])} counting lines.")
            top = max(report["lines"], key=lambda l: l["metrics"]["entries"])
            out.append(f"أعلى خط عدّ في الدخول: {top['line_name']} ({fmt_num(top['metrics']['entries'])})." if ar else
                       f"Counting line with the most people in: {top['line_name']} ({fmt_num(top['metrics']['entries'])}).")
        else:
            out.append(f"دخل {fmt_num(m['entries'])} شخصاً عبر خط العدّ {base['line_name']}." if ar else
                       f"{fmt_num(m['entries'])} people entered through counting line {base['line_name']}.")
    if "peak_hour" in sel and m.get("peak_hour"):
        p = m["peak_hour"]
        lab = f"⁦{p['label']}⁩" if ar else p["label"]
        out.append(f"ساعة الذروة: {lab} ({t['timezone']}) بعدد {fmt_num(p['entries'])} داخلين." if ar else
                   f"Peak hour: {lab} ({t['timezone']}) with {fmt_num(p['entries'])} people in.")
    if "busiest_day" in sel and m.get("busiest_day"):
        b = m["busiest_day"]
        out.append(f"أكثر الأيام ازدحاماً: {fmt_date(b['date'], lang)} بعدد {fmt_num(b['entries'])} داخلين." if ar else
                   f"Busiest day: {fmt_date(b['date'], lang)} with {fmt_num(b['entries'])} people in.")
    if "male" in sel and m.get("male_pct") is not None:
        out.append(f"الزوار الذكور: {m['male_pct']}% من الداخلين." if ar else f"Male visitors: {m['male_pct']}% of people in.")
    if "female_unclassified" in sel and m.get("female_unclassified_pct") is not None:
        out.append(f"الزائرات / غير المصنفين: {m['female_unclassified_pct']}% من الداخلين." if ar else
                   f"Female / unclassified visitors: {m['female_unclassified_pct']}% of people in.")
    if "group_arrivals" in sel:
        out.append(f"عدد مرات وصول المجموعات: {fmt_num(m['group_arrivals'])} (لا تُحتسب ضمن عدد الزوار)." if ar else
                   f"Group arrivals recorded: {fmt_num(m['group_arrivals'])} (events, not counted as visitors).")
    if "avg_entries_per_active_hour" in sel and m.get("avg_entries_per_active_hour") is not None:
        out.append(f"متوسط {fmt_num(m['avg_entries_per_active_hour'])} داخلين لكل ساعة نشطة على مدى {m['active_hours']} ساعة نشطة." if ar else
                   f"Average of {fmt_num(m['avg_entries_per_active_hour'])} people in per active hour over {m['active_hours']} active hours.")
    if "period_comparison" in sel:
        prev = f"{fmt_date(report['previous_start_date'], lang)} – {fmt_date(report['previous_end_date'], lang)}"
        g = m["previous"]["entries_growth_pct"]
        if comparable(report, m) and g is not None:
            out.append(f"تغيّر عدد الداخلين بنسبة {g:+}% مقارنة بالفترة السابقة ({prev})." if ar else
                       f"People in changed by {g:+}% compared with the previous period ({prev}).")
    if "traffic_distribution" in sel and show_distribution(report):
        out += distribution_insights(m.get("traffic_distribution"), lang)
    if {"exits", "in_vs_out"} & sel and "exits" in m:
        out.append(f"عدد الخارجين المسجل: {fmt_num(m['exits'])}." if ar else f"People out recorded: {fmt_num(m['exits'])}.")
    return out


def _nice_max(v: float) -> tuple[float, float]:
    if v <= 0:
        return 4, 1
    step = 10 ** math.floor(math.log10(v / 4))
    for k in (1, 2, 2.5, 5, 10):
        if v / (k * step) <= 4:
            return 4 * k * step, k * step
    return v, v / 4


# ---------- Visual-first report (Phase 4.1) ----------

LINE_COLORS = ["#0B1F3A", "#1F5FBF", "#64748B", "#0F8B8D"]  # line 1..4, then repeats
MALE_COLOR, FEMALE_COLOR = "#3984D6", "#E98BAA"
INK, MUTED, RULE, HATCH = "#1E293B", "#64748B", "#E3E8EF", "#CBD5E1"
HEAT_OPACITY = [0.10, 0.30, 0.52, 0.76, 1.0]  # level 0 (readings, nobody in) .. level 4 (busiest band)

V = {
    "en": {
        "brand": "People Counting", "report": "Visitor Report", "highlights_month": "Monthly Highlights",
        "highlights": "Highlights", "people_in": "People In", "crossings_in": "Total Visitors",
        
        "busiest_hour": "Busiest Hour", "busiest_day": "Busiest day", "avg": "Average per Active Hour",
        "avg_unit": "Visitors per active hour", "visitors_recorded": "{n} visitors recorded",
        "people": "people", "lines": "Total Lines", "total": "Total Visitors",
        "not_unique": "not unique visitors", "busiest_line": "Busiest line",
        "when": "Visitor analysis details", "by_hour": "Visitors by hour",
        "axis_hour": "Hour of day (Kuwait time)", "axis_visitors": "Visitors", "by_day": "Visitor History Report By Days",
        "by_week": "Visitor History by Weeks", "week_n": "Week {i}", "total_visitors": "Total Visitors",
        "who": "Demographic Report", "male": "Male", "female": "Female / Unclassified",
        
        "each_figure": "Each figure = 10% of people in", "walked_in": "Walked in", "walked_out": "Walked out",
        "groups": "group arrivals", "groups_note": "events, not people",
        "vs_prev": "vs previous period",
        "kuwait": "Kuwait time", "data_through": "Data through", "recorded": "Data recorded",
        "readings": "readings", "days_with_data": "days with data", "of": "of",
        "month_to_date": "Month-to-Date", "period_to_date": "Period-to-Date",
        "fewer": "Fewer", "more": "More", "no_data": "No data", "upcoming": "Upcoming",
        "no_visitors": "No visitors recorded", "no_visitors_sub": "There are no sensor readings for this period.",
        "no_lines": "No counting lines match the selected filters.",
        "line_n": "Line {i} of {n}", "generated": "Generated", "page": "Page",
        "period_label": "Reporting period", "downloaded_by": "Downloaded by",
        "weekdays": ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"],
        "distribution": "Traffic Distribution", "weekday_weekend": "Weekdays vs Weekend",
        "by_dow": "Traffic by Day of Week", "n_entries": "{n} entries", "busiest_dow": "Busiest day", "share_note": "Share of People In for the selected period, Kuwait time",
        
        "zones_title": "Zone Analysis", "zone_visits": "Zone Visits", "dwell_sessions": "dwell sessions",
        "avg_daily_visits": "Avg Daily Zone Visits", "per_day": "zone visits per day", "peak_occ": "Peak Occupancy",
        "at_once": "people in the zone at once", "busiest_zone_hour": "Busiest Hour", "by_visits": "by zone visits",
        "zone_compare": "Zone Comparison", "zone": "Zone", "share": "Share", "peak_at": "Peak occupancy at",
        "avg_dwell": "Avg dwell", "zone_hourly": "Hourly zone activity", "zone_hourly_sub": "Zone visits by hour of day, Kuwait time",
        "zone_daily": "Daily zone visits", "occ_trend": "Occupancy trend", "occ_trend_sub": "Daily peak occupancy (people at once)",
        "avg_occ_na": "Average occupancy: not available. Empty periods are not recorded, so it cannot be calculated without estimating.",
        "zone_note": "Zone visits are dwell sessions: one person can create several, so they are not people counts and are not added to line entries.",
        "no_zone_data": "No zone readings in this period.", "zones_n": "{n} zones", "busiest_zone": "Busiest zone",
        "howto": "Calendar Guide", "howto_nums": "<b>Top:</b> Date <span class=\"sep\">|</span> <b>Bottom:</b> Visitors (entries)",
        "howto_colour": "<b>Light:</b> Low traffic → <b>Dark:</b> High traffic",
    },
    "ar": {
        "brand": "People Counting", "report": "تقرير الزوار", "highlights_month": "أبرز أرقام الشهر",
        "highlights": "أبرز الأرقام", "people_in": "الداخلون", "crossings_in": "إجمالي الزوار",
        
        "busiest_hour": "أكثر ساعة ازدحاماً", "busiest_day": "أكثر يوم ازدحاماً", "avg": "المتوسط لكل ساعة نشطة",
        "avg_unit": "زائر لكل ساعة نشطة", "visitors_recorded": "عدد الزوار المسجلين: {n}",
        "people": "شخص", "lines": "إجمالي الخطوط", "total": "إجمالي الزوار",
        "not_unique": "ليسوا زواراً فريدين", "busiest_line": "الخط الأكثر ازدحاماً",
        "when": "تفاصيل تحليل الزوار", "by_hour": "الزوار حسب الساعة",
        "axis_hour": "ساعة اليوم (بتوقيت الكويت)", "axis_visitors": "الزوار", "by_day": "سجل الزوار حسب الأيام",
        "by_week": "سجل الزوار حسب الأسابيع", "week_n": "الأسبوع {i}", "total_visitors": "إجمالي الزوار",
        "who": "التقرير الديموغرافي", "male": "ذكور", "female": "إناث / غير مصنفين",
        
        "each_figure": "كل شكل = 10% من الداخلين", "walked_in": "دخلوا", "walked_out": "خرجوا",
        "groups": "مرات وصول مجموعات", "groups_note": "أحداث وليست أشخاصاً",
        "vs_prev": "مقارنة بالفترة السابقة",
        "kuwait": "توقيت الكويت", "data_through": "البيانات حتى", "recorded": "البيانات المسجلة",
        "readings": "قراءة", "days_with_data": "أيام بها بيانات", "of": "من",
        "month_to_date": "منذ بداية الشهر حتى تاريخه", "period_to_date": "حتى تاريخه",
        "fewer": "أقل", "more": "أكثر", "no_data": "لا توجد بيانات", "upcoming": "قادم",
        "no_visitors": "لم يُسجَّل أي زوار", "no_visitors_sub": "لا توجد قراءات للمستشعر في هذه الفترة.",
        "no_lines": "لا توجد خطوط عدّ مطابقة للفلاتر المحددة.",
        "line_n": "الخط {i} من {n}", "generated": "تاريخ الإنشاء", "page": "صفحة",
        "period_label": "فترة التقرير", "downloaded_by": "تم التنزيل بواسطة",
        "weekdays": ["أحد", "إثنين", "ثلاثاء", "أربعاء", "خميس", "جمعة", "سبت"],
        "distribution": "توزيع الحركة", "weekday_weekend": "أيام الأسبوع مقابل عطلة نهاية الأسبوع",
        "by_dow": "الحركة حسب أيام الأسبوع", "n_entries": "{n} داخلين", "busiest_dow": "أكثر الأيام ازدحامًا", "share_note": "النسبة من الداخلين خلال الفترة المحددة، بتوقيت الكويت",
        
        "zones_title": "تحليل المناطق", "zone_visits": "زيارات المناطق", "dwell_sessions": "جلسات مكوث",
        "avg_daily_visits": "متوسط الزيارات اليومية", "per_day": "زيارة للمناطق يومياً", "peak_occ": "ذروة الإشغال",
        "at_once": "شخص في المنطقة في وقت واحد", "busiest_zone_hour": "أكثر ساعة نشاطاً", "by_visits": "حسب زيارات المناطق",
        "zone_compare": "مقارنة المناطق", "zone": "المنطقة", "share": "النسبة", "peak_at": "وقت ذروة الإشغال",
        "avg_dwell": "متوسط المكوث", "zone_hourly": "نشاط المناطق بالساعة", "zone_hourly_sub": "زيارات المناطق حسب ساعة اليوم، بتوقيت الكويت",
        "zone_daily": "زيارات المناطق اليومية", "occ_trend": "اتجاه الإشغال", "occ_trend_sub": "ذروة الإشغال اليومية (أشخاص في وقت واحد)",
        "avg_occ_na": "متوسط الإشغال: غير متاح. لا تُسجَّل الفترات الخالية، لذلك لا يمكن حسابه دون تقدير.",
        "zone_note": "زيارات المناطق هي جلسات مكوث: قد يُنشئ الشخص الواحد أكثر من جلسة، لذلك لا تمثل عدد أشخاص ولا تُضاف إلى الدخول عبر الخطوط.",
        "no_zone_data": "لا توجد قراءات للمناطق في هذه الفترة.", "zones_n": "{n} مناطق", "busiest_zone": "المنطقة الأكثر نشاطاً",
        "howto": "دليل التقويم", "howto_nums": "<b>الأعلى:</b> التاريخ <span class=\"sep\">|</span> <b>الأسفل:</b> الزوار (الداخلون)",
        "howto_colour": "<b>فاتح:</b> حركة منخفضة ← <b>داكن:</b> حركة مرتفعة",
    },
}

_ids = itertools.count(1)
_SVG_FONT = "font-family=\"Geist, 'IBM Plex Sans Arabic', sans-serif\""


def line_color(i: int) -> str:
    return LINE_COLORS[i % len(LINE_COLORS)]


def hour12(h: int, lang: str) -> str:
    n = h % 12 or 12
    return f"{n} {('ص' if h < 12 else 'م') if lang == 'ar' else ('AM' if h < 12 else 'PM')}"


def hour_range(h: int, lang: str) -> str:
    # Plain text: in Arabic the RTL run itself puts the start hour first (rightmost).
    return f"{hour12(h, lang)} – {hour12((h + 1) % 24, lang)}"


def day_month(iso: str, lang: str) -> str:
    d = date.fromisoformat(iso[:10])
    return f"{d.day} {AR_MONTHS[d.month - 1] if lang == 'ar' else d.strftime('%b')}"


def busiest_date(m: dict) -> str | None:
    if m.get("busiest_day"):
        return m["busiest_day"]["date"]
    days = m.get("daily") or []
    top = max(days, key=lambda d: d["entries"], default=None)
    return top["date"] if top and top["entries"] else None


def coverage(r: dict, m: dict) -> tuple[int, int]:
    days = visible_days(r, m)
    return sum(1 for d in days if d["readings"]), len(days)


def icon(name: str, color: str = INK, size: int = 18) -> Markup:
    paths = {
        "clock": '<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>',
        "calendar": '<rect width="18" height="18" x="3" y="4" rx="2"/><line x1="16" x2="16" y1="2" y2="6"/><line x1="8" x2="8" y1="2" y2="6"/><line x1="3" x2="21" y1="10" y2="10"/>',
        "bolt": '<path d="M13 2 3 14h9l-1 8 10-12h-9l1-8z"/>',
        "users": '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
        "in": '<path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/><polyline points="10 17 15 12 10 7"/><line x1="15" x2="3" y1="12" y2="12"/>',
        "out": '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" x2="9" y1="12" y2="12"/>',
        "trophy": '<path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6"/><path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18"/><path d="M4 22h16"/><path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22"/><path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22"/><path d="M18 2H6v7a6 6 0 0 0 12 0V2Z"/>',
        "info": '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>',
        "pin": '<path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/>',
        "up": '<polyline points="22 7 13.5 15.5 8.5 10.5 2 17"/><polyline points="16 7 22 7 22 13"/>',
        "down": '<polyline points="22 17 13.5 8.5 8.5 13.5 2 7"/><polyline points="16 17 22 17 22 11"/>',
    }
    return Markup(f'<svg viewBox="0 0 24 24" width="{size}" height="{size}" fill="none" stroke="{color}" stroke-width="2" '
                  f'stroke-linecap="round" stroke-linejoin="round" style="display:inline-block;vertical-align:middle">{paths[name]}</svg>')


def _person(x: float, y: float, s: float, fill: str) -> str:
    """Person glyph, s units tall, top-centre at (x, y)."""
    return (f'<circle cx="{x:.1f}" cy="{y + .2 * s:.1f}" r="{.17 * s:.1f}" fill="{fill}"/>'
            f'<path d="M{x - .3 * s:.1f},{y + s:.1f} V{y + .72 * s:.1f} A{.3 * s:.1f},{.3 * s:.1f} 0 0 1 {x + .3 * s:.1f},{y + .72 * s:.1f} V{y + s:.1f} Z" fill="{fill}"/>')


def people_illustration(size: int = 120) -> Markup:
    """Neutral visitor group walking in (no gender colours)."""
    body = (_person(38, 22, 58, LINE_COLORS[2]) + _person(82, 22, 58, LINE_COLORS[1]) + _person(60, 30, 66, LINE_COLORS[0])
            + '<g fill="none" stroke="#0F8B8D" stroke-width="5" stroke-linecap="round" stroke-linejoin="round">'
              '<line x1="18" x2="102" y1="112" y2="112"/><polyline points="88 102 102 112 88 122"/></g>')
    return Markup(f'<svg viewBox="0 0 120 128" width="{size}" height="{size * 128 / 120:.0f}" direction="ltr">{body}</svg>')


def clock(hour: int, lang: str, size: int = 96, color: str = "#1F5FBF") -> Markup:
    """12-hour dial: shaded wedge = the busiest hour (hour:00 to hour+1:00), hands read hour:00."""
    c, r = 60, 52
    h12 = hour % 12
    pt = lambda deg, rad: (c + rad * math.cos(math.radians(deg - 90)), c + rad * math.sin(math.radians(deg - 90)))
    x0, y0 = pt(h12 * 30, r - 5)
    x1, y1 = pt(h12 * 30 + 30, r - 5)
    out = [f'<svg viewBox="0 0 120 120" width="{size}" height="{size}" direction="ltr" {_SVG_FONT}>',
           f'<circle cx="{c}" cy="{c}" r="{r}" fill="#fff" stroke="{INK}" stroke-width="3"/>',
           f'<path d="M{c},{c} L{x0:.1f},{y0:.1f} A{r - 5},{r - 5} 0 0 1 {x1:.1f},{y1:.1f} Z" fill="{color}" fill-opacity=".28"/>']
    for i in range(12):
        a, b = pt(i * 30, r - 3), pt(i * 30, r - (9 if i % 3 == 0 else 6))
        out.append(f'<line x1="{a[0]:.1f}" y1="{a[1]:.1f}" x2="{b[0]:.1f}" y2="{b[1]:.1f}" stroke="{INK}" stroke-width="{2.2 if i % 3 == 0 else 1.2}"/>')
    for n, deg in ((12, 0), (3, 90), (6, 180), (9, 270)):
        tx, ty = pt(deg, r - 18)
        out.append(f'<text x="{tx:.1f}" y="{ty + 4:.1f}" text-anchor="middle" font-size="11" font-weight="600" fill="{MUTED}">{n}</text>')
    hx, hy = pt(h12 * 30, 25)
    mx, my = pt(0, 37)
    out += [f'<line x1="{c}" y1="{c}" x2="{hx:.1f}" y2="{hy:.1f}" stroke="{color}" stroke-width="5" stroke-linecap="round"/>',
            f'<line x1="{c}" y1="{c}" x2="{mx:.1f}" y2="{my:.1f}" stroke="{INK}" stroke-width="2.5" stroke-linecap="round"/>',
            f'<circle cx="{c}" cy="{c}" r="4" fill="{INK}"/>',
            f'<text x="{c}" y="{c + 27}" text-anchor="middle" font-size="10" font-weight="600" fill="{color}">'
            f'{("ص" if hour < 12 else "م") if lang == "ar" else ("AM" if hour < 12 else "PM")}</text></svg>']
    return Markup("".join(out))


def calendar_page(iso: str, lang: str, size: int = 88, color: str = "#1F5FBF") -> Markup:
    """Tear-off calendar sheet showing the busiest date."""
    d = date.fromisoformat(iso[:10])
    month = AR_MONTHS[d.month - 1] if lang == "ar" else d.strftime("%b").upper()
    return Markup(
        f'<svg viewBox="0 0 100 104" width="{size}" height="{size * 1.04:.0f}" direction="ltr" {_SVG_FONT}>'
        f'<rect x="4" y="10" width="92" height="90" rx="10" fill="#fff" stroke="{INK}" stroke-width="3"/>'
        f'<path d="M4 20 a10 10 0 0 1 10 -10 h72 a10 10 0 0 1 10 10 v14 h-92 z" fill="{color}"/>'
        f'<rect x="26" y="2" width="6" height="16" rx="3" fill="{INK}"/><rect x="68" y="2" width="6" height="16" rx="3" fill="{INK}"/>'
        f'<text x="50" y="30" text-anchor="middle" font-size="12" font-weight="700" fill="#fff" letter-spacing="1">{escape(month)}</text>'
        f'<text x="50" y="82" text-anchor="middle" font-size="40" font-weight="700" fill="{INK}">{d.day}</text></svg>')


def pictogram(male: int, female: int, lang: str) -> Markup:
    """10 figures = 100% of People In; the male share fills figures exactly (35% -> 3.5 figures)."""
    tot = male + female
    units = 10 * male / tot if tot else 0
    s, gap, pad = 64, 52, 24
    half = 0.32 * s  # half the figure width (body is 0.6 s wide)
    out = [f'<svg viewBox="0 0 {2 * pad + 9 * gap} {s + 8}" width="100%" direction="ltr">']
    for i in range(10):
        x = pad + (9 - i if lang == "ar" else i) * gap  # male group starts on the reading side
        frac = min(max(units - i, 0.0), 1.0)
        out.append(_person(x, 4, s, FEMALE_COLOR))
        if frac >= 1:
            out.append(_person(x, 4, s, MALE_COLOR))
        elif frac > 0:
            w = 2 * half * frac
            left = x - half if lang != "ar" else x + half - w  # male part faces the male group
            uid = next(_ids)
            out.append(f'<clipPath id="p{uid}"><rect x="{left:.2f}" y="0" width="{w:.2f}" height="{s + 8}"/></clipPath>'
                       f'<g clip-path="url(#p{uid})">{_person(x, 4, s, MALE_COLOR)}</g>')
    out.append("</svg>")
    return Markup("".join(out))


def bars(values, labels, color, width=680, height=180, x_title="", y_title="", min_max=0) -> Markup:
    """Column chart: peak column solid with its value; others lighter, no per-bar numbers."""
    n = max(len(values), 1)
    left, right, top, bottom = 30 + (14 if y_title else 0), 4, 26, 22 + (16 if x_title else 0)
    pw, ph = width - left - right, height - top - bottom
    vmax, step = _nice_max(max(max(values, default=0), min_max))
    peak = max(values, default=0)
    peak_i = values.index(peak) if peak else -1
    out = [f'<svg viewBox="0 0 {width} {height}" width="100%" direction="ltr" {_SVG_FONT} font-size="10">']
    for i in (0, 2, 4):
        y = top + ph - ph * i / 4
        out.append(f'<line x1="{left}" x2="{width - right}" y1="{y:.1f}" y2="{y:.1f}" stroke="{"#9AA5B4" if i == 0 else "#EDF1F6"}"/>'
                   f'<text x="{left - 6}" y="{y + 3.5:.1f}" text-anchor="end" fill="{MUTED}" font-size="9">{fmt_num(int(step * i) if step >= 1 else round(step * i, 2))}</text>')
    slot = pw / n
    bw = min(slot * 0.7, 40)
    for i, (v, lab) in enumerate(zip(values, labels)):
        x = left + slot * i + (slot - bw) / 2
        bh = ph * v / vmax if vmax else 0
        is_peak = i == peak_i
        out.append(f'<rect x="{x:.1f}" y="{top + ph - bh:.1f}" width="{bw:.1f}" height="{bh:.1f}" rx="{min(3, bw / 4):.1f}" '
                   f'fill="{color}" fill-opacity="{1 if is_peak else .42}"/>')
        if is_peak:
            out.append(f'<text x="{x + bw / 2:.1f}" y="{top + ph - bh - 7:.1f}" text-anchor="middle" font-size="12" font-weight="700" fill="{INK}">{fmt_num(v)}</text>')
        if lab:
            out.append(f'<text x="{x + bw / 2:.1f}" y="{top + ph + 16}" text-anchor="middle" fill="{INK if is_peak else MUTED}" '
                       f'font-weight="{600 if is_peak else 400}">{escape(lab)}</text>')
    if x_title:
        out.append(f'<text x="{left + pw / 2:.1f}" y="{height - 3}" text-anchor="middle" font-size="9.5" font-weight="600" fill="{MUTED}">{escape(x_title)}</text>')
    if y_title:
        out.append(f'<text transform="translate(10 {top + ph / 2:.1f}) rotate(-90)" text-anchor="middle" font-size="9.5" font-weight="600" fill="{MUTED}">{escape(y_title)}</text>')
    out.append("</svg>")
    return Markup("".join(out))


def spread(ys: list[float], gap: float, lo: float, hi: float) -> list[float]:
    """Sorted label ys pushed apart by at least gap and kept inside [lo, hi] (moved as little as possible)."""
    out: list[float] = []
    for y in ys:
        out.append(max(y, out[-1] + gap) if out else max(y, lo))
    if out and out[-1] > hi:
        out[-1] = hi
        for i in range(len(out) - 2, -1, -1):
            out[i] = min(out[i], out[i + 1] - gap)
    return out


def donut_labels(fracs: list[float], cx: float, cy: float, R: float, gap: float, lo: float, hi: float) -> list[dict]:
    """Outside label per slice: anchor on the slice's outer edge at its mid-angle, a radial elbow, then a
    horizontal run to the label on that slice's side. Labels on one side never overlap (spread)."""
    labels, a0 = [], 0.0
    for i, f in enumerate(fracs):
        m = a0 + math.pi * f  # mid-angle, clockwise from 12 o'clock (same as the slices)
        a0 += 2 * math.pi * f
        s, c = math.sin(m), math.cos(m)
        labels.append({"i": i, "right": s >= -1e-9, "ax": cx + (R + 1) * s, "ay": cy - (R + 1) * c,
                       "ex": cx + (R + 9) * s, "y": cy - (R + 9) * c})
    for right in (True, False):
        side = sorted((l for l in labels if l["right"] == right), key=lambda l: l["y"])
        for l, y in zip(side, spread([l["y"] for l in side], gap, lo, hi)):
            l["y"] = y
    return sorted(labels, key=lambda l: l["i"])


def donut(items: list[dict], colors: list[str], total_label: str, names: dict) -> Markup:
    """Donut of entry shares (2px white gap between slices) with outside labels on thin leader lines."""
    total = sum(i["entries"] for i in items)
    font, R, r, H = 11, 56, 36, 164
    texts = [(names[i["key"]], fmt_pct(i["percentage"])) for i in items]
    # Wide enough for the longest label on either side (estimated glyph width), so nothing is cut off.
    label_w = max(len(n) + len(p) + 1 for n, p in texts) * font * 0.56
    cx, cy = round(max(160, R + 25 + label_w + 4)), H / 2
    W = 2 * cx
    pt = lambda a, rad: (cx + rad * math.sin(a), cy - rad * math.cos(a))
    out = [f'<svg viewBox="0 0 {W} {H}" width="100%" direction="ltr" {_SVG_FONT}>']
    if not total:
        out.append(f'<circle cx="{cx}" cy="{cy}" r="{(R + r) / 2}" fill="none" stroke="{RULE}" stroke-width="{R - r}"/>')
    a0 = 0.0
    for it, col in zip(items, colors):
        if not total or not it["entries"]:
            continue
        frac = it["entries"] / total
        if frac > 0.9999:
            out.append(f'<circle cx="{cx}" cy="{cy}" r="{(R + r) / 2}" fill="none" stroke="{col}" stroke-width="{R - r}"/>')
            break
        a1 = a0 + 2 * math.pi * frac
        big = 1 if frac > 0.5 else 0
        (x0, y0), (x1, y1), (x2, y2), (x3, y3) = pt(a0, R), pt(a1, R), pt(a1, r), pt(a0, r)
        out.append(f'<path d="M{x0:.2f},{y0:.2f} A{R},{R} 0 {big} 1 {x1:.2f},{y1:.2f} L{x2:.2f},{y2:.2f} '
                   f'A{r},{r} 0 {big} 0 {x3:.2f},{y3:.2f} Z" fill="{col}" stroke="#fff" stroke-width="1.5"/>')
        a0 = a1
    if total:
        for l in donut_labels([i["entries"] / total for i in items], cx, cy, R, 13, 9, H - 6):
            it, sign = items[l["i"]], 1 if l["right"] else -1
            x_end = cx + sign * (R + 22)
            out.append(f'<polyline points="{l["ax"]:.1f},{l["ay"]:.1f} {l["ex"]:.1f},{l["y"]:.1f} {x_end:.1f},{l["y"]:.1f}" '
                       f'fill="none" stroke="#94A3B8" stroke-width="0.6"/>'
                       f'<text x="{x_end + sign * 3:.1f}" y="{l["y"] + 3:.1f}" text-anchor="{"start" if sign > 0 else "end"}" font-size="{font}">'
                       # FSI..PDI isolates an Arabic name so the percentage stays beside it, not inside it.
                       f'<tspan font-weight="600" fill="{INK}">⁨{escape(texts[l["i"]][0])}⁩</tspan>'
                       f'<tspan font-weight="600" fill="{INK}"> {texts[l["i"]][1]}</tspan></text>')
    out.append(f'<text x="{cx}" y="{cy + 3}" text-anchor="middle" font-size="{min(19, 100 // len(fmt_num(total)))}" font-weight="700" fill="{INK}">{fmt_num(total)}</text>'
               f'<text x="{cx}" y="{cy + 14}" text-anchor="middle" font-size="7.5" fill="{MUTED}">{escape(total_label)}</text></svg>')
    return Markup("".join(out))


ZONE_COLORS = ["#0F8B8D", "#7A4FB5", "#B7791F", "#475569"]  # zone 1..4, then repeats; distinct from line colours


def zone_color(i: int) -> str:
    return ZONE_COLORS[i % len(ZONE_COLORS)]


def fmt_dur(sec, lang: str = "en") -> str:
    if sec is None:
        return "–"
    m, s_ = ("د", "ث") if lang == "ar" else ("min", "s")
    return f"{sec // 60} {m} {sec % 60} {s_}" if sec >= 60 else f"{sec} {s_}"


def short_dt(iso: str | None, lang: str) -> str:
    """'1 Dec, 15:24' (Kuwait wall-clock)."""
    return f"{day_month(iso, lang)}, {iso[11:16]}" if iso else "–"


def zone_summary(r: dict) -> dict:
    """Across the selected zones: visits add up (all are dwell sessions); occupancy never does (different moments)."""
    zones = r["zones"]
    total = sum(z["metrics"]["visits"] for z in zones)
    avgs = [z["metrics"]["avg_daily_visits"] for z in zones if z["metrics"]["avg_daily_visits"] is not None]
    hourly = [sum(z["metrics"]["hourly"][h]["visits"] for z in zones) for h in range(24)]
    days = visible_days(r, zones[0]["metrics"])
    daily = [sum(next(d["visits"] for d in z["metrics"]["daily"] if d["date"] == day["date"]) for z in zones) for day in days]
    peak = max((z for z in zones if z["metrics"]["peak_occupancy"]), key=lambda z: z["metrics"]["peak_occupancy"], default=None)
    top_v = max((z["metrics"]["visits"] for z in zones), default=0)
    return {
        "visits": total,
        "avg_daily": round(sum(avgs), 1) if avgs else None,
        "peak": peak,
        "busiest_hour": hourly.index(max(hourly)) if total else None,
        "busiest_hour_visits": max(hourly),
        "hourly": hourly,
        "days": days,
        "daily": daily,
        "busiest": [z["region_name"] for z in zones if top_v and z["metrics"]["visits"] == top_v],
        "has_data": any(z["metrics"]["readings"] for z in zones),
    }


def zone_hour_bars(hourly: list[int], lang: str, color: str, height: int = 170) -> Markup | None:
    active = [h for h, v in enumerate(hourly) if v]
    if not active:
        return None
    hrs = range(min(active), max(active) + 1)
    every = 1 if len(hrs) <= 12 else 2
    v = V[lang]
    return bars([hourly[h] for h in hrs], [hour12(h, lang) if i % every == 0 else "" for i, h in enumerate(hrs)],
                color, height=height, x_title=v["axis_hour"], y_title=v["zone_visits"])


def zone_hour_grid(r: dict, lang: str) -> Markup | None:
    """Zone x hour heat grid of zone visits, each row shaded against its own zone's busiest hour."""
    zones = r["zones"]
    active = [h for h in range(24) if any(z["metrics"]["hourly"][h]["visits"] for z in zones)]
    if not active:
        return None
    hrs = list(range(min(active), max(active) + 1))
    name_w, ch, gap, head = 130, 26, 3, 18
    cw = (680 - name_w) / len(hrs)  # fill the card width so text scales like the other charts
    W, H = name_w + len(hrs) * cw, head + len(zones) * (ch + gap)
    rtl = lang == "ar"
    colx = lambda i: (W - name_w - (i + 1) * cw) if rtl else name_w + i * cw
    out = [f'<svg viewBox="0 0 {W:.0f} {H}" width="100%" direction="ltr" {_SVG_FONT} font-size="9">']
    for i, h in enumerate(hrs):
        if len(hrs) <= 12 or i % 2 == 0:
            out.append(f'<text x="{colx(i) + cw / 2:.1f}" y="11" text-anchor="middle" fill="{MUTED}">{escape(hour12(h, lang))}</text>')
    for zi, z in enumerate(zones):
        y = head + zi * (ch + gap)
        row = [z["metrics"]["hourly"][h]["visits"] for h in hrs]
        mx = max(row)
        out.append(f'<text x="{W - 4 if rtl else 4}" y="{y + ch / 2 + 3.5:.1f}" text-anchor="{"end" if rtl else "start"}" '
                   f'font-size="10" font-weight="600" fill="{INK}">{escape(z["region_name"][:20])}</text>')
        for i, val in enumerate(row):
            x = colx(i)
            lvl = 0 if not val else 1 + min(3, int(4 * val / mx - 1e-9))
            out.append(f'<rect x="{x + 1:.1f}" y="{y}" width="{cw - 2:.1f}" height="{ch}" rx="3" fill="{zone_color(zi)}" '
                       f'fill-opacity="{HEAT_OPACITY[lvl] if val else 0.05}"/>')
            if val:
                out.append(f'<text x="{x + cw / 2:.1f}" y="{y + ch / 2 + 3.5:.1f}" text-anchor="middle" font-size="9" '
                           f'font-weight="600" fill="{"#fff" if lvl >= 3 else INK}">{fmt_num(val)}</text>')
    out.append("</svg>")
    return Markup("".join(out))


def zone_day_bars(values: list, days: list, lang: str, color: str, height: int = 150, width: int = 680,
                  min_max: int = 0) -> Markup:
    every = max(1, math.ceil(len(days) / (15 if width >= 680 else 7)))
    labels = [day_month(d["date"], lang) if i % every == 0 else "" for i, d in enumerate(days)]
    return bars([v or 0 for v in values], labels, color, width=width, height=height, min_max=min_max)


def hour_bars(m: dict, lang: str, color: str, height: int = 190) -> Markup | None:
    active = [h["hour"] for h in m.get("hourly", []) if h["entries"]]
    if not active:
        return None
    rows = m["hourly"][min(active): max(active) + 1]
    every = 1 if len(rows) <= 12 else 2
    labels = [hour12(h["hour"], lang) if i % every == 0 else "" for i, h in enumerate(rows)]
    v = V[lang]
    return bars([h["entries"] for h in rows], labels, color, height=height, x_title=v["axis_hour"], y_title=v["axis_visitors"])


def heat_months(r: dict) -> list[tuple[int, int]] | None:
    """Months to draw for the calendar heatmap; None when the range spans more than 3 months (use bars)."""
    s, e = date.fromisoformat(r["start_date"]), date.fromisoformat(r["end_date"])
    count = (e.year - s.year) * 12 + e.month - s.month + 1
    if count > 3:
        return None
    return [((s.month - 1 + i) // 12 + s.year, (s.month - 1 + i) % 12 + 1) for i in range(count)]


def month_grid(y: int, mo: int, r: dict, m: dict, lang: str, color: str, cell: int = 34) -> Markup:
    """Calendar heatmap for one month: shade = People In; hatched = no readings; outline = upcoming."""
    daily = {d["date"]: d for d in m.get("daily", [])}
    start, end, today = r["start_date"], r["end_date"], r["today_local"]
    maxv = max((d["entries"] for d in daily.values()), default=0)
    busiest = busiest_date(m)
    gap, head, title = 4, 16, 22
    first = date(y, mo, 1)
    ndays = (date(y + mo // 12, mo % 12 + 1, 1) - first).days
    col0 = (first.weekday() + 1) % 7  # Sunday-first weeks
    rows = math.ceil((col0 + ndays) / 7)
    W, H = 7 * cell + 6 * gap + 6, title + head + rows * (cell + gap) + 4
    rtl = lang == "ar"
    colx = lambda c: 3 + ((6 - c) if rtl else c) * (cell + gap)
    uid = next(_ids)
    month_name = AR_MONTHS[mo - 1] if rtl else EN_MONTHS[mo - 1]
    # Month total next to its name; only the report's own days, so a partial month totals that part.
    in_month = [d["entries"] for iso, d in daily.items() if iso.startswith(f"{y}-{mo:02d}") and d.get("readings")]
    total = f' · {V[lang]["total_visitors"]}: {fmt_num(sum(in_month))}' if in_month else ""
    out = [f'<svg viewBox="0 0 {W} {H}" width="{W}" height="{H}" direction="ltr" {_SVG_FONT}>',
           f'<defs><pattern id="h{uid}" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">'
           f'<rect width="6" height="6" fill="#F8FAFC"/><line x1="0" y1="0" x2="0" y2="6" stroke="{HATCH}" stroke-width="2"/></pattern></defs>',
           f'<text x="{W / 2}" y="14" text-anchor="middle" font-size="11" font-weight="600" fill="{INK}" direction="{"rtl" if rtl else "ltr"}">{escape(month_name)} {y}{escape(total)}</text>']
    for c, wd in enumerate(V[lang]["weekdays"]):
        out.append(f'<text x="{colx(c) + cell / 2:.1f}" y="{title + 10}" text-anchor="middle" font-size="7.5" fill="{MUTED}">{escape(wd)}</text>')
    fs = max(8, cell * 0.3)  # date alone (no visitors / outside the period)
    dfs, cfs = max(9, cell * 0.36), max(6, cell * 0.2)  # date (dominant) over visitor count (secondary)
    for d in range(1, ndays + 1):
        iso = date(y, mo, d).isoformat()
        pos = col0 + d - 1
        x, yy = colx(pos % 7), title + head + (pos // 7) * (cell + gap)
        cx, cy = x + cell / 2, yy + cell / 2 + fs * 0.36
        txt = lambda fill, w=400: f'<text x="{cx:.1f}" y="{cy:.1f}" text-anchor="middle" font-size="{fs:.1f}" font-weight="{w}" fill="{fill}">{d}</text>'
        # Days with visitors: large bold date above, smaller visitor count below.
        two = lambda fill, w: (f'<text x="{cx:.1f}" y="{yy + cell * 0.47:.1f}" text-anchor="middle" font-size="{dfs:.1f}" font-weight="700" fill="{fill}">{d}</text>'
                               f'<text x="{cx:.1f}" y="{yy + cell * 0.82:.1f}" text-anchor="middle" font-size="{cfs:.1f}" font-weight="{w}" fill="{fill}" fill-opacity=".85">{fmt_num(v)}</text>')
        if iso < start or iso > end:
            out.append(txt("#D5DCE5"))
        elif iso > today:
            out.append(f'<rect x="{x}" y="{yy}" width="{cell}" height="{cell}" rx="5" fill="#fff" stroke="{HATCH}" stroke-width="1.2"/>' + txt("#94A3B8"))
        else:
            rec = daily.get(iso)
            if not rec or not rec["readings"]:
                out.append(f'<rect x="{x}" y="{yy}" width="{cell}" height="{cell}" rx="5" fill="url(#h{uid})" stroke="#E2E8F0"/>' + txt(MUTED))
            else:
                v = rec["entries"]
                lvl = 0 if not v else 1 + min(3, int(4 * v / maxv - 1e-9))
                fill = "#fff" if lvl >= 3 else INK
                out.append(f'<rect x="{x}" y="{yy}" width="{cell}" height="{cell}" rx="5" fill="{color}" fill-opacity="{HEAT_OPACITY[lvl]}"/>'
                           + (two(fill, 700 if iso == busiest else 500) if v else txt(fill)))
            if iso == busiest:
                out.append(f'<rect x="{x - 3}" y="{yy - 3}" width="{cell + 6}" height="{cell + 6}" rx="7" fill="none" stroke="{LINE_COLORS[3]}" stroke-width="2.5"/>')
    out.append("</svg>")
    return Markup("".join(out))


def heat_key(color: str, lang: str) -> Markup:
    """One-row 'Calendar Guide': sample cell, what its two numbers mean, and the shade ramp."""
    v = V[lang]  # howto strings are trusted constants with <b>/<span> markup
    cell = (f'<svg viewBox="0 0 44 44" width="26" height="26" direction="ltr" {_SVG_FONT}>'
            f'<rect x="1" y="1" width="42" height="42" rx="6" fill="{color}" fill-opacity="{HEAT_OPACITY[2]}"/>'
            f'<text x="22" y="22" text-anchor="middle" font-size="18" font-weight="700" fill="{INK}">15</text>'
            f'<text x="22" y="37" text-anchor="middle" font-size="10" font-weight="500" fill="{INK}" fill-opacity=".85">128</text></svg>')
    ramp = "".join(f'<i style="background:{color};opacity:{o}"></i>' for o in HEAT_OPACITY)
    return Markup(f'<div class="howto"><span class="howto-t">{escape(v["howto"])}</span>{cell}'
                  f'<span>{v["howto_nums"]}</span><span class="howto-c"><span class="ramp">{ramp}</span>'
                  f'<span>{v["howto_colour"]}</span></span></div>')


def heat_legend(color: str, lang: str) -> Markup:
    v = V[lang]
    sw = "".join(f'<i style="background:{color};opacity:{o}"></i>' for o in HEAT_OPACITY)
    return Markup(
        f'<div class="legend"><span>{escape(v["fewer"])}</span><span class="ramp">{sw}</span><span>{escape(v["more"])}</span>'
        f'<span class="key"><i class="hatch"></i>{escape(v["no_data"])}</span>'
        f'<span class="key"><i class="upcoming"></i>{escape(v["upcoming"])}</span>'
        f'<span class="key"><i class="ring"></i>{escape(v["busiest_day"])}</span></div>')


def day_bars(r: dict, m: dict, lang: str, color: str, height: int = 170) -> Markup:
    """Fallback for ranges longer than 3 months: daily columns, labelled at each month start."""
    days = visible_days(r, m)
    labels = [day_month(d["date"], lang) if d["date"].endswith("-01") or i == 0 else "" for i, d in enumerate(days)]
    return bars([d["entries"] for d in days], labels, color, height=height)


@lru_cache(maxsize=1)
def font_css() -> str:
    faces = [("Geist", f"geist-sans-latin-{w}-normal.woff2", w, None) for w in (400, 500, 600, 700)]
    arabic_range = "U+0600-06FF, U+0750-077F, U+0870-08FF, U+200C-200E, U+2010-2011, U+204F, U+2E41, U+FB50-FDFF, U+FE70-FEFC"
    faces += [("IBM Plex Sans Arabic", f"ibm-plex-sans-arabic-arabic-{w}-normal.woff2", w, arabic_range) for w in (400, 500, 600)]
    css = []
    for family, file, weight, urange in faces:
        data = base64.b64encode((TEMPLATES / "fonts" / file).read_bytes()).decode()
        css.append(f"@font-face{{font-family:'{family}';font-weight:{weight};font-style:normal;"
                   f"src:url(data:font/woff2;base64,{data}) format('woff2');"
                   + (f"unicode-range:{urange};" if urange else "") + "}")
    return "\n".join(css)


_env = Environment(loader=FileSystemLoader(TEMPLATES), autoescape=select_autoescape(["html"]))
_env.globals.update(
    fmt_num=fmt_num, fmt_pct=fmt_pct, fmt_growth=fmt_growth, fmt_date=fmt_date, fmt_datetime=fmt_datetime,
    visible_weeks=visible_weeks, visible_days=visible_days, icon=icon, clock=clock, calendar_page=calendar_page, pictogram=pictogram,
    people_illustration=people_illustration, hour_bars=hour_bars, heat_months=heat_months, month_grid=month_grid,
    heat_legend=heat_legend, heat_key=heat_key, zone_color=zone_color, fmt_dur=fmt_dur, short_dt=short_dt, zone_summary=zone_summary,
    zone_hour_bars=zone_hour_bars, zone_hour_grid=zone_hour_grid, zone_day_bars=zone_day_bars, day_bars=day_bars, donut=donut, distribution_insights=distribution_insights, show_distribution=show_distribution,
    DAY_NAMES=DAY_NAMES, DAY_COLORS=DAY_COLORS, WEEKPART_COLORS=WEEKPART_COLORS, line_color=line_color, hour12=hour12, hour_range=hour_range,
    day_month=day_month, busiest_date=busiest_date, coverage=coverage, store_text=store_text,
    MALE=MALE_COLOR, FEMALE=FEMALE_COLOR, NAVY=LINE_COLORS[0], BLUE=LINE_COLORS[1], TEAL=LINE_COLORS[3],
)


def render_html(report: dict, lang: str) -> str:
    return _env.get_template("visitor_report.html").render(
        r=report, lang=lang, v=V[lang], sel=set(report["selected_metrics"]), font_css=Markup(font_css()),
        period=period_text(report, lang), rng=range_text(report, lang), comparable=lambda m: comparable(report, m),
    )


async def render_pdf(report: dict, lang: str) -> bytes:
    from playwright.async_api import async_playwright

    v = V[lang]
    base = ("font-family:Geist,'IBM Plex Sans Arabic',sans-serif;font-size:12px;line-height:1.55;color:#64748B;"
            "width:calc(100% - 32mm);margin:0 16mm;padding-top:5px;border-top:.75px solid #E3E8EF;"
            "display:flex;justify-content:space-between;align-items:flex-end;gap:16px;"
            + ("direction:rtl;" if lang == "ar" else ""))
    header = "<span></span>"
    footer = (f'<div style="{base}"><div><b style="color:#1E293B;font-weight:600">{escape(report.get("client_name") or v["brand"])}</b>'
              f' · {escape(store_text(report))}<br>{escape(v["downloaded_by"])}: {escape(report.get("downloaded_by") or "–")}'
              f' · {escape(v["generated"])} {escape(fmt_datetime(report.get("generated_at_local"), lang))} ({escape(v["kuwait"])})</div>'
              f'<span style="white-space:nowrap">{escape(v["page"])} <span class="pageNumber"></span> / <span class="totalPages"></span></span></div>')
    # Header/footer render in their own context: give them the embedded fonts too.
    font_style = f"<style>{font_css()}</style>"
    html = render_html(report, lang)

    async def render() -> bytes:
        # shortcut: launches Chromium per request (~1 s); keep one browser alive if PDF volume grows.
        async with async_playwright() as pw:
            browser = await pw.chromium.launch()
            try:
                page = await browser.new_page()
                await page.route("**/*", lambda route: route.abort())  # self-contained HTML: no network
                await page.set_content(html, wait_until="load")
                await page.evaluate("document.fonts.ready")
                return await page.pdf(
                    format="A4", print_background=True, display_header_footer=True,
                    header_template=font_style + header, footer_template=font_style + footer,
                    margin={"top": "12mm", "bottom": "20mm", "left": "0", "right": "0"},
                )
            finally:
                await browser.close()

    if sys.platform == "win32":
        # uvicorn --reload on Windows runs a SelectorEventLoop, which cannot spawn Chromium;
        # render on a worker thread with its own Proactor loop instead.
        def run_in_proactor() -> bytes:
            loop = asyncio.ProactorEventLoop()
            try:
                return loop.run_until_complete(render())
            finally:
                loop.close()
        return await asyncio.to_thread(run_in_proactor)
    return await render()
