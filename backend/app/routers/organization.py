"""Store, user and sensor management for an organization's own admins.

Every endpoint takes the organization from the signed-in user, checks that the target belongs to it, and then runs
the same function the platform admin uses, so validation, audit rows and license rules exist once. Licenses can
only be requested here (POST /sensors/{id}/license-request); granting one stays with the platform admin.
"""
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import exists, select

from app.auth.dependencies import get_current_user
from app.database import AsyncSessionLocal
from app.models import Sensor, SensorLineReading, SensorRegionReading, Store, User
from app.routers import platform_admin as manage
from app.routers.account import stage_admin_audit
from app.schemas import (
    ManagerCreateRequest, ManagerPasswordRequest, ManagerStatusRequest, ManagerStoresRequest, ManagerUpdateRequest,
    SensorCreateRequest, SensorMoveRequest, SensorStatusRequest, SensorUpdateRequest, StoreCreateRequest,
    StoreManagersRequest, StoreStatusRequest, StoreUpdateRequest,
)

router = APIRouter(prefix="/organization", tags=["Organization management"])


async def require_org_admin(current_user: dict = Depends(get_current_user)) -> dict:
    if current_user["role"] != "org_admin":
        raise HTTPException(status_code=403, detail="Only organization admins can manage the organization")
    return current_user


async def _own_store(store_id: int, admin: dict) -> None:
    # An organization never changes for a store or user, so checking before the shared function runs is safe.
    async with AsyncSessionLocal() as db:
        store = await db.get(Store, store_id)
    if store is None or store.organization_id != admin["organization_id"]:
        raise HTTPException(status_code=404, detail="Store not found")  # same answer: do not reveal other organizations


async def _own_sensor(sensor_id: int, admin: dict) -> None:
    async with AsyncSessionLocal() as db:
        organization_id = await db.scalar(
            select(Store.organization_id).join(Sensor, Sensor.store_id == Store.id).where(Sensor.id == sensor_id))
    if organization_id != admin["organization_id"]:
        raise HTTPException(status_code=404, detail="Sensor not found")


async def _own_user(user_id: int, admin: dict) -> User:
    async with AsyncSessionLocal() as db:
        user = await db.get(User, user_id)
    if user is None or user.organization_id != admin["organization_id"]:
        raise HTTPException(status_code=404, detail="User not found")
    return user


def _not_self(user_id: int, admin: dict) -> None:
    # Also guarantees that an organization keeps at least one working admin.
    if user_id == admin["id"]:
        raise HTTPException(status_code=409, detail="You cannot deactivate or delete your own account")


# --- stores ---

@router.post("/stores", status_code=201)
async def create_store(data: StoreCreateRequest, admin: dict = Depends(require_org_admin)):
    return await manage.create_organization_store(admin["organization_id"], data, admin)


@router.patch("/stores/{store_id}")
async def update_store(store_id: int, data: StoreUpdateRequest, admin: dict = Depends(require_org_admin)):
    await _own_store(store_id, admin)
    return await manage.update_store(store_id, data, admin)


@router.patch("/stores/{store_id}/status")
async def update_store_status(store_id: int, data: StoreStatusRequest, admin: dict = Depends(require_org_admin)):
    await _own_store(store_id, admin)
    return await manage.update_store_status(store_id, data, admin)


@router.put("/stores/{store_id}/managers")
async def update_store_managers(store_id: int, data: StoreManagersRequest, admin: dict = Depends(require_org_admin)):
    await _own_store(store_id, admin)
    async with AsyncSessionLocal() as db:
        store = await db.get(Store, store_id)
        await manage.set_store_managers(db, admin, store, data.manager_ids)
        await db.commit()
    return {"id": store_id, "manager_ids": sorted(set(data.manager_ids))}


@router.delete("/stores/{store_id}", status_code=204)
async def delete_store(store_id: int, admin: dict = Depends(require_org_admin)):
    await _own_store(store_id, admin)
    await manage.delete_store(store_id, admin)


# --- users ---

@router.post("/managers", status_code=201)
async def create_manager(data: ManagerCreateRequest, admin: dict = Depends(require_org_admin)):
    return await manage.create_organization_manager(admin["organization_id"], data, admin)


