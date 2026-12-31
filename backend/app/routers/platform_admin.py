
from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.security import OAuth2PasswordRequestForm, OAuth2PasswordBearer
from sqlalchemy import delete, func, select, text
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from datetime import datetime, timezone
import logging
import time
from zoneinfo import ZoneInfo
from app.routers.account import license_status, stage_admin_audit, store_ids_by_user
from app.services.report_analytics import REPORT_TIMEZONE
from app.services import daily_aggregation_service as daily_aggregation
import secrets, hashlib
from jose import jwt, JWTError
from app.schemas import *
from app.database import AsyncSessionLocal
from app.models import *
from app.routers.sensors import compute_effective_status
from app.services.vs125_service import generate_ingest_token, hash_ingest_token
from app.security import check_login_allowed, record_login_failure, record_login_success
from app.auth.auth import (
    DUMMY_PASSWORD_HASH,
    SECRET_KEY,
    ALGORITHM,
    verify_password,
    create_platform_admin_access_token,
    hash_password
)

router = APIRouter(
    prefix="/platform-admin",
    tags=["Platform Admin"],
)

logger = logging.getLogger(__name__)

# Deletes every row an organization owns, children first. sensor_line_readings, sensor_region_readings,
# daily_footfall_aggregates and user_store_access have no ON DELETE CASCADE; credentials, device info,
# configurations, occupancy, report_events and activity_logs cascade from their parents.
_ORG_SENSORS = "SELECT s.id FROM sensors s JOIN stores st ON st.id = s.store_id WHERE st.organization_id = :org"
_ORG_PURGE = [
    f"DELETE FROM daily_footfall_aggregates WHERE sensor_id IN ({_ORG_SENSORS})",
    f"DELETE FROM sensor_line_readings WHERE sensor_id IN ({_ORG_SENSORS})",
    f"DELETE FROM sensor_region_readings WHERE sensor_id IN ({_ORG_SENSORS})",
    "DELETE FROM sensors WHERE store_id IN (SELECT id FROM stores WHERE organization_id = :org)",
    "DELETE FROM user_store_access WHERE user_id IN (SELECT id FROM users WHERE organization_id = :org) "
    "OR store_id IN (SELECT id FROM stores WHERE organization_id = :org)",
    "DELETE FROM users WHERE organization_id = :org",
    "DELETE FROM stores WHERE organization_id = :org",
    "DELETE FROM organizations WHERE id = :org",
]


def _iso(value):
    return value.isoformat() if value else None


async def _sensor_org_id(db, sensor) -> int:
    return (await db.get(Store, sensor.store_id)).organization_id


def _store_json(store) -> dict:
    return {
        "id": store.id,
        "organization_id": store.organization_id,
        "name": store.name,
        "location": store.location,
        "country_code": store.country_code,
        "is_active": store.is_active,
        "created_at": _iso(store.created_at),
    }


async def _assignable_stores(db, organization_id: int, store_ids: list[int], keep=frozenset()) -> list:
    """The stores a store_user may be given: in this organization and active.

    `keep` are the user's current store ids, which stay assignable after their store is deactivated.
    """
    if not store_ids:
        raise HTTPException(status_code=422, detail="A store_user must be assigned at least one store")
    if len(set(store_ids)) != len(store_ids):
        raise HTTPException(status_code=422, detail="Duplicate store IDs are not allowed")
    stores = (await db.execute(
        select(Store).where(Store.id.in_(store_ids), Store.organization_id == organization_id)
    )).scalars().all()
    if len(stores) != len(store_ids) or any(not s.is_active and s.id not in keep for s in stores):
        raise HTTPException(
            status_code=422,
            detail="Every store must exist, be active, and belong to this organization",
        )
    return stores


oauth2_scheme = OAuth2PasswordBearer(
    tokenUrl="/platform-admin/login",
    scheme_name="PlatformAdminBearer",
)


