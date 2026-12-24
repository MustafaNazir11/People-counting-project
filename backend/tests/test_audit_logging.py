"""Audit trail for platform-admin changes and failed logins (no database: a fake session records writes)."""
import asyncio
import json
from datetime import date
from types import SimpleNamespace

import pytest
from fastapi import HTTPException
from sqlalchemy.exc import IntegrityError

from app.models import ActivityLog, Organization, Sensor, Store, User
from app.routers import account, auth, platform_admin
from app.schemas import (
    ManagerCreateRequest, ManagerPasswordRequest, ManagerStatusRequest, OrganizationCreateRequest,
    OrganizationLicenseRequest, OrganizationStatusRequest, SensorCreateRequest, SensorStatusRequest,
    SensorUpdateRequest, StoreCreateRequest, StoreStatusRequest,
)

ADMIN = {"id": 7, "role": "platform_admin"}
SECRET = "S3cret-Passw0rd!"


class FakeResult:
    def __init__(self, value=None):
        self.value = value

    def scalar_one_or_none(self):
        return self.value

    def first(self):
        return self.value

    def scalars(self):
        return SimpleNamespace(all=lambda: self.value or [])


class FakeSession:
    """Just enough of AsyncSession: committed rows survive, rolled-back rows do not."""

    def __init__(self, objects=(), commit_error=None):
        self.objects = {(type(o), o.id): o for o in objects}
        self.pending, self.committed, self.commit_error = [], [], commit_error
        self._next_id = 100

    async def __aenter__(self):
        return self

    async def __aexit__(self, *exc):
        return False

    async def get(self, model, pk):
        return self.objects.get((model, pk))

    def add(self, obj):
        self.pending.append(obj)

    async def flush(self):
        for obj in self.pending:
            if not isinstance(obj, (tuple, ActivityLog)) and getattr(obj, "id", None) is None:
                self._next_id += 1
                obj.id = self._next_id

    async def execute(self, stmt):
        return FakeResult()

    async def delete(self, obj):
        self.pending.append(("delete", obj))

    async def refresh(self, obj):
        pass

    async def commit(self):
        if self.commit_error:
            raise self.commit_error
        await self.flush()
        self.committed += self.pending
        self.pending = []

    async def rollback(self):
        self.pending = []

    def audit(self):
        return [o for o in self.committed if isinstance(o, ActivityLog)]


def run(session, monkeypatch, coro_fn, *args):
    monkeypatch.setattr(platform_admin, "AsyncSessionLocal", lambda: session)
    return asyncio.run(coro_fn(*args))


def org(id=1, active=True):
    return Organization(id=id, name="Acme", is_active=active,
                        license_start_date=date(2026, 1, 1), license_end_date=date(2026, 12, 31))


def store(id=10, org_id=1, active=True):
    return Store(id=id, organization_id=org_id, name="Mall", location=None, country_code="KW", is_active=active)


def sensor(id=20, store_id=10, enabled=True):
    return Sensor(id=id, store_id=store_id, name="Door", serial_number="SN1", model="VS125",
                  firmware_version="1.0", ip_address="10.0.0.5", is_enabled=enabled, last_seen_at=None)


def user(id=30, org_id=1, active=True):
    return User(id=id, organization_id=org_id, name="Mona", email="mona@acme.com",
                password_hash="$2b$old-hash", role="store_user", is_active=active)


def only_entry(session, action):
    [entry] = session.audit()
    assert entry.action == action
    assert entry.user_id is None  # platform admins are not organization users
    d = entry.details
    assert (d["actor"], d["actor_id"]) == ("platform_admin", ADMIN["id"])
    return entry


def assert_no_secrets(session, *secrets):
    dumped = json.dumps([e.details for e in session.audit()], default=str)
    for s in secrets:
        assert s not in dumped


# --- platform-admin actions produce one audit row in the affected organization ---

def test_organization_create(monkeypatch):
    s = FakeSession()
    run(s, monkeypatch, platform_admin.create_organization, OrganizationCreateRequest(name=" Acme "), ADMIN)
    e = only_entry(s, "organization_create")
    assert e.organization_id == e.details["resource_id"] and e.details["name"] == "Acme"


