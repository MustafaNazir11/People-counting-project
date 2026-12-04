"""
Footfall report analytics over sensor_line_readings.

Each reading is an interval increment for one counting line, identified by
(sensor_id, line_uuid), so SUM() per line is exact. Lines are never merged
into "unique visitors": combined figures are line crossings.
Midnight-reset correction rows are excluded everywhere.
"""

import os
import re
from datetime import date, datetime, time, timedelta

from fastapi import HTTPException
from sqlalchemy import Date, DateTime, Numeric, cast, extract, func, literal, select, tuple_
from sqlalchemy.dialects.postgresql import aggregate_order_by
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Sensor, SensorLineReading as R, SensorRegionReading as Z, Store, UserStoreAccess

REPORT_TIMEZONE = os.getenv("REPORT_TIMEZONE", "Asia/Kuwait")
if not re.fullmatch(r"[A-Za-z0-9_+\-/]+", REPORT_TIMEZONE):
    raise RuntimeError("REPORT_TIMEZONE must be an IANA zone name, e.g. Asia/Kuwait")

MAX_LINES = 20
MAX_ZONES = 20

# The one place weekend days are defined, as Python weekday numbers (Mon=0 .. Sun=6).
# Default Fri+Sat for Kuwait; confirm with the client and change via env, never in chart code.
WEEKEND_DAYS = frozenset(int(d) for d in os.getenv("REPORT_WEEKEND_DAYS", "4,5").split(",") if d.strip())
if not WEEKEND_DAYS or not WEEKEND_DAYS <= set(range(7)):
    raise RuntimeError("REPORT_WEEKEND_DAYS must be comma-separated weekday numbers 0-6 (Mon=0), e.g. 4,5")
DAY_KEYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]

# Single source of metric ids and wording for API, CSV and PDF (frontend i18n mirrors it).
# id: (group, English, Arabic, summarise() fields it exposes)
METRICS = {
    "entries": ("footfall", "People In", "الداخلون", ("entries",)),
    "peak_hour": ("footfall", "Peak Hour", "ساعة الذروة", ("peak_hour",)),
    "busiest_day": ("footfall", "Busiest Day", "أكثر الأيام ازدحاماً", ("busiest_day",)),
    "hourly_footfall": ("footfall", "Hourly Footfall", "الحركة بالساعة", ("hourly",)),
    "daily_footfall": ("footfall", "Daily Footfall", "الحركة اليومية", ("daily",)),
    "weekly_footfall": ("footfall", "Weekly Footfall", "الحركة الأسبوعية", ("weekly",)),
    "traffic_distribution": ("footfall", "Traffic Distribution", "توزيع الحركة", ("traffic_distribution",)),
    "male": ("demographics", "Male Visitors", "الزوار الذكور", ("male", "male_pct")),
    "female_unclassified": ("demographics", "Female / Unclassified Visitors", "الزائرات / غير المصنفين",
                            ("female_unclassified", "female_unclassified_pct")),
    "group_arrivals": ("demographics", "Group Arrivals", "وصول المجموعات", ("group_arrivals",)),
    "age_distribution": ("demographics", "Age Distribution", "التوزيع العمري", ("age_dist",)),
    "exits": ("secondary", "People Out", "الخارجون", ("exits",)),
    "avg_entries_per_active_hour": ("secondary", "Avg Entries per Active Hour", "متوسط الدخول لكل ساعة نشطة",
                                    ("avg_entries_per_active_hour", "active_hours")),
    "in_vs_out": ("secondary", "In vs Out", "الدخول مقابل الخروج", ("entries", "exits")),
    "period_comparison": ("secondary", "Period Comparison", "مقارنة الفترات", ("entries", "previous")),
}
COMBINED_LABEL = {"en": "Total Visitors", "ar": "إجمالي الزوار"}
COMBINED_NOTE = {
    "en": "One person may be counted on more than one line.",
    "ar": "قد يُحتسب الشخص الواحد على أكثر من خط.",
}
FEMALE_NOTE = {
    "en": "Female / Unclassified includes visitors the sensor could not confidently classify.",
    "ar": "تشمل فئة الإناث / غير المصنفين الزوار الذين لم يتمكن المستشعر من تصنيفهم بثقة.",
}