@router.post("/login")
async def platform_admin_login(
    request: Request,
    form_data: OAuth2PasswordRequestForm = Depends(),
):
    email = form_data.username.strip().lower()
    # Separate key space from user logins: a store email must not lock out an admin, or vice versa.
    account = "platform-admin:" + email
    check_login_allowed(request, account)

    async with AsyncSessionLocal() as db:
        result = await db.execute(
            select(PlatformAdmin).where(
                PlatformAdmin.email == email
            )
        )
        admin = result.scalar_one_or_none()

        # Hash even for an unknown email, so response time does not reveal which admins exist.
        password_ok = verify_password(
            form_data.password,
            admin.password_hash if admin else DUMMY_PASSWORD_HASH,
        )
        if admin is None or not admin.is_active or not password_ok:
            record_login_failure(request, account)
            raise HTTPException(
                status_code=401,
                detail="Invalid credentials or inactive account",
                headers={"WWW-Authenticate": "Bearer"},
            )

        record_login_success(account)
        token = create_platform_admin_access_token(admin.id)

        return {
            "access_token": token,
            "token_type": "bearer",
            "admin": {
                "id": admin.id,
                "name": admin.name,
                "email": admin.email,
                "role": "platform_admin",
            },
        }


async def get_current_platform_admin(
    token: str = Depends(oauth2_scheme),
):
    try:
        payload = jwt.decode(
            token,
            SECRET_KEY,
            algorithms=[ALGORITHM],
        )
    except JWTError:
        raise HTTPException(
            status_code=401,
            detail="Invalid or expired platform-admin token",
        )

    admin_id = payload.get("sub")

    if (
        payload.get("token_type") != "platform_admin"
        or payload.get("role") != "platform_admin"
        or not isinstance(admin_id, str)
        or not admin_id.isdecimal()
        or int(admin_id) < 1
    ):
        raise HTTPException(
            status_code=403,
            detail="Platform administrator access required",
        )

    async with AsyncSessionLocal() as db:
        admin = await db.get(PlatformAdmin, int(admin_id))

        if admin is None or not admin.is_active:
            raise HTTPException(
                status_code=403,
                detail="Platform administrator is inactive or unavailable",
            )

        return {
            "id": admin.id,
            "name": admin.name,
            "email": admin.email,
            "role": "platform_admin",
        }


@router.get("/me")
async def platform_admin_me(
    admin: dict = Depends(get_current_platform_admin),
):
    return admin



@router.get("/organizations")
async def list_organizations(
    admin: dict = Depends(get_current_platform_admin),
):
    async with AsyncSessionLocal() as db:
        result = await db.execute(
            select(Organization).order_by(Organization.id)
        )

        organizations = result.scalars().all()

        async def counts(stmt):
            return dict((await db.execute(stmt)).all())

        store_counts = await counts(
            select(Store.organization_id, func.count()).group_by(Store.organization_id)
        )
        sensor_counts = await counts(
            select(Store.organization_id, func.count(Sensor.id))
            .join(Sensor, Sensor.store_id == Store.id)
            .group_by(Store.organization_id)
        )
        user_counts = await counts(
            select(User.organization_id, func.count()).group_by(User.organization_id)
        )
        today = datetime.now(ZoneInfo(REPORT_TIMEZONE)).date()

        return {
            "total": len(organizations),
            "organizations": [
                {
                    "id": org.id,
                    "name": org.name,
                    "is_active": org.is_active,
                    "license_start_date": org.license_start_date,
                    "license_end_date": org.license_end_date,
                    "license_status": license_status(
                        org.license_start_date, org.license_end_date, today
                    )["status"],
                    "store_count": store_counts.get(org.id, 0),
                    "sensor_count": sensor_counts.get(org.id, 0),
                    "user_count": user_counts.get(org.id, 0),
                    "created_at": (
                        org.created_at.isoformat()
                        if org.created_at
                        else None
                    ),
                    "updated_at": (
                        org.updated_at.isoformat()
                        if org.updated_at
                        else None
                    ),
                }
                for org in organizations
            ],
        }


