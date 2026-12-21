import asyncio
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


def test_endpoint_sends_export_and_dedupes(monkeypatch):
    monkeypatch.setenv("SMTP_HOST", "smtp.x.com")
    monkeypatch.setenv("SMTP_FROM", "reports@x.com")
    sent = {}

    async def fake_export(req, user, db):
        return Response(content=b"a,b", media_type="text/csv; charset=utf-8")

    async def fake_send(*args):
        sent["args"] = args

    monkeypatch.setattr(reports, "export_csv", fake_export)
    monkeypatch.setattr(email_service, "send_report", fake_send)
    monkeypatch.setattr(reports, "_emails_sent_last_day", lambda db, user: _async(0))
    logged = []

    async def fake_log(db, user, action, details=None):
        logged.append((action, details["recipients"]))

    monkeypatch.setattr(reports, "log_activity", fake_log)
    req = reports.EmailReportRequest(**BASE, report_name="Diwali", attachment="csv",
                                     recipients=["A@x.com", "a@x.com", "b@x.com"])
    out = asyncio.run(reports.email_report(req, {}, None))
    assert out == {"sent_to": ["a@x.com", "b@x.com"]}
    assert logged == [("report_email", ["A@x.com", "a@x.com", "b@x.com"])]
    recipients, subject, _body, data, filename, mime = sent["args"]
    assert subject == "Diwali"  # the report name carries the dates; subject does not repeat them
    assert (data, mime, filename.endswith(".csv")) == (b"a,b", "text/csv", True)
    assert req.start_date == date(2026, 11, 8)


def test_endpoint_503_without_settings(monkeypatch):
    monkeypatch.delenv("SMTP_HOST", raising=False)
    req = reports.EmailReportRequest(**BASE, recipients=["a@x.com"])
    with pytest.raises(HTTPException) as e:
        asyncio.run(reports.email_report(req, {}, None))
    assert e.value.status_code == 503


async def _async(value):
    return value


def test_endpoint_429_after_daily_email_limit(monkeypatch):
    monkeypatch.setenv("SMTP_HOST", "smtp.x.com")
    monkeypatch.setenv("SMTP_FROM", "reports@x.com")
    monkeypatch.setattr(reports, "_emails_sent_last_day",
                        lambda db, user: _async(reports.MAX_EMAILS_PER_USER_PER_DAY))

    async def must_not_send(*args):
        raise AssertionError("email sent over the limit")

    monkeypatch.setattr(email_service, "send_report", must_not_send)
    req = reports.EmailReportRequest(**BASE, recipients=["a@x.com"])
    with pytest.raises(HTTPException) as e:
        asyncio.run(reports.email_report(req, {"id": 1}, None))
    assert e.value.status_code == 429
