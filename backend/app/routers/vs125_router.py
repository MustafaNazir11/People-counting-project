from datetime import date, datetime, timedelta, timezone
import logging
import secrets
from zoneinfo import ZoneInfo
from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request
from sqlalchemy import select, desc, update, func, cast, Numeric
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import load_only
from sqlalchemy.dialects.postgresql import insert as pg_insert, aggregate_order_by
from app.database import AsyncSessionLocal
from app.models import (
    Sensor, Store, UserStoreAccess, SensorLineReading, Organization,
    SensorConfiguration, SensorDeviceInfo, SensorRegionReading,
)
from app.auth.dependencies import get_current_user, require_feature
from app.routers.account import activation_state, license_status
from app.services.vs125_service import (
    SensorPayload,
    authenticate_device,
    ingest_readings,
    parse_basic_auth,
    resolve_ingest_sensor_id,
    ingest_device_report,
    ingest_region_report
)
# Dates are Kuwait calendar days, matching reports.
from app.services.report_analytics import REPORT_TIMEZONE, _store_access, _utc_bound

router = APIRouter(prefix="/sensors/vs125", tags=["VS125"])
logger = logging.getLogger(__name__)


async def get_db():
    async with AsyncSessionLocal() as session:
        yield session


def _require_license(sensor) -> None:
    """Refuse data from an enabled sensor whose license term has ended or not started."""
    today = datetime.now(ZoneInfo(REPORT_TIMEZONE)).date()
    status = license_status(sensor.license_start_date, sensor.license_end_date, today)
    if activation_state(True, status) != "active":
        raise HTTPException(status_code=403, detail="Sensor license is not valid")