@router.post("/organizations", status_code=201)
async def create_organization(
    data: OrganizationCreateRequest,
    admin: dict = Depends(get_current_platform_admin),
):
    name = data.name.strip()

    if not name:
        raise HTTPException(
            status_code=422,
            detail="Organization name cannot be empty",
        )

    async with AsyncSessionLocal() as db:
        organization = Organization(
            name=name,
            is_active=True,
        )

        db.add(organization)
        await db.flush()
        stage_admin_audit(db, admin, organization.id, "organization_create",
                          "organization", organization.id, name=organization.name)
        await db.commit()
        await db.refresh(organization)

        return {
            "message": "Organization created successfully",
            "organization": {
                "id": organization.id,
                "name": organization.name,
                "is_active": organization.is_active,
                "created_at": (
                    organization.created_at.isoformat()
                    if organization.created_at
                    else None
                ),
            },
        }

@router.patch("/organizations/{organization_id}/status")
async def update_organization_status(
    organization_id: int,
    data: OrganizationStatusRequest,
    admin: dict = Depends(get_current_platform_admin),
):
    async with AsyncSessionLocal() as db:
        organization = await db.get(
            Organization,
            organization_id,
        )

        if organization is None:
            raise HTTPException(
                status_code=404,
                detail="Organization not found",
            )

        was_active = organization.is_active
        organization.is_active = data.is_active
        stage_admin_audit(db, admin, organization.id, "organization_status", "organization",
                          organization.id, is_active={"from": was_active, "to": data.is_active})

        await db.commit()
        await db.refresh(organization)

        return {
            "message": (
                "Organization activated successfully"
                if organization.is_active
                else "Organization suspended successfully"
            ),
            "organization": {
                "id": organization.id,
                "name": organization.name,
                "is_active": organization.is_active,
                "updated_at": (
                    organization.updated_at.isoformat()
                    if organization.updated_at
                    else None
                ),
            },
        }

@router.delete("/organizations/{organization_id}", status_code=204)
async def delete_organization(
    organization_id: int,
    data: OrganizationDeleteRequest,
    admin: dict = Depends(get_current_platform_admin),
):
    """Permanently delete an organization and all of its stores, users, sensors and footfall data."""
    async with AsyncSessionLocal() as db:
        organization = await db.get(Organization, organization_id)
        if organization is None:
            raise HTTPException(status_code=404, detail="Organization not found")
        if data.confirm_name != organization.name:
            raise HTTPException(status_code=422, detail="Confirmation name does not match the organization name")

        name = organization.name
        db.expunge(organization)
        try:  # one transaction: a failure part-way leaves everything in place
            for sql in _ORG_PURGE:
                await db.execute(text(sql), {"org": organization_id})
            await db.commit()
        except IntegrityError:
            # e.g. the aggregation job wrote a new aggregate row for one of these sensors mid-delete
            await db.rollback()
            raise HTTPException(status_code=409, detail="Organization data changed during deletion. Try again.")

    # The org's activity_logs are deleted with it, so the audit trail for this goes to the server log.
    logger.warning("Platform admin %s permanently deleted organization %s (%r)", admin["id"], organization_id, name)


@router.patch("/organizations/{organization_id}/license")
async def update_organization_license(
    organization_id: int,
    data: OrganizationLicenseRequest,
    admin: dict = Depends(get_current_platform_admin),
):
    async with AsyncSessionLocal() as db:
        organization = await db.get(Organization, organization_id)
        if organization is None:
            raise HTTPException(status_code=404, detail="Organization not found")
        stage_admin_audit(
            db, admin, organization.id, "organization_license", "organization", organization.id,
            license_start_date={"from": _iso(organization.license_start_date), "to": _iso(data.license_start_date)},
            license_end_date={"from": _iso(organization.license_end_date), "to": _iso(data.license_end_date)},
        )
        organization.license_start_date = data.license_start_date
        organization.license_end_date = data.license_end_date
        await db.commit()
        return {
            "id": organization.id,
            "license_start_date": organization.license_start_date,
            "license_end_date": organization.license_end_date,
        }


