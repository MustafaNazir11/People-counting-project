import asyncio
import smtplib
from datetime import date

import pytest
from fastapi import HTTPException
from fastapi.responses import Response
from pydantic import ValidationError

from app.routers import reports
from app.services import email_service

BASE = {"start_date": "2026-11-08", "end_date": "2026-11-12", "metrics": ["entries"]}


def test_message_has_attachment_and_single_line_subject():
    msg = email_service.build_message("from@x.com", ["a@x.com", "b@x.com"], "Eid\r\nBcc: evil@x.com", "body",
                                      b"%PDF", "r.pdf", "application/pdf")
    assert msg["To"] == "a@x.com, b@x.com"
    assert msg["Subject"] == "Eid Bcc: evil@x.com"
    att = next(msg.iter_attachments())
    assert att.get_filename() == "r.pdf" and att.get_content() == b"%PDF"


def test_missing_settings_raise(monkeypatch):
    monkeypatch.delenv("SMTP_HOST", raising=False)
    with pytest.raises(email_service.EmailNotConfigured):
        email_service.smtp_config()


@pytest.mark.parametrize("port,starttls", [(587, True), (465, False)])
def test_tls_is_always_used(monkeypatch, port, starttls):
    calls = []

    class FakeSMTP:
        def __init__(self, host, port, timeout, **kw): calls.append(("open", "context" in kw))
        def __enter__(self): return self
        def __exit__(self, *a): pass
        def starttls(self, context): calls.append("starttls")
        def login(self, u, p): calls.append("login")
        def send_message(self, m): calls.append("send")

    monkeypatch.setattr(email_service.smtplib, "SMTP", FakeSMTP)
    monkeypatch.setattr(email_service.smtplib, "SMTP_SSL", FakeSMTP)
    cfg = {"host": "h", "port": port, "username": "u", "password": "p", "sender": "s@x.com"}
    email_service._send(cfg, email_service.build_message("s@x.com", ["a@x.com"], "s", "b", b"x", "f.csv", "text/csv"))
    assert calls == [("open", True), "login", "send"] if not starttls else [("open", False), "starttls", "login", "send"]


def test_request_validates_recipients():
    with pytest.raises(ValidationError):
        reports.EmailReportRequest(**BASE, recipients=["not-an-email"])
    with pytest.raises(ValidationError):
        reports.EmailReportRequest(**BASE, recipients=[])
    with pytest.raises(ValidationError):
        reports.EmailReportRequest(**BASE, recipients=[f"u{i}@x.com" for i in range(reports.MAX_RECIPIENTS + 1)])


OWN = "Manager@Store.com"  # stored as registered; comparisons are case-insensitive


def _setup(monkeypatch, sent_today=0, send=None):
    """Stub SMTP settings, export, account lookup, quota and audit log; returns (sent, logged)."""
    monkeypatch.setenv("SMTP_HOST", "smtp.x.com")
    monkeypatch.setenv("SMTP_FROM", "reports@x.com")
    sent, logged = {}, []

    async def fake_export(req, user, db):
        return Response(content=b"a,b", media_type="text/csv; charset=utf-8")

    async def fake_send(*args):
        sent["args"] = args

    async def fake_log(db, user, action, details=None):
        logged.append((action, details))

    monkeypatch.setattr(reports, "export_csv", fake_export)
    monkeypatch.setattr(reports, "export_pdf", fake_export)
    monkeypatch.setattr(email_service, "send_report", send or fake_send)
    monkeypatch.setattr(reports, "_account_email", lambda db, user: _async(OWN.lower()))
    monkeypatch.setattr(reports, "_emails_sent_last_day", lambda db, user: _async(sent_today))
    monkeypatch.setattr(reports, "log_activity", fake_log)
    return sent, logged


def test_endpoint_sends_export_to_own_address_and_dedupes(monkeypatch):
    sent, logged = _setup(monkeypatch)
    req = reports.EmailReportRequest(**BASE, report_name="Diwali", attachment="csv",
                                     recipients=[" manager@store.com", "MANAGER@STORE.COM", OWN])
    out = asyncio.run(reports.email_report(req, {"id": 1}, None))
    assert out == {"sent_to": ["manager@store.com"]}
    [(action, details)] = logged
    assert action == "report_email" and details["recipients"] == ["manager@store.com"]
    assert details["report_name"] == "Diwali" and details["attachment"] == "csv"
    recipients, subject, _body, data, filename, mime = sent["args"]
    assert recipients == ["manager@store.com"]
    assert subject == "Diwali"  # the report name carries the dates; subject does not repeat them
    assert (data, mime, filename.endswith(".csv")) == (b"a,b", "text/csv", True)
    assert req.start_date == date(2026, 11, 8)


@pytest.mark.parametrize("recipients", [
    ["outsider@evil.com"],
    ["manager@store.com", "outsider@evil.com"],  # one bad address rejects the whole request
    ["manager@store.co"],
    ["manager+x@store.com"],
])
def test_endpoint_403_for_other_recipients(monkeypatch, recipients):
    sent, logged = _setup(monkeypatch)
    req = reports.EmailReportRequest(**BASE, recipients=recipients)
    with pytest.raises(HTTPException) as e:
        asyncio.run(reports.email_report(req, {"id": 1}, None))
    assert e.value.status_code == 403
    assert "outsider" not in e.value.detail and "manager" not in e.value.detail  # no addresses leaked
    assert sent == {} and logged == []


def test_endpoint_403_when_account_has_no_email(monkeypatch):
    sent, _ = _setup(monkeypatch)
    monkeypatch.setattr(reports, "_account_email", lambda db, user: _async(""))
    req = reports.EmailReportRequest(**BASE, recipients=["manager@store.com"])
    with pytest.raises(HTTPException) as e:
        asyncio.run(reports.email_report(req, {"id": 1}, None))
    assert e.value.status_code == 403 and sent == {}


def test_endpoint_smtp_failure_is_logged_as_failed_not_sent(monkeypatch):
    async def broken_send(*args):
        raise smtplib.SMTPServerDisconnected("down")

    _sent, logged = _setup(monkeypatch, send=broken_send)
    req = reports.EmailReportRequest(**BASE, recipients=[OWN])
    with pytest.raises(HTTPException) as e:
        asyncio.run(reports.email_report(req, {"id": 1}, None))
    assert e.value.status_code == 502
    assert [a for a, _ in logged] == ["report_email_failed"]
    assert logged[0][1]["recipients"] == ["manager@store.com"]


def test_account_email_reads_database_and_normalizes():
    class FakeDB:
        async def scalar(self, stmt):
            return "  Manager@Store.COM "

    assert asyncio.run(reports._account_email(FakeDB(), {"id": 1})) == "manager@store.com"


def test_endpoint_503_without_settings(monkeypatch):
    monkeypatch.delenv("SMTP_HOST", raising=False)
    req = reports.EmailReportRequest(**BASE, recipients=["a@x.com"])
    with pytest.raises(HTTPException) as e:
        asyncio.run(reports.email_report(req, {}, None))
    assert e.value.status_code == 503


async def _async(value):
    return value


def test_endpoint_429_after_daily_email_limit(monkeypatch):
    async def must_not_send(*args):
        raise AssertionError("email sent over the limit")

    _setup(monkeypatch, sent_today=reports.MAX_EMAILS_PER_USER_PER_DAY, send=must_not_send)
    req = reports.EmailReportRequest(**BASE, recipients=[OWN])
    with pytest.raises(HTTPException) as e:
        asyncio.run(reports.email_report(req, {"id": 1}, None))
    assert e.value.status_code == 429
