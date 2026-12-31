"""Per-sensor HTTP Basic authentication for POST /sensors/vs125/device-webhook.

Three layers:
  * unit tests for header parsing and token generation (always run);
  * endpoint tests with a mocked database session (always run) covering every
    authentication/authorization outcome - these stop before any write;
  * integration tests against an isolated PostgreSQL database for the paths
    that write rows (ingestion, duplicates, credential CLI, /ingest). They run
    only when TEST_DATABASE_URL is set, and the database name must end in
    "_test" because every test drops and recreates all tables:

    TEST_DATABASE_URL=postgresql+asyncpg://user:pass@127.0.0.1:5433/peoplecounting_vs125_test
"""
import base64
import logging
import os
import re
from types import SimpleNamespace

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from sqlalchemy import func, select, update
from sqlalchemy.engine import make_url
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.database import Base
from app.main import app
from app.models import (
    Organization, Sensor, SensorIngestCredential, SensorLineReading, Store,
)
from app.routers import vs125_router
from app.services.vs125_service import (
    generate_ingest_token, hash_ingest_token, parse_basic_auth,
)
from manage_sensor_ingest_credentials import (
    create_credential, list_credentials, revoke_credentials,
)

WEBHOOK = "/sensors/vs125/device-webhook"
INGEST = "/sensors/vs125/ingest"
TEST_DATABASE_URL = os.getenv("TEST_DATABASE_URL")


def basic(username: str, password: str) -> dict[str, str]:
    raw = base64.b64encode(f"{username}:{password}".encode()).decode()
    return {"Authorization": f"Basic {raw}"}


def report(serial: str | None, *, start="2026-12-01T10:00:00+03:00",
           end="2026-12-01T10:05:00+03:00", people_in=5) -> dict:
    """A VS125 periodic report in the existing Milesight payload format."""
    payload = {
        "time_info": {"start_time": start, "end_time": end},
        "line_periodic_data": [{
            "line": 1, "line_name": "Door", "line_uuid": "line-1",
            "total": {"in": people_in, "out": 2, "male_in": 3, "male_out": 1,
                      "female_in": 2, "female_out": 1},
            "group": {"in": 1, "out": 0},
            "children": {"in": 0, "out": 0},
            "total_age": [{"range": "age_19_27", "in": 4}],
        }],
    }
    if serial is not None:
        payload["device_info"] = {"device_sn": serial, "ip_address": "10.0.0.9",
                                  "firmware_version": "fw-2"}
    return payload


TEST_EVENT = {"event": "test"}


# --- unit -------------------------------------------------------------------

def test_parse_basic_auth_valid_and_password_with_colon():
    assert parse_basic_auth(basic("SN-A", "tok")["Authorization"]) == ("SN-A", "tok")
    assert parse_basic_auth(basic("SN-A", "a:b")["Authorization"]) == ("SN-A", "a:b")


@pytest.mark.parametrize("header", [
    None, "", "Bearer abc", "Basic", "Basic !!!notbase64",
    "Basic " + base64.b64encode(b"no-colon").decode(),
    "Basic " + base64.b64encode(b":password-only").decode(),
    "Basic " + base64.b64encode(b"user:").decode(),
    "Basic " + base64.b64encode(b"\xff\xfe:x").decode(),
])
def test_parse_basic_auth_rejects_malformed(header):
    assert parse_basic_auth(header) is None


def test_generated_password_is_49_url_safe_chars_and_unique():
    tokens = {generate_ingest_token() for _ in range(200)}
    assert len(tokens) == 200
    assert all(re.fullmatch(r"vs125_[A-Za-z0-9_-]{43}", t) for t in tokens)


# --- endpoint tests with a mocked database ----------------------------------

class FakeResult:
    def __init__(self, rows):
        self._rows = rows

    def one_or_none(self):
        return self._rows[0] if self._rows else None

    def scalars(self):
        return self

    def all(self):
        return list(self._rows)