@router.get("/organizations/{organization_id}/stores")
async def list_organization_stores(
    organization_id: int,
    admin: dict = Depends(get_current_platform_admin),
):
    async with AsyncSessionLocal() as db:
        organization = await db.get(
            Organization,
            organization_id,
        )

        if organization is None:
            raise HTTPException(
                status_code=404,
                detail="Organization not found",
            )

        result = await db.execute(
            select(Store)
            .where(Store.organization_id == organization_id)
            .order_by(Store.id)
        )

        stores = result.scalars().all()

        return {
            "organization_id": organization.id,
            "organization_name": organization.name,
            "organization_is_active": organization.is_active,
            "total": len(stores),
            "stores": [
                {
                    "id": store.id,
                    "name": store.name,
                    "location": store.location,
                    "country_code": store.country_code,
                    "is_active": store.is_active,
                    "created_at": (
                        store.created_at.isoformat()
                        if store.created_at
                        else None
                    ),
                }
                for store in stores
            ],
        }


@router.post(
    "/organizations/{organization_id}/stores",
    status_code=201,
)
async def create_organization_store(
    organization_id: int,
    data: StoreCreateRequest,
    admin: dict = Depends(get_current_platform_admin),
):
    name = data.name.strip()

    if not name:
        raise HTTPException(
            status_code=422,
            detail="Store name cannot be empty",
        )

    async with AsyncSessionLocal() as db:
        organization = await db.get(
            Organization,
            organization_id,
        )

        if organization is None:
            raise HTTPException(
                status_code=404,
                detail="Organization not found",
            )

        if not organization.is_active:
            raise HTTPException(
                status_code=409,
                detail="Cannot create a store for a suspended organization",
            )

        store = Store(
            organization_id=organization_id,
            name=name,
            location=(
                data.location.strip()
                if data.location and data.location.strip()
                else None
            ),
            country_code=data.country_code,
            is_active=True,
        )

        db.add(store)
        await db.flush()
        stage_admin_audit(db, admin, organization_id, "store_create", "store", store.id,
                          name=store.name, location=store.location, country_code=store.country_code)
        await db.commit()
        await db.refresh(store)

        return {
            "message": "Store created successfully",
            "store": _store_json(store),
        }


@router.patch("/stores/{store_id}")
async def update_store(
    store_id: int,
    data: StoreUpdateRequest,
    admin: dict = Depends(get_current_platform_admin),
):
    changes = data.model_dump(exclude_unset=True)
    if "name" in changes and not (changes["name"] or "").strip():
        raise HTTPException(status_code=422, detail="Store name cannot be empty")
    if "country_code" in changes and changes["country_code"] is None:
        raise HTTPException(status_code=422, detail="A store must have a country")

    async with AsyncSessionLocal() as db:
        store = await db.get(Store, store_id)

        if store is None:
            raise HTTPException(status_code=404, detail="Store not found")

        diff = {}
        for field, value in changes.items():
            value = value.strip() if isinstance(value, str) else value
            value = (value or None) if field == "location" else value
            if getattr(store, field) != value:
                diff[field] = {"from": getattr(store, field), "to": value}
            setattr(store, field, value)

        if diff:
            stage_admin_audit(db, admin, store.organization_id, "store_update", "store", store.id, changes=diff)
        await db.commit()
        await db.refresh(store)

        return {"message": "Store updated successfully", "store": _store_json(store)}


@router.patch("/stores/{store_id}/status")
async def update_store_status(
    store_id: int,
    data: StoreStatusRequest,
    admin: dict = Depends(get_current_platform_admin),
):
    async with AsyncSessionLocal() as db:
        store = await db.get(Store, store_id)

        if store is None:
            raise HTTPException(
                status_code=404,
                detail="Store not found",
            )

        organization = await db.get(
            Organization,
            store.organization_id,
        )

        if organization is None:
            raise HTTPException(
                status_code=404,
                detail="Store organization not found",
            )

        if data.is_active and not organization.is_active:
            raise HTTPException(
                status_code=409,
                detail="Cannot activate a store while its organization is suspended",
            )

        was_active = store.is_active
        store.is_active = data.is_active
        stage_admin_audit(db, admin, store.organization_id, "store_status", "store", store.id,
                          name=store.name, is_active={"from": was_active, "to": data.is_active})

        await db.commit()
        await db.refresh(store)

        return {
            "message": (
                "Store activated successfully"
                if store.is_active
                else "Store deactivated successfully"
            ),
            "store": {
                "id": store.id,
                "organization_id": store.organization_id,
                "name": store.name,
                "is_active": store.is_active,
            },
        }



