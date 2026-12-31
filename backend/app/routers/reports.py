import csv
import io
import logging
import smtplib
from calendar import monthrange
from datetime import date, datetime, timedelta, timezone
import os
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import Response
from pydantic import BaseModel, ConfigDict, EmailStr, Field, model_validator
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.dependencies import require_feature
from app.database import AsyncSessionLocal
from app.models import ActivityLog, Organization, ReportEvent, User
from app.routers.account import log_activity
from app.services import email_service, pdf_service
from app.services.report_analytics import (
    AGE_BUCKETS,
    COMBINED_LABEL,
    COMBINED_NOTE,
    HIDDEN_METRICS,
    MAX_LINES,
    MAX_ZONES,
    METRICS,
    ZONE_NOTE,
    accessible_lines,
    accessible_zones,
    build_report,
    select_metrics,
)

router = APIRouter(prefix="/reports", tags=["Reports"])
logger = logging.getLogger(__name__)

MetricId = Literal[tuple(METRICS)]  # type: ignore[valid-type]
MAX_DAYS = 366
MAX_RECIPIENTS = 10
# Stops an account (or a stolen one) from using the company mailbox to spam outsiders.
MAX_EMAILS_PER_USER_PER_DAY = int(os.getenv("REPORT_EMAILS_PER_USER_PER_DAY", "20"))


async def get_db():
    async with AsyncSessionLocal() as session:
        yield session


class LineKey(BaseModel):
    model_config = ConfigDict(extra="forbid")

    sensor_id: int
    line_uuid: str = Field(min_length=1, max_length=100)


class ZoneKey(BaseModel):
    model_config = ConfigDict(extra="forbid")

    sensor_id: int
    region_uuid: str = Field(min_length=1, max_length=100)


class ReportRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    report_name: str | None = Field(default=None, max_length=120)
    start_date: date
    end_date: date
    store_ids: list[int] = Field(default_factory=list, max_length=50)
    sensor_ids: list[int] = Field(default_factory=list, max_length=50)
    # Legacy: a uuid alone matches that uuid on every sensor in scope. Prefer line_keys.
    line_uuids: list[str] = Field(default_factory=list, max_length=MAX_LINES)
    # A counting line is (sensor_id, line_uuid); uuids are not guaranteed unique across sensors.
    line_keys: list[LineKey] = Field(default_factory=list, max_length=MAX_LINES)
    # Zone analysis is opt-in: empty = no zone section (unlike lines, where empty = all in scope).
    zone_keys: list[ZoneKey] = Field(default_factory=list, max_length=MAX_ZONES)
    metrics: list[MetricId] = Field(min_length=1, max_length=len(METRICS))
    language: Literal["en", "ar"] = "en"

    @model_validator(mode="after")
    def _check(self):
        if self.end_date < self.start_date:
            raise ValueError("end_date must be on or after start_date")
        if (self.end_date - self.start_date).days + 1 > MAX_DAYS:
            raise ValueError(f"Date range cannot exceed {MAX_DAYS} days")
        if any(not 0 < len(u) <= 100 for u in self.line_uuids):
            raise ValueError("Invalid line_uuid")
        # Dedupe, keep order; hidden metrics are accepted (API compatibility) but ignored.
        self.metrics = [m for m in dict.fromkeys(self.metrics) if m not in HIDDEN_METRICS]
        if not self.metrics:
            raise ValueError("Select at least one available metric")
        return self


