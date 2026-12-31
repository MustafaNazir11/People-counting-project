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
from app.routers import vs125_router, reports, account, organization
from app.routers.sensors import mark_stale_sensors_offline
from app.security import SecurityMiddleware
from app.services import daily_aggregation_service as daily_aggregation

logger = logging.getLogger(__name__)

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
            text("ALTER TABLE users ADD COLUMN IF NOT EXISTS designation VARCHAR(120)")
        )
        await conn.execute(
            text(
                "ALTER TABLE organizations "
                "ADD COLUMN IF NOT EXISTS service_provider_name VARCHAR(255), "
                "ADD COLUMN IF NOT EXISTS service_provider_email VARCHAR(255)"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE sensors "
                "ADD COLUMN IF NOT EXISTS license_start_date DATE, "
                "ADD COLUMN IF NOT EXISTS license_end_date DATE"
            )
        )
        await conn.execute(
            text("ALTER TABLE users ADD COLUMN IF NOT EXISTS disabled_features VARCHAR(30)[] NOT NULL DEFAULT '{}'")
        )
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
app.include_router(organization.router)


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