@router.post(
    "/organizations/{organization_id}/managers",
    status_code=201,
)
async def create_organization_manager(
    organization_id: int,
    data: ManagerCreateRequest,
    admin: dict = Depends(get_current_platform_admin),
):
    name = data.name.strip()
    email = data.email.strip().lower()

    if data.role not in {"org_admin", "store_user"}:
        raise HTTPException(
            status_code=422,
            detail="Role must be org_admin or store_user",
        )

    if not name or not email or not email.count("@") == 1:
        raise HTTPException(
            status_code=422,
            detail="Enter a valid name and email",
        )

    if data.role == "org_admin" and data.store_ids:
        raise HTTPException(
            status_code=422,
            detail="An org_admin has access to all organization stores and does not need store_ids",
        )

    async with AsyncSessionLocal() as db:
        organization = await db.get(
            Organization,
            organization_id,
        )

        if organization is None:
            raise HTTPException(
                status_code=404,
                detail="Organization not found",
            )

        if not organization.is_active:
            raise HTTPException(
                status_code=409,
                detail="Cannot create a manager for a suspended organization",
            )

        existing = await db.execute(
            select(User).where(User.email == email)
        )

        if existing.scalar_one_or_none():
            raise HTTPException(
                status_code=409,
                detail="Email is already registered",
            )

        stores = []

        if data.role == "store_user":
            stores = await _assignable_stores(db, organization_id, data.store_ids)

        user = User(
            name=name,
            email=email,
            password_hash=hash_password(data.password),
            organization_id=organization_id,
            role=data.role,
            designation=(data.designation or "").strip() or None,
            is_active=True,
        )

        db.add(user)
        await db.flush()

        for store in stores:
            db.add(
                UserStoreAccess(
                    user_id=user.id,
                    store_id=store.id,
                )
            )

        stage_admin_audit(db, admin, organization_id, "user_create", "user", user.id,
                          name=user.name, role=user.role, store_ids=[store.id for store in stores])
        await db.commit()
        await db.refresh(user)

        return {
            "message": "Manager created successfully",
            "manager": {
                "id": user.id,
                "name": user.name,
                "email": user.email,
                "organization_id": user.organization_id,
                "role": user.role,
                "is_active": user.is_active,
                "assigned_store_ids": [
                    store.id for store in stores
                ],
            },
        }


@router.put("/managers/{manager_id}/stores")
async def update_manager_stores(
    manager_id: int,
    data: ManagerStoresRequest,
    admin: dict = Depends(get_current_platform_admin),
):
    async with AsyncSessionLocal() as db:
        # Row lock: two admins saving the same user's access cannot interleave delete and insert.
        manager = (await db.execute(
            select(User).where(User.id == manager_id).with_for_update()
        )).scalar_one_or_none()

        if manager is None:
            raise HTTPException(status_code=404, detail="Manager not found")

        if manager.role != "store_user":
            raise HTTPException(
                status_code=422,
                detail="An org_admin has access to all organization stores and does not need store_ids",
            )

        current = set((await db.execute(
            select(UserStoreAccess.store_id).where(UserStoreAccess.user_id == manager.id)
        )).scalars().all())
        stores = await _assignable_stores(db, manager.organization_id, data.store_ids, keep=current)
        new = {store.id for store in stores}

        if new != current:
            await db.execute(delete(UserStoreAccess).where(UserStoreAccess.user_id == manager.id))
            for store_id in sorted(new):
                db.add(UserStoreAccess(user_id=manager.id, store_id=store_id))
            stage_admin_audit(db, admin, manager.organization_id, "user_store_access", "user", manager.id,
                              name=manager.name, store_ids={"from": sorted(current), "to": sorted(new)})
        await db.commit()

        return {
            "message": "Store access updated successfully",
            "manager": {"id": manager.id, "store_ids": sorted(new)},
        }


