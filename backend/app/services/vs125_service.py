from datetime import datetime, timezone
import hashlib
import os
import secrets
from typing import Any

from pydantic import BaseModel, ConfigDict, Field, ValidationError
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy import select , update
from sqlalchemy.ext.asyncio import AsyncSession
from fastapi import APIRouter, Request, HTTPException
from app.database import AsyncSessionLocal
from app.models import (
    Sensor,
    SensorConfiguration,
    SensorDeviceInfo,
    SensorIngestCredential,
    SensorLineReading,
    SensorRegionReading,
)


import logging

router = APIRouter(prefix="/vs125", tags=["VS125"])

logger = logging.getLogger(__name__)

_AGE_BUCKET_ORDER = [
        "age_4_12", "age_13_18", "age_19_27", "age_28_35",
        "age_36_45", "age_46_55", "age_gt_55", "age_unknown",
    ]

def hash_ingest_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


async def resolve_ingest_sensor_id(
    db: AsyncSession,
    token: str | None,
) -> int | None:
    if token is None:
        return None

    token = token.strip()
    if not 40 <= len(token) <= 128:
        return None

    result = await db.execute(
        select(SensorIngestCredential.sensor_id)
        .join(Sensor, Sensor.id == SensorIngestCredential.sensor_id)
        .where(
            SensorIngestCredential.token_hash == hash_ingest_token(token),
            SensorIngestCredential.revoked_at.is_(None),
        )
    )
    return result.scalar_one_or_none()
@router.post("/webhook")
async def receive_vs125_data(request: Request):
    """Receive VS125 readings using an individual sensor token."""

    auth_header = request.headers.get("Authorization", "")
    provided_token = (
        auth_header[7:].strip()
        if auth_header.lower().startswith("bearer ")
        else ""
    )

    if not provided_token:
        raise HTTPException(
            status_code=401,
            detail="Missing sensor credentials",
        )

    try:
        data = await request.json()
    except Exception as exc:
        raise HTTPException(
            status_code=400,
            detail="Invalid JSON payload",
        ) from exc

    if not isinstance(data, dict):
        raise HTTPException(
            status_code=422,
            detail="JSON body must be an object",
        )

    try:
        payload = validate_reading_payload(data)
    except ValidationError as exc:
        raise HTTPException(
            status_code=422,
            detail={
                "message": "Invalid VS125 payload",
                "errors": exc.errors(),
            },
        ) from exc

    async with AsyncSessionLocal() as db:
        sensor_id = await resolve_ingest_sensor_id(
            db, provided_token
        )

        if sensor_id is None:
            raise HTTPException(
                status_code=401,
                detail="Invalid or revoked sensor credentials",
            )

        result = await db.execute(
            select(Sensor.id)
            .join(Store, Store.id == Sensor.store_id)
            .join(
                Organization,
                Organization.id == Store.organization_id,
            )
            .where(
                Sensor.id == sensor_id,
                Sensor.is_enabled.is_(True),
                Store.is_active.is_(True),
                Organization.is_active.is_(True),
            )
        )

        if result.scalar_one_or_none() is None:
            raise HTTPException(
                status_code=403,
                detail="Sensor, store, or organization is disabled",
            )

        if not payload.line_periodic_total_data:
            return {
                "code": 0,
                "message": "ok",
                "readings_saved": 0,
            }

        received_at = datetime.now(timezone.utc)

        rows = [
            SensorLineReading(
                sensor_id=sensor_id,
                line_id=line.line,
                line_name=line.line_name,
                line_uuid=line.line_uuid,
                individuals_in=line.in_count,
                individuals_out=line.out_count,
                male_in=line.male_in,
                male_out=line.male_out,
                female_in=line.female_in,
                female_out=line.female_out,
                group_in=line.group_in,
                group_out=line.group_out,
                age_dist=line.age_dist,
                recorded_at=received_at,
                received_at=received_at,
            )
            for line in payload.line_periodic_total_data
        ]

        try:
            db.add_all(rows)
            await db.commit()
        except Exception as exc:
            await db.rollback()
            logger.exception(
                "Failed to store VS125 webhook readings"
            )
            raise HTTPException(
                status_code=500,
                detail="Could not store VS125 readings",
            ) from exc

    logger.info(
        "Stored %d reading(s) for sensor_id=%d",
        len(rows),
        sensor_id,
    )

    return {
        "code": 0,
        "message": "ok",
        "readings_saved": len(rows),
    }

