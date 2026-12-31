"""Organization admins managing their own stores, users and sensors. Database rules: test_store_hierarchy."""
import asyncio
from datetime import date, timedelta

import pytest
from fastapi import HTTPException
from httpx import ASGITransport, AsyncClient
from pydantic import ValidationError
from sqlalchemy import func, select

from app.auth import dependencies
from app.auth.auth import create_access_token, verify_password
from app.main import app
from app.models import ActivityLog, Sensor, SensorIngestCredential, SensorLineReading, Store, User, UserStoreAccess
from app.routers import organization, platform_admin, vs125_router
from app.routers.account import activation_state
from app.schemas import LicenseTermRequest, ManagerUpdateRequest
from app.services.report_analytics import accessible_lines
from app.services.vs125_service import generate_ingest_token, hash_ingest_token
from tests.test_store_hierarchy import ADMIN, access, admin_api, as_user, integration, seeded  # noqa: F401
from tests.test_vs125_device_auth import WEBHOOK, basic, report

TODAY = date.today()
PASSWORD = "Passw0rd!"


# --- no database ---

def test_every_management_route_requires_an_org_admin():
    routes = organization.router.routes
    assert len(routes) == 16
    for route in routes:
        assert organization.require_org_admin in [d.call for d in route.dependant.dependencies], route.path
        # The organization comes from the session, never from the request.
        assert "organization_id" not in str(route.dependant.path_params + route.dependant.query_params)
    with pytest.raises(HTTPException) as exc:
        asyncio.run(organization.require_org_admin({"id": 1, "role": "store_user", "organization_id": 1}))
    assert exc.value.status_code == 403


@pytest.mark.parametrize("enabled,license,state", [
    (True, "active", "active"), (True, "expiring_soon", "active"), (True, "none", "active"),
    (True, "expired", "blocked"), (True, "scheduled", "blocked"),
    (False, "active", "ready"), (False, "none", "pending_license"), (False, "expired", "pending_license"),
    (False, "scheduled", "pending_license"),
])
def test_activation_state(enabled, license, state):
    assert activation_state(enabled, license) == state


def test_role_and_organization_are_not_editable():
    assert ManagerUpdateRequest(role="platform_admin", organization_id=2).model_dump(exclude_unset=True) == {}
    with pytest.raises(ValidationError):
        ManagerUpdateRequest(email="not-an-email")


# --- real database, over HTTP with real tokens ---

@pytest.fixture
def api(admin_api, monkeypatch):  # noqa: F811
    sessions, ids = admin_api
    for module in (dependencies, organization):
        monkeypatch.setattr(module, "AsyncSessionLocal", sessions)

    async def db():
        async with sessions() as s:
            yield s
    app.dependency_overrides[vs125_router.get_db] = db

    async def call(method, path, body=None, as_="a_admin", headers=None):
        role = "org_admin" if as_.endswith("admin") else "store_user"
        headers = headers or {"Authorization": f"Bearer {create_access_token(ids[as_], role)}"}
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://t") as c:
            r = await c.request(method, path, json=body, headers=headers)
        return r.status_code, (r.json() if r.content else None)
    yield call, sessions, ids
    app.dependency_overrides.pop(vs125_router.get_db, None)


async def rows(sessions, stmt):
    async with sessions() as s:
        return (await s.execute(stmt)).scalars().all()


async def set_license(sensor_id, start, end):
    return await platform_admin.update_sensor_license(sensor_id, LicenseTermRequest(
        license_start_date=TODAY + timedelta(days=start), license_end_date=TODAY + timedelta(days=end)), ADMIN)


async def add_reading(sessions, sensor_id):
    async with sessions() as s:
        s.add(SensorLineReading(sensor_id=sensor_id, line_id=1, line_name="Door", line_uuid="l1", individuals_in=7,
                                individuals_out=0, male_in=3, male_out=0, female_in=4, female_out=0, group_in=0, group_out=0))
        await s.commit()


