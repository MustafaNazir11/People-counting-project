"""Country > Store > User hierarchy: store countries, store access, org isolation, migration 0018.

The tests marked `integration` need a real PostgreSQL, the same way tests/test_daily_aggregation.py does:
TEST_DATABASE_URL must name a database ending in "_test" (its tables are dropped and recreated).
"""
import asyncio
import os
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest
import pytest_asyncio
from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy import make_url, select, text
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.database import Base
from app.models import ActivityLog, Organization, Store, User, UserStoreAccess
from app.routers import account, platform_admin, sensors as sensors_router, stores as stores_router
from app.schemas import ManagerCreateRequest, ManagerStoresRequest, ServiceProviderRequest, StoreCreateRequest, StoreUpdateRequest

TEST_DATABASE_URL = os.getenv("TEST_DATABASE_URL")
MIGRATION_SQL = (Path(__file__).resolve().parent.parent / "migrations" / "0018_store_country.sql").read_text()
ADMIN = {"id": 7, "role": "platform_admin"}
integration = pytest.mark.skipif(not TEST_DATABASE_URL, reason="TEST_DATABASE_URL not set")


# --- no database ---

def test_store_requires_a_two_letter_country():
    assert StoreCreateRequest(name="Mall", country_code=" kw ").country_code == "KW"
    for bad in (None, "", "KWT", "K1"):
        with pytest.raises(ValidationError):
            StoreCreateRequest(name="Mall", country_code=bad)
    with pytest.raises(ValidationError):
        StoreCreateRequest(name="Mall")


def test_store_update_cannot_clear_the_country():
    with pytest.raises(HTTPException) as exc:
        asyncio.run(platform_admin.update_store(1, StoreUpdateRequest(country_code=None), ADMIN))
    assert exc.value.status_code == 422


def test_store_user_cannot_open_the_directory():
    with pytest.raises(HTTPException) as exc:
        asyncio.run(account.directory({"id": 1, "role": "store_user", "organization_id": 1}, db=None))
    assert exc.value.status_code == 403


def test_migration_backfills_before_enforcing_not_null():
    assert MIGRATION_SQL.index("UPDATE stores SET country_code = 'KW'") < MIGRATION_SQL.index("SET NOT NULL")


# --- real database ---

@pytest_asyncio.fixture
async def seeded():
    """Org A: Kuwait stores A1, A2 and inactive India store A3. Org B: store B1.

    Users: a_admin (org_admin), single (A1), multi (A1 + A3), b_user (B1).
    """
    assert make_url(TEST_DATABASE_URL).database.endswith("_test"), \
        "refusing to drop tables in a database whose name does not end in _test"
    engine = create_async_engine(TEST_DATABASE_URL)
    async with engine.begin() as conn:
        # Tables from other suites' migrations (and sensor_occupancy, dropped by 0016) have FKs that block drop_all.
        await conn.execute(text(
            "DROP TABLE IF EXISTS daily_footfall_aggregates, aggregation_jobs, sensor_occupancy"))
        await conn.run_sync(Base.metadata.drop_all)
        await conn.run_sync(Base.metadata.create_all)
    sessions = async_sessionmaker(engine, expire_on_commit=False)
    async with sessions() as s:
        org_a, org_b = Organization(name="A"), Organization(name="B")
        s.add_all([org_a, org_b])
        await s.flush()
        st = {
            "A1": Store(organization_id=org_a.id, name="A1", country_code="KW"),
            "A2": Store(organization_id=org_a.id, name="A2", country_code="KW"),
            "A3": Store(organization_id=org_a.id, name="A3", country_code="IN", is_active=False),
            "B1": Store(organization_id=org_b.id, name="B1", country_code="KW"),
        }
        s.add_all(st.values())
        await s.flush()

        def user(org, name, role="store_user"):
            return User(organization_id=org.id, name=name, email=f"{name}@x.com", password_hash="h", role=role)
        us = {
            "a_admin": user(org_a, "a_admin", "org_admin"),
            "single": user(org_a, "single"),
            "multi": user(org_a, "multi"),
            "b_admin": user(org_b, "b_admin", "org_admin"),
            "b_user": user(org_b, "b_user"),
        }
        s.add_all(us.values())
        await s.flush()
        s.add_all([
            UserStoreAccess(user_id=us["single"].id, store_id=st["A1"].id),
            UserStoreAccess(user_id=us["multi"].id, store_id=st["A1"].id),
            UserStoreAccess(user_id=us["multi"].id, store_id=st["A3"].id),
            UserStoreAccess(user_id=us["b_user"].id, store_id=st["B1"].id),
        ])
        await s.commit()
    ids = {k: v.id for k, v in {**st, **us}.items()}
    ids["org_a"], ids["org_b"] = org_a.id, org_b.id
    try:
        yield sessions, ids
    finally:
        await engine.dispose()