# Calculated but not exposed in the UI, preview, CSV or PDF until its accuracy is validated.
HIDDEN_METRICS = {"age_distribution"}
AGE_BUCKETS = ["4–12", "13–18", "19–27", "28–35", "36–45", "46–55", "55+", "Unknown"]


def select_metrics(report: dict, metrics) -> dict:
    """Keep only the fields of the selected metrics (plus reading counts) in each line."""
    metrics = [m for m in metrics if m not in HIDDEN_METRICS]
    keep = {"readings"} | {f for m in metrics for f in METRICS[m][3]}
    for part in [*report["lines"], report["combined"]]:
        if part:
            part["metrics"] = {k: v for k, v in part["metrics"].items() if k in keep}
    report["selected_metrics"] = list(metrics)
    return report

# Inlined (safely quoted) so SELECT and GROUP BY render identical expressions.
_TZ = literal(REPORT_TIMEZONE, literal_execute=True)
# Bucket by window start: a 11:59-12:00 window belongs to the 11:00 hour.
_LOCAL_TS = func.timezone(_TZ, func.coalesce(R.period_start_at, R.recorded_at))
_LOCAL_HOUR = func.date_trunc("hour", _LOCAL_TS)
_VALID = R.is_correction.is_not(True)


def _utc_bound(day: date):
    """Local midnight of `day` as timestamptz."""
    return func.timezone(_TZ, cast(datetime.combine(day, time.min), DateTime))


def _window(start: date, end: date, T=R):
    lo, hi = _utc_bound(start), _utc_bound(end + timedelta(days=1))
    # recorded_at bounds are an index-friendly superset (windows are < 1 day).
    return [
        T.recorded_at >= lo,
        T.recorded_at < _utc_bound(end + timedelta(days=2)),
        func.coalesce(T.period_start_at, T.recorded_at) >= lo,
        func.coalesce(T.period_start_at, T.recorded_at) < hi,
    ]


def _store_access(user: dict):
    """Same rule as GET /sensors/vs125/readings."""
    conds = [
        Store.organization_id == user["organization_id"],
        Store.is_active.is_(True),
    ]
    if user["role"] != "org_admin":
        conds.append(
            Store.id.in_(
                select(UserStoreAccess.store_id).where(
                    UserStoreAccess.user_id == user["id"]
                )
            )
        )
    return conds


async def _require_accessible(db: AsyncSession, user: dict, store_ids, sensor_ids):
    rows = (
        await db.execute(
            select(Store.id, Sensor.id)
            .select_from(Store)
            .outerjoin(Sensor, Sensor.store_id == Store.id)
            .where(*_store_access(user))
        )
    ).all()
    stores = {s for s, _ in rows}
    sensors = {x for _, x in rows if x is not None}
    # 404 either way: do not reveal whether an inaccessible id exists.
    if not set(store_ids) <= stores or not set(sensor_ids) <= sensors:
        raise HTTPException(status_code=404, detail="Store or sensor not found")


