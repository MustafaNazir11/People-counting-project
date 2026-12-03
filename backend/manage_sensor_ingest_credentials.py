"""Create, list, rotate or revoke a sensor's VS125 credentials.

The VS125 authenticates with HTTP Basic:
    username = the sensor's registered serial number
    password = the token printed here (stored only as a SHA-256 hash)

Creating or rotating never revokes anything. Zero-downtime rotation:
    rotate  --sensor-id N                     # new credential; old ones stay active
    (enter the new password on the device, press Test)
    revoke  --sensor-id N --credential-id OLD # explicitly retire the old one
"""
import argparse
import asyncio
from datetime import datetime, timezone

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import AsyncSessionLocal, engine
from app.models import Sensor, SensorIngestCredential
from app.services.vs125_service import generate_ingest_token, hash_ingest_token


async def _sensor_serial(db: AsyncSession, sensor_id: int) -> str:
    serial = (
        await db.execute(select(Sensor.serial_number).where(Sensor.id == sensor_id))
    ).scalar_one_or_none()
    if serial is None:
        raise ValueError(f"Sensor {sensor_id} does not exist.")
    return serial


async def create_credential(db: AsyncSession, sensor_id: int) -> tuple[str, int, str]:
    """Add a credential; existing credentials stay active. Returns (serial, id, raw token)."""
    serial = await _sensor_serial(db, sensor_id)
    token = generate_ingest_token()
    credential = SensorIngestCredential(
        sensor_id=sensor_id, serial_number=serial, token_hash=hash_ingest_token(token)
    )
    db.add(credential)
    await db.flush()
    credential_id = credential.id  # read before commit expires the object
    await db.commit()
    return serial, credential_id, token


async def list_credentials(db: AsyncSession, sensor_id: int) -> tuple[str, list]:
    """Return (serial, credentials) - metadata only; hashes are never shown."""
    serial = await _sensor_serial(db, sensor_id)
    credentials = (
        await db.execute(
            select(SensorIngestCredential)
            .where(SensorIngestCredential.sensor_id == sensor_id)
            .order_by(SensorIngestCredential.id)
        )
    ).scalars().all()
    return serial, list(credentials)


async def revoke_credentials(
    db: AsyncSession, sensor_id: int, credential_id: int | None
) -> int:
    """Revoke one credential, or every active one when credential_id is None."""
    await _sensor_serial(db, sensor_id)
    query = select(SensorIngestCredential).where(
        SensorIngestCredential.sensor_id == sensor_id,
        SensorIngestCredential.revoked_at.is_(None),
    )
    if credential_id is not None:
        query = query.where(SensorIngestCredential.id == credential_id)
    credentials = (await db.execute(query.with_for_update())).scalars().all()
    revoked_at = datetime.now(timezone.utc)
    for credential in credentials:
        credential.revoked_at = revoked_at
    await db.commit()
    return len(credentials)


def parse_arguments() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Manage a sensor's VS125 device credentials."
    )
    commands = parser.add_subparsers(dest="command", required=True)

    for name, help_text in (
        ("create", "add a credential; existing credentials stay active"),
        ("rotate", "add a replacement credential; old ones stay active until revoked"),
        ("list", "list a sensor's credentials (ids and dates only)"),
    ):
        commands.add_parser(name, help=help_text).add_argument(
            "--sensor-id", type=int, required=True
        )

    revoke = commands.add_parser("revoke", help="revoke credentials (explicit)")
    revoke.add_argument("--sensor-id", type=int, required=True)
    target = revoke.add_mutually_exclusive_group(required=True)
    target.add_argument("--credential-id", type=int)
    target.add_argument("--all", action="store_true", help="revoke every active credential")
    return parser.parse_args()


def _print_credentials(sensor_id: int, serial: str, credentials: list) -> None:
    print(f"Sensor {sensor_id} (serial {serial}):")
    for credential in credentials:
        state = (
            f"revoked {credential.revoked_at:%Y-%m-%d %H:%M} UTC"
            if credential.revoked_at else "ACTIVE"
        )
        print(
            f"  credential {credential.id}: "
            f"created {credential.created_at:%Y-%m-%d %H:%M} UTC, {state}"
        )
    if not credentials:
        print("  no credentials")


async def run(args: argparse.Namespace) -> None:
    try:
        async with AsyncSessionLocal() as db:
            if args.command == "list":
                _print_credentials(args.sensor_id, *await list_credentials(db, args.sensor_id))
            elif args.command in ("create", "rotate"):
                serial, credential_id, token = await create_credential(db, args.sensor_id)
                print(f"New credential {credential_id} for sensor {args.sensor_id} "
                      "(password shown once, stored only as a hash):")
                print(f"  HTTP Basic username: {serial}")
                print(f"  HTTP Basic password: {token}")
                print("Enter these in the device's HTTP push settings, then press Test.")
                if args.command == "rotate":
                    _, credentials = await list_credentials(db, args.sensor_id)
                    old = [c.id for c in credentials if c.revoked_at is None and c.id != credential_id]
                    if old:
                        print("Still active (revoke each once the device uses the new password):")
                        for old_id in old:
                            print(f"  python manage_sensor_ingest_credentials.py revoke "
                                  f"--sensor-id {args.sensor_id} --credential-id {old_id}")
            else:
                count = await revoke_credentials(
                    db, args.sensor_id, None if args.all else args.credential_id
                )
                print(f"Revoked {count} credential(s).")
    finally:
        await engine.dispose()


def main() -> None:
    asyncio.run(run(parse_arguments()))


if __name__ == "__main__":
    main()