@integration
@pytest.mark.asyncio
async def test_store_lifecycle(api):
    call, sessions, ids = api
    code, body = await call("POST", "/organization/stores", {
        "name": "New", "country_code": "kw", "location": "Avenues", "manager_ids": [ids["single"]], "organization_id": ids["org_b"]})
    assert code == 201 and body["store"]["organization_id"] == ids["org_a"]  # the client's organization id is ignored
    new = body["store"]["id"]
    assert await access(sessions, ids["single"]) == sorted([ids["A1"], new])

    assert (await call("PATCH", f"/organization/stores/{new}", {"name": "Renamed"}))[1]["store"]["name"] == "Renamed"
    assert (await call("DELETE", f"/organization/stores/{new}"))[0] == 409  # still has a manager
    assert (await call("PUT", f"/organization/stores/{new}/managers", {"manager_ids": []}))[0] == 200
    assert (await call("DELETE", f"/organization/stores/{new}"))[0] == 204
    assert await rows(sessions, select(Store.id).where(Store.id == new)) == []

    # A manager may not lose their last store, and a bad manager rolls the whole store creation back.
    code, body = await call("PUT", f"/organization/stores/{ids['A1']}/managers", {"manager_ids": [ids["multi"]]})
    assert code == 409 and "single" in body["detail"]
    for bad in (ids["b_user"], ids["a_admin"], 999999):
        assert (await call("POST", "/organization/stores", {"name": "Ghost", "country_code": "KW", "manager_ids": [bad]}))[0] == 422
    assert await rows(sessions, select(Store.id).where(Store.name == "Ghost")) == []

    logs = await rows(sessions, select(ActivityLog).where(ActivityLog.user_id == ids["a_admin"]).order_by(ActivityLog.id))
    assert [x.action for x in logs] == ["store_managers", "store_create", "store_update", "store_managers", "store_delete"]
    assert {x.details["actor"] for x in logs} == {"user"}


@integration
@pytest.mark.asyncio
async def test_manager_lifecycle(api):
    call, sessions, ids = api
    form = {"name": "Mona", "email": "Mona@X.com", "password": PASSWORD, "role": "store_user", "store_ids": [ids["A1"], ids["A2"]]}
    code, body = await call("POST", "/organization/managers", form)
    mona = body["manager"]["id"]
    assert code == 201 and body["manager"]["organization_id"] == ids["org_a"]
    [user] = await rows(sessions, select(User).where(User.email == "mona@x.com"))  # one record for two stores
    assert user.password_hash != PASSWORD and verify_password(PASSWORD, user.password_hash)
    assert (await call("POST", "/organization/managers", form))[0] == 409

    assert (await call("PATCH", f"/organization/managers/{mona}", {"name": "Mona Ali", "designation": "Lead"}))[1]["name"] == "Mona Ali"
    assert (await call("PATCH", f"/organization/managers/{mona}", {"email": "b_user@x.com"}))[0] == 409
    assert (await call("PUT", f"/organization/managers/{mona}/stores", {"store_ids": [ids["A2"]]}))[0] == 200
    assert await access(sessions, mona) == [ids["A2"]]
    assert (await call("PATCH", f"/organization/managers/{mona}/status", {"is_active": False}))[0] == 200
    assert (await call("DELETE", f"/organization/managers/{mona}"))[0] == 204
    assert await rows(sessions, select(UserStoreAccess.store_id).where(UserStoreAccess.user_id == mona)) == []

    async with sessions() as s:  # an account with history is kept, so the log still names its owner
        s.add(ActivityLog(organization_id=ids["org_a"], user_id=ids["single"], action="login"))
        await s.commit()
    assert (await call("DELETE", f"/organization/managers/{ids['single']}"))[0] == 409


@integration
@pytest.mark.asyncio
async def test_no_privilege_escalation(api):
    call, sessions, ids = api
    form = {"name": "Eve", "email": "eve@x.com", "password": PASSWORD, "store_ids": []}
    for role in ("platform_admin", "admin", ""):
        assert (await call("POST", "/organization/managers", {**form, "role": role}))[0] == 422
    assert (await call("DELETE", f"/organization/managers/{ids['a_admin']}"))[0] == 409  # self
    assert (await call("PATCH", f"/organization/managers/{ids['a_admin']}/status", {"is_active": False}))[0] == 409
    code, body = await call("POST", "/organization/managers", {**form, "role": "org_admin"})
    assert code == 201
    assert (await call("PATCH", f"/organization/managers/{body['manager']['id']}/password", {"password": PASSWORD}))[0] == 403
    assert (await call("POST", "/organization/stores", {"name": "X1", "country_code": "KW"}, as_="single"))[0] == 403
    token = {"Authorization": f"Bearer {create_access_token(ids['a_admin'], 'org_admin')}"}
    assert (await call("PATCH", "/platform-admin/sensors/1/license", {}, headers=token))[0] == 403  # cannot license


