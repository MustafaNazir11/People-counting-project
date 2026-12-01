import csv
import io
import logging
from calendar import monthrange
from datetime import date, datetime, timezone
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import Response
from pydantic import BaseModel, ConfigDict, Field, model_validator
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.dependencies import get_current_user
from app.database import AsyncSessionLocal
from app.models import Organization, User
from app.services import pdf_service
from app.services.report_analytics import (
    AGE_BUCKETS,
    COMBINED_LABEL,
    COMBINED_NOTE,
    FEMALE_NOTE,
    HIDDEN_METRICS,
    MAX_LINES,
    METRICS,
    accessible_lines,
    build_report,
    select_metrics,
)

router = APIRouter(prefix="/reports", tags=["Reports"])
logger = logging.getLogger(__name__)

MetricId = Literal[tuple(METRICS)]  # type: ignore[valid-type]
MAX_DAYS = 366


async def get_db():
    async with AsyncSessionLocal() as session:
        yield session


class ReportRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    report_name: str | None = Field(default=None, max_length=120)
    start_date: date
    end_date: date
    store_ids: list[int] = Field(default_factory=list, max_length=50)
    sensor_ids: list[int] = Field(default_factory=list, max_length=50)
    line_uuids: list[str] = Field(default_factory=list, max_length=MAX_LINES)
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
        "female_unclassified": FEMALE_NOTE[req.language],
        "combined": COMBINED_NOTE[req.language],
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
    current_user: dict = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    return {"lines": await accessible_lines(db, current_user, store_id, sensor_id)}


@router.post("/preview")
async def preview(
    req: ReportRequest,
    current_user: dict = Depends(get_current_user),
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
    current_user: dict = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    report = await _report(req, current_user, db)
    buf = io.StringIO()
    w = csv.writer(buf)
    row = lambda *cells: w.writerow([_cell(c) for c in cells])

    row("Report", report["report_name"])
    row("Period", f"{report['start_date']} to {report['end_date']}")
    row("Timezone", report["timezone"])
    row("Generated (UTC)", report["generated_at"])
    row("Note", FEMALE_NOTE["en"])
    if report["combined"]:
        row("Note", COMBINED_NOTE["en"])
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
        *([("Female / Unclassified Visitors", lambda x: x["female_unclassified"]),
           ("Female / Unclassified %", lambda x: x["female_unclassified_pct"])] if "female_unclassified" in m else []),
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
    if parts and "age_dist" in parts[0][1]["metrics"]:
        row()
        row("Age Distribution (People In)")
        row("Scope", "Counting Line", "Line UUID", *AGE_BUCKETS)
        for scope, p in parts:
            row(scope, p.get("line_name"), p.get("line_uuid"), *p["metrics"]["age_dist"])

    # BOM so Excel opens UTF-8 (Arabic line names) correctly.
    return Response(
        content="﻿" + buf.getvalue(),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{_filename(req, "csv")}"'},
    )


@router.post("/export/pdf")
async def export_pdf(
    req: ReportRequest,
    current_user: dict = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    report = await _report(req, current_user, db)
    try:
        pdf = await pdf_service.render_pdf(report, req.language)
    except Exception as exc:
        # A handled error keeps CORS headers, so the browser shows this message instead of "Failed to fetch".
        logger.exception("PDF rendering failed")
        raise HTTPException(status_code=503, detail="PDF rendering is unavailable. Please try again or export CSV.") from exc
    return Response(
        content=pdf,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{_filename(req, "pdf")}"'},
    )
