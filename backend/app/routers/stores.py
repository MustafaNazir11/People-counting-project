
from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import AsyncSessionLocal
from app.models import Store
from app.auth.dependencies import get_current_user
# Same rule as reports and readings: org_admin sees every store in the org.
from app.services.report_analytics import _store_access

router = APIRouter()


async def get_db():
    async with AsyncSessionLocal() as session:
        yield session


@router.get("/")
async def get_stores(
    current_user=Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    result = await db.execute(
        select(Store).where(*_store_access(current_user)).order_by(Store.name)
    )

    stores = result.scalars().all()

    return [
        {
            "id": store.id,
            "name": store.name,
            "location": store.location,
            "country_code": store.country_code,
            "is_active": store.is_active,
        }
        for store in stores
    ]