@integration
@pytest.mark.asyncio
async def test_other_organizations_are_out_of_reach(api):
    call, sessions, ids = api
    async with sessions() as s:
        a, b = (Sensor(store_id=ids[st], serial_number=n, name=n) for st, n in (("A1", "SA"), ("B1", "SB")))
        s.add_all([a, b])
        await s.commit()
    store, user, sensor = ids["B1"], ids["b_user"], b.id
    reading = {"name": "Dd", "serial_number": "SX", "store_id": store}
    attempts = [
        ("PATCH", f"stores/{store}", {"name": "Taken"}), ("PATCH", f"stores/{store}/status", {"is_active": False}),
        ("PUT", f"stores/{store}/managers", {"manager_ids": []}), ("DELETE", f"stores/{store}", None),
        ("POST", f"stores/{store}/sensors", reading),
        ("PATCH", f"managers/{user}", {"name": "Taken"}), ("PUT", f"managers/{user}/stores", {"store_ids": [ids["A1"]]}),
        ("PATCH", f"managers/{user}/status", {"is_active": False}), ("PATCH", f"managers/{user}/password", {"password": PASSWORD}),
        ("DELETE", f"managers/{user}", None),
        ("PATCH", f"sensors/{sensor}", {"name": "Taken"}), ("PATCH", f"sensors/{sensor}/status", {"is_enabled": False}),
        ("PUT", f"sensors/{sensor}/store", {"store_id": ids["A1"]}), ("DELETE", f"sensors/{sensor}", None),
        ("PUT", f"sensors/{a.id}/store", {"store_id": store}),  # own sensor into a foreign store
    ]
    assert len(attempts) == 15
    for method, path, body in attempts:
        assert (await call(method, f"/organization/{path}", body))[0] == 404, path
    assert (await call("PUT", f"/organization/managers/{ids['single']}/stores", {"store_ids": [store]}))[0] == 422
    assert await rows(sessions, select(ActivityLog)) == []  # nothing changed, nothing recorded
    assert await rows(sessions, select(Store.name).where(Store.id == store)) == ["B1"]


@integration
@pytest.mark.asyncio
async def test_a_sensor_counts_only_with_a_valid_license(api):
    call, sessions, ids = api
    code, body = await call("POST", f"/organization/stores/{ids['A1']}/sensors", {"name": "Door", "serial_number": "SN1", "store_id": ids["A1"]})
    assert code == 201 and body["sensor"]["is_enabled"] is False
    sensor, auth = body["sensor"]["id"], basic("SN1", body["ingest_token"])

    async def activate(on=True):
        return await call("PATCH", f"/organization/sensors/{sensor}/status", {"is_enabled": on})

    async def send():
        webhook = (await call("POST", WEBHOOK, report("SN1"), headers=auth))[0]
        other = (await call("POST", "/sensors/vs125/ingest", {"line_periodic_total_data": []},
                            headers={"X-Sensor-Token": body["ingest_token"], "Idempotency-Key": "k-12345678"}))[0]
        assert (webhook == 200) == (other != 403), (webhook, other)  # both entry points agree
        return webhook

    code, error = await activate()
    assert code == 409 and "no license" in error["detail"] and await send() == 403
    await set_license(sensor, -400, -1)
    code, error = await activate()
    assert code == 409 and "expired" in error["detail"] and await send() == 403
    await set_license(sensor, 5, 300)
    code, error = await activate()
    assert code == 409 and "not started" in error["detail"]

    await set_license(sensor, 0, 300)
    assert await send() == 403  # licensed but not activated
    assert (await activate())[0] == 200 and await send() == 200
    await set_license(sensor, -400, -1)  # expires while running
    assert await send() == 403
    await set_license(sensor, 0, 300)
    assert await send() == 200  # resumes on renewal, without another activation