@router.patch("/managers/{manager_id}/status")
async def update_manager_status(
    manager_id: int,
    data: ManagerStatusRequest,
    admin: dict = Depends(get_current_platform_admin),
):
    async with AsyncSessionLocal() as db:
        manager = await db.get(User, manager_id)

        if manager is None:
            raise HTTPException(
                status_code=404,
                detail="Manager not found",
            )

        if data.is_active:
            organization = await db.get(
                Organization,
                manager.organization_id,
            )

            if organization is None or not organization.is_active:
                raise HTTPException(
                    status_code=409,
                    detail="Cannot activate a manager while their organization is unavailable",
                )

        was_active = manager.is_active
        manager.is_active = data.is_active
        stage_admin_audit(db, admin, manager.organization_id, "user_status", "user", manager.id,
                          name=manager.name, is_active={"from": was_active, "to": data.is_active})

        await db.commit()
        await db.refresh(manager)

        return {
            "message": (
                "Manager activated successfully"
                if manager.is_active
                else "Manager deactivated successfully"
            ),
            "manager": {
                "id": manager.id,
                "name": manager.name,
                "email": manager.email,
                "organization_id": manager.organization_id,
                "role": manager.role,
                "is_active": manager.is_active,
            },
        }


@router.patch("/managers/{manager_id}/password")
async def update_manager_password(
    manager_id: int,
    data: ManagerPasswordRequest,
    admin: dict = Depends(get_current_platform_admin),
):
    async with AsyncSessionLocal() as db:
        manager = await db.get(User, manager_id)

        if manager is None:
            raise HTTPException(
                status_code=404,
                detail="Manager not found",
            )

        manager.password_hash = hash_password(data.password)
        # Records only that a reset happened, never the password or its hash.
        stage_admin_audit(db, admin, manager.organization_id, "password_reset", "user", manager.id,
                          name=manager.name)
        await db.commit()

        return {"message": "Password updated successfully"}

@router.post("/stores/{store_id}/sensors", status_code=201)
async def create_sensor(
    store_id: int,
    data: SensorCreateRequest,
    admin: dict = Depends(get_current_platform_admin),
):
    async with AsyncSessionLocal() as db:
        store = await db.get(Store, store_id)

        if store is None:
            raise HTTPException(
                status_code=404,
                detail="Store not found",
            )

        organization = await db.get(
            Organization, store.organization_id
        )

        if organization is None or not organization.is_active:
            raise HTTPException(
                status_code=409,
                detail="Cannot register a sensor for an inactive organization",
            )

        if not store.is_active:
            raise HTTPException(
                status_code=409,
                detail="Cannot register a sensor for an inactive store",
            )

        existing = await db.execute(
            select(Sensor.id).where(Sensor.serial_number == data.serial_number)
        )

        if existing.first() is not None:
            raise HTTPException(
                status_code=409,
                detail="A sensor with this serial number is already registered",
            )

        sensor = Sensor(
            store_id=store.id,
            name=data.name,
            status="offline",
            serial_number=data.serial_number,
            model=data.model,
            firmware_version=data.firmware_version,
            ip_address=data.ip_address,
            is_enabled=True,
        )

        db.add(sensor)
        await db.flush()

        raw_token = generate_ingest_token()
        credential = SensorIngestCredential(
            sensor_id=sensor.id,
            serial_number=sensor.serial_number,
            token_hash=hash_ingest_token(raw_token),
        )

        db.add(credential)
        stage_admin_audit(db, admin, store.organization_id, "sensor_create", "sensor", sensor.id,
                          name=sensor.name, store_id=store.id, serial_number=sensor.serial_number)
        await db.commit()
        await db.refresh(sensor)

        return {
            "message": "Sensor registered successfully",
            "sensor": {
                "id": sensor.id,
                "name": sensor.name,
                "store_id": sensor.store_id,
                "serial_number": sensor.serial_number,
                "model": sensor.model,
                "status": compute_effective_status(sensor.last_seen_at),
                "is_enabled": sensor.is_enabled,
            },
            "ingest_token": raw_token,
            "device_basic_auth": {
                "username": sensor.serial_number,
                "password": raw_token,
            },
            "token_note": (
                "Enter these as the VS125 HTTP push username/password (HTTPS URL only). "
                "They are shown only once."
            ),
        }

