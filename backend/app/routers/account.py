from datetime import date, datetime
from typing import Literal
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.dependencies import get_current_user
from app.database import AsyncSessionLocal
from app.models import ActivityLog, Organization, Store, User, UserStoreAccess
from app.services.report_analytics import REPORT_TIMEZONE

router = APIRouter(prefix="/account", tags=["Account"])

MAX_DETAILS_CHARS = 20000


async def get_db():
    async with AsyncSessionLocal() as session:
        yield session


async def log_activity(db: AsyncSession, user: dict, action: str, details: dict | None = None):
    """Record one audit entry; `user` is get_current_user's dict (or the same keys)."""
    db.add(ActivityLog(
        organization_id=user["organization_id"],
        user_id=user["id"],
        action=action,
        # Server-set keys go last, so client-supplied details cannot impersonate another actor.
        details={**(details or {}), "actor": "user", "actor_role": user.get("role")},
    ))
    await db.commit()


def stage_admin_audit(db: AsyncSession, admin: dict, organization_id: int, action: str,
                      resource_type: str, resource_id: int, **meta) -> None:
    """Add a platform-admin audit row to the caller's transaction: it commits or rolls back with the change.

    Pass only explicit non-secret fields as meta, never a request body.
    """
    db.add(ActivityLog(
        organization_id=organization_id,
        user_id=None,  # platform admins are not organization users; the actor is recorded in details
        action=action,
        details={**meta, "actor": "platform_admin", "actor_id": admin["id"],
                 "resource_type": resource_type, "resource_id": resource_id},
    ))


async def store_ids_by_user(db: AsyncSession, organization_id: int) -> dict[int, list[int]]:
    """Each user's assigned store ids, counting only rows whose user and store are both in this organization."""
    rows = (await db.execute(
        select(UserStoreAccess.user_id, UserStoreAccess.store_id)
        .join(User, User.id == UserStoreAccess.user_id)
        .join(Store, Store.id == UserStoreAccess.store_id)
        .where(User.organization_id == organization_id, Store.organization_id == organization_id)
        .order_by(UserStoreAccess.user_id, UserStoreAccess.store_id)
    )).all()
    result: dict[int, list[int]] = {}
    for user_id, store_id in rows:
        result.setdefault(user_id, []).append(store_id)
    return result


def license_status(start: date | None, end: date | None, today: date) -> dict:
    """Elapsed share of the license term and its label: active, expiring_soon (>= 90%) or expired."""
    if start is None or end is None:
        return {"status": "none", "percent": None}
    total = (end - start).days
    elapsed = (today - start).days
    percent = 100.0 if total <= 0 else min(100.0, max(0.0, elapsed * 100 / total))
    if today > end:
        status = "expired"
    elif percent >= 90:
        status = "expiring_soon"
    else:
        status = "active"
    return {"status": status, "percent": round(percent, 1)}


@router.get("/profile")
async def profile(current_user: dict = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    user = await db.get(User, current_user["id"])
    org = await db.get(Organization, user.organization_id)
    is_admin = user.role == "org_admin"

    store_q = select(Store.name).where(Store.organization_id == org.id, Store.is_active.is_(True))
    if not is_admin:
        store_q = store_q.where(
            Store.id.in_(select(UserStoreAccess.store_id).where(UserStoreAccess.user_id == user.id))
        )
    stores = (await db.execute(store_q.order_by(Store.name))).scalars().all()

    admins = (await db.execute(
        select(User.name).where(
            User.organization_id == org.id, User.role == "org_admin", User.is_active.is_(True)
        ).order_by(User.id)
    )).scalars().all()

    today = datetime.now(ZoneInfo(REPORT_TIMEZONE)).date()
    return {
        "name": user.name,
        "email": user.email,
        "designation": user.designation,
        "role": user.role,
        "organization": org.name,
        "organization_admins": admins,
        "access": {
            "all_stores": is_admin,
            "stores": stores,
            "can_view_activity_logs": is_admin,
        },
        "license": {
            "start_date": org.license_start_date,
            "end_date": org.license_end_date,
            **license_status(org.license_start_date, org.license_end_date, today),
        },
    }


class ActivityIn(BaseModel):
    # Only UI actions the server cannot see on its own; logins and exports are logged server-side.
    action: Literal["comparison_run", "report_generate"]
    details: dict = Field(default_factory=dict)

    @field_validator("details")
    @classmethod
    def _small(cls, v: dict) -> dict:
        if len(str(v)) > MAX_DETAILS_CHARS:
            raise ValueError("details too large")
        return v


@router.post("/activity", status_code=204)
async def track_activity(
    body: ActivityIn, current_user: dict = Depends(get_current_user), db: AsyncSession = Depends(get_db)
):
    await log_activity(db, current_user, body.action, body.details)


@router.get("/activity-logs")
async def activity_logs(
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
    current_user: dict = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    if current_user["role"] != "org_admin":
        raise HTTPException(status_code=403, detail="Only organization admins can view activity logs")
    where = ActivityLog.organization_id == current_user["organization_id"]
    total = (await db.execute(select(func.count()).select_from(ActivityLog).where(where))).scalar_one()
    rows = (await db.execute(
        select(ActivityLog, User.name, User.email)
        .outerjoin(User, User.id == ActivityLog.user_id)
        .where(where)
        .order_by(ActivityLog.created_at.desc(), ActivityLog.id.desc())
        .limit(limit).offset(offset)
    )).all()
    return {
        "total": total,
        "logs": [
            {
                "id": log.id,
                "action": log.action,
                "details": log.details,
                "created_at": log.created_at,
                "user_name": name,
                "user_email": email,
            }
            for log, name, email in rows
        ],
    }


@router.get("/directory")
async def directory(current_user: dict = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    """Read-only Country > Store > User view of the caller's own organization, for org admins."""
    if current_user["role"] != "org_admin":
        raise HTTPException(status_code=403, detail="Only organization admins can view the team directory")
    org_id = current_user["organization_id"]  # from the database via get_current_user, never from the request
    stores = (await db.execute(
        select(Store).where(Store.organization_id == org_id).order_by(Store.country_code, Store.name)
    )).scalars().all()
    users = (await db.execute(
        select(User).where(User.organization_id == org_id).order_by(User.name)
    )).scalars().all()
    store_ids = await store_ids_by_user(db, org_id)
    return {
        "organization": (await db.get(Organization, org_id)).name,
        "stores": [
            {"id": s.id, "name": s.name, "location": s.location, "country_code": s.country_code,
             "is_active": s.is_active}
            for s in stores
        ],
        "users": [
            {"id": u.id, "name": u.name, "email": u.email, "designation": u.designation, "role": u.role,
             "is_active": u.is_active, "store_ids": store_ids.get(u.id, [])}
            for u in users
        ],
    }