@integration
@pytest.mark.asyncio
async def test_sensors_running_before_licensing_continue_but_need_a_license_to_restart(api):
    call, sessions, ids = api
    async with sessions() as s:
        old = Sensor(store_id=ids["A1"], serial_number="OLD", name="OLD")  # enabled, no license dates
        s.add(old)
        await s.commit()
    token = generate_ingest_token()
    async with sessions() as s:
        s.add(SensorIngestCredential(sensor_id=old.id, serial_number="OLD", token_hash=hash_ingest_token(token)))
        await s.commit()
    assert (await call("POST", WEBHOOK, report("OLD"), headers=basic("OLD", token)))[0] == 200
    # A first term dated in the future must not stop it either.
    await set_license(old.id, 10, 300)
    assert (await call("POST", WEBHOOK, report("OLD"), headers=basic("OLD", token)))[0] == 200


@integration
@pytest.mark.asyncio
async def test_early_renewal_leaves_no_gap(api):
    call, sessions, ids = api
    async with sessions() as s:
        x = Sensor(store_id=ids["A1"], serial_number="X", name="X", license_start_date=TODAY - timedelta(days=350),
                   license_end_date=TODAY + timedelta(days=5))
        s.add(x)
        await s.commit()
    with pytest.raises(HTTPException) as exc:
        await set_license(x.id, 7, 372)  # would leave one day uncovered
    assert exc.value.status_code == 422
    saved = await set_license(x.id, 6, 371)
    assert (saved["license_start_date"], saved["license_end_date"]) == (TODAY, TODAY + timedelta(days=371))


@integration
@pytest.mark.asyncio
async def test_moving_and_deleting_sensors_protects_history(api):
    call, sessions, ids = api
    async with sessions() as s:
        a, b = (Sensor(store_id=ids["A1"], serial_number=n, name=n) for n in ("S1", "S2"))
        s.add_all([a, b])
        await s.commit()
    await add_reading(sessions, a.id)
    move = f"/organization/sensors/{a.id}/store"
    code, body = await call("PUT", move, {"store_id": ids["A2"]})
    assert code == 409 and "history" in body["detail"]
    assert (await call("PUT", move, {"store_id": ids["A3"], "move_history": True}))[0] == 409  # inactive store
    assert (await call("PUT", move, {"store_id": ids["A2"], "move_history": True}))[0] == 200
    assert (await call("PUT", f"/organization/sensors/{b.id}/store", {"store_id": ids["A2"]}))[0] == 200  # no history

    assert (await call("DELETE", f"/organization/sensors/{a.id}"))[0] == 409
    assert (await call("DELETE", f"/organization/sensors/{b.id}"))[0] == 204
    assert (await call("DELETE", f"/organization/stores/{ids['A2']}"))[0] == 409
    assert await rows(sessions, select(func.count()).select_from(SensorLineReading)) == [1]


@integration
@pytest.mark.asyncio
async def test_history_stays_in_reports_after_deactivation(api):
    call, sessions, ids = api
    async with sessions() as s:
        a = Sensor(store_id=ids["A1"], serial_number="S1", name="S1")
        s.add(a)
        await s.commit()
    await add_reading(sessions, a.id)

    async def lines(name="a_admin", role="org_admin"):
        async with sessions() as db:
            return [x["sensor_id"] for x in await accessible_lines(db, as_user(ids, name, role))]

    assert (await call("PATCH", f"/organization/sensors/{a.id}/status", {"is_enabled": False}))[0] == 200
    assert await lines() == [a.id] == await lines("single", "store_user")
    assert (await call("PATCH", f"/organization/stores/{ids['A1']}/status", {"is_active": False}))[0] == 200
    assert await lines() == [a.id]
    assert await lines("single", "store_user") == []  # a closed store is no longer open to its managers
    async with sessions() as db:
        page = await vs125_router.get_vs125_readings(sensor_id=None, start_date=None, end_date=None, limit=10,
                                                     offset=0, order="asc", current_user=as_user(ids, "a_admin", "org_admin"), db=db)
    assert [r["individuals_in"] for r in page["readings"]] == [7]
