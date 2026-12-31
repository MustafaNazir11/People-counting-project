"""Sensor licenses, renewal requests and per-user page access. Fixtures and database rules: test_store_hierarchy."""
import asyncio
from datetime import date, timedelta
from pathlib import Path

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient
from pydantic import ValidationError
from sqlalchemy import select

from app.auth import dependencies
from app.auth.auth import create_access_token
from app.auth.dependencies import FEATURES, require_feature
from app.main import app
from app.models import ActivityLog, LicenseRequest, Sensor, User
from app.routers import account, platform_admin, reports, sensors as sensors_router
from app.schemas import LicenseTermRequest
from tests.test_store_hierarchy import ADMIN, _raw_connection, admin_api, as_user, integration, seeded  # noqa: F401

MIGRATION = Path(__file__).resolve().parent.parent / "migrations" / "0020_sensor_licenses_user_features.sql"


def refused(coro):
    with pytest.raises(HTTPException) as exc:
        asyncio.run(coro)
    return exc.value.status_code


async def arefused(coro):
    with pytest.raises(HTTPException) as exc:
        await coro
    return exc.value.status_code


# --- no database ---

def test_feature_check_needs_every_page_of_an_endpoint_switched_off():
    check = require_feature("Reports", "Events")
    for disabled in ([], ["Reports"], ["Analytics", "Events"]):
        user = {"id": 1, "disabled_features": disabled}
        assert asyncio.run(check(user)) is user
    assert refused(check({"id": 1, "disabled_features": ["Events", "Reports"]})) == 403


def test_unknown_features_are_rejected():
    assert account.UserFeaturesIn(disabled_features=["Reports", "Reports"]).disabled_features == {"Reports"}
    for bad in (["Overview"], ["Team"], ["reports"], None):
        with pytest.raises(ValidationError):
            account.UserFeaturesIn(disabled_features=bad)


def test_store_users_cannot_request_licenses_or_change_access():
    user = {"id": 1, "role": "store_user", "organization_id": 1}
    assert refused(sensors_router.request_license_renewal(1, user, None)) == 403
    assert refused(account.update_user_features(2, account.UserFeaturesIn(disabled_features=[]), user, None)) == 403


def test_every_report_route_is_covered_by_a_feature():
    for route in reports.router.routes:
        calls = [d.call.__qualname__ for d in route.dependant.dependencies]
        assert "require_feature.<locals>.check" in calls, route.path


def test_license_routes_require_a_platform_admin():
    routes = [r for r in platform_admin.router.routes if "license" in r.path]
    assert len(routes) == 4
    for route in routes:
        assert platform_admin.get_current_platform_admin in [d.call for d in route.dependant.dependencies], route.path


# --- real database ---

@pytest.fixture
def api(admin_api, monkeypatch):  # noqa: F811
    sessions, ids = admin_api
    monkeypatch.setattr(dependencies, "AsyncSessionLocal", sessions)
    return sessions, ids


async def add_sensors(sessions, ids):
    async with sessions() as s:
        rows = {n: Sensor(store_id=ids[store], serial_number=n, name=n) for n, store in (("SA", "A1"), ("SB", "B1"))}
        s.add_all(rows.values())
        await s.commit()
        return {n: r.id for n, r in rows.items()}


def term(days):
    today = date.today()
    return LicenseTermRequest(license_start_date=today - timedelta(days=1), license_end_date=today + timedelta(days=days))


@integration
@pytest.mark.asyncio
async def test_renewal_request_is_approved_by_setting_the_new_term(api):
    sessions, ids = api
    sensor = await add_sensors(sessions, ids)
    admin = as_user(ids, "a_admin", "org_admin")

    async def request(sensor_id):
        async with sessions() as db:
            return await sensors_router.request_license_renewal(sensor_id, admin, db)

    async def row():
        async with sessions() as db:
            [r] = await sensors_router.get_sensors(admin, db)
        return r["license_status"], r["license_end_date"], r["license_request"]

    assert await row() == ("none", None, None)
    assert await arefused(request(sensor["SB"])) == 404  # another organization's sensor
    # Sent twice at once: exactly one is stored.
    results = await asyncio.gather(request(sensor["SA"]), request(sensor["SA"]), return_exceptions=True)
    assert sorted(getattr(r, "status_code", 201) for r in results) == [201, 409]
    assert await row() == ("none", None, "pending")

    [pending] = (await platform_admin.list_license_requests(ADMIN))["requests"]
    assert (pending["organization_name"], pending["store_name"], pending["sensor_name"], pending["requested_by"]) == ("A", "A1", "SA", "a_admin")

    new = term(365)
    assert (await platform_admin.update_sensor_license(sensor["SA"], new, ADMIN))["approved_request"] is True
    assert await row() == ("active", new.license_end_date, "approved")
    assert (await platform_admin.list_license_requests(ADMIN))["requests"] == []
    assert await arefused(platform_admin.decline_license_request(pending["id"], ADMIN)) == 409
    # Renewed without a request, as when a distributor calls.
    assert (await platform_admin.update_sensor_license(sensor["SA"], term(730), ADMIN))["approved_request"] is False

    async with sessions() as db:
        logs = (await db.execute(select(ActivityLog).order_by(ActivityLog.id))).scalars().all()
    assert [x.action for x in logs] == ["license_request", "sensor_license", "sensor_license"]
    assert {x.organization_id for x in logs} == {ids["org_a"]}