class FakeDB:
    """Stands in for AsyncSession for the two authentication queries.

    Dispatches on the bound parameter of each statement: a serial-number lookup
    returns the sensor row, a sensor-id lookup returns that sensor's
    non-revoked credential hashes. Any other statement (a write) fails the test.
    """

    def __init__(self, sensors, credentials):
        self.sensors = sensors          # serial -> SimpleNamespace row
        self.credentials = credentials  # list of (sensor_id, token_hash, revoked)

    async def execute(self, statement):
        params = statement.compile().params
        if "serial_number_1" in params:
            row = self.sensors.get(params["serial_number_1"])
            return FakeResult([row] if row else [])
        if "sensor_id_1" in params:
            return FakeResult([h for sid, h, revoked in self.credentials
                               if sid == params["sensor_id_1"] and not revoked])
        raise AssertionError(f"unexpected statement in auth-only test: {statement}")


def sensor_row(sensor_id, serial, *, enabled=True, store=True, org=True, term=(None, None)):
    return SimpleNamespace(id=sensor_id, serial_number=serial, is_enabled=enabled,
                           license_start_date=term[0], license_end_date=term[1],
                           store_active=store, organization_active=org)


TOKEN_A, TOKEN_A2, TOKEN_B, TOKEN_REVOKED = (generate_ingest_token() for _ in range(4))


@pytest_asyncio.fixture
async def mocked():
    """Sensor 1 = SN-A (two active credentials + one revoked), sensor 2 = SN-B."""
    db = FakeDB(
        sensors={"SN-A": sensor_row(1, "SN-A"), "SN-B": sensor_row(2, "SN-B")},
        credentials=[(1, hash_ingest_token(TOKEN_A), False),
                     (1, hash_ingest_token(TOKEN_A2), False),
                     (1, hash_ingest_token(TOKEN_REVOKED), True),
                     (2, hash_ingest_token(TOKEN_B), False)],
    )

    async def override_get_db():
        yield db

    app.dependency_overrides[vs125_router.get_db] = override_get_db
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://testserver") as c:
        yield SimpleNamespace(client=c, db=db)
    app.dependency_overrides.pop(vs125_router.get_db, None)


@pytest.mark.asyncio
async def test_valid_basic_auth_test_event_returns_original_response(mocked):
    r = await mocked.client.post(WEBHOOK, json=TEST_EVENT, headers=basic("SN-A", TOKEN_A))
    assert r.status_code == 200
    assert r.json() == {"status": "ok", "message": "test received", "periodic_records_saved": 0}


@pytest.mark.asyncio
@pytest.mark.parametrize("headers", [{}, {"Authorization": "Bearer x"}])
async def test_missing_basic_auth(mocked, headers):
    r = await mocked.client.post(WEBHOOK, json=TEST_EVENT, headers=headers)
    assert r.status_code == 401
    assert r.json()["detail"] == "Basic authentication required"
    assert r.headers["www-authenticate"] == "Basic"


@pytest.mark.asyncio
@pytest.mark.parametrize("username,password", [
    ("SN-A", "vs125_" + "x" * 43),       # invalid password
    ("SN-UNKNOWN", TOKEN_A),             # unknown serial number
    ("SN-A", TOKEN_REVOKED),             # revoked credential
    ("SN-A", TOKEN_B),                   # credential belongs to sensor B
    ("SN-B", TOKEN_A),                   # credential belongs to sensor A
])
async def test_invalid_credentials_return_401(mocked, username, password):
    r = await mocked.client.post(WEBHOOK, json=report(username), headers=basic(username, password))
    assert r.status_code == 401
    assert r.json()["detail"] == "Invalid credentials"


@pytest.mark.asyncio
async def test_malformed_basic_header_returns_401(mocked):
    r = await mocked.client.post(WEBHOOK, json=TEST_EVENT, headers={"Authorization": "Basic !!!"})
    assert r.status_code == 401 and r.json()["detail"] == "Invalid credentials"