def test_organization_status_and_license(monkeypatch):
    s = FakeSession([org()])
    run(s, monkeypatch, platform_admin.update_organization_status, 1, OrganizationStatusRequest(is_active=False), ADMIN)
    e = only_entry(s, "organization_status")
    assert e.organization_id == 1 and e.details["is_active"] == {"from": True, "to": False}

    s = FakeSession([org()])
    run(s, monkeypatch, platform_admin.update_organization_license, 1,
        OrganizationLicenseRequest(license_start_date="2026-01-01", license_end_date="2027-06-30"), ADMIN)
    e = only_entry(s, "organization_license")
    assert e.details["license_end_date"] == {"from": "2026-12-31", "to": "2027-06-30"}


def test_store_create_and_status(monkeypatch):
    s = FakeSession([org()])
    run(s, monkeypatch, platform_admin.create_organization_store, 1, StoreCreateRequest(name="Mall", country_code="KW"), ADMIN)
    e = only_entry(s, "store_create")
    assert (e.organization_id, e.details["resource_type"]) == (1, "store")

    s = FakeSession([org(id=2), store(org_id=2)])
    run(s, monkeypatch, platform_admin.update_store_status, 10, StoreStatusRequest(is_active=False), ADMIN)
    assert only_entry(s, "store_status").organization_id == 2


def test_user_create_never_logs_password(monkeypatch):
    s = FakeSession([org()])
    req = ManagerCreateRequest(name="Ali", email="ali@acme.com", password=SECRET, role="org_admin")
    run(s, monkeypatch, platform_admin.create_organization_manager, 1, req, ADMIN)
    e = only_entry(s, "user_create")
    assert e.organization_id == 1 and e.details["role"] == "org_admin"
    assert_no_secrets(s, SECRET, "password")


def test_user_status_and_password_reset(monkeypatch):
    s = FakeSession([org(), user()])
    run(s, monkeypatch, platform_admin.update_manager_status, 30, ManagerStatusRequest(is_active=False), ADMIN)
    assert only_entry(s, "user_status").details["is_active"] == {"from": True, "to": False}

    s = FakeSession([user()])
    run(s, monkeypatch, platform_admin.update_manager_password, 30, ManagerPasswordRequest(password=SECRET), ADMIN)
    e = only_entry(s, "password_reset")
    assert (e.organization_id, e.details["resource_id"]) == (1, 30)
    assert_no_secrets(s, SECRET, "$2b$", "hash")


def test_sensor_create_never_logs_ingest_token(monkeypatch):
    s = FakeSession([org(), store()])
    req = SensorCreateRequest(name="Door", store_id=10, serial_number="SN9", model="VS125")
    out = run(s, monkeypatch, platform_admin.create_sensor, 10, req, ADMIN)
    e = only_entry(s, "sensor_create")
    assert e.organization_id == 1 and e.details["serial_number"] == "SN9"
    assert_no_secrets(s, out["ingest_token"], "token")


def test_sensor_status_update_delete(monkeypatch):
    s = FakeSession([org(id=3), store(org_id=3), sensor()])
    run(s, monkeypatch, platform_admin.update_sensor_status, 20, SensorStatusRequest(is_enabled=False), ADMIN)
    assert only_entry(s, "sensor_status").organization_id == 3

    s = FakeSession([org(id=3), store(org_id=3), sensor()])
    run(s, monkeypatch, platform_admin.update_sensor, 20,
        SensorUpdateRequest(ip_address="10.0.0.9", name="Door"), ADMIN)  # name unchanged: not in the diff
    e = only_entry(s, "sensor_update")
    assert e.details["changes"] == {"ip_address": {"from": "10.0.0.5", "to": "10.0.0.9"}}

    s = FakeSession([org(id=3), store(org_id=3), sensor()])
    run(s, monkeypatch, platform_admin.delete_sensor, 20, ADMIN)
    assert only_entry(s, "sensor_delete").details["serial_number"] == "SN1"


def test_noop_sensor_update_is_not_logged(monkeypatch):
    s = FakeSession([store(), sensor()])
    run(s, monkeypatch, platform_admin.update_sensor, 20, SensorUpdateRequest(name="Door"), ADMIN)
    assert s.audit() == []


# --- failed actions are not logged as successful ---

def test_refused_sensor_delete_leaves_no_delete_entry(monkeypatch):
    s = FakeSession([store(), sensor()], commit_error=IntegrityError("x", {}, Exception()))
    with pytest.raises(HTTPException) as exc:
        run(s, monkeypatch, platform_admin.delete_sensor, 20, ADMIN)
    assert exc.value.status_code == 409 and s.audit() == [] and s.pending == []


