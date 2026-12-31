from datetime import date, datetime, timezone

from sqlalchemy import (
    Column,
    String,
    Integer,
    ForeignKey,
    ForeignKeyConstraint,
    DateTime,
    BigInteger,
    Index,
    JSON,
    Boolean,
    UniqueConstraint,
    CheckConstraint,
    Date,
    CHAR,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column
from sqlalchemy.sql import func
from sqlalchemy.dialects.postgresql import JSONB, ARRAY

from app.database import Base

class PlatformAdmin(Base):
    __tablename__ = "platform_admins"

    id: Mapped[int] = mapped_column(
        Integer,
        primary_key=True,
        index=True,
    )

    name: Mapped[str] = mapped_column(
        String(255),
        nullable=False,
    )

    email: Mapped[str] = mapped_column(
        String(255),
        unique=True,
        nullable=False,
        index=True,
    )

    password_hash: Mapped[str] = mapped_column(
        String,
        nullable=False,
    )

    is_active: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=True,
        server_default="true",
    )

    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=lambda: datetime.now(timezone.utc),
    )


class Organization(Base):
    __tablename__ = "organizations"

    id: Mapped[int] = mapped_column(
        Integer, primary_key=True
    )
    name: Mapped[str] = mapped_column(
        String(255), nullable=False
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime, default=datetime.now
    )
    is_active: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=True,
        server_default="true",
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=lambda: datetime.now(timezone.utc),
        onupdate=lambda: datetime.now(timezone.utc),
    )
    # The distributor that supplies our software to this organization and relays its renewals; null = not recorded.
    service_provider_name: Mapped[str | None] = mapped_column(String(255), nullable=True)
    service_provider_email: Mapped[str | None] = mapped_column(String(255), nullable=True)


class User(Base):
    __tablename__ = "users"

    id: Mapped[int] = mapped_column(
        Integer, primary_key=True
    )
    organization_id: Mapped[int] = mapped_column(
        ForeignKey("organizations.id"), nullable=False
    )
    name: Mapped[str] = mapped_column(
        String(255), nullable=False
    )
    email: Mapped[str] = mapped_column(
        String(255), unique=True, nullable=False
    )
    password_hash: Mapped[str] = mapped_column(
        String, nullable=False
    )
    role: Mapped[str] = mapped_column(
        String(50), default="store_user"
    )
    designation: Mapped[str | None] = mapped_column(
        String(120), nullable=True
    )
    # Pages an org admin switched off for this store user (see auth.dependencies.FEATURES); empty = all pages.
    disabled_features: Mapped[list[str]] = mapped_column(
        ARRAY(String(30)), nullable=False, default=list, server_default="{}"
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime, default=datetime.now
    )
    is_active: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=True,
        server_default="true",
    )


class Store(Base):
    __tablename__ = "stores"

    id: Mapped[int] = mapped_column(
        Integer, primary_key=True
    )
    organization_id: Mapped[int] = mapped_column(
        ForeignKey("organizations.id"), nullable=False
    )
    name: Mapped[str] = mapped_column(
        String(255), nullable=False
    )
    location: Mapped[str | None] = mapped_column(
        String(500), nullable=True
    )
    # ISO 3166-1 alpha-2 (e.g. KW, IN). Names come from the client's Intl.DisplayNames, so no countries table.
    country_code: Mapped[str] = mapped_column(
        CHAR(2), nullable=False
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime, default=datetime.now
    )
    is_active: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=True,
        server_default="true",
    )

    # Kept identical to migrations/0018_store_country.sql (existing databases must run it).
    __table_args__ = (
        CheckConstraint("country_code ~ '^[A-Z]{2}$'", name="ck_stores_country_code"),
        Index("ix_stores_org_country", "organization_id", "country_code"),
    )


class Sensor(Base):
    __tablename__ = "sensors"

    id: Mapped[int] = mapped_column(
        Integer, primary_key=True
    )

    store_id: Mapped[int] = mapped_column(
        ForeignKey("stores.id"), nullable=False
    )

    serial_number: Mapped[str] = mapped_column(
        String(100), unique=True, nullable=False
    )

    name: Mapped[str] = mapped_column(
        String(255), nullable=False
    )

    model: Mapped[str | None] = mapped_column(
        String(50), nullable=True
    )

    firmware_version: Mapped[str | None] = mapped_column(
        String(100), nullable=True
    )

    ip_address: Mapped[str | None] = mapped_column(
        String(45), nullable=True
    )

    status: Mapped[str] = mapped_column(
        String(50), default="offline"
    )

    is_enabled: Mapped[bool] = mapped_column(
        Boolean, default=True, nullable=False,
        server_default="true"
    )

    last_seen_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )

    # Both null = no license set. See account.activation_state for what a missing or expired license blocks.
    license_start_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    license_end_date: Mapped[date | None] = mapped_column(Date, nullable=True)

    created_at: Mapped[datetime] = mapped_column(
        DateTime, default=datetime.now
    )

    # Target of the credentials' (sensor_id, serial_number) foreign key.
    __table_args__ = (
        UniqueConstraint("id", "serial_number", name="uq_sensors_id_serial_number"),
    )


