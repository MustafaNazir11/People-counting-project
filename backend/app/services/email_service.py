import asyncio
import os
import smtplib
import ssl
from email.message import EmailMessage


class EmailNotConfigured(RuntimeError):
    pass


def smtp_config() -> dict:
    host = os.getenv("SMTP_HOST", "").strip()
    sender = (os.getenv("SMTP_FROM") or os.getenv("SMTP_USERNAME") or "").strip()
    if not host or not sender:
        raise EmailNotConfigured("SMTP_HOST and SMTP_FROM must be set")
    return {
        "host": host,
        "port": int(os.getenv("SMTP_PORT", "587")),
        "username": os.getenv("SMTP_USERNAME") or None,
        "password": os.getenv("SMTP_PASSWORD") or "",
        "sender": sender,
    }


def build_message(sender: str, recipients: list[str], subject: str, body: str,
                  attachment: bytes, filename: str, mime: str) -> EmailMessage:
    msg = EmailMessage()
    msg["From"] = sender
    msg["To"] = ", ".join(recipients)
    msg["Subject"] = " ".join(subject.split())  # no line breaks in a header
    msg.set_content(body)
    maintype, subtype = mime.split("/", 1)
    msg.add_attachment(attachment, maintype=maintype, subtype=subtype, filename=filename)
    return msg


def _send(cfg: dict, msg: EmailMessage) -> None:
    ctx = ssl.create_default_context()
    implicit_tls = cfg["port"] == 465
    smtp_cls = smtplib.SMTP_SSL if implicit_tls else smtplib.SMTP
    kwargs = {"context": ctx} if implicit_tls else {}
    with smtp_cls(cfg["host"], cfg["port"], timeout=30, **kwargs) as smtp:
        if not implicit_tls:
            smtp.starttls(context=ctx)  # never send credentials or reports in clear text
        if cfg["username"]:
            smtp.login(cfg["username"], cfg["password"])
        smtp.send_message(msg)


async def send_report(recipients: list[str], subject: str, body: str,
                      attachment: bytes, filename: str, mime: str) -> None:
    cfg = smtp_config()
    msg = build_message(cfg["sender"], recipients, subject, body, attachment, filename, mime)
    await asyncio.to_thread(_send, cfg, msg)  # smtplib blocks; keep the event loop free
