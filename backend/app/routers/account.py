from datetime import date, datetime
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.dependencies import FEATURES, get_current_user
from app.database import AsyncSessionLocal
from app.models import ActivityLog, Organization, Store, User, UserStoreAccess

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
    """Add a management audit row, by a platform admin or an org admin, to the caller's transaction: it commits or rolls back with the change.

    Pass only explicit non-secret fields as meta, never a request body.
    """
    is_platform = admin["role"] == "platform_admin"
    db.add(ActivityLog(
        organization_id=organization_id,
        # Platform admins are not organization users, so only details records them.
        user_id=None if is_platform else admin["id"],
        action=action,
        details={**meta, "actor": "platform_admin" if is_platform else "user", "actor_id": admin["id"],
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


async def last_logins(db: AsyncSession, organization_id: int) -> dict[int, datetime]:
    """Each user's latest successful sign-in. Sign-ins are logged since migration 0017, so a missing user
    means "none recorded", not proof that the account was never used before that."""
    return dict((await db.execute(
        select(ActivityLog.user_id, func.max(ActivityLog.created_at))
        .where(ActivityLog.organization_id == organization_id, ActivityLog.action == "login",
               ActivityLog.user_id.is_not(None))
        .group_by(ActivityLog.user_id)
    )).all())


async def activity_page(db: AsyncSession, where: list, limit: int, offset: int) -> dict:
    """One page of activity logs, newest first. The caller's `where` carries the access rule."""
    source = select(ActivityLog, User.name, User.email, Organization.name).outerjoin(
        User, User.id == ActivityLog.user_id).join(Organization, Organization.id == ActivityLog.organization_id).where(*where)
    total = (await db.execute(select(func.count()).select_from(source.subquery()))).scalar_one()
    rows = (await db.execute(
        source.order_by(ActivityLog.created_at.desc(), ActivityLog.id.desc()).limit(limit).offset(offset)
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
                "organization_name": organization,
            }
            for log, name, email, organization in rows
        ],
    }


def license_status(start: date | None, end: date | None, today: date) -> str:
    """A license term's label: none, scheduled (not started), active, expiring_soon (>= 90% elapsed) or expired."""
    if start is None or end is None:
        return "none"
    if today < start:
        return "scheduled"
    if today > end:
        return "expired"
    return "expiring_soon" if (today - start).days * 10 >= (end - start).days * 9 else "active"


def activation_state(is_enabled: bool, license: str) -> str:
    """Whether a sensor may count, from its switch and its license_status. Only "active" sensors may send data.

    active: enabled and licensed, or enabled before licenses existed (status none); such a sensor keeps counting,
    but new sensors start disabled, so none can get here without a license. blocked: enabled, but outside its term.
    ready: disabled, can be enabled. pending_license: disabled, and needs a valid license first.
    """
    licensed = license in ("active", "expiring_soon")
    if is_enabled:
        return "active" if licensed or license == "none" else "blocked"
    return "ready" if licensed else "pending_license"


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

    return {
        "name": user.name,
        "email": user.email,
        "designation": user.designation,
        "role": user.role,
        "organization": org.name,
        "organization_admins": admins,
        "disabled_features": current_user.get("disabled_features", []),
        "access": {
            "all_stores": is_admin,
            "stores": stores,
            "can_view_activity_logs": is_admin,
        },
        "service_provider": {"name": org.service_provider_name, "email": org.service_provider_email},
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
    user_id: Annotated[int | None, Query(ge=1)] = None,
    action: Annotated[str | None, Query(max_length=50)] = None,
    current_user: dict = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    if current_user["role"] != "org_admin":
        raise HTTPException(status_code=403, detail="Only organization admins can view activity logs")
    where = [ActivityLog.organization_id == current_user["organization_id"]]
    if user_id is not None:
        where.append(ActivityLog.user_id == user_id)
    if action:
        where.append(ActivityLog.action == action)
    return await activity_page(db, where, limit, offset)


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
    logins = await last_logins(db, org_id)
    return {
        "organization": (await db.get(Organization, org_id)).name,
        "stores": [
            {"id": s.id, "name": s.name, "location": s.location, "country_code": s.country_code,
             "is_active": s.is_active}
            for s in stores
        ],
        "users": [
            {"id": u.id, "name": u.name, "email": u.email, "designation": u.designation, "role": u.role,
             "is_active": u.is_active, "store_ids": store_ids.get(u.id, []),
             "disabled_features": u.disabled_features, "last_login_at": logins.get(u.id)}
            for u in users
        ],
    }


class UserFeaturesIn(BaseModel):
    disabled_features: set[Literal[FEATURES]]  # type: ignore[valid-type]


@router.put("/users/{user_id}/features")
async def update_user_features(
    user_id: int, body: UserFeaturesIn,
    current_user: dict = Depends(get_current_user), db: AsyncSession = Depends(get_db),
):
    """Choose which pages one store user can open. Takes effect on that user's next request."""
    if current_user["role"] != "org_admin":
        raise HTTPException(status_code=403, detail="Only organization admins can change page access")
    user = await db.get(User, user_id)
    if user is None or user.organization_id != current_user["organization_id"]:
        raise HTTPException(status_code=404, detail="User not found")
    if user.role == "org_admin":
        raise HTTPException(status_code=422, detail="Organization admins always have access to every page")
    before, after = user.disabled_features, sorted(body.disabled_features)
    if before != after:
        user.disabled_features = after
        # Commits the change and its audit row together.
        await log_activity(db, current_user, "user_features", {
            "resource_type": "user", "resource_id": user.id, "name": user.name,
            "disabled_features": {"from": before, "to": after},
        })
    return {"id": user_id, "disabled_features": after}