def as_user(ids, name, role="store_user", org="org_a"):
    return {"id": ids[name], "role": role, "organization_id": ids[org]}


async def access(sessions, user_id):
    async with sessions() as s:
        return sorted((await s.execute(
            select(UserStoreAccess.store_id).where(UserStoreAccess.user_id == user_id)
        )).scalars().all())


@pytest.fixture
def admin_api(seeded, monkeypatch):
    sessions, ids = seeded
    monkeypatch.setattr(platform_admin, "AsyncSessionLocal", sessions)
    return sessions, ids


@integration
@pytest.mark.asyncio
async def test_platform_admin_lists_stores_with_countries_and_users_with_store_ids(admin_api):
    sessions, ids = admin_api
    stores = (await platform_admin.list_organization_stores(ids["org_a"], ADMIN))["stores"]
    assert {(s["name"], s["country_code"], s["is_active"]) for s in stores} == {
        ("A1", "KW", True), ("A2", "KW", True), ("A3", "IN", False)}

    users = {u["name"]: u for u in (await platform_admin.list_organization_managers(ids["org_a"], ADMIN))["managers"]}
    assert set(users) == {"a_admin", "single", "multi"}  # nothing from org B
    assert users["single"]["store_ids"] == [ids["A1"]]
    assert users["multi"]["store_ids"] == sorted([ids["A1"], ids["A3"]])
    assert users["a_admin"]["store_ids"] == []


@integration
@pytest.mark.asyncio
async def test_create_user_with_multiple_stores_and_refuse_other_orgs_store(admin_api):
    sessions, ids = admin_api
    req = lambda name, store_ids: ManagerCreateRequest(  # noqa: E731
        name=name, email=f"{name}@x.com", password="Passw0rd!", role="store_user", store_ids=store_ids)

    res = await platform_admin.create_organization_manager(ids["org_a"], req("new", [ids["A1"], ids["A2"]]), ADMIN)
    assert await access(sessions, res["manager"]["id"]) == sorted([ids["A1"], ids["A2"]])

    for bad in ([ids["A1"], ids["B1"]], [ids["A3"]], [ids["A1"], ids["A1"]], []):
        with pytest.raises(HTTPException) as exc:
            await platform_admin.create_organization_manager(ids["org_a"], req("bad", bad), ADMIN)
        assert exc.value.status_code == 422
    async with sessions() as s:
        assert (await s.execute(select(User).where(User.email == "bad@x.com"))).first() is None


@integration
@pytest.mark.asyncio
async def test_edit_store_access(admin_api):
    sessions, ids = admin_api

    async def put(user, store_ids):
        return await platform_admin.update_manager_stores(ids[user], ManagerStoresRequest(store_ids=store_ids), ADMIN)

    await put("single", [ids["A1"], ids["A2"]])
    assert await access(sessions, ids["single"]) == sorted([ids["A1"], ids["A2"]])

    # Cross-organization, newly added inactive store, and org admins are all refused without changes.
    for user, store_ids in (("single", [ids["B1"]]), ("single", [ids["A1"], ids["A3"]]), ("a_admin", [ids["A1"]])):
        with pytest.raises(HTTPException) as exc:
            await put(user, store_ids)
        assert exc.value.status_code == 422
    assert await access(sessions, ids["single"]) == sorted([ids["A1"], ids["A2"]])
    assert await access(sessions, ids["a_admin"]) == []

    # A store deactivated after assignment may be kept while other stores change.
    await put("multi", [ids["A2"], ids["A3"]])
    assert await access(sessions, ids["multi"]) == sorted([ids["A2"], ids["A3"]])

    async with sessions() as s:
        logs = (await s.execute(select(ActivityLog).where(ActivityLog.action == "user_store_access"))).scalars().all()
    assert len(logs) == 2 and all(log.organization_id == ids["org_a"] for log in logs)