@router.patch("/managers/{manager_id}")
async def update_manager(manager_id: int, data: ManagerUpdateRequest, admin: dict = Depends(require_org_admin)):
    await _own_user(manager_id, admin)
    return await manage.update_manager(manager_id, data, admin)


@router.put("/managers/{manager_id}/stores")
async def update_manager_stores(manager_id: int, data: ManagerStoresRequest, admin: dict = Depends(require_org_admin)):
    await _own_user(manager_id, admin)
    return await manage.update_manager_stores(manager_id, data, admin)


@router.patch("/managers/{manager_id}/status")
async def update_manager_status(manager_id: int, data: ManagerStatusRequest, admin: dict = Depends(require_org_admin)):
    await _own_user(manager_id, admin)
    if not data.is_active:
        _not_self(manager_id, admin)
    return await manage.update_manager_status(manager_id, data, admin)


@router.patch("/managers/{manager_id}/password")
async def update_manager_password(manager_id: int, data: ManagerPasswordRequest, admin: dict = Depends(require_org_admin)):
    # An admin who could set another admin's password could act under that admin's name in the audit log.
    if (await _own_user(manager_id, admin)).role != "store_user":
        raise HTTPException(status_code=403, detail="Only the platform administrator can reset an organization admin's password")
    return await manage.update_manager_password(manager_id, data, admin)


@router.delete("/managers/{manager_id}", status_code=204)
async def delete_manager(manager_id: int, admin: dict = Depends(require_org_admin)):
    await _own_user(manager_id, admin)
    _not_self(manager_id, admin)
    await manage.delete_manager(manager_id, admin)


# --- sensors ---

@router.post("/stores/{store_id}/sensors", status_code=201)
async def create_sensor(store_id: int, data: SensorCreateRequest, admin: dict = Depends(require_org_admin)):
    await _own_store(store_id, admin)
    return await manage.create_sensor(store_id, data, admin)


@router.patch("/sensors/{sensor_id}")
async def update_sensor(sensor_id: int, data: SensorUpdateRequest, admin: dict = Depends(require_org_admin)):
    await _own_sensor(sensor_id, admin)
    return await manage.update_sensor(sensor_id, data, admin)


@router.patch("/sensors/{sensor_id}/status")
async def update_sensor_status(sensor_id: int, data: SensorStatusRequest, admin: dict = Depends(require_org_admin)):
    await _own_sensor(sensor_id, admin)
    return await manage.update_sensor_status(sensor_id, data, admin)


@router.put("/sensors/{sensor_id}/store")
async def move_sensor(sensor_id: int, data: SensorMoveRequest, admin: dict = Depends(require_org_admin)):
    await _own_sensor(sensor_id, admin)
    await _own_store(data.store_id, admin)
    async with AsyncSessionLocal() as db:
        sensor = (await db.execute(select(Sensor).where(Sensor.id == sensor_id).with_for_update())).scalar_one_or_none()
        if sensor is None:
            raise HTTPException(status_code=404, detail="Sensor not found")
        target = await db.get(Store, data.store_id)
        if not target.is_active:
            raise HTTPException(status_code=409, detail="Cannot move a sensor to an inactive store")
        if sensor.store_id != target.id:
            # shortcut: readings carry no store, so past counts follow the sensor. Store the store on each reading if
            # sensors are often relocated.
            has_history = await db.scalar(select(
                exists().where(SensorLineReading.sensor_id == sensor_id)
                | exists().where(SensorRegionReading.sensor_id == sensor_id)))
            if has_history and not data.move_history:
                raise HTTPException(
                    status_code=409,
                    detail="This sensor has recorded counts, and they would move to the new store with it. "
                           "Confirm that the history should move too.")
            stage_admin_audit(db, admin, admin["organization_id"], "sensor_move", "sensor", sensor_id, name=sensor.name,
                              store_id={"from": sensor.store_id, "to": target.id}, history_moved=bool(has_history))
            sensor.store_id = target.id
            await db.commit()
        return {"id": sensor_id, "store_id": target.id}


@router.delete("/sensors/{sensor_id}", status_code=204)
async def delete_sensor(sensor_id: int, admin: dict = Depends(require_org_admin)):
    await _own_sensor(sensor_id, admin)
    await manage.delete_sensor(sensor_id, admin)