def test_rejected_changes_are_not_logged(monkeypatch):
    s = FakeSession([org(active=False)])
    with pytest.raises(HTTPException):
        run(s, monkeypatch, platform_admin.create_organization_store, 1, StoreCreateRequest(name="Mall", country_code="KW"), ADMIN)
    s2 = FakeSession()
    with pytest.raises(HTTPException) as exc:
        run(s2, monkeypatch, platform_admin.update_manager_status, 99, ManagerStatusRequest(is_active=False), ADMIN)
    assert exc.value.status_code == 404
    assert s.audit() == [] and s.pending == [] and s2.audit() == []


# --- log_activity: actor fields are server-set ---

def test_log_activity_cannot_be_impersonated():
    s = FakeSession()
    asyncio.run(account.log_activity(s, {"id": 5, "organization_id": 1, "role": "store_user"}, "comparison_run",
                                     {"actor": "platform_admin", "actor_role": "org_admin", "sides": {}}))
    [e] = s.audit()
    assert (e.user_id, e.organization_id) == (5, 1)
    assert e.details == {"sides": {}, "actor": "user", "actor_role": "store_user"}


def test_stage_admin_audit_meta_cannot_override_actor():
    s = FakeSession()
    account.stage_admin_audit(s, ADMIN, 1, "store_status", "store", 10, actor="user", actor_id=1)
    assert s.pending[0].details["actor"] == "platform_admin" and s.pending[0].details["actor_id"] == 7


# --- failed logins ---

class LoginRequest:
    client = SimpleNamespace(host="203.0.113.9")
    headers = {}


def _login(monkeypatch, found, password, organization=None):
    logged = []

    async def fake_log(db, actor, action, details=None):
        logged.append((actor, action, details))

    class DB:
        async def execute(self, stmt):
            return FakeResult(found)

        async def get(self, model, pk):
            return organization

    monkeypatch.setattr(auth, "log_activity", fake_log)
    monkeypatch.setattr(auth, "check_login_allowed", lambda request, account: None)
    monkeypatch.setattr(auth, "record_login_failure", lambda request, account: None)
    monkeypatch.setattr(auth, "verify_password", lambda pw, hashed: pw == "right")
    form = SimpleNamespace(username="mona@acme.com", password=password)
    with pytest.raises(HTTPException) as exc:
        asyncio.run(auth.login(LoginRequest(), form, DB()))
    return exc.value.status_code, logged


def test_wrong_password_for_known_user_is_logged_without_the_password(monkeypatch):
    status, logged = _login(monkeypatch, user(), SECRET)
    assert status == 401
    [(actor, action, details)] = logged
    assert (actor["id"], actor["organization_id"], action) == (30, 1, "login_failed")
    assert details == {"reason": "invalid_password"}


def test_unknown_email_login_failure_writes_nothing(monkeypatch):
    status, logged = _login(monkeypatch, None, SECRET)
    assert status == 401 and logged == []


def test_disabled_account_and_organization_are_logged(monkeypatch):
    assert _login(monkeypatch, user(active=False), "right")[1][0][2] == {"reason": "account_disabled"}
    assert _login(monkeypatch, user(), "right", org(active=False))[1][0][2] == {"reason": "organization_disabled"}


# --- reading the log: admins only, own organization only, read-only ---

def test_activity_logs_query_is_scoped_to_callers_organization():
    seen = []

    class DB:
        async def execute(self, stmt):
            seen.append(stmt.compile(compile_kwargs={"literal_binds": True}).string)
            return SimpleNamespace(scalar_one=lambda: 0, all=lambda: [])

    asyncio.run(account.activity_logs(limit=50, offset=0, db=DB(),
                                      current_user={"id": 1, "role": "org_admin", "organization_id": 42}))
    assert len(seen) == 2
    assert all("activity_logs.organization_id = 42" in sql for sql in seen)


def test_no_endpoint_can_modify_or_delete_audit_records():
    from app.main import app
    paths = app.openapi()["paths"]
    writable = {(m, p) for p, ops in paths.items() for m in ops if m in {"put", "patch", "delete"}}
    assert not any("activity" in p for _, p in writable)
    assert {m for m in paths["/account/activity"]} == {"post"}  # append-only, limited to two UI actions