async def _report(req: ReportRequest, user: dict, db: AsyncSession) -> dict:
    report = await build_report(
        db, user, req.start_date, req.end_date,
        store_ids=req.store_ids, sensor_ids=req.sensor_ids, line_uuids=req.line_uuids,
        line_keys=[(k.sensor_id, k.line_uuid) for k in req.line_keys],
        zone_keys=[(k.sensor_id, k.region_uuid) for k in req.zone_keys],
    )
    report = select_metrics(report, req.metrics)
    report["report_name"] = req.report_name or ("تقرير حركة الزوار" if req.language == "ar" else "Visitor Footfall Report")
    report["generated_at"] = datetime.now(timezone.utc).isoformat()
    # The authenticated user's own identity, never a generic name.
    report["client_name"], report["downloaded_by"] = (await db.execute(
        select(Organization.name, User.name)
        .join(User, User.organization_id == Organization.id)
        .where(User.id == user["id"])
    )).one()
    report["insights"] = pdf_service.insights(report, req.language)
    report["notes"] = {
        "combined": COMBINED_NOTE[req.language],
        "zones": ZONE_NOTE[req.language],
    }
    return report


def _period_slug(start: date, end: date) -> str:
    if start == end:
        return start.isoformat()
    if start.day == 1 and end == start.replace(day=monthrange(start.year, start.month)[1]):
        return start.strftime("%B_%Y")
    return f"{start.isoformat()}_to_{end.isoformat()}"


def _filename(req: ReportRequest, ext: str) -> str:
    return f"People_Counting_Visitor_Report_{_period_slug(req.start_date, req.end_date)}.{ext}"


@router.get("/lines")
async def list_lines(
    store_id: list[int] = Query(default=[], max_length=50),
    sensor_id: list[int] = Query(default=[], max_length=50),
    current_user: dict = Depends(require_feature("Reports", "Comparison")),
    db: AsyncSession = Depends(get_db),
):
    return {"lines": await accessible_lines(db, current_user, store_id, sensor_id)}