@router.get("/stores/{store_id}/sensors")
async def list_store_sensors(
    store_id: int,
    admin: dict = Depends(get_current_platform_admin),
):
    async with AsyncSessionLocal() as db:
        store = await db.get(Store, store_id)

        if store is None:
            raise HTTPException(
                status_code=404,
                detail="Store not found",
            )

        result = await db.execute(
            select(Sensor)
            .where(Sensor.store_id == store_id)
            .order_by(Sensor.id)
        )

        sensors = result.scalars().all()

        return {
            "store_id": store_id,
            "total_sensors": len(sensors),
            "sensors": [
                {
                    "id": sensor.id,
                    "name": sensor.name,
                    "serial_number": sensor.serial_number,
                    "model": sensor.model,
                    "firmware_version": sensor.firmware_version,
                    "ip_address": sensor.ip_address,
                    "status": compute_effective_status(sensor.last_seen_at),
                    "is_enabled": sensor.is_enabled,
                    "last_seen_at": sensor.last_seen_at,
                    # "config_synced_at": sensor.config_synced_at,
                    "created_at": sensor.created_at,
                }
                for sensor in sensors
            ],
        }


@router.patch("/sensors/{sensor_id}/status")
async def update_sensor_status(
    sensor_id: int,
    data: SensorStatusRequest,
    admin: dict = Depends(get_current_platform_admin),
):
    async with AsyncSessionLocal() as db:
        sensor = await db.get(Sensor, sensor_id)

        if sensor is None:
            raise HTTPException(
                status_code=404,
                detail="Sensor not found",
            )

        if data.is_enabled:
            store = await db.get(Store, sensor.store_id)

            if store is None or not store.is_active:
                raise HTTPException(
                    status_code=409,
                    detail="Cannot enable a sensor for an inactive store",
                )

            organization = await db.get(
                Organization, store.organization_id
            )

            if organization is None or not organization.is_active:
                raise HTTPException(
                    status_code=409,
                    detail="Cannot enable a sensor for an inactive organization",
                )

        was_enabled = sensor.is_enabled
        sensor.is_enabled = data.is_enabled
        stage_admin_audit(db, admin, await _sensor_org_id(db, sensor), "sensor_status", "sensor", sensor.id,
                          name=sensor.name, is_enabled={"from": was_enabled, "to": data.is_enabled})
        await db.commit()
        await db.refresh(sensor)

        return {
            "message": (
                "Sensor enabled successfully"
                if sensor.is_enabled
                else "Sensor disabled successfully"
            ),
            "sensor": {
                "id": sensor.id,
                "name": sensor.name,
                "store_id": sensor.store_id,
                "is_enabled": sensor.is_enabled,
                "status": compute_effective_status(sensor.last_seen_at),
            },
        }

@router.get("/organizations/{organization_id}/managers")
async def list_organization_managers(
    organization_id: int,
    admin: dict = Depends(get_current_platform_admin),
):
    async with AsyncSessionLocal() as db:
        if await db.get(Organization, organization_id) is None:
            raise HTTPException(status_code=404, detail="Organization not found")

        result = await db.execute(
            select(User)
            .where(User.organization_id == organization_id)
            .order_by(User.id)
        )
        users = result.scalars().all()
        store_ids = await store_ids_by_user(db, organization_id)

        return {
            "managers": [
                {
                    "id": user.id,
                    "name": user.name,
                    "email": user.email,
                    "role": user.role,
                    "designation": user.designation,
                    "is_active": user.is_active,
                    "store_ids": store_ids.get(user.id, []),
                }
                for user in users
            ],
        }