@pytest.mark.asyncio
@pytest.mark.parametrize("flags", [
    {"enabled": False}, {"store": False}, {"org": False},
])
async def test_disabled_sensor_store_or_org_returns_403(mocked, flags):
    mocked.db.sensors["SN-A"] = sensor_row(1, "SN-A", **flags)
    r = await mocked.client.post(WEBHOOK, json=report("SN-A"), headers=basic("SN-A", TOKEN_A))
    assert r.status_code == 403


@pytest.mark.asyncio
async def test_disabled_sensor_with_wrong_password_is_still_401(mocked):
    mocked.db.sensors["SN-A"] = sensor_row(1, "SN-A", enabled=False)
    r = await mocked.client.post(WEBHOOK, json=TEST_EVENT, headers=basic("SN-A", TOKEN_B))
    assert r.status_code == 401


@pytest.mark.asyncio
@pytest.mark.parametrize("reported", ["SN-B", "", "sn-a", 12345])
async def test_payload_serial_mismatch_returns_403_before_any_write(mocked, reported):
    payload = report("SN-A")
    payload["device_info"]["device_sn"] = reported
    r = await mocked.client.post(WEBHOOK, json=payload, headers=basic("SN-A", TOKEN_A))
    assert r.status_code == 403  # FakeDB would raise on any write statement


@pytest.mark.asyncio
async def test_multiple_active_credentials_for_one_sensor(mocked):
    for token in (TOKEN_A, TOKEN_A2):
        r = await mocked.client.post(WEBHOOK, json=TEST_EVENT, headers=basic("SN-A", token))
        assert r.status_code == 200


@pytest.mark.asyncio
async def test_no_raw_password_in_logs(mocked, caplog):
    caplog.set_level(logging.DEBUG)
    good, wrong = basic("SN-A", TOKEN_A), basic("SN-A", TOKEN_B)
    await mocked.client.post(WEBHOOK, json=TEST_EVENT, headers=good)
    await mocked.client.post(WEBHOOK, json=TEST_EVENT, headers=wrong)
    mismatch = report("SN-A")
    mismatch["device_info"]["device_sn"] = "SN-B"
    await mocked.client.post(WEBHOOK, json=mismatch, headers=good)
    assert caplog.records, "expected the handler to log something"
    for secret in (TOKEN_A, TOKEN_B, good["Authorization"], wrong["Authorization"],
                   good["Authorization"].split()[1], hash_ingest_token(TOKEN_A)):
        assert secret not in caplog.text


@pytest.mark.asyncio
async def test_ingest_endpoint_without_token_still_401(mocked):
    r = await mocked.client.post(INGEST, json={"line_periodic_total_data": []},
                                 headers={"Idempotency-Key": "k1"})
    assert r.status_code == 401 and r.json()["detail"] == "Invalid sensor token"


# --- integration tests against an isolated database -------------------------

requires_db = pytest.mark.skipif(not TEST_DATABASE_URL, reason="TEST_DATABASE_URL not set")


@pytest_asyncio.fixture
async def env():
    assert make_url(TEST_DATABASE_URL).database.endswith("_test"), \
        "refusing to drop tables in a database whose name does not end in _test"
    engine = create_async_engine(TEST_DATABASE_URL)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.drop_all)
        await conn.run_sync(Base.metadata.create_all)
    sessions = async_sessionmaker(engine, expire_on_commit=False)

    async with sessions() as db:
        org = Organization(name="Org")
        db.add(org)
        await db.flush()
        store_a = Store(organization_id=org.id, name="Store A", country_code="KW")
        store_b = Store(organization_id=org.id, name="Store B", country_code="KW")
        db.add_all([store_a, store_b])
        await db.flush()
        sensor_a = Sensor(store_id=store_a.id, name="A", serial_number="SN-A")
        sensor_b = Sensor(store_id=store_b.id, name="B", serial_number="SN-B")
        db.add_all([sensor_a, sensor_b])
        await db.flush()
        token_a, token_b = generate_ingest_token(), generate_ingest_token()
        db.add_all([
            SensorIngestCredential(sensor_id=sensor_a.id, serial_number="SN-A",
                                   token_hash=hash_ingest_token(token_a)),
            SensorIngestCredential(sensor_id=sensor_b.id, serial_number="SN-B",
                                   token_hash=hash_ingest_token(token_b)),
        ])
        await db.commit()
        ids = {"a": sensor_a.id, "b": sensor_b.id, "store_b": store_b.id}

    async def override_get_db():
        async with sessions() as session:
            yield session

    app.dependency_overrides[vs125_router.get_db] = override_get_db
    client = AsyncClient(transport=ASGITransport(app=app), base_url="http://testserver")
    try:
        yield SimpleNamespace(client=client, sessions=sessions, ids=ids,
                              token_a=token_a, token_b=token_b)
    finally:
        await client.aclose()
        app.dependency_overrides.pop(vs125_router.get_db, None)
        await engine.dispose()