class LineReading(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    line: int = Field(ge=0)
    line_name: str = Field(min_length=1, max_length=255)
    line_uuid: str = Field(min_length=1, max_length=100)
    in_count: int = Field(alias="in", ge=0)
    out_count: int = Field(alias="out", ge=0)
    male_in: int = Field(ge=0)
    male_out: int = Field(ge=0)
    female_in: int = Field(ge=0)
    female_out: int = Field(ge=0)
    group_in: int = Field(ge=0)
    group_out: int = Field(ge=0)
    age_dist: list[int] = Field(default_factory=lambda: [0] * 8)


class SensorPayload(BaseModel):
    model_config = ConfigDict(extra="forbid")

    line_periodic_total_data: list[LineReading] = Field(max_length=4)


def validate_reading_payload(payload: dict[str, Any]) -> SensorPayload:
    return SensorPayload.model_validate(payload)


def validate_idempotency_key(value: str) -> str:
    key = value.strip()
    if not key or len(key) > 255:
        raise ValueError("Idempotency-Key must contain 1 to 255 characters.")
    return key


def normalize_device_information(
    response: dict[str, Any],
) -> dict[str, Any] | None:
    if "status" in response and response["status"] != "Success":
        raise ValueError("Milesight device-information request failed.")

    data = response.get("data", response)
    if not isinstance(data, dict):
        return None

    allowed_fields = {
        "device_sn",
        "ip_address",
        "device_mac",
        "device_wlan_mac",
        "firmware_version",
        "hardware_version",
        "tsl_version",
        "cus_site_id",
        "cus_device_id",
        "running_time",
        "cpu",
        "ram",
        "storage",
        "device_tilt_pitch_roll",
    }
    normalized = {
        key: value
        for key, value in data.items()
        if key in allowed_fields and value is not None
    }
    if not normalized:
        return None

    for key in (
        "device_sn",
        "ip_address",
        "device_mac",
        "device_wlan_mac",
        "firmware_version",
        "hardware_version",
        "tsl_version",
        "cus_site_id",
        "cus_device_id",
    ):
        if key in normalized and not isinstance(normalized[key], str):
            raise ValueError(f"Device information field {key} must be text.")
    if "running_time" in normalized and (
        isinstance(normalized["running_time"], bool)
        or not isinstance(normalized["running_time"], int)
    ):
        raise ValueError("Device information running_time must be an integer.")
    for key in ("cpu", "ram", "storage", "device_tilt_pitch_roll"):
        if key in normalized and not isinstance(normalized[key], (dict, list)):
            raise ValueError(f"Device information field {key} must be an object or array.")
    return normalized


async def sync_device_information(
    db: AsyncSession,
    sensor_id: int,
    response: dict[str, Any],
) -> bool:
    values = normalize_device_information(response)
    if values is None:
        return False

    updated_at = datetime.now(timezone.utc)

    # Store identity/network/firmware fields in the sensors table.
    sensor_updates = {}
    if "device_sn" in values:
        sensor_updates["serial_number"] = values["device_sn"]
    if "ip_address" in values:
        sensor_updates["ip_address"] = values["ip_address"]
    if "firmware_version" in values:
        sensor_updates["firmware_version"] = values["firmware_version"]

    if sensor_updates:
        await db.execute(
            update(Sensor)
            .where(Sensor.id == sensor_id)
            .values(**sensor_updates)
        )

    # Store only device-specific details in sensor_device_info.
    info_values = {
        key: value
        for key, value in values.items()
        if key not in {"device_sn", "ip_address", "firmware_version"}
    }

    if info_values:
        statement = insert(SensorDeviceInfo).values(
            sensor_id=sensor_id,
            updated_at=updated_at,
            **info_values,
        )
        statement = statement.on_conflict_do_update(
            index_elements=[SensorDeviceInfo.sensor_id],
            set_={**info_values, "updated_at": updated_at},
        )
        await db.execute(statement)

    try:
        await db.commit()
    except Exception:
        await db.rollback()
        raise

    return True



def _build_readings_insert(
    sensor_id: int,
    idempotency_key: str,
    payload: SensorPayload,
    recorded_at: datetime,
):
    values = [
        {
            "sensor_id": sensor_id,
            "source_event_id": idempotency_key,
            "line_id": line.line,
            "line_name": line.line_name,
            "line_uuid": line.line_uuid,
            "individuals_in": line.in_count,
            "individuals_out": line.out_count,
            "male_in": line.male_in,
            "male_out": line.male_out,
            "female_in": line.female_in,
            "female_out": line.female_out,
            "group_in": line.group_in,
            "group_out": line.group_out,
            "age_dist": line.age_dist,
            "recorded_at": recorded_at,
            "received_at": recorded_at,
        }
        for line in payload.line_periodic_total_data
    ]
    if not values:
        return None

    return insert(SensorLineReading).values(values).on_conflict_do_nothing(
        constraint="uq_sensor_reading_source_event_line"
    )


async def ingest_readings(
    db: AsyncSession,
    sensor_id: int,
    idempotency_key: str,
    payload: SensorPayload,
) -> int:
    key = validate_idempotency_key(idempotency_key)
    now = datetime.now(timezone.utc)
    statement = _build_readings_insert(sensor_id, key, payload, now)
    if statement is None:
        return 0

    try:
        result = await db.execute(statement)
        await db.commit()
    except Exception:
        await db.rollback()
        raise
    return result.rowcount or 0

def _int(v: Any) -> int:
    if isinstance(v, bool):
        return 0
    try:
        return max(0, int(v))
    except (TypeError, ValueError):
        return 0


def _by_uuid(items: Any) -> dict[str, dict]:
    if not isinstance(items, list):
        return {}
    return {
        i["region_uuid"].strip(): i
        for i in items
        if isinstance(i, dict) and isinstance(i.get("region_uuid"), str) and i["region_uuid"].strip()
    }


def _age_list(entries: Any, pick) -> list[int]:
    found = {
        e["range"]: pick(e)
        for e in entries or []
        if isinstance(e, dict) and isinstance(e.get("range"), str)
    }
    return [found.get(r, 0) for r in _AGE_BUCKET_ORDER]


async def ingest_region_report(db: AsyncSession, sensor_id: int, data: dict[str, Any]) -> int:
    received_at = datetime.now(timezone.utc)
    time_info = data.get("time_info") or {}
    region_data = data.get("region_data")
    trigger_data = data.get("region_trigger_data")

    if isinstance(region_data, dict):
        report_type = "periodic"
        period_start = _report_datetime(time_info.get("start_time"), "start_time", received_at)
        recorded_at = _report_datetime(time_info.get("end_time"), "end_time", received_at)
        counts = _by_uuid(region_data.get("region_count_data"))
        dwell = _by_uuid(region_data.get("continuous_dwell_time_period_data"))
    elif isinstance(trigger_data, dict):
        report_type = "trigger"
        period_start = None
        recorded_at = _report_datetime(time_info.get("time"), "time", received_at)
        counts = _by_uuid(trigger_data.get("region_count_data"))
        dwell = {}
    else:
        return 0

    rows = []
    for uuid in counts.keys() | dwell.keys():
        c, d = counts.get(uuid, {}), dwell.get(uuid, {})
        src = c or d
        total = c.get("total") or {}
        dc = (d.get("dwell_count") or {}).get("total") or {}
        dwell_s = lambda k: _int((d.get(k) or {}).get("normal")) if d else None

        row = {
            "sensor_id": sensor_id,
            "report_type": report_type,
            "region_id": _int(src.get("region")),
            "region_name": str(src.get("region_name") or "").strip() or uuid,
            "region_uuid": uuid,
            "current_total": _int(total.get("current_total")),
            "current_male": _int(total.get("current_male")),
            "current_female": _int(total.get("current_female")),
            "age_dist": _age_list(c.get("total_age"), lambda e: _int(e.get("current_total"))),
            "dwell_count": _int(dc.get("total")),
            "dwell_count_male": _int(dc.get("male")),
            "dwell_count_female": _int(dc.get("female")),
            "avg_dwell_s": dwell_s("avg_dwell_s"),
            "max_dwell_s": dwell_s("max_dwell_s"),
            "min_dwell_s": dwell_s("min_dwell_s"),
            "dwell_age_count": _age_list(d.get("total_age"), lambda e: _int((e.get("count") or {}).get("total"))) if d else None,
            "dwell_age_avg_s": _age_list(d.get("total_age"), lambda e: _int(e.get("avg_dwell_s"))) if d else None,
            "is_retransmission": data.get("isRetransmission") is True,
            "period_start_at": period_start,
            "recorded_at": recorded_at,
            "received_at": received_at,
        }
        # Same rule as lines: skip empty minutes. Trigger rows are always kept,
        # so the moment a zone empties out is still recorded.
        if report_type == "periodic" and row["current_total"] == 0 and row["dwell_count"] == 0:
            continue
        rows.append(row)

    if not rows:
        return 0
    stmt = insert(SensorRegionReading).values(rows).on_conflict_do_nothing(
        constraint="uq_sensor_region_reading"
    )
    result = await db.execute(stmt)
    return result.rowcount or 0
    
def constant_time_token_matches(provided: str, expected: str | None) -> bool:
    return bool(
        expected
        and secrets.compare_digest(provided, expected)
    )


def _report_datetime(value: Any, field_name: str, fallback: datetime) -> datetime:
    """Parse Milesight ISO-8601 timestamps, preserving their UTC offset."""
    if value is None:
        return fallback
    if not isinstance(value, str):
        raise ValueError(f"time_info.{field_name} must be an ISO-8601 string")
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError as exc:
        raise ValueError(f"time_info.{field_name} is not a valid ISO-8601 timestamp") from exc
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed


def _read_count(container: Any, key: str, *, suffix: str = "") -> int:
    if not isinstance(container, dict):
        raise ValueError(f"VS125 count container for {key} must be an object")

    field = f"{key}{suffix}"

    if field not in container:
        raise ValueError(
            f"Missing VS125 field: {field}. Available fields: {list(container.keys())}"
        )

    value = container[field]

    if isinstance(value, bool):
        raise ValueError(f"Invalid VS125 count: {field}")

    try:
        count = int(value)
    except (TypeError, ValueError) as exc:
        raise ValueError(f"Invalid VS125 count: {field}") from exc

    if count < 0:
        raise ValueError(f"VS125 count cannot be negative: {field}")

    return count


def _read_capacity_count(container: dict[str, Any]) -> int | None:
    value = container.get("capacity_counted")

    if value is None:
        return None

    if isinstance(value, bool):
        raise ValueError("Invalid VS125 capacity_counted")

    try:
        count = int(value)
    except (TypeError, ValueError) as exc:
        raise ValueError("Invalid VS125 capacity_counted") from exc

    # Negative values indicate unavailable capacity readings.
    if count < 0:
        return None

    return count

def _normalize_device_line(
    line: Any,
    *,
    cumulative: bool,
    sensor_id: int,
    period_start: datetime,
    period_end: datetime,
    received_at: datetime,
    is_retransmission: bool,
) -> dict[str, Any]:
    if not isinstance(line, dict):
        raise ValueError("Each VS125 line report must be an object")

    total = line.get("total") or {}
    group = line.get("group") or {}
    children = line.get("children") or {}
    if not all(isinstance(part, dict) for part in (total, group, children)):
        raise ValueError("VS125 total, group and children fields must be objects")

    # Extract children counts safely — default to 0 if missing or invalid
    def _children_count(key: str) -> int:
        val = children.get(key, 0)
        if isinstance(val, bool):
            return 0
        try:
            count = int(val)
            return max(0, count)
        except (TypeError, ValueError):
            return 0

    line_uuid = line.get("line_uuid")
    if not isinstance(line_uuid, str) or not line_uuid.strip():
        raise ValueError("Each VS125 line must contain a valid line_uuid")

    line_id = _read_count({"line": line.get("line", 0)}, "line")
    line_name = line.get("line_name")
    if not isinstance(line_name, str) or not line_name.strip():
        raise ValueError("Each VS125 line must contain a valid line_name")

    suffix = "_counted" if cumulative else ""
    count_source = total

    individuals_in = _read_count(count_source, "in", suffix=suffix)
    individuals_out = _read_count(count_source, "out", suffix=suffix)

    male_in = _read_count(count_source, "male_in", suffix=suffix)
    male_out = _read_count(count_source, "male_out", suffix=suffix)

    female_in = _read_count(count_source, "female_in", suffix=suffix)
    female_out = _read_count(count_source, "female_out", suffix=suffix)

    # Assign unclassified individuals to female
    female_in += max(0, (_read_count(total, "in", suffix=suffix)) - male_in - female_in)
    female_out += max(0, (_read_count(total, "out", suffix=suffix))  - male_out - female_out)


    # _AGE_BUCKET_ORDER = [
    #     "age_4_12", "age_13_18", "age_19_27", "age_28_35",
    #     "age_36_45", "age_46_55", "age_gt_55", "age_unknown",
    # ]
    age_dist = [0] * 8
    total_age = line.get("total_age")
    if isinstance(total_age, list):
        bucket_map: dict[str, int] = {}
        for entry in total_age:
            if not isinstance(entry, dict):
                continue
            range_key = entry.get("range")
            if not isinstance(range_key, str):
                continue
            val = entry.get("in", 0)
            try:
                bucket_map[range_key] = max(0, int(val))
            except (TypeError, ValueError):
                bucket_map[range_key] = 0
        age_dist = [bucket_map.get(r, 0) for r in _AGE_BUCKET_ORDER]

    return {
        "sensor_id": sensor_id,
        "line_id": line_id,
        "line_name": line_name.strip(),
        "line_uuid": line_uuid.strip(),
        # Choose count source based on whether this is cumulative total or periodic interval
        "individuals_in": individuals_in,
        "individuals_out": individuals_out,
        "male_in": male_in,
        "male_out": male_out,
        "female_in": female_in,
        "female_out": female_out,
        "group_in": _read_count(group, "in", suffix=suffix),
        "group_out": _read_count(group, "out", suffix=suffix),
        "children_in": _children_count("in"),
        "children_out": _children_count("out"),
        "children": children,
        "age_dist": age_dist,
        "period_start_at": period_start,
        "recorded_at": period_end,
        "received_at": received_at,
        "is_retransmission": is_retransmission,
        "capacity_counted": (
            _read_capacity_count(total)
            if cumulative
            else None
        ),
        
    }


def _has_nonzero_footfall(
    periodic_values: list[dict[str, Any]],
) -> bool:
    count_fields = (
        "individuals_in",
        "individuals_out",
        "male_in",
        "male_out",
        "female_in",
        "female_out",
        "group_in",
        "group_out",
    )

    for row in periodic_values:
        for field in count_fields:
            value = row.get(field, 0)
            if isinstance(value, (int, float)) and not isinstance(value, bool):
                if value > 0:
                    return True

        # Check child counts as well.
        children = row.get("children", {})
        if isinstance(children, dict):
            for value in children.values():
                if isinstance(value, (int, float)) and not isinstance(value, bool):
                    if value > 0:
                        return True

    return False


async def ingest_device_report(
    db: AsyncSession,
    sensor_id: int,
    data: dict[str, Any],
) -> dict[str, Any]:
    """
    Persist the actual VS125 HTTP report:
      - line_periodic_data -> interval readings for footfall analytics
      
    """
    received_at = datetime.now(timezone.utc)
    time_info = data.get("time_info") or {}
    if not isinstance(time_info, dict):
        raise ValueError("time_info must be an object")

    period_start = _report_datetime(
        time_info.get("start_time"), "start_time", received_at
    )
    period_end = _report_datetime(
        time_info.get("end_time"), "end_time", received_at
    )
    if period_end < period_start:
        raise ValueError("VS125 report end_time is earlier than start_time")

    retransmission = data.get("isRetransmission", False)
    if not isinstance(retransmission, bool):
        raise ValueError("isRetransmission must be a boolean")

    # Actual VS125 payload uses line_periodic_data. The alternate key is
    # retained for older firmware/integrations already sending this shape.
    periodic_data = data.get("line_periodic_data")

    if periodic_data is None:
        periodic_data = data.get("line_periodic_total_data", [])
    

    if not isinstance(periodic_data, list):
        raise ValueError("VS125 periodic must be arrays")

    periodic_values = [
        _normalize_device_line(
            line,
            cumulative=False,
            sensor_id=sensor_id,
            period_start=period_start,
            period_end=period_end,
            received_at=received_at,
            is_retransmission=retransmission,
        )
        for line in periodic_data
    ]
        # Keep only lines that recorded actual footfall in this interval.
    active_line_uuids = {
        row["line_uuid"]
        for row in periodic_values
        if _has_nonzero_footfall([row])
    }

    periodic_lines_received = len(periodic_values)

    # Filter periodic readings independently for each line.
    periodic_values = [
        row for row in periodic_values
        if row["line_uuid"] in active_line_uuids
    ]

    

    # If no line recorded footfall, acknowledge without saving readings.
    if not periodic_values:
        return {
            "status": "ignored",
            "reason": "No footfall detected in any line",
            "periodic_records_saved": 0,
            "periodic_lines_received": periodic_lines_received,
            "active_lines": 0,
            "ignored_lines": periodic_lines_received,
        }


    # Deterministic event key: the VS125 report window is stable across
    # retransmissions, unlike a random key generated by the receiving server.
    event_material = (
        f"{sensor_id}|{period_start.isoformat()}|{period_end.isoformat()}"
    )
    source_event_id = "vs125:" + hashlib.sha256(
        event_material.encode("utf-8")
    ).hexdigest()

    periodic_saved = 0

    if periodic_values:
        periodic_rows = [
            {
                key: value
                for key, value in row.items()
                if key not in {
                    "is_retransmission",
                    "capacity_counted",
                }
            }
            | {
                "source_event_id": source_event_id,
            }
            for row in periodic_values
        ]
        # `children` is retained in its own JSONB column. Replayed windows
        # are ignored by the existing unique constraint.
        statement = insert(SensorLineReading).values(periodic_rows)
        statement = statement.on_conflict_do_nothing(
            constraint="uq_sensor_reading_source_event_line"
        )
        result = await db.execute(statement)
        periodic_saved = result.rowcount or 0

    return {
        "status": "saved",
        "periodic_records_saved": periodic_saved,
        "periodic_lines_received": periodic_lines_received,
        "active_lines": len(active_line_uuids),
        "ignored_lines": periodic_lines_received - len(active_line_uuids),
    }