async def accessible_lines(
    db: AsyncSession, user: dict, store_ids=(), sensor_ids=()
) -> list[dict]:
    await _require_accessible(db, user, store_ids, sensor_ids)
    conds = [*_store_access(user), Sensor.is_enabled.is_(True), _VALID]
    if store_ids:
        conds.append(Store.id.in_(store_ids))
    if sensor_ids:
        conds.append(Sensor.id.in_(sensor_ids))
    # shortcut: scans all readings in scope to discover lines; add a lines table if this gets slow.
    rows = (
        await db.execute(
            select(
                R.sensor_id,
                R.line_uuid,
                # Latest name, so a renamed line stays one line.
                func.array_agg(aggregate_order_by(R.line_name, R.recorded_at.desc()))[1].label("line_name"),
                Sensor.name.label("sensor_name"),
                Store.id.label("store_id"),
                Store.name.label("store_name"),
                Store.location.label("store_location"),
            )
            .join(Sensor, Sensor.id == R.sensor_id)
            .join(Store, Store.id == Sensor.store_id)
            .where(*conds)
            .group_by(R.sensor_id, R.line_uuid, Sensor.id, Store.id)
        )
    ).mappings().all()
    return sorted(
        (dict(r) for r in rows),
        key=lambda r: (r["store_name"], r["sensor_name"], r["line_name"], r["line_uuid"]),
    )


def _pct(part, whole):
    return round(part * 100 / whole, 1) if whole else None


def _hour_label(h: int) -> str:
    return f"{h:02d}:00–{(h + 1) % 24:02d}:00"


def hour_day_counts(start: date, end: date, now_local: datetime) -> list[int]:
    """Per local hour, how many days of the period have reached that hour so far.
    The divisor for average-per-hour figures: zero-traffic days count, hours still to come do not."""
    today = now_local.date()
    full = max(0, (min(end, today - timedelta(days=1)) - start).days + 1)  # days already complete
    running = start <= today <= end
    return [full + (running and h <= now_local.hour) for h in range(24)]


def traffic_distribution(daily_rows: list[dict]) -> dict:
    """Share of entries by weekday and weekday-vs-weekend, from per-local-date rows
    (already in REPORT_TIMEZONE), so Analytics, CSV and PDF all read the same figures."""
    dow = [0] * 7
    for row in daily_rows:
        dow[date.fromisoformat(row["date"]).weekday()] += row["entries"]
    total = sum(dow)
    weekend = sum(dow[i] for i in WEEKEND_DAYS)
    item = lambda key, n: {"key": key, "entries": n, "percentage": _pct(n, total) or 0.0}
    return {
        "timezone": REPORT_TIMEZONE,
        "total_entries": total,
        "weekend_days": [DAY_KEYS[i] for i in sorted(WEEKEND_DAYS)],
        "weekday_weekend": [item("weekdays", total - weekend), item("weekend", weekend)],
        # Shown Sunday first (Kuwait week); DAY_KEYS / dow stay in date.weekday() order.
        "day_of_week": [item(DAY_KEYS[i], dow[i]) for i in (6, 0, 1, 2, 3, 4, 5)],
    }