@router.post("/ingest")
async def ingest_vs125(
    payload: SensorPayload,
    x_sensor_token: str | None = Header(default=None),
    idempotency_key: str = Header(alias="Idempotency-Key"),
    db: AsyncSession = Depends(get_db),
):
    try:
        sensor_id = await resolve_ingest_sensor_id(db, x_sensor_token)
    except SQLAlchemyError as exc:
        logger.error(
            "Sensor credential lookup failed (%s)",
            type(exc).__name__,
        )
        raise HTTPException(
            status_code=503,
            detail="Sensor credential storage is unavailable.",
        ) from exc
    if sensor_id is None:
        raise HTTPException(status_code=401, detail="Invalid sensor token")

    try:
        result = await db.execute(
            select(Sensor.license_start_date, Sensor.license_end_date)
            .join(Store, Sensor.store_id == Store.id)
            .join(
                Organization,
                Store.organization_id == Organization.id,
            )
            .where(
                Sensor.id == sensor_id,
                Sensor.is_enabled.is_(True),
                Store.is_active.is_(True),
                Organization.is_active.is_(True),
            )
        )

        allowed_sensor = result.one_or_none()

    except SQLAlchemyError as exc:
        logger.error(
            "Sensor access check failed (%s)",
            type(exc).__name__,
        )
        raise HTTPException(
            status_code=503,
            detail="Sensor access validation is unavailable.",
        ) from exc

    if allowed_sensor is None:
        raise HTTPException(
            status_code=403,
            detail="Sensor, store, or organization is inactive or unavailable.",
        )
    _require_license(allowed_sensor)

    try:
        records_saved = await ingest_readings(
            db,
            sensor_id,
            idempotency_key,
            payload,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except SQLAlchemyError as exc:
        logger.error(
            "VS125 reading persistence failed (%s)",
            type(exc).__name__,
        )
        raise HTTPException(
            status_code=503,
            detail="Sensor reading storage is unavailable.",
        ) from exc

    return {
        "status": "saved",
        "records_saved": records_saved,
        "duplicate": records_saved == 0 and bool(payload.line_periodic_total_data),
    }



def _same_secret(provided: str, expected: str) -> bool:
    # compare_digest on str rejects non-ASCII input, so compare UTF-8 bytes.
    return secrets.compare_digest(provided.encode("utf-8"), expected.encode("utf-8"))


@router.post("/device-webhook")
async def vs125_device_webhook(
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    """Receive actual VS125 HTTP reports.

    Authentication is per sensor, via HTTP Basic:
      username = the sensor's registered serial number
      password = one of that sensor's non-revoked credentials (stored only as
                 a SHA-256 hash in sensor_ingest_credentials)
    Nothing in the payload can select a different sensor.
    """
    authorization = request.headers.get("Authorization", "")
    if not authorization.startswith("Basic "):
        raise HTTPException(
            status_code=401,
            detail="Basic authentication required",
            headers={"WWW-Authenticate": "Basic"},
        )
    # Same response for malformed header, unknown serial and wrong password.
    invalid_credentials = HTTPException(
        status_code=401,
        detail="Invalid credentials",
        headers={"WWW-Authenticate": "Basic"},
    )
    credentials = parse_basic_auth(authorization)
    if credentials is None:
        raise invalid_credentials
    serial_number, password = credentials

    try:
        sensor = await authenticate_device(db, serial_number, password)
    except SQLAlchemyError as exc:
        logger.error("Sensor credential lookup failed (%s)", type(exc).__name__)
        raise HTTPException(
            status_code=503,
            detail="Sensor credential storage is unavailable.",
        ) from exc

    if sensor is None:
        raise invalid_credentials
    sensor_id = sensor.id

    if not (sensor.is_enabled and sensor.store_active and sensor.organization_active):
        raise HTTPException(
            status_code=403,
            detail="Sensor, store, or organization is inactive or unavailable",
        )
    _require_license(sensor)

    try:
        data = await request.json()
    except Exception as exc:
        raise HTTPException(status_code=400, detail="Invalid JSON") from exc

    if not isinstance(data, dict):
        raise HTTPException(status_code=422, detail="Expected a JSON object")

    # Milesight sends this as a connectivity test. It must not create records.
    if data.get("event") == "test":
        return {
            "status": "ok",
            "message": "test received",
            "periodic_records_saved": 0,

        }

    device = data.get("device_info")
    if device is not None and not isinstance(device, dict):
        raise HTTPException(status_code=422, detail="device_info must be an object")

    # A reported serial must match the registered one; it is never written back.
    if isinstance(device, dict) and device.get("device_sn") is not None:
        reported_sn = device["device_sn"]
        if not isinstance(reported_sn, str) or not _same_secret(
            reported_sn.strip(), sensor.serial_number
        ):
            logger.warning(
                "VS125 report rejected: device_sn does not match sensor_id=%s",
                sensor_id,
            )
            raise HTTPException(
                status_code=403,
                detail="Device serial number does not match the registered sensor",
            )

    config_keys = {"lineInfo", "regionInfo", "gazeDetect", "detectExclusion"}
    is_config = any(key in data for key in config_keys)

    try:
        now = datetime.now(timezone.utc)
        device_saved = False
        config_saved = False

        if isinstance(device, dict):
            field_map = {
                "device_name": "device_name",
                "device_mac": "device_mac",
                "wlan_mac": "device_wlan_mac",
                "hardware_version": "hardware_version",
                "tsl_version": "tsl_version",
                "cus_site_id": "cus_site_id",
                "cus_device_id": "cus_device_id",
                "running_time": "running_time",
                "cpu": "cpu",
                "ram": "ram",
                "storage": "storage",
                "device_tilt_pitch_roll": "device_tilt_pitch_roll",
            }
            values = {"sensor_id": sensor_id, "updated_at": now}
            for source_key, target in field_map.items():
                value = device.get(source_key)
                if value is None:
                    continue
                if target == "running_time":
                    if (
                        isinstance(value, int)
                        and not isinstance(value, bool)
                        and value >= 0
                    ):
                        values[target] = value
                elif target in {
                    "cpu", "ram", "storage", "device_tilt_pitch_roll"
                }:
                    if isinstance(value, (dict, list)):
                        values[target] = value
                elif isinstance(value, str):
                    values[target] = value

            if len(values) > 2:
                statement = pg_insert(SensorDeviceInfo).values(**values)
                statement = statement.on_conflict_do_update(
                    index_elements=[SensorDeviceInfo.sensor_id],
                    set_={
                        key: value
                        for key, value in values.items()
                        if key != "sensor_id"
                    },
                )
                await db.execute(statement)
                device_saved = True

        # time_info is report timing metadata, not sensor configuration.
        if is_config:
            statement = pg_insert(SensorConfiguration).values(
                sensor_id=sensor_id,
                configuration={
                    key: data[key] for key in config_keys if key in data
                },
                fetched_at=now,
            )
            statement = statement.on_conflict_do_update(
                index_elements=[SensorConfiguration.sensor_id],
                set_={
                    "configuration": {
                        key: data[key] for key in config_keys if key in data
                    },
                    "fetched_at": now,
                },
            )
            await db.execute(statement)
            config_saved = True

        counts = await ingest_device_report(db, sensor_id, data)
        region_saved = await ingest_region_report(db, sensor_id, data)

        # Mark the sensor online and refresh its last-seen metadata.
        sensor_updates = {
            "status": "online",
            "last_seen_at": now,
        }
        if isinstance(device, dict):
            if isinstance(device.get("ip_address"), str):
                sensor_updates["ip_address"] = device["ip_address"]
            if isinstance(device.get("firmware_version"), str):
                sensor_updates["firmware_version"] = device["firmware_version"]

        await db.execute(
            update(Sensor)
            .where(Sensor.id == sensor_id)
            .values(**sensor_updates)
        )
        await db.commit()

    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except SQLAlchemyError as exc:
        logger.exception("VS125 webhook database save failed")
        raise HTTPException(
            status_code=503,
            detail="Could not store VS125 webhook data",
        ) from exc

    report_status = counts.get("status", "saved")

    if report_status == "ignored":
        logger.info(
            "VS125 report ignored sensor_id=%s reason=%s",
            sensor_id,
            counts.get("reason"),
        )
    else:
        logger.info(
            "VS125 report saved sensor_id=%s periodic_saved=%s",
            sensor_id,
            counts["periodic_records_saved"],
        )

    return {
        **counts,
        "sensor_id": sensor_id,
        "region_records_saved": region_saved,
        "device_info_saved": device_saved,
        "configuration_saved": config_saved,
    }


@router.get("/occupancy")
async def get_vs125_occupancy(
    current_user: dict = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """People inside per accessible line: today's (Kuwait) entries - exits, floored at 0."""
    R = SensorLineReading
    kuwait_day = lambda ts: func.date(func.timezone(REPORT_TIMEZONE, ts))
    query = (
        select(R.sensor_id, Sensor.store_id, R.line_id, R.line_name, R.line_uuid,
               func.greatest(0, func.sum(R.individuals_in - R.individuals_out)).label("occupancy"),
               func.max(R.received_at).label("updated_at"))
        .join(Sensor, Sensor.id == R.sensor_id)
        .join(Store, Store.id == Sensor.store_id)
        .where(
            Store.organization_id == current_user["organization_id"],
            Store.is_active.is_(True),
            Sensor.is_enabled.is_(True),
            R.is_correction.is_(False),
            kuwait_day(func.coalesce(R.period_start_at, R.recorded_at)) == kuwait_day(func.now()),
        )
        .group_by(R.sensor_id, Sensor.store_id, R.line_id, R.line_name, R.line_uuid)
    )
    if current_user["role"] != "org_admin":
        query = query.join(UserStoreAccess, UserStoreAccess.store_id == Store.id).where(
            UserStoreAccess.user_id == current_user["id"]
        )
    rows = (await db.execute(query)).all()
    return {"sensors": [
        {"sensor_id": r.sensor_id, "store_id": r.store_id, "line_id": r.line_id,
         "line_name": r.line_name, "line_uuid": r.line_uuid, "occupancy": r.occupancy,
         "updated_at": r.updated_at.isoformat()}
        for r in rows
    ]}


@router.get("/readings")
async def get_vs125_readings(
    sensor_id: int | None = Query(default=None),
    start_date: date | None = Query(default=None),
    end_date: date | None = Query(default=None),
    limit: int = Query(default=1000, ge=1, le=1000),
    offset: int = Query(default=0, ge=0),
    order: str = Query(default="asc", pattern="^(asc|desc)$"),  # desc = newest first (Reports' recent readings)
    current_user: dict = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    if start_date and end_date and end_date < start_date:
        raise HTTPException(
            status_code=400,
            detail="end_date must be on or after start_date",
        )


    query = (
        select(SensorLineReading, Store.id, Store.name, Sensor.name)
        .options(
            load_only(
                SensorLineReading.id,
                SensorLineReading.sensor_id,
                SensorLineReading.line_id,
                SensorLineReading.line_name,
                SensorLineReading.line_uuid,
                SensorLineReading.individuals_in,
                SensorLineReading.individuals_out,
                SensorLineReading.male_in,
                SensorLineReading.male_out,
                SensorLineReading.female_in,
                SensorLineReading.female_out,
                SensorLineReading.group_in,
                SensorLineReading.group_out,
                SensorLineReading.children_in,
                SensorLineReading.children_out,
                SensorLineReading.children,
                SensorLineReading.age_dist,
                SensorLineReading.period_start_at,
                SensorLineReading.recorded_at,
                SensorLineReading.received_at,
                SensorLineReading.is_correction,
                SensorLineReading.correction_reason,
            )
        )
        .join(Sensor, Sensor.id == SensorLineReading.sensor_id)
        .join(Store, Store.id == Sensor.store_id)
        .where(
            *_store_access(current_user),  # includes disabled sensors: their history stays
        )
    )

    if current_user["role"] != "org_admin":
        query = (
            query
            .join(
                UserStoreAccess,
                UserStoreAccess.store_id == Store.id,
            )
            .where(
                UserStoreAccess.user_id == current_user["id"]
            )
        )

    if sensor_id is not None:
        query = query.where(
            SensorLineReading.sensor_id == sensor_id
        )
    if start_date is not None:
        query = query.where(SensorLineReading.recorded_at >= _utc_bound(start_date))
    if end_date is not None:
        query = query.where(SensorLineReading.recorded_at < _utc_bound(end_date + timedelta(days=1)))

    # Stable ascending order prevents new reports from shifting earlier pages.
    if order == "desc":
        query = query.order_by(SensorLineReading.received_at.desc(), SensorLineReading.id.desc())
    else:
        query = query.order_by(SensorLineReading.received_at.asc(), SensorLineReading.id.asc())
    query = query.offset(offset).limit(limit + 1)

    result = await db.execute(query)
    fetched_rows = result.all()
    has_more = len(fetched_rows) > limit
    rows = fetched_rows[:limit]

    return {
        "count": len(rows),
        "has_more": has_more,
        "offset": offset,
        "limit": limit,
        "readings": [
            {
                "id": row.id,
                "sensor_id": row.sensor_id,
                "store_id": store_id,
                "store_name": store_name,
                "sensor_name": sensor_name,
                "line_id": row.line_id,
                "line_name": row.line_name,
                "line_uuid": row.line_uuid,  # Analytics builds report line_keys from this
                "individuals_in": row.individuals_in,
                "individuals_out": row.individuals_out,
                "male_in": row.male_in,
                "male_out": row.male_out,
                "female_in": row.female_in,
                "female_out": row.female_out,
                "group_in": row.group_in,
                "group_out": row.group_out,
                "children_in": row.children_in,
                "children_out": row.children_out,
                "children": row.children,
                "age_dist": row.age_dist,
                "period_start_at": (
                    row.period_start_at.isoformat()
                    if row.period_start_at else None
                ),
                "recorded_at": (
                    row.recorded_at.isoformat()
                    if row.recorded_at else None
                ),
                "received_at": (
                    row.received_at.isoformat()
                    if row.received_at else None
                ),
                "is_correction": row.is_correction,
                "correction_reason": row.correction_reason,
            }
            for row, store_id, store_name, sensor_name in rows
        ],
    }


@router.get("/regions")
async def get_vs125_region_summary(
    start_date: date = Query(...),
    end_date: date = Query(...),
    current_user: dict = Depends(require_feature("Analytics", "Comparison")),
    db: AsyncSession = Depends(get_db),
):
    """Per-region totals for the date range (UTC days), aggregated in SQL."""
    if end_date < start_date:
        raise HTTPException(status_code=400, detail="end_date must be on or after start_date")

    R = SensorRegionReading
    periodic = R.report_type == "periodic"
    has_dwell = periodic & R.avg_dwell_s.is_not(None)
    # Postgres arrays are 1-indexed; dwell_age_count follows _AGE_BUCKET_ORDER.
    age_sums = [
        func.coalesce(func.sum(R.dwell_age_count[i]).filter(periodic), 0).label(f"age_{i}")
        for i in range(1, 9)
    ]
    query = (
        select(
            Store.id.label("store_id"),
            Store.name.label("store_name"),
            R.sensor_id.label("sensor_id"),
            R.region_uuid.label("region_uuid"),
            # Latest name in range; MAX() would pick the alphabetically last after a rename.
            func.array_agg(aggregate_order_by(R.region_name, R.recorded_at.desc()))[1].label("region_name"),
            func.coalesce(func.sum(R.dwell_count).filter(periodic), 0).label("visitors"),
            func.coalesce(func.sum(R.dwell_count_male).filter(periodic), 0).label("visitors_male"),
            func.coalesce(func.sum(R.dwell_count_female).filter(periodic), 0).label("visitors_female"),
            func.max(R.current_total).label("peak_occupancy"),
            # Weighted by dwell_count; numeric cast avoids bigint/bigint truncation.
            (
                cast(func.sum(R.avg_dwell_s * R.dwell_count).filter(has_dwell), Numeric)
                / func.nullif(func.sum(R.dwell_count).filter(has_dwell), 0)
            ).label("avg_dwell_s"),
            func.max(R.max_dwell_s).filter(periodic).label("max_dwell_s"),
            func.min(R.min_dwell_s).filter(has_dwell & (R.dwell_count > 0)).label("min_dwell_s"),
            *age_sums,
        )
        .join(Sensor, Sensor.id == R.sensor_id)
        .join(Store, Store.id == Sensor.store_id)
        .where(
            *_store_access(current_user),  # includes disabled sensors: their history stays
            R.recorded_at >= _utc_bound(start_date),
            R.recorded_at < _utc_bound(end_date + timedelta(days=1)),
        )
        # stores.id is the PK, so Postgres allows selecting Store.name without grouping by it.
        .group_by(Store.id, R.sensor_id, R.region_uuid)
    )
    if current_user["role"] != "org_admin":
        query = query.where(
            Store.id.in_(
                select(UserStoreAccess.store_id).where(UserStoreAccess.user_id == current_user["id"])
            )
        )

    rows = (await db.execute(query)).mappings().all()
    return {
        "count": len(rows),
        "start_date": start_date.isoformat(),
        "end_date": end_date.isoformat(),
        "regions": [
            {
                "store_id": r["store_id"],
                "store_name": r["store_name"],
                "sensor_id": r["sensor_id"],
                "region_uuid": r["region_uuid"],
                "region_name": r["region_name"],
                "visitors": int(r["visitors"]),
                "visitors_male": int(r["visitors_male"]),
                "visitors_female": int(r["visitors_female"]),
                "peak_occupancy": r["peak_occupancy"] or 0,
                "avg_dwell_s": None if r["avg_dwell_s"] is None else round(float(r["avg_dwell_s"])),
                "max_dwell_s": r["max_dwell_s"],
                "min_dwell_s": r["min_dwell_s"],
                "age_dist": [int(r[f"age_{i}"]) for i in range(1, 9)],
            }
            for r in rows
        ],
    }