@integration
@pytest.mark.asyncio
async def test_edit_store_country(admin_api):
    sessions, ids = admin_api
    res = await platform_admin.update_store(ids["A2"], StoreUpdateRequest(country_code="in", location=" "), ADMIN)
    assert (res["store"]["country_code"], res["store"]["location"]) == ("IN", None)
    async with sessions() as s:
        [log] = (await s.execute(select(ActivityLog).where(ActivityLog.action == "store_update"))).scalars().all()
    assert log.details["changes"]["country_code"] == {"from": "KW", "to": "IN"}
    with pytest.raises(HTTPException) as exc:
        await platform_admin.update_store(999999, StoreUpdateRequest(name="Nope"), ADMIN)
    assert exc.value.status_code == 404


@integration
@pytest.mark.asyncio
async def test_org_admin_directory_is_isolated_to_their_organization(seeded):
    sessions, ids = seeded
    async with sessions() as db:
        a = await account.directory(as_user(ids, "a_admin", "org_admin"), db)
        b = await account.directory(as_user(ids, "b_admin", "org_admin", "org_b"), db)
    assert (a["organization"], b["organization"]) == ("A", "B")
    assert [s["name"] for s in a["stores"]] == ["A3", "A1", "A2"]  # grouped by country (IN, KW), then name
    assert {u["name"] for u in a["users"]} == {"a_admin", "multi", "single"}
    assert next(u for u in a["users"] if u["name"] == "multi")["store_ids"] == sorted([ids["A1"], ids["A3"]])
    assert [s["name"] for s in b["stores"]] == ["B1"]
    assert {u["name"] for u in b["users"]} == {"b_admin", "b_user"}
    assert ids["B1"] not in {sid for u in a["users"] for sid in u["store_ids"]}


@integration
@pytest.mark.asyncio
async def test_store_users_see_active_assigned_stores_and_org_admins_see_all(seeded):
    sessions, ids = seeded
    async with sessions() as db:
        multi = await stores_router.get_stores(as_user(ids, "multi"), db)
        admin = await stores_router.get_stores(as_user(ids, "a_admin", "org_admin"), db)
    assert [s["name"] for s in multi] == ["A1"]  # A3 is assigned but inactive
    assert multi[0]["country_code"] == "KW"
    assert [(s["name"], s["is_active"]) for s in admin] == [("A1", True), ("A2", True), ("A3", False)]


# --- migration 0018 on a pre-0018 schema ---

LEGACY_SCHEMA = """
CREATE TABLE stores (id SERIAL PRIMARY KEY, organization_id INTEGER NOT NULL, name VARCHAR(255) NOT NULL,
                     is_active BOOLEAN NOT NULL DEFAULT true);
CREATE TABLE user_store_access (user_id INTEGER, store_id INTEGER REFERENCES stores (id),
                                PRIMARY KEY (user_id, store_id));
INSERT INTO stores (organization_id, name) VALUES (1, 'Avenues'), (1, 'Marina'), (2, 'Other');
INSERT INTO user_store_access VALUES (10, 1), (10, 2), (11, 3);
"""


async def _raw_connection():
    import asyncpg
    return await asyncpg.connect(make_url(TEST_DATABASE_URL).set(drivername="postgresql").render_as_string(False))