@integration
@pytest.mark.asyncio
async def test_declined_request_keeps_the_license_and_can_be_sent_again(api):
    sessions, ids = api
    sensor = await add_sensors(sessions, ids)
    admin = as_user(ids, "a_admin", "org_admin")
    async with sessions() as db:
        await sensors_router.request_license_renewal(sensor["SA"], admin, db)
    [pending] = (await platform_admin.list_license_requests(ADMIN))["requests"]
    await platform_admin.decline_license_request(pending["id"], ADMIN)
    async with sessions() as db:
        [r] = await sensors_router.get_sensors(admin, db)
        assert (r["license_status"], r["license_request"]) == ("none", "declined")
        await sensors_router.request_license_renewal(sensor["SA"], admin, db)
    await platform_admin.delete_sensor(sensor["SA"], ADMIN)  # requests go with their sensor
    async with sessions() as db:
        assert (await db.execute(select(LicenseRequest))).first() is None


@integration
@pytest.mark.asyncio
async def test_expiring_list_has_due_sensors_in_use_earliest_first(api):
    sessions, ids = api
    today = date.today()

    def sensor(name, store, start, end, **extra):
        return Sensor(store_id=ids[store], serial_number=name, name=name, **extra,
                      license_start_date=today + timedelta(days=start), license_end_date=today + timedelta(days=end))

    async with sessions() as s:
        s.add_all([
            sensor("soon", "A1", -360, 5), sensor("expired", "B1", -400, -35), sensor("fresh", "A1", -10, 355),
            sensor("disabled", "A1", -400, -35, is_enabled=False), sensor("closed store", "A3", -400, -35),
            Sensor(store_id=ids["A1"], serial_number="unset", name="unset"),
        ])
        await s.commit()
    rows = (await platform_admin.list_expiring_licenses(ADMIN))["sensors"]
    assert [(r["sensor_name"], r["organization_name"], r["license_status"]) for r in rows] == [
        ("expired", "B", "expired"), ("soon", "A", "expiring_soon")]


@integration
@pytest.mark.asyncio
async def test_org_admin_sets_page_access_for_own_store_users_only(api):
    sessions, ids = api
    admin = as_user(ids, "a_admin", "org_admin")

    async def put(user, *features):
        async with sessions() as db:
            return await account.update_user_features(ids[user], account.UserFeaturesIn(disabled_features=features), admin, db)

    assert await arefused(put("b_user", "Reports")) == 404
    assert await arefused(put("a_admin", "Reports")) == 422
    assert (await put("single", "Reports", "Analytics"))["disabled_features"] == ["Analytics", "Reports"]
    await put("single", "Analytics", "Reports")  # unchanged: no second audit row

    async with sessions() as db:
        users = {u["name"]: u["disabled_features"] for u in (await account.directory(admin, db))["users"]}
        [entry] = (await db.execute(select(ActivityLog))).scalars().all()
    assert users == {"a_admin": [], "single": ["Analytics", "Reports"], "multi": []}
    assert (entry.action, entry.user_id, entry.details["disabled_features"]["to"]) == ("user_features", ids["a_admin"], ["Analytics", "Reports"])

    # The token holder is checked against the database, so an open session is restricted at once.
    current = await dependencies.get_current_user(create_access_token(ids["single"], "store_user"))
    assert current["disabled_features"] == ["Analytics", "Reports"]
    await put("single")
    assert (await dependencies.get_current_user(create_access_token(ids["single"], "store_user")))["disabled_features"] == []


@pytest.mark.parametrize("off,path,status", [
    (["Reports", "Comparison"], "/reports/lines", 403),
    (["Reports", "Events", "Comparison"], "/reports/events", 403),
    (["Analytics", "Comparison"], "/sensors/vs125/regions?start_date=2026-01-01&end_date=2026-01-02", 403),
    (["Sensors"], "/sensors/1/details", 403),
])
def test_disabled_pages_are_refused_over_http(off, path, status):
    app.dependency_overrides[dependencies.get_current_user] = lambda: {
        "id": 1, "role": "store_user", "organization_id": 1, "disabled_features": off}
    try:
        assert TestClient(app).get(path).status_code == status
        assert TestClient(app).post("/reports/export/csv", json={}).status_code in ((403,) if "Reports" in off else (422,))
    finally:
        app.dependency_overrides.pop(dependencies.get_current_user, None)


@integration
@pytest.mark.asyncio
async def test_migration_0020_upgrades_an_old_schema_and_is_repeatable(api):
    sessions, ids = api
    sql = MIGRATION.read_text()
    conn = await _raw_connection()
    try:
        await conn.execute("DROP TABLE license_requests; ALTER TABLE sensors DROP COLUMN license_start_date, "
                           "DROP COLUMN license_end_date; ALTER TABLE users DROP COLUMN disabled_features")
        await conn.execute(sql)
        await conn.execute(sql)
    finally:
        await conn.close()
    async with sessions() as db:
        assert {tuple(f) for f in (await db.execute(select(User.disabled_features))).scalars()} == {()}
    sensor = await add_sensors(sessions, ids)
    async with sessions() as db:
        await sensors_router.request_license_renewal(sensor["SA"], as_user(ids, "a_admin", "org_admin"), db)
        assert await arefused(sensors_router.request_license_renewal(sensor["SA"], as_user(ids, "a_admin", "org_admin"), db)) == 409


def test_feature_names_match_the_frontend():
    app_dir = Path(__file__).resolve().parents[2] / "frontend" / "src" / "utils" / "features.js"
    assert all(f"'{name}'" in app_dir.read_text(encoding="utf-8") for name in FEATURES)