class LicenseRequest(Base):
    """An org admin's request to renew one sensor's license, resolved by the platform admin."""
    __tablename__ = "license_requests"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    sensor_id: Mapped[int] = mapped_column(ForeignKey("sensors.id", ondelete="CASCADE"), nullable=False)
    requested_by: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="pending", server_default="pending")
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    # Kept identical to migrations/0020_sensor_licenses_user_features.sql.
    __table_args__ = (
        CheckConstraint("status IN ('pending', 'approved', 'declined')", name="ck_license_request_status"),
        Index("ix_license_requests_sensor", "sensor_id", "id"),
        Index("uq_license_request_pending", "sensor_id", unique=True, postgresql_where=text("status = 'pending'")),
    )


class UserStoreAccess(Base):
    __tablename__ = "user_store_access"

    user_id: Mapped[int] = mapped_column(
        ForeignKey("users.id"),
        primary_key=True,
    )
    store_id: Mapped[int] = mapped_column(
        ForeignKey("stores.id"),
        primary_key=True,
    )

    # The primary key leads with user_id; this serves "users of a store".
    __table_args__ = (
        Index("ix_user_store_access_store_id", "store_id"),
    )


class SensorIngestCredential(Base):
    __tablename__ = "sensor_ingest_credentials"

    id: Mapped[int] = mapped_column(
        BigInteger, primary_key=True, autoincrement=True
    )
    sensor_id: Mapped[int] = mapped_column(
        ForeignKey("sensors.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    # The device's Basic-auth username; the FK below keeps it equal to the sensor's serial.
    serial_number: Mapped[str] = mapped_column(
        String(100), nullable=False
    )
    token_hash: Mapped[str] = mapped_column(
        String(64), nullable=False
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=lambda: datetime.now(timezone.utc),
    )
    revoked_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )

    __table_args__ = (
        UniqueConstraint(
            "token_hash",
            name="uq_sensor_ingest_credential_token_hash",
        ),
        ForeignKeyConstraint(
            ["sensor_id", "serial_number"],
            ["sensors.id", "sensors.serial_number"],
            name="fk_sensor_ingest_credential_sensor_serial",
            onupdate="CASCADE",
            ondelete="CASCADE",
        ),
    )


class SensorLineReading(Base):
    __tablename__ = "sensor_line_readings"

    id: Mapped[int] = mapped_column(
        BigInteger, primary_key=True, autoincrement=True
    )
    sensor_id: Mapped[int] = mapped_column(
        ForeignKey("sensors.id"), nullable=False, index=True
    )
    line_id: Mapped[int] = mapped_column(Integer, nullable=False)
    line_name: Mapped[str] = mapped_column(String(255), nullable=False)
    line_uuid: Mapped[str] = mapped_column(String(100), nullable=False)
    source_event_id: Mapped[str | None] = mapped_column(
        String(255), nullable=True
    )

    individuals_in: Mapped[int] = mapped_column(Integer, nullable=False)
    individuals_out: Mapped[int] = mapped_column(Integer, nullable=False)
    male_in: Mapped[int] = mapped_column(Integer, nullable=False)
    male_out: Mapped[int] = mapped_column(Integer, nullable=False)
    female_in: Mapped[int] = mapped_column(Integer, nullable=False)
    female_out: Mapped[int] = mapped_column(Integer, nullable=False)
    group_in: Mapped[int] = mapped_column(Integer, nullable=False)
    group_out: Mapped[int] = mapped_column(Integer, nullable=False)
    children_in: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")
    children_out: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")
    age_dist: Mapped[list[int]] = mapped_column(ARRAY(Integer), nullable=False, default=lambda: [0] * 8)
    period_start_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    children: Mapped[dict | None] = mapped_column(JSONB, nullable=True)

    # Synthetic correction rows inserted by the midnight reset job have
    # is_correction=True so they can be filtered out of raw exports /
    # audited separately without affecting occupancy calculations.
    is_correction: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=False,
        server_default="false",
    )
    correction_reason: Mapped[str | None] = mapped_column(
        String(255), nullable=True
    )

    recorded_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=lambda: datetime.now(timezone.utc),
        index=True,
    )
    received_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=lambda: datetime.now(timezone.utc),
    )

    __table_args__ = (
        Index("ix_vs125_sensor_recorded", "sensor_id", "recorded_at"),
        UniqueConstraint(
            "sensor_id",
            "source_event_id",
            "line_uuid",
            name="uq_sensor_reading_source_event_line",
        ),
    )