async def count_readings(env, key):
    async with env.sessions() as db:
        return (await db.execute(
            select(func.count()).select_from(SensorLineReading)
            .where(SensorLineReading.sensor_id == env.ids[key])
        )).scalar_one()


@requires_db
@pytest.mark.asyncio
async def test_successful_ingestion_is_stored_against_authenticated_sensor(env):
    c = env.client
    ra = await c.post(WEBHOOK, json=report("SN-A"), headers=basic("SN-A", env.token_a))
    rb = await c.post(WEBHOOK, json=report("SN-B", people_in=7), headers=basic("SN-B", env.token_b))
    assert ra.status_code == 200 and rb.status_code == 200
    assert ra.json()["sensor_id"] == env.ids["a"] and rb.json()["sensor_id"] == env.ids["b"]
    assert set(ra.json()) == {"status", "periodic_records_saved", "periodic_lines_received",
                              "active_lines", "ignored_lines", "sensor_id",
                              "region_records_saved", "device_info_saved", "configuration_saved"}
    assert await count_readings(env, "a") == 1 and await count_readings(env, "b") == 1

    async with env.sessions() as db:
        row = (await db.execute(select(SensorLineReading)
                                .where(SensorLineReading.sensor_id == env.ids["b"]))).scalar_one()
        sensor_b = await db.get(Sensor, env.ids["b"])
    # Parsing/aggregation unchanged: non-male people are counted as female.
    assert (row.individuals_in, row.male_in, row.female_in, row.group_in) == (7, 3, 4, 1)
    assert row.age_dist == [0, 0, 4, 0, 0, 0, 0, 0]
    assert sensor_b.status == "online" and sensor_b.last_seen_at is not None
    assert sensor_b.serial_number == "SN-B" and sensor_b.ip_address == "10.0.0.9"


@requires_db
@pytest.mark.asyncio
async def test_payload_without_device_sn_is_accepted(env):
    r = await env.client.post(WEBHOOK, json=report(None), headers=basic("SN-A", env.token_a))
    assert r.status_code == 200 and r.json()["periodic_records_saved"] == 1


@requires_db
@pytest.mark.asyncio
async def test_duplicate_report_is_not_stored_twice(env):
    c, h = env.client, basic("SN-A", env.token_a)
    assert (await c.post(WEBHOOK, json=report("SN-A"), headers=h)).json()["periodic_records_saved"] == 1
    again = await c.post(WEBHOOK, json=report("SN-A"), headers=h)
    assert again.status_code == 200 and again.json()["periodic_records_saved"] == 0
    assert await count_readings(env, "a") == 1