async def _migrated_schema(schema, apply):
    import asyncpg
    conn = await _raw_connection()
    try:
        await conn.execute(f"DROP SCHEMA IF EXISTS {schema} CASCADE; CREATE SCHEMA {schema}; SET search_path TO {schema}")
        await conn.execute(LEGACY_SCHEMA)
        for _ in range(2):  # idempotent
            await apply(conn)
        state = {
            "stores": [tuple(r) for r in await conn.fetch("SELECT id, country_code FROM stores ORDER BY id")],
            "access": [tuple(r) for r in await conn.fetch("SELECT * FROM user_store_access ORDER BY 1, 2")],
            "nullable": await conn.fetchval(
                "SELECT is_nullable FROM information_schema.columns "
                "WHERE table_schema = $1 AND table_name = 'stores' AND column_name = 'country_code'", schema),
            "indexes": sorted(await conn.fetch(
                "SELECT indexname FROM pg_indexes WHERE schemaname = $1 AND indexname LIKE 'ix_%'", schema)),
        }
        for bad in ("NULL", "'kw'"):
            with pytest.raises(asyncpg.IntegrityConstraintViolationError):
                await conn.execute(f"INSERT INTO stores (organization_id, name, country_code) VALUES (1, 'x', {bad})")
        return state
    finally:
        await conn.execute(f"DROP SCHEMA IF EXISTS {schema} CASCADE")
        await conn.close()


@integration
@pytest.mark.asyncio
async def test_migration_file_backfills_kw_then_enforces_constraints():
    async def run_file(conn):
        await conn.execute(MIGRATION_SQL)

    from_file = await _migrated_schema("mig0018_file", run_file)
    assert from_file["stores"] == [(1, "KW"), (2, "KW"), (3, "KW")]
    assert from_file["access"] == [(10, 1), (10, 2), (11, 3)]  # store access untouched
    assert from_file["nullable"] == "NO"
    assert [r[0] for r in from_file["indexes"]] == ["ix_stores_org_country", "ix_user_store_access_store_id"]


@integration
@pytest.mark.asyncio
async def test_migration_file_is_a_no_op_on_a_fresh_create_all_schema(seeded):
    sessions, ids = seeded
    conn = await _raw_connection()
    try:
        await conn.execute(MIGRATION_SQL)
    finally:
        await conn.close()
    async with sessions() as s:
        assert (await s.get(Store, ids["A3"])).country_code == "IN"  # backfill touched only NULLs


@integration
@pytest.mark.asyncio
async def test_delete_organization_removes_only_its_data(admin_api):
    sessions, ids = admin_api
    from app.schemas import OrganizationDeleteRequest
    from app.models import Sensor
    reading = """INSERT INTO sensor_line_readings (sensor_id, line_id, line_name, line_uuid, individuals_in,
        individuals_out, male_in, male_out, female_in, female_out, group_in, group_out, children_in, children_out,
        age_dist, recorded_at, received_at, is_correction, source_event_id)
        VALUES (:s, 1, 'Door', 'l1', 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, ARRAY[0,0,0,0,0,0,0,0], now(), now(), false, 'e1')"""
    async with sessions() as s:
        statements = (Path(__file__).resolve().parent.parent / "migrations" / "0012_daily_footfall_aggregates.sql").read_text()
        for stmt in statements.split(";"):
            if stmt.strip():
                await s.execute(text(stmt))
        sa, sb = Sensor(store_id=ids["A1"], serial_number="SA", name="SA"), Sensor(store_id=ids["B1"], serial_number="SB", name="SB")
        s.add_all([sa, sb])
        await s.flush()
        for sid in (sa.id, sb.id):
            await s.execute(text(reading), {"s": sid})
            await s.execute(text("INSERT INTO daily_footfall_aggregates (sensor_id, line_uuid, local_date, line_id, line_name) "
                                 "VALUES (:s, 'l1', CURRENT_DATE, 1, 'Door')"), {"s": sid})
        await s.commit()
        sa_id, sb_id = sa.id, sb.id

    with pytest.raises(HTTPException) as exc:
        await platform_admin.delete_organization(ids["org_a"], OrganizationDeleteRequest(confirm_name="a"), ADMIN)
    assert exc.value.status_code == 422

    await platform_admin.delete_organization(ids["org_a"], OrganizationDeleteRequest(confirm_name="A"), ADMIN)

    async with sessions() as s:
        count = lambda sql: s.execute(text(sql))  # noqa: E731
        for table, col in [("daily_footfall_aggregates", "sensor_id"), ("sensor_line_readings", "sensor_id"),
                           ("sensors", "id")]:
            left = (await count(f"SELECT array_agg({col} ORDER BY {col}) FROM {table}")).scalar()
            assert set(left) == {sb_id}, table
        assert (await count("SELECT array_agg(name) FROM organizations")).scalar() == ["B"]
        assert sorted((await count("SELECT array_agg(name) FROM users")).scalar()) == ["b_admin", "b_user"]
        assert (await count("SELECT array_agg(name) FROM stores")).scalar() == ["B1"]
        assert (await count("SELECT count(*) FROM user_store_access")).scalar() == 1
        assert sa_id != sb_id