def summarise(totals: dict, hourly: dict, daily: dict, active_hours: int,
              prev: dict, start: date, end: date) -> dict:
    """Build one line's (or the combined) metrics from SQL aggregates.

    hourly: {hour: (entries, exits)}; daily: {date: (entries, exits, readings)}.
    """
    entries, exits = totals["entries"], totals["exits"]
    male = totals["male"]
    female_unclassified = entries - male  # ingestion assigns unclassified to female

    hourly_rows = [
        {"hour": h, "label": _hour_label(h),
         "entries": hourly.get(h, (0, 0))[0], "exits": hourly.get(h, (0, 0))[1]}
        for h in range(24)
    ]
    days = [start + timedelta(days=i) for i in range((end - start).days + 1)]
    daily_rows = [
        {"date": d.isoformat(), "entries": daily.get(d, (0, 0, 0))[0],
         "exits": daily.get(d, (0, 0, 0))[1], "readings": daily.get(d, (0, 0, 0))[2]}
        for d in days
    ]
    weekly: dict[date, dict] = {}
    for d, row in zip(days, daily_rows):
        # 7-day blocks counted from the period start (1–7, 8–14, …), not calendar weeks.
        wk = weekly.setdefault((d - start).days // 7,
                               {"week_start": d.isoformat(), "entries": 0, "exits": 0, "days_in_period": 0})
        wk["entries"] += row["entries"]
        wk["exits"] += row["exits"]
        wk["days_in_period"] += 1

    peak = max(hourly_rows, key=lambda r: r["entries"]) if entries else None
    busiest = max(daily_rows, key=lambda r: r["entries"]) if entries else None

    def growth(cur, old):
        return round((cur - old) * 100 / old, 1) if old else None

    return {
        "entries": entries,
        "exits": exits,
        "male": male,
        "female_unclassified": female_unclassified,
        "male_pct": _pct(male, entries),
        "female_unclassified_pct": _pct(female_unclassified, entries),
        "group_arrivals": totals["group_arrivals"],
        "age_dist": totals["age_dist"],
        "readings": totals["readings"],
        "active_hours": active_hours,
        # Half-up whole number; round() is banker's (4.5 -> 4).
        "avg_entries_per_active_hour": (2 * entries + active_hours) // (2 * active_hours) if active_hours else None,
        "peak_hour": peak and {"hour": peak["hour"], "label": peak["label"], "entries": peak["entries"]},
        "busiest_day": busiest and {"date": busiest["date"], "entries": busiest["entries"]},
        "hourly": hourly_rows,
        "daily": daily_rows,
        "weekly": list(weekly.values()),
        "traffic_distribution": traffic_distribution(daily_rows),
        "previous": {
            "entries": prev["entries"],
            "exits": prev["exits"],
            "readings": prev["readings"],
            "entries_growth_pct": growth(entries, prev["entries"]),
            "exits_growth_pct": growth(exits, prev["exits"]),
        },
    }


def _empty_totals():
    return {"entries": 0, "exits": 0, "male": 0, "group_arrivals": 0,
            "age_dist": [0] * 8, "readings": 0}


def filter_lines(lines: list[dict], line_uuids=(), line_keys=()) -> list[dict]:
    """Keep the selected lines. line_keys are exact (sensor_id, line_uuid) pairs;
    legacy line_uuids match a uuid on every sensor in scope."""
    if line_keys:
        wanted = {(int(s), u) for s, u in line_keys}
        lines = [l for l in lines if (l["sensor_id"], l["line_uuid"]) in wanted]
        found = {(l["sensor_id"], l["line_uuid"]) for l in lines}
    elif line_uuids:
        wanted = set(line_uuids)
        lines = [l for l in lines if l["line_uuid"] in wanted]
        found = {l["line_uuid"] for l in lines}
    else:
        return lines
    if found != wanted:
        raise HTTPException(status_code=404, detail="Counting line not found")
    return lines