@requires_db
@pytest.mark.asyncio
async def test_cli_create_keeps_old_credential_valid_then_explicit_revoke(env):
    c = env.client
    async with env.sessions() as db:
        serial, new_id, new_token = await create_credential(db, env.ids["a"])
    assert serial == "SN-A" and len(new_token) == 49

    # Both the old and the new credential work after creation.
    assert (await c.post(WEBHOOK, json=TEST_EVENT, headers=basic("SN-A", env.token_a))).status_code == 200
    assert (await c.post(WEBHOOK, json=TEST_EVENT, headers=basic("SN-A", new_token))).status_code == 200

    async with env.sessions() as db:
        _, creds = await list_credentials(db, env.ids["a"])
        old_id = next(cr.id for cr in creds if cr.id != new_id)
        assert await revoke_credentials(db, env.ids["a"], old_id) == 1

    assert (await c.post(WEBHOOK, json=TEST_EVENT, headers=basic("SN-A", env.token_a))).status_code == 401
    assert (await c.post(WEBHOOK, json=TEST_EVENT, headers=basic("SN-A", new_token))).status_code == 200
    # Sensor B is unaffected by sensor A's revocation.
    assert (await c.post(WEBHOOK, json=TEST_EVENT, headers=basic("SN-B", env.token_b))).status_code == 200


@requires_db
@pytest.mark.asyncio
async def test_credential_serial_number_always_matches_its_sensor(env):
    async with env.sessions() as db:
        _, new_id, _ = await create_credential(db, env.ids["a"])
        assert (await db.get(SensorIngestCredential, new_id)).serial_number == "SN-A"

    # The composite FK rejects a credential carrying another sensor's serial.
    async with env.sessions() as db:
        db.add(SensorIngestCredential(sensor_id=env.ids["a"], serial_number="SN-B",
                                      token_hash=hash_ingest_token(generate_ingest_token())))
        with pytest.raises(IntegrityError):
            await db.commit()

    # Correcting a sensor's serial cascades to its credentials.
    async with env.sessions() as db:
        await db.execute(update(Sensor).where(Sensor.id == env.ids["a"]).values(serial_number="SN-A2"))
        await db.commit()
        serials = (await db.execute(
            select(SensorIngestCredential.serial_number)
            .where(SensorIngestCredential.sensor_id == env.ids["a"])
        )).scalars().all()
    assert serials and set(serials) == {"SN-A2"}


@requires_db
@pytest.mark.asyncio
async def test_inactive_store_rejected_against_real_db(env):
    async with env.sessions() as db:
        await db.execute(update(Store).where(Store.id == env.ids["store_b"]).values(is_active=False))
        await db.commit()
    rb = await env.client.post(WEBHOOK, json=report("SN-B"), headers=basic("SN-B", env.token_b))
    ra = await env.client.post(WEBHOOK, json=report("SN-A"), headers=basic("SN-A", env.token_a))
    assert rb.status_code == 403 and ra.status_code == 200
    assert await count_readings(env, "b") == 0


def ingest_body(people_in=4):
    return {"line_periodic_total_data": [{
        "line": 1, "line_name": "Door", "line_uuid": "line-1", "in": people_in, "out": 1,
        "male_in": 2, "male_out": 0, "female_in": 2, "female_out": 1,
        "group_in": 0, "group_out": 0,
    }]}


@requires_db
@pytest.mark.asyncio
async def test_ingest_endpoint_behavior_unchanged(env):
    c = env.client
    ok = await c.post(INGEST, json=ingest_body(),
                      headers={"X-Sensor-Token": env.token_a, "Idempotency-Key": "evt-1"})
    assert ok.status_code == 200
    assert ok.json() == {"status": "saved", "records_saved": 1, "duplicate": False}
    dup = await c.post(INGEST, json=ingest_body(),
                       headers={"X-Sensor-Token": env.token_a, "Idempotency-Key": "evt-1"})
    assert dup.json() == {"status": "saved", "records_saved": 0, "duplicate": True}
    bad = await c.post(INGEST, json=ingest_body(),
                       headers={"X-Sensor-Token": "vs125_" + "x" * 43, "Idempotency-Key": "evt-2"})
    assert bad.status_code == 401
    # /ingest keeps its token-only contract: no Basic auth or serial involved.
    assert await count_readings(env, "a") == 1