# --- last sign-in, activity log access, sensor list, service provider ---

async def log(sessions, ids, user, action="login", org="org_a", **extra):
    async with sessions() as s:
        s.add(ActivityLog(organization_id=ids[org], user_id=user and ids[user], action=action, details={}, **extra))
        await s.commit()


@integration
@pytest.mark.asyncio
async def test_last_login_is_the_latest_success_and_isolated(admin_api):
    sessions, ids = admin_api
    old, new = datetime(2026, 1, 1, tzinfo=timezone.utc), datetime(2026, 2, 1, tzinfo=timezone.utc)
    await log(sessions, ids, "single", created_at=new)
    await log(sessions, ids, "single", created_at=old)
    await log(sessions, ids, "multi", action="login_failed", created_at=new)
    await log(sessions, ids, "b_user", org="org_b", created_at=new)
    async with sessions() as db:
        users = (await account.directory(as_user(ids, "a_admin", "org_admin"), db))["users"]
    assert {u["name"]: u["last_login_at"] for u in users} == {"a_admin": None, "single": new, "multi": None}
    managers = (await platform_admin.list_organization_managers(ids["org_a"], ADMIN))["managers"]
    assert {u["name"]: u["last_login_at"] for u in managers}["single"] == new


@integration
@pytest.mark.asyncio
async def test_org_admin_logs_cover_own_org_only_even_when_filtered(seeded):
    sessions, ids = seeded
    await log(sessions, ids, "a_admin")
    await log(sessions, ids, "single")
    await log(sessions, ids, "single", action="report_export")
    await log(sessions, ids, "b_user", org="org_b")

    async def names(user_id=None, action=None):
        async with sessions() as db:
            page = await account.activity_logs(50, 0, user_id, action, as_user(ids, "a_admin", "org_admin"), db)
        assert page["total"] == len(page["logs"])
        return [(e["user_name"], e["action"]) for e in page["logs"]]

    assert sorted(await names()) == [("a_admin", "login"), ("single", "login"), ("single", "report_export")]
    assert await names(user_id=ids["a_admin"]) == [("a_admin", "login")]  # their own activity
    assert await names(user_id=ids["single"], action="report_export") == [("single", "report_export")]
    assert await names(user_id=ids["b_user"]) == []  # another organization's user id reveals nothing


@integration
@pytest.mark.asyncio
async def test_platform_admin_sees_org_admin_activity_across_orgs_not_store_users(admin_api):
    sessions, ids = admin_api
    await log(sessions, ids, "a_admin")
    await log(sessions, ids, "b_admin", org="org_b")
    await log(sessions, ids, "single")
    await log(sessions, ids, None, action="store_update")

    async def names(org=None, action=None):
        page = await platform_admin.org_admin_activity_logs(org, action, 50, 0, ADMIN)
        return sorted((e["organization_name"], e["user_name"]) for e in page["logs"])

    assert await names() == [("A", "a_admin"), ("B", "b_admin")]
    assert await names(ids["org_a"]) == [("A", "a_admin")]
    assert await names(action="report_export") == []