@router.patch("/sensors/{sensor_id}")
async def update_sensor(
    sensor_id: int,
    data: SensorUpdateRequest,
    admin: dict = Depends(get_current_platform_admin),
):
    async with AsyncSessionLocal() as db:
        sensor = await db.get(Sensor, sensor_id)

        if sensor is None:
            raise HTTPException(status_code=404, detail="Sensor not found")

        changes = data.model_dump(exclude_unset=True)

        if "name" in changes and not (changes["name"] or "").strip():
            raise HTTPException(status_code=422, detail="Sensor name cannot be empty")

        diff = {}
        for field, value in changes.items():
            value = value.strip() if isinstance(value, str) else value
            value = value if field == "name" else (value or None)
            if getattr(sensor, field) != value:
                diff[field] = {"from": getattr(sensor, field), "to": value}
            setattr(sensor, field, value)

        if diff:
            stage_admin_audit(db, admin, await _sensor_org_id(db, sensor), "sensor_update", "sensor",
                              sensor.id, changes=diff)
        await db.commit()
        await db.refresh(sensor)

        return {
            "message": "Sensor updated successfully",
            "sensor": {
                "id": sensor.id,
                "name": sensor.name,
                "store_id": sensor.store_id,
                "serial_number": sensor.serial_number,
                "model": sensor.model,
                "firmware_version": sensor.firmware_version,
                "ip_address": sensor.ip_address,
                "is_enabled": sensor.is_enabled,
                "status": compute_effective_status(sensor.last_seen_at),
            },
        }


@router.delete("/sensors/{sensor_id}", status_code=204)
async def delete_sensor(
    sensor_id: int,
    admin: dict = Depends(get_current_platform_admin),
):
    async with AsyncSessionLocal() as db:
        sensor = await db.get(Sensor, sensor_id)

        if sensor is None:
            raise HTTPException(status_code=404, detail="Sensor not found")

        stage_admin_audit(db, admin, await _sensor_org_id(db, sensor), "sensor_delete", "sensor", sensor.id,
                          name=sensor.name, store_id=sensor.store_id, serial_number=sensor.serial_number)
        await db.delete(sensor)

        try:  # the audit row shares this transaction, so a refused delete leaves no "deleted" entry
            await db.commit()
        except IntegrityError:
            # Readings/aggregates reference the sensor without cascade: never wipe footfall history.
            await db.rollback()
            raise HTTPException(
                status_code=409,
                detail="Sensor has recorded data and cannot be deleted. Disable it instead.",
            )


@router.get("/system-health")
async def system_health(
    admin: dict = Depends(get_current_platform_admin),
):
    checks = {}

    try:
        async with AsyncSessionLocal() as db:
            started = time.perf_counter()
            await db.execute(text("SELECT 1"))
            checks["database"] = {
                "ok": True,
                "latency_ms": round((time.perf_counter() - started) * 1000, 1),
            }

            sensors = (
                await db.execute(select(Sensor.is_enabled, Sensor.last_seen_at))
            ).all()
            enabled = [row for row in sensors if row.is_enabled]
            online = sum(
                compute_effective_status(row.last_seen_at) == "online"
                for row in enabled
            )
            checks["sensors"] = {
                "ok": online == len(enabled),
                "total": len(sensors),
                "enabled": len(enabled),
                "online": online,
                "offline": len(enabled) - online,
            }

            try:
                jobs = (
                    await db.execute(
                        text(
                            "SELECT job_name, last_success_at, last_error "
                            "FROM aggregation_jobs ORDER BY job_name"
                        )
                    )
                ).mappings().all()
                checks["aggregation_jobs"] = {
                    "ok": all(job["last_error"] is None for job in jobs),
                    "scheduler_enabled": daily_aggregation.scheduler_enabled(),
                    "jobs": [dict(job) for job in jobs],
                }
            except SQLAlchemyError as exc:
                checks["aggregation_jobs"] = {"ok": False, "error": type(exc).__name__}
    except SQLAlchemyError as exc:
        checks["database"] = {"ok": False, "error": type(exc).__name__}

    return {
        "ok": all(check["ok"] for check in checks.values()),
        "checked_at": datetime.now(timezone.utc).isoformat(),
        "checks": checks,
    }