class EventIn(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    name: str = Field(min_length=1, max_length=120)
    start_date: date
    end_date: date

    @model_validator(mode="after")
    def _check(self):
        if self.end_date < self.start_date:
            raise ValueError("end_date must be on or after start_date")
        if (self.end_date - self.start_date).days + 1 > MAX_DAYS:
            raise ValueError(f"Date range cannot exceed {MAX_DAYS} days")
        return self


def _event_out(e: ReportEvent) -> dict:
    return {"id": e.id, "name": e.name, "start_date": e.start_date.isoformat(), "end_date": e.end_date.isoformat()}


async def _own_event(db: AsyncSession, user: dict, event_id: int) -> ReportEvent:
    e = await db.scalar(select(ReportEvent).where(
        ReportEvent.id == event_id, ReportEvent.organization_id == user["organization_id"]))
    if not e:  # 404 for other organizations' events too: never reveal they exist
        raise HTTPException(status_code=404, detail="Event not found")
    return e


async def _commit_event(db: AsyncSession, e: ReportEvent) -> dict:
    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        raise HTTPException(status_code=409, detail="An event with this name already exists")
    await db.refresh(e)
    return _event_out(e)


# Saved events are shared by everyone in the organization.
@router.get("/events")
async def list_events(current_user: dict = Depends(require_feature("Events", "Reports", "Comparison")), db: AsyncSession = Depends(get_db)):
    rows = (await db.scalars(select(ReportEvent)
                             .where(ReportEvent.organization_id == current_user["organization_id"])
                             .order_by(ReportEvent.start_date.desc(), ReportEvent.name))).all()
    return {"events": [_event_out(e) for e in rows]}


@router.post("/events", status_code=201)
async def create_event(body: EventIn, current_user: dict = Depends(require_feature("Events", "Reports")),
                       db: AsyncSession = Depends(get_db)):
    e = ReportEvent(organization_id=current_user["organization_id"], created_by=current_user["id"], **body.model_dump())
    db.add(e)
    return await _commit_event(db, e)


@router.put("/events/{event_id}")
async def update_event(event_id: int, body: EventIn, current_user: dict = Depends(require_feature("Events", "Reports")),
                       db: AsyncSession = Depends(get_db)):
    e = await _own_event(db, current_user, event_id)
    for k, v in body.model_dump().items():
        setattr(e, k, v)
    return await _commit_event(db, e)


@router.delete("/events/{event_id}", status_code=204)
async def delete_event(event_id: int, current_user: dict = Depends(require_feature("Events", "Reports")),
                       db: AsyncSession = Depends(get_db)):
    await db.delete(await _own_event(db, current_user, event_id))
    await db.commit()
    return Response(status_code=204)


@router.get("/zones")
async def list_zones(
    store_id: list[int] = Query(default=[], max_length=50),
    sensor_id: list[int] = Query(default=[], max_length=50),
    current_user: dict = Depends(require_feature("Reports")),
    db: AsyncSession = Depends(get_db),
):
    return {"zones": await accessible_zones(db, current_user, store_id, sensor_id)}


@router.post("/preview")
async def preview(
    req: ReportRequest,
    current_user: dict = Depends(require_feature("Analytics", "Comparison", "Reports")),
    db: AsyncSession = Depends(get_db),
):
    return await _report(req, current_user, db)


def _cell(v):
    # Neutralise spreadsheet formula injection from text such as line names.
    if isinstance(v, str) and v[:1] in ("=", "+", "-", "@", "\t", "\r"):
        return "'" + v
    return "" if v is None else v


@router.post("/export/csv")
async def export_csv(
    req: ReportRequest,
    current_user: dict = Depends(require_feature("Reports")),
    db: AsyncSession = Depends(get_db),
):
    report = await _report(req, current_user, db)
    if not isinstance(req, EmailReportRequest):  # the email endpoint logs its own entry
        await log_activity(db, current_user, "report_export", {"format": "csv", **req.model_dump(mode="json")})
    buf = io.StringIO()
    w = csv.writer(buf)
    row = lambda *cells: w.writerow([_cell(c) for c in cells])

    row("Report", report["report_name"])
    row("Period", f"{report['start_date']} to {report['end_date']}")
    row("Timezone", report["timezone"])
    row("Generated (UTC)", report["generated_at"])
    row()

    parts = [("Counting line", l) for l in report["lines"]]
    if report["combined"]:
        parts.append((COMBINED_LABEL["en"], {"metrics": report["combined"]["metrics"]}))
    m = req.metrics
    scalar = [  # (header, getter)
        *([("People In", lambda x: x["entries"])] if {"entries", "in_vs_out", "period_comparison"} & set(m) else []),
        *([("People Out", lambda x: x["exits"])] if {"exits", "in_vs_out"} & set(m) else []),
        *([("Peak Hour", lambda x: x["peak_hour"] and x["peak_hour"]["label"]),
           ("Peak Hour People In", lambda x: x["peak_hour"] and x["peak_hour"]["entries"])] if "peak_hour" in m else []),
        *([("Busiest Day", lambda x: x["busiest_day"] and x["busiest_day"]["date"]),
           ("Busiest Day People In", lambda x: x["busiest_day"] and x["busiest_day"]["entries"])] if "busiest_day" in m else []),
        *([("Male Visitors", lambda x: x["male"]), ("Male %", lambda x: x["male_pct"])] if "male" in m else []),
        *([("Female Visitors", lambda x: x["female_unclassified"]),
           ("Female %", lambda x: x["female_unclassified_pct"])] if "female_unclassified" in m else []),
        *([("Group Arrivals", lambda x: x["group_arrivals"])] if "group_arrivals" in m else []),
        *([("Active Hours", lambda x: x["active_hours"]),
           ("Avg Entries per Active Hour", lambda x: x["avg_entries_per_active_hour"])] if "avg_entries_per_active_hour" in m else []),
        *([("Previous Period People In", lambda x: x["previous"]["entries"]),
           ("People In Change %", lambda x: x["previous"]["entries_growth_pct"])] if "period_comparison" in m else []),
        ("Sensor Readings", lambda x: x["readings"]),
    ]
    row("Summary")
    row("Scope", "Store", "Sensor", "Counting Line", "Line UUID", *[h for h, _ in scalar])
    for scope, p in parts:
        row(scope, p.get("store_name"), p.get("sensor_name"), p.get("line_name"), p.get("line_uuid"),
            *[g(p["metrics"]) for _, g in scalar])

    def section(title, key, headers, cells):
        if not parts or key not in parts[0][1]["metrics"]:
            return
        row()
        row(title)
        row("Scope", "Counting Line", "Line UUID", *headers)
        for scope, p in parts:
            for r in p["metrics"][key]:
                row(scope, p.get("line_name"), p.get("line_uuid"), *cells(r))

    section("Hourly Footfall", "hourly", ["Hour", "People In", "People Out"],
            lambda r: (r["label"], r["entries"], r["exits"]))
    section("Daily Footfall", "daily", ["Date", "People In", "People Out", "Sensor Readings"],
            lambda r: (r["date"], r["entries"], r["exits"], r["readings"]))
    section("Weekly Footfall", "weekly", ["Week Starting", "People In", "People Out", "Days in Period"],
            lambda r: (r["week_start"], r["entries"], r["exits"], r["days_in_period"]))
    if parts and "traffic_distribution" in parts[0][1]["metrics"]:
        row()
        row("Traffic Distribution (People In, share of selected period)")
        row("Scope", "Counting Line", "Line UUID", "Group", "Day", "People In", "Share %")
        for scope, p in parts:
            td = p["metrics"]["traffic_distribution"]
            for group in ("weekday_weekend", "day_of_week"):
                for d in td[group]:
                    row(scope, p.get("line_name"), p.get("line_uuid"), group, d["key"], d["entries"], d["percentage"])
    if parts and "age_dist" in parts[0][1]["metrics"]:
        row()
        row("Age Distribution (People In)")
        row("Scope", "Counting Line", "Line UUID", *AGE_BUCKETS)
        for scope, p in parts:
            row(scope, p.get("line_name"), p.get("line_uuid"), *p["metrics"]["age_dist"])

    if report["zones"]:
        row()
        row("Zone Analysis (dwell sessions; not people counts, not added to line entries)")
        row("Store", "Sensor", "Zone", "Zone UUID", "Zone Visits (dwell sessions)", "Avg Daily Zone Visits",
            "Peak Occupancy", "Peak Occupancy At", "Busiest Hour (visits)", "Avg Dwell (s)", "Avg Occupancy", "Readings")
        for z in report["zones"]:
            zm = z["metrics"]
            row(z["store_name"], z["sensor_name"], z["region_name"], z["region_uuid"], zm["visits"], zm["avg_daily_visits"],
                zm["peak_occupancy"], zm["peak_occupancy_at"], zm["busiest_hour"] and zm["busiest_hour"]["label"],
                zm["avg_dwell_s"], "Not available", zm["readings"])
        row()
        row("Daily Zone Activity")
        row("Zone", "Zone UUID", "Date", "Zone Visits", "Peak Occupancy", "Readings")
        for z in report["zones"]:
            for d in z["metrics"]["daily"]:
                row(z["region_name"], z["region_uuid"], d["date"], d["visits"], d["peak_occupancy"], d["readings"])
        row()
        row("Hourly Zone Activity")
        row("Zone", "Zone UUID", "Hour", "Zone Visits", "Peak Occupancy")
        for z in report["zones"]:
            for h in z["metrics"]["hourly"]:
                row(z["region_name"], z["region_uuid"], h["label"], h["visits"], h["peak_occupancy"])

    # BOM so Excel opens UTF-8 (Arabic line names) correctly.
    return Response(
        content="﻿" + buf.getvalue(),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{_filename(req, "csv")}"'},
    )


@router.post("/export/pdf")
async def export_pdf(
    req: ReportRequest,
    current_user: dict = Depends(require_feature("Reports")),
    db: AsyncSession = Depends(get_db),
):
    report = await _report(req, current_user, db)
    try:
        pdf = await pdf_service.render_pdf(report, req.language)
    except Exception as exc:
        # A handled error keeps CORS headers, so the browser shows this message instead of "Failed to fetch".
        logger.exception("PDF rendering failed")
        raise HTTPException(status_code=503, detail="PDF rendering is unavailable. Please try again or export CSV.") from exc
    if not isinstance(req, EmailReportRequest):  # the email endpoint logs its own entry
        await log_activity(db, current_user, "report_export", {"format": "pdf", **req.model_dump(mode="json")})
    return Response(
        content=pdf,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{_filename(req, "pdf")}"'},
    )


async def _emails_sent_last_day(db: AsyncSession, user: dict) -> int:
    # Counted from the audit log, so the limit survives restarts and holds across workers.
    return await db.scalar(select(func.count()).select_from(ActivityLog).where(
        ActivityLog.user_id == user["id"],
        ActivityLog.action == "report_email",
        ActivityLog.created_at >= datetime.now(timezone.utc) - timedelta(days=1),
    ))


async def _account_email(db: AsyncSession, user: dict) -> str:
    # Read from the database, never from the request, so the JSON cannot widen who receives reports.
    email = await db.scalar(select(User.email).where(User.id == user["id"]))
    return (email or "").strip().lower()


class EmailReportRequest(ReportRequest):
    recipients: list[EmailStr] = Field(min_length=1, max_length=MAX_RECIPIENTS)
    attachment: Literal["pdf", "csv"] = "pdf"


@router.post("/email")
async def email_report(
    req: EmailReportRequest,
    current_user: dict = Depends(require_feature("Reports", "Events")),
    db: AsyncSession = Depends(get_db),
):
    try:
        email_service.smtp_config()  # fail fast, before the report is rendered
    except email_service.EmailNotConfigured:
        raise HTTPException(status_code=503, detail="Email is not set up on the server (SMTP settings are missing).")
        
    recipients = list(dict.fromkeys(str(r).strip().lower() for r in req.recipients))
    # shortcut: only the sender's own address is allowed; add an org-level verified recipient list if teams need to share.
    own = await _account_email(db, current_user)
    if not own or any(r != own for r in recipients):
        raise HTTPException(status_code=403, detail="Reports can only be emailed to your own account email address.")
    if await _emails_sent_last_day(db, current_user) >= MAX_EMAILS_PER_USER_PER_DAY:
        raise HTTPException(
            status_code=429,
            detail=f"Daily email limit reached ({MAX_EMAILS_PER_USER_PER_DAY} per 24 hours). Download the report instead.",
        )
    # The same file the download buttons produce.
    export = export_pdf if req.attachment == "pdf" else export_csv
    file = await export(req, current_user, db)
    name = req.report_name or ("تقرير حركة الزوار" if req.language == "ar" else "Visitor Footfall Report")
    period = req.start_date.isoformat() if req.start_date == req.end_date else f"{req.start_date} to {req.end_date}"
    details = {**req.model_dump(mode="json"), "recipients": recipients}  # request metadata only, never the file
    try:
        await email_service.send_report(
            recipients, name,  # the default name already carries the date range
            f"{name}\nPeriod: {period}\n\nThe report is attached. Sent from the People Counting dashboard.",
            file.body, _filename(req, req.attachment), file.media_type.split(";")[0],
        )
    except (smtplib.SMTPException, OSError) as exc:
        logger.exception("Report email failed")
        # A separate action, so a failed send is audited but neither shown as sent nor counted in the daily limit.
        await log_activity(db, current_user, "report_email_failed", details)
        raise HTTPException(status_code=502, detail="The email could not be sent. Please try again later.") from exc
    await log_activity(db, current_user, "report_email", details)
    return {"sent_to": recipients}