def test_tenant_tokens_cannot_open_platform_logs():
    from app.auth.auth import create_access_token
    for role in ("org_admin", "store_user"):
        with pytest.raises(HTTPException) as exc:
            asyncio.run(platform_admin.get_current_platform_admin(create_access_token(1, role)))
        assert exc.value.status_code == 403
    [route] = [r for r in platform_admin.router.routes if r.path == "/platform-admin/activity-logs"]
    assert platform_admin.get_current_platform_admin in [d.call for d in route.dependant.dependencies]


@integration
@pytest.mark.asyncio
async def test_sensor_list_separates_last_contact_from_last_count(seeded):
    from app.models import Sensor, SensorLineReading
    sessions, ids = seeded
    now = datetime.now(timezone.utc).replace(microsecond=0)
    counts = dict(line_id=1, line_name="Door", line_uuid="l1", individuals_in=1, individuals_out=0, male_in=0,
                  male_out=0, female_in=0, female_out=0, group_in=0, group_out=0)
    async with sessions() as s:
        a = Sensor(store_id=ids["A1"], serial_number="SA", name="SA", last_seen_at=now)
        s.add_all([a, Sensor(store_id=ids["A2"], serial_number="SN", name="SN"),
                   Sensor(store_id=ids["B1"], serial_number="SB", name="SB")])
        await s.flush()
        s.add_all([SensorLineReading(sensor_id=a.id, recorded_at=now - timedelta(hours=h), is_correction=c, **counts)
                   for h, c in ((3, False), (2, False), (1, True))])  # the correction row is not a visitor count
        await s.commit()
    async with sessions() as db:
        rows = {r["name"]: r for r in await sensors_router.get_sensors(as_user(ids, "a_admin", "org_admin"), db)}
        own = await sensors_router.get_sensors(as_user(ids, "single"), db)
    assert set(rows) == {"SA", "SN"} and [r["name"] for r in own] == ["SA"]
    assert (rows["SA"]["status"], rows["SA"]["last_seen_at"]) == ("online", now.isoformat())
    assert datetime.fromisoformat(rows["SA"]["last_reading_at"]) == now - timedelta(hours=2)
    assert (rows["SN"]["last_seen_at"], rows["SN"]["last_reading_at"]) == (None, None)


def test_service_provider_email_is_validated_and_normalized():
    ok = ServiceProviderRequest(service_provider_name="  Acme ", service_provider_email=" Help@Acme.COM ")
    assert (ok.service_provider_name, ok.service_provider_email) == ("Acme", "help@acme.com")
    blank = ServiceProviderRequest(service_provider_name="", service_provider_email=" ")
    assert (blank.service_provider_name, blank.service_provider_email) == (None, None)
    with pytest.raises(ValidationError):
        ServiceProviderRequest(service_provider_name="Acme", service_provider_email="not-an-email")


@integration
@pytest.mark.asyncio
async def test_service_provider_is_stored_audited_and_shown_on_the_profile(admin_api):
    sessions, ids = admin_api
    sql = (Path(__file__).resolve().parent.parent / "migrations" / "0019_service_provider.sql").read_text()
    conn = await _raw_connection()
    try:  # from the pre-0019 schema, and safe to repeat
        await conn.execute("ALTER TABLE organizations DROP COLUMN service_provider_name, DROP COLUMN service_provider_email")
        await conn.execute(sql)
        await conn.execute(sql)
    finally:
        await conn.close()
    req = ServiceProviderRequest(service_provider_name="Acme", service_provider_email="help@acme.com")
    await platform_admin.update_service_provider(ids["org_a"], req, ADMIN)
    async with sessions() as db:
        assert (await account.profile(as_user(ids, "single"), db))["service_provider"] == {"name": "Acme", "email": "help@acme.com"}
        assert (await account.profile(as_user(ids, "b_user", org="org_b"), db))["service_provider"] == {"name": None, "email": None}
        [entry] = (await db.execute(select(ActivityLog).where(ActivityLog.action == "organization_provider"))).scalars().all()
    assert entry.organization_id == ids["org_a"] and entry.details["service_provider_name"] == {"from": None, "to": "Acme"}
    with pytest.raises(HTTPException) as exc:
        await platform_admin.update_service_provider(999999, req, ADMIN)
    assert exc.value.status_code == 404