class SensorRegionReading(Base):
    __tablename__ = "sensor_region_readings"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    sensor_id: Mapped[int] = mapped_column(ForeignKey("sensors.id"), nullable=False)
    region_id: Mapped[int] = mapped_column(Integer, nullable=False)
    region_name: Mapped[str] = mapped_column(String(255), nullable=False)
    region_uuid: Mapped[str] = mapped_column(String(100), nullable=False)
    current_total: Mapped[int] = mapped_column(Integer, nullable=False)
    current_male: Mapped[int] = mapped_column(Integer, nullable=False)
    current_female: Mapped[int] = mapped_column(Integer, nullable=False)
    age_dist: Mapped[list[int]] = mapped_column(ARRAY(Integer), nullable=False, default=lambda: [0] * 8)
    is_retransmission: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False, server_default="false")
    recorded_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    received_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=lambda: datetime.now(timezone.utc)
    )
    report_type: Mapped[str] = mapped_column(String(20), nullable=False, default="periodic", server_default="periodic")
    period_start_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    dwell_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")
    dwell_count_male: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")
    dwell_count_female: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")
    avg_dwell_s: Mapped[int | None] = mapped_column(Integer, nullable=True)
    max_dwell_s: Mapped[int | None] = mapped_column(Integer, nullable=True)
    min_dwell_s: Mapped[int | None] = mapped_column(Integer, nullable=True)
    dwell_age_count: Mapped[list[int] | None] = mapped_column(ARRAY(Integer), nullable=True)
    dwell_age_avg_s: Mapped[list[int] | None] = mapped_column(ARRAY(Integer), nullable=True)

    __table_args__ = (
        Index("ix_region_sensor_recorded", "sensor_id", "recorded_at"),
        UniqueConstraint(
            "sensor_id",
            "region_uuid",
            "report_type",
            "recorded_at",
            name="uq_sensor_region_reading",
        ),
    )

class SensorDeviceInfo(Base):
    __tablename__ = "sensor_device_info"

    id = Column(Integer, primary_key=True, index=True)
    sensor_id = Column(
        Integer,
        ForeignKey("sensors.id", ondelete="CASCADE"),
        unique=True,
        nullable=False,
        index=True,
    )

    # Device configuration
    device_name = Column(String(255), nullable=True)
    # device_sn = Column(String, nullable=True)
    # ip_address = Column(String, nullable=True)
    device_mac = Column(String, nullable=True)
    device_wlan_mac = Column(String, nullable=True)
    # firmware_version = Column(String, nullable=True)
    hardware_version = Column(String, nullable=True)
    tsl_version = Column(String, nullable=True)
    cus_site_id = Column(String, nullable=True)
    cus_device_id = Column(String, nullable=True)

    # Latest device state
    running_time = Column(Integer, nullable=True)
    cpu = Column(JSON, nullable=True)
    ram = Column(JSON, nullable=True)
    storage = Column(JSON, nullable=True)
    device_tilt_pitch_roll = Column(JSON, nullable=True)

    updated_at = Column(
        DateTime(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
        nullable=False,
    )


class SensorConfiguration(Base):
    __tablename__ = "sensor_configurations"

    id: Mapped[int] = mapped_column(
        BigInteger, primary_key=True, autoincrement=True
    )
    sensor_id: Mapped[int] = mapped_column(
        ForeignKey("sensors.id", ondelete="CASCADE"),
        nullable=False,
        unique=True,
        index=True,
    )
    configuration: Mapped[dict] = mapped_column(
        JSONB, nullable=False
    )
    fetched_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=lambda: datetime.now(timezone.utc),
    )







class ReportEvent(Base):
    """A named date range (festival, promotion...) saved per organization for event reports."""
    __tablename__ = "report_events"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    organization_id: Mapped[int] = mapped_column(
        ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False, index=True
    )
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    start_date: Mapped[date] = mapped_column(Date, nullable=False)
    end_date: Mapped[date] = mapped_column(Date, nullable=False)
    created_by: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now()
    )

    __table_args__ = (
        UniqueConstraint("organization_id", "name", name="uq_report_event_org_name"),
        CheckConstraint("end_date >= start_date", name="ck_report_event_dates"),
    )


class ActivityLog(Base):
    """Audit trail of user actions (logins, comparisons, reports), visible to org admins."""
    __tablename__ = "activity_logs"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    organization_id: Mapped[int] = mapped_column(
        ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False
    )
    user_id: Mapped[int | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    action: Mapped[str] = mapped_column(String(50), nullable=False)
    details: Mapped[dict | None] = mapped_column(JSONB, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    __table_args__ = (
        Index("ix_activity_logs_org_created", "organization_id", "created_at"),
    )