async def build_report(
    db: AsyncSession, user: dict, start: date, end: date,
    store_ids=(), sensor_ids=(), line_uuids=(), line_keys=(), zone_keys=(),
) -> dict:
    if end < start:
        raise HTTPException(status_code=400, detail="end_date must be on or after start_date")

    lines = filter_lines(await accessible_lines(db, user, store_ids, sensor_ids), line_uuids, line_keys)
    if len(lines) > MAX_LINES:
        raise HTTPException(status_code=400, detail=f"Select at most {MAX_LINES} counting lines")

    span = (end - start).days + 1
    prev_start, prev_end = start - timedelta(days=span), start - timedelta(days=1)
    now_local = (await db.execute(select(func.timezone(_TZ, func.now())))).scalar_one()
    today = now_local.date()
    is_month = start.day == 1 and (end + timedelta(days=1)).day == 1 and start.month == end.month
    report = {
        "timezone": REPORT_TIMEZONE,
        "generated_at_local": now_local.isoformat(timespec="seconds"),
        "today_local": today.isoformat(),
        # Period still running in Kuwait: label it to-date instead of implying a complete period.
        "period_status": None if end < today else ("month_to_date" if is_month else "period_to_date"),
        "data_through": None,
        "start_date": start.isoformat(),
        "end_date": end.isoformat(),
        "previous_start_date": prev_start.isoformat(),
        "previous_end_date": prev_end.isoformat(),
        "hour_days": hour_day_counts(start, end, now_local),
        "lines": [],
        "combined": None,
        # Kept apart from lines: zone visits are dwell sessions, never footfall.
        "zones": await build_zones(db, user, start, end, today, store_ids, sensor_ids, zone_keys),
    }
    if not lines:
        return report

    keys = [(l["sensor_id"], l["line_uuid"]) for l in lines]
    key_cols = (R.sensor_id, R.line_uuid)
    in_lines = tuple_(*key_cols).in_(keys)
    cur = [_VALID, in_lines, *_window(start, end)]

    async def grouped(*cols, where=cur, extra=()):
        q = select(*key_cols, *extra, *cols).where(*where).group_by(*key_cols, *extra)
        return (await db.execute(q)).all()

    s = lambda c: func.coalesce(func.sum(c), 0)
    totals = {
        (r[0], r[1]): {
            "entries": r[2], "exits": r[3], "male": r[4], "group_arrivals": r[5],
            "readings": r[6], "age_dist": list(r[7:15]), "latest_reading_at": r[15],
        }
        for r in await grouped(
            s(R.individuals_in), s(R.individuals_out), s(R.male_in), s(R.group_in),
            func.count(), *[s(R.age_dist[i]) for i in range(1, 9)],
            func.timezone(_TZ, func.max(R.recorded_at)),  # latest reading, local wall-clock
        )
    }
    hour_of_day = extract("hour", _LOCAL_TS)
    hourly = {}
    for sid, uuid, h, i, o in await grouped(s(R.individuals_in), s(R.individuals_out), extra=(hour_of_day,)):
        hourly.setdefault((sid, uuid), {})[int(h)] = (i, o)
    local_day = cast(_LOCAL_TS, Date)
    daily = {}
    for sid, uuid, d, i, o, n in await grouped(s(R.individuals_in), s(R.individuals_out), func.count(), extra=(local_day,)):
        daily.setdefault((sid, uuid), {})[d] = (i, o, n)
    active = {(sid, uuid): n for sid, uuid, n in await grouped(func.count(func.distinct(_LOCAL_HOUR)))}
    prev = {
        (sid, uuid): {"entries": i, "exits": o, "readings": n}
        for sid, uuid, i, o, n in await grouped(
            s(R.individuals_in), s(R.individuals_out), func.count(),
            where=[_VALID, in_lines, *_window(prev_start, prev_end)],
        )
    }

    no_prev = {"entries": 0, "exits": 0, "readings": 0}
    for line in lines:
        k = (line["sensor_id"], line["line_uuid"])
        t = totals.get(k, _empty_totals())
        latest = t.get("latest_reading_at")
        report["lines"].append({
            **line,
            "latest_reading_at": latest and latest.isoformat(),
            "metrics": summarise(
                t, hourly.get(k, {}), daily.get(k, {}),
                active.get(k, 0), prev.get(k, no_prev), start, end,
            ),
        })
    # Latest actual reading in scope (not the selected end date).
    report["data_through"] = max((l["latest_reading_at"] for l in report["lines"] if l["latest_reading_at"]), default=None)

    if len(lines) > 1:
        # One store-hour counts once even when several of its lines were active.
        store_hours = (
            select(Sensor.store_id, _LOCAL_HOUR)
            .join(Sensor, Sensor.id == R.sensor_id)
            .where(*cur)
            .distinct()
            .subquery()
        )
        active_store_hours = (await db.execute(select(func.count()).select_from(store_hours))).scalar_one()
        report["combined"] = {
            "label": COMBINED_LABEL["en"],
            "note": COMBINED_NOTE["en"],
            "metrics": summarise(
                _sum_totals(totals.values()),
                _sum_buckets(hourly.values()),
                _sum_buckets(daily.values()),
                active_store_hours,
                _sum_totals(prev.values(), keys=("entries", "exits", "readings"), ages=False),
                start, end,
            ),
        }
    return report


