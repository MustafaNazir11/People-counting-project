from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.security import OAuth2PasswordRequestForm
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select

from app.database import AsyncSessionLocal
from app.models import User, Organization
from app.schemas import RegisterRequest
from app.auth.auth import hash_password
from app.auth.dependencies import get_current_user
from app.routers.account import log_activity

router = APIRouter(
    prefix="/auth",
    tags=["Authentication"]
)


async def get_db():
    async with AsyncSessionLocal() as session:
        yield session


@router.post("/register")
async def register(
    data: RegisterRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db)
):
    if current_user.role != "platform_admin":
        raise HTTPException(
            status_code=403,
            detail="Only platform admins can register users"
        )
    
    result = await db.execute(
        select(User).where(
            User.email == data.email
        )
    )

    existing_user = result.scalar_one_or_none()

    if existing_user:
        raise HTTPException(
            status_code=400,
            detail="Email already registered"
        )

    user = User(
        name=data.name,
        email=data.email,
        password_hash=hash_password(data.password),
        organization_id=data.organization_id,
        role="store_user"
    )

    db.add(user)

    await db.commit()
    await db.refresh(user)

    return {
        "message": "User registered successfully",
        "user_id": user.id
    }

from app.schemas import LoginRequest
from app.auth.auth import (
    DUMMY_PASSWORD_HASH,
    verify_password,
    create_access_token
)
from app.security import check_login_allowed, record_login_failure, record_login_success


def _actor(user: User) -> dict:
    return {"id": user.id, "organization_id": user.organization_id, "role": user.role}


async def _log_login_failure(db: AsyncSession, user: User, reason: str) -> None:
    # Only a reason code: never the submitted password or username text.
    await log_activity(db, _actor(user), "login_failed", {"reason": reason})


@router.post("/login")
async def login(
    request: Request,
    form_data: OAuth2PasswordRequestForm = Depends(),
    db: AsyncSession = Depends(get_db)
):
    account = form_data.username.strip().lower()
    check_login_allowed(request, account)

    result = await db.execute(
        select(User).where(
            User.email == form_data.username
        )
    )

    user = result.scalar_one_or_none()

    # Hash even for an unknown email, so response time does not reveal which accounts exist.
    if not verify_password(
        form_data.password,
        user.password_hash if user else DUMMY_PASSWORD_HASH
    ) or not user:
        record_login_failure(request, account)
        if user:  # unknown emails have no organization to log to; the rate limiter still counts them
            await _log_login_failure(db, user, "invalid_password")
        raise HTTPException(
            status_code=401,
            detail="Invalid email or password"
        )

    if not user.is_active:
        await _log_login_failure(db, user, "account_disabled")
        raise HTTPException(
            status_code=403,
            detail="User account is disabled",
        )

    organization = await db.get(Organization, user.organization_id)

    if organization is None or not organization.is_active:
        await _log_login_failure(db, user, "organization_disabled")
        raise HTTPException(
            status_code=403,
            detail="Organization access is disabled",
        )

    record_login_success(account)
    await log_activity(db, _actor(user), "login")

    token = create_access_token(
        user.id,
        user.role
    )

    return {
        "access_token": token,
        "token_type": "bearer",
        "user": {
            "id": user.id,
            "name": user.name,
            "email": user.email,
            "role": user.role,
            "designation": user.designation,
            "disabled_features": [] if user.role == "org_admin" else user.disabled_features,
        }
    }