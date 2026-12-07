"""English text for PDF reports (used by pdf_service)."""

TEXT = {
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
}

# Visual report text. howto_* strings are trusted constants with <b>/<span> markup.
V = {
    "brand": "People Counting", "report": "Visitor Report", "highlights_month": "Monthly Highlights",
    "highlights": "Highlights", "people_in": "People In", "crossings_in": "Total Visitors",
    
    "busiest_hour": "Busiest Hour", "busiest_day": "Busiest day", "avg": "Average per Active Hour",
    "avg_unit": "Visitors per active hour", "visitors_recorded": "{n} visitors recorded",
    "people": "people", "lines": "Total Lines", "total": "Total Visitors",
    "not_unique": "not unique visitors", "busiest_line": "Busiest line",
    "when": "Visitor analysis details", "by_hour": "Visitors by hour",
    "axis_hour": "Hour of day (Kuwait time)", "axis_visitors": "Visitors", "by_day": "Visitor History Report By Days",
    "by_week": "Visitor History by Weeks", "week_n": "Week {i}", "total_visitors": "Total Visitors",
    "who": "Demographic Report", "male": "Male", "female": "Female",
    "by_age": "Visitors by Age Group", "age_group": "Age group",
    "age_labels": ["4–12", "13–18", "19–27", "28–35", "36–45", "46–55", "55+", "Unknown"],
    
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
}

DAY_NAMES = {  # keyed by report_analytics.DAY_KEYS
    "monday": "Monday", "tuesday": "Tuesday", "wednesday": "Wednesday", "thursday": "Thursday",
    "friday": "Friday", "saturday": "Saturday", "sunday": "Sunday", "weekdays": "Weekdays", "weekend": "Weekend"
}

MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]