def _sum_totals(items, keys=("entries", "exits", "male", "group_arrivals", "readings"), ages=True):
    out = {k: 0 for k in keys}
    if ages:
        out["age_dist"] = [0] * 8
    for t in items:
        for k in keys:
            out[k] += t[k]
        if ages:
            out["age_dist"] = [a + b for a, b in zip(out["age_dist"], t["age_dist"])]
    return out


def _sum_buckets(per_line):
    out = {}
    for buckets in per_line:
        for k, vals in buckets.items():
            out[k] = tuple(a + b for a, b in zip(out.get(k, (0,) * len(vals)), vals))
    return out


# ---------- Zones (sensor_region_readings) ----------
# A zone is (sensor_id, region_uuid). Zone visits are dwell sessions (periodic rows' dwell_count),
# never people or line crossings, and are never added to line entries. Occupancy is current_total,
# a snapshot sent with periodic rows and on every change (trigger rows).
ZONE_NOTE = {
    "en": "Zone visits are dwell sessions: one person can create several, so they are not people counts and are not added to line entries.",
    "ar": "زيارات المناطق هي جلسات مكوث: قد يُنشئ الشخص الواحد أكثر من جلسة، لذلك لا تمثل عدد أشخاص ولا تُضاف إلى الدخول عبر الخطوط.",
}
_Z_LOCAL = func.timezone(_TZ, func.coalesce(Z.period_start_at, Z.recorded_at))
_Z_PERIODIC = Z.report_type == "periodic"


async def accessible_zones(db: AsyncSession, user: dict, store_ids=(), sensor_ids=()) -> list[dict]:
    await _require_accessible(db, user, store_ids, sensor_ids)
    conds = [*_store_access(user), Sensor.is_enabled.is_(True)]
    if store_ids:
        conds.append(Store.id.in_(store_ids))
    if sensor_ids:
        conds.append(Sensor.id.in_(sensor_ids))
    # shortcut: scans region readings in scope to discover zones (as accessible_lines does); add a zones table if slow.
    rows = (
        await db.execute(
            select(
                Z.sensor_id,
                Z.region_uuid,
                func.array_agg(aggregate_order_by(Z.region_name, Z.recorded_at.desc()))[1].label("region_name"),
                Sensor.name.label("sensor_name"),
                Store.id.label("store_id"),
                Store.name.label("store_name"),
                Store.location.label("store_location"),
            )
            .join(Sensor, Sensor.id == Z.sensor_id)
            .join(Store, Store.id == Sensor.store_id)
            .where(*conds)
            .group_by(Z.sensor_id, Z.region_uuid, Sensor.id, Store.id)
        )
    ).mappings().all()
    return sorted((dict(r) for r in rows),
                  key=lambda r: (r["store_name"], r["sensor_name"], r["region_name"], r["region_uuid"]))


def summarise_zone(totals: dict, hourly: dict, daily: dict, start: date, end: date, elapsed_days: int) -> dict:
    """One zone's metrics. hourly: {hour: (visits, peak_occ)}; daily: {date: (visits, peak_occ, readings)}."""
    visits = totals["visits"]
    hourly_rows = [{"hour": h, "label": _hour_label(h), "visits": hourly.get(h, (0, None))[0],
                    "peak_occupancy": hourly.get(h, (0, None))[1]} for h in range(24)]
    days = [start + timedelta(days=i) for i in range((end - start).days + 1)]
    daily_rows = [{"date": d.isoformat(), "visits": daily.get(d, (0, None, 0))[0],
                   "peak_occupancy": daily.get(d, (0, None, 0))[1], "readings": daily.get(d, (0, None, 0))[2]}
                  for d in days]
    busiest = max(hourly_rows, key=lambda r: r["visits"]) if visits else None
    at = totals["peak_at"] if totals["peak_occupancy"] else None  # an empty zone has no peak moment
    return {
        "visits": visits,
        "avg_daily_visits": round(visits / elapsed_days, 1) if elapsed_days > 0 else None,
        "peak_occupancy": totals["peak_occupancy"],
        "peak_occupancy_at": at and at.isoformat(timespec="minutes"),
        "peak_occupancy_hour": at and {"hour": at.hour, "label": _hour_label(at.hour)},
        # Not derivable: empty periods are not stored and offline time is indistinguishable from an empty zone.
        "avg_occupancy": None,
        "avg_dwell_s": totals["avg_dwell_s"],
        "busiest_hour": busiest and {"hour": busiest["hour"], "label": busiest["label"], "visits": busiest["visits"]},
        "readings": totals["readings"],
        "hourly": hourly_rows,
        "daily": daily_rows,
    }


