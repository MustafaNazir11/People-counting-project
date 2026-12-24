from contextlib import asynccontextmanager
import logging
import os

from fastapi import Depends, FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError

from app import models
from app.auth.dependencies import get_current_user
from app.database import Base, engine
from app.routers import auth, sensors, stores, platform_admin
from app.routers import vs125_router, reports, account
from app.routers.sensors import mark_stale_sensors_offline
from app.security import SecurityMiddleware
from app.services import daily_aggregation_service as daily_aggregation

logger = logging.getLogger(__name__)

# Same statements, in the same order, as migrations/0018_store_country.sql (a test keeps them identical).
# Backfill runs before NOT NULL, all inside the startup transaction.
STORE_COUNTRY_MIGRATION = (
    "ALTER TABLE stores ADD COLUMN IF NOT EXISTS country_code CHAR(2)",
    "UPDATE stores SET country_code = 'KW' WHERE country_code IS NULL",
    "ALTER TABLE stores ALTER COLUMN country_code SET NOT NULL",
    "DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'stores'::regclass "
    "AND conname = 'ck_stores_country_code') THEN ALTER TABLE stores ADD CONSTRAINT ck_stores_country_code "
    "CHECK (country_code ~ '^[A-Z]{2}$'); END IF; END $$",
    "CREATE INDEX IF NOT EXISTS ix_stores_org_country ON stores (organization_id, country_code)",
    "CREATE INDEX IF NOT EXISTS ix_user_store_access_store_id ON user_store_access (store_id)",
)


async def _schedule_sensor_status_check():
    """Periodically mark sensors offline when they stop reporting."""
    import asyncio

    while True:
        await asyncio.sleep(60)
        try:
            summary = await mark_stale_sensors_offline()
            if summary["marked_offline"]:
                logger.info("Sensor status check: %s", summary)
        except Exception:
            logger.exception("Sensor status check failed")


@asynccontextmanager
async def lifespan(app: FastAPI):
    import asyncio
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
        # Idempotent column migrations — safe to run on every startup.
        await conn.execute(
            text(
                "ALTER TABLE sensor_line_readings "
                "ADD COLUMN IF NOT EXISTS is_correction BOOLEAN NOT NULL DEFAULT false, "
                "ADD COLUMN IF NOT EXISTS correction_reason VARCHAR(255)"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE sensor_line_readings "
                "ADD COLUMN IF NOT EXISTS age_dist INTEGER[] NOT NULL DEFAULT ARRAY[0,0,0,0,0,0,0,0]"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE organizations "
                "ADD COLUMN IF NOT EXISTS license_start_date DATE, "
                "ADD COLUMN IF NOT EXISTS license_end_date DATE"
            )
        )
        await conn.execute(
            text("ALTER TABLE users ADD COLUMN IF NOT EXISTS designation VARCHAR(120)")
        )
        for statement in STORE_COUNTRY_MIGRATION:
            await conn.execute(text(statement))
    # No midnight job: live occupancy is today's in - out per line (GET /sensors/vs125/occupancy).
    status_task = asyncio.create_task(_schedule_sensor_status_check())
    # Off unless DAILY_AGGREGATION_SCHEDULER_ENABLED=true; runs in the background, and an
    # advisory lock lets only one worker execute each tick.
    if daily_aggregation.scheduler_enabled():
        daily_aggregation.start_scheduler()
    yield
    status_task.cancel()
    await daily_aggregation.stop_scheduler()


def configured_cors_origins() -> list[str]:
    configured = os.getenv(
        "CORS_ALLOWED_ORIGINS",
        "http://localhost:5173",
    )
    origins = [
        origin.strip().rstrip("/")
        for origin in configured.split(",")
        if origin.strip()
    ]
    if not origins or "*" in origins:
        raise RuntimeError(
            "CORS_ALLOWED_ORIGINS must contain explicit frontend origins."
        )
    return origins


app = FastAPI(title="Backend API", lifespan=lifespan)
# Added before CORS so CORS wraps it: browsers can read its 429/413 replies.
app.add_middleware(SecurityMiddleware)
app.add_middleware(
    CORSMiddleware,
    allow_origins=configured_cors_origins(),
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["Content-Disposition"],  # report downloads read the filename
)

app.include_router(auth.router)
app.include_router(stores.router, prefix="/stores", tags=["Stores"])
app.include_router(sensors.router, prefix="/sensors", tags=["sensors"])
app.include_router(vs125_router.router)
app.include_router(platform_admin.router)
app.include_router(reports.router)
app.include_router(account.router)


@app.get("/protected")
async def protected_route(current_user=Depends(get_current_user)):
    return {
        "message": "You are authenticated",
        "user": current_user
    }

@app.get("/health")
async def health_check() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/ready")
async def readiness_check():
    try:
        async with engine.connect() as connection:
            await connection.execute(text("SELECT 1"))
    except SQLAlchemyError as exc:
        logger.error("Database readiness check failed (%s)", type(exc).__name__)
        return JSONResponse(
            status_code=503,
            content={"status": "unavailable", "component": "database"},
        )
    return {"status": "ready"}