async def build_zones(db: AsyncSession, user: dict, start: date, end: date, today: date,
                      store_ids=(), sensor_ids=(), zone_keys=()) -> list[dict]:
    """Selected zones with their metrics; [] when no zone is selected (zones are opt-in)."""
    if not zone_keys:
        return []
    wanted = {(int(s), u) for s, u in zone_keys}
    zones = [z for z in await accessible_zones(db, user, store_ids, sensor_ids)
             if (z["sensor_id"], z["region_uuid"]) in wanted]
    if {(z["sensor_id"], z["region_uuid"]) for z in zones} != wanted:
        raise HTTPException(status_code=404, detail="Zone not found")
    if len(zones) > MAX_ZONES:
        raise HTTPException(status_code=400, detail=f"Select at most {MAX_ZONES} zones")

    key_cols = (Z.sensor_id, Z.region_uuid)
    where = [tuple_(*key_cols).in_(list(wanted)), *_window(start, end, Z)]

    async def grouped(*cols, extra=()):
        q = select(*key_cols, *extra, *cols).where(*where).group_by(*key_cols, *extra)
        return (await db.execute(q)).all()

    visits = func.coalesce(func.sum(Z.dwell_count).filter(_Z_PERIODIC), 0)
    has_dwell = _Z_PERIODIC & Z.avg_dwell_s.is_not(None)
    totals = {
        (sid, uuid): {"visits": v, "peak_occupancy": p, "peak_at": at, "readings": n,
                      "avg_dwell_s": None if ad is None else round(float(ad))}
        for sid, uuid, v, p, at, n, ad in await grouped(
            visits,
            func.max(Z.current_total),
            # Earliest moment the peak was reached, local wall-clock.
            func.array_agg(aggregate_order_by(func.timezone(_TZ, Z.recorded_at),
                                              Z.current_total.desc(), Z.recorded_at))[1],
            func.count(),
            # Weighted by dwell_count, as GET /sensors/vs125/regions.
            cast(func.sum(Z.avg_dwell_s * Z.dwell_count).filter(has_dwell), Numeric)
            / func.nullif(func.sum(Z.dwell_count).filter(has_dwell), 0),
        )
    }
    hourly, daily = {}, {}
    for sid, uuid, h, v, p in await grouped(visits, func.max(Z.current_total), extra=(extract("hour", _Z_LOCAL),)):
        hourly.setdefault((sid, uuid), {})[int(h)] = (v, p)
    for sid, uuid, d, v, p, n in await grouped(visits, func.max(Z.current_total), func.count(), extra=(cast(_Z_LOCAL, Date),)):
        daily.setdefault((sid, uuid), {})[d] = (v, p, n)

    elapsed = (min(end, today) - start).days + 1  # a to-date period averages over days so far
    empty = {"visits": 0, "peak_occupancy": None, "peak_at": None, "readings": 0, "avg_dwell_s": None}
    return [{**z, "metrics": summarise_zone(totals.get(k, empty), hourly.get(k, {}), daily.get(k, {}), start, end, elapsed)}
            for z in zones for k in [(z["sensor_id"], z["region_uuid"])]]
