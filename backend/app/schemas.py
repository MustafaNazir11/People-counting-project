from datetime import date
from typing import Annotated

from pydantic import AfterValidator, BaseModel, BeforeValidator, EmailStr, Field, model_validator

# shortcut: checks the ISO 3166 alpha-2 shape, not that the code is assigned; the admin UI offers only real
# countries. Upgrade to a code list if codes arrive from other clients.
CountryCode = Annotated[
    str,
    BeforeValidator(lambda v: v.strip().upper() if isinstance(v, str) else v),
    Field(pattern=r"^[A-Z]{2}$"),
]


class RegisterRequest(BaseModel):
    name: str
    email: EmailStr
    password: str
    organization_id: int


class LoginRequest(BaseModel):
    email: EmailStr
    password: str


class OrganizationCreateRequest(BaseModel):
    name: str = Field(
        min_length=2,
        max_length=255,
        strip_whitespace=True,
    )


class OrganizationStatusRequest(BaseModel):
    is_active: bool


class OrganizationDeleteRequest(BaseModel):
    confirm_name: str  # must equal the organization's name exactly


class LicenseTermRequest(BaseModel):
    license_start_date: date
    license_end_date: date

    @model_validator(mode="after")
    def _order(self):
        if self.license_end_date < self.license_start_date:
            raise ValueError("License end date must be on or after the start date")
        return self


def _clean(v):
    return (v.strip() or None) if isinstance(v, str) else v


class ServiceProviderRequest(BaseModel):
    # Both are required keys; null or blank clears the value.
    service_provider_name: Annotated[Annotated[str, Field(max_length=255)] | None, BeforeValidator(_clean)]
    service_provider_email: Annotated[EmailStr | None, BeforeValidator(_clean), AfterValidator(lambda v: v and v.lower())]



class StoreCreateRequest(BaseModel):
    name: str = Field(
        min_length=2,
        max_length=255,
        strip_whitespace=True,
    )
    location: str | None = Field(
        default=None,
        max_length=500,
    )
    country_code: CountryCode
    manager_ids: list[int] = Field(default=[], max_length=500)  # existing store users to give access to it


class StoreManagersRequest(BaseModel):
    manager_ids: list[int] = Field(max_length=500)


class StoreUpdateRequest(BaseModel):
    # Omitted fields are unchanged; name and country_code cannot be cleared.
    name: str | None = Field(default=None, min_length=2, max_length=255)
    location: str | None = Field(default=None, max_length=500)
    country_code: CountryCode | None = None


class StoreStatusRequest(BaseModel):
    is_active: bool



class ManagerCreateRequest(BaseModel):
    name: str = Field(
        min_length=2,
        max_length=255,
        strip_whitespace=True,
    )
    email: str = Field(
        min_length=3,
        max_length=255,
    )
    password: str = Field(
        min_length=8,
        max_length=128,
    )
    role: str = "store_user"
    designation: str | None = Field(default=None, max_length=120)
    store_ids: list[int] = []


class ManagerUpdateRequest(BaseModel):
    # Omitted fields are unchanged. Role is not editable.
    name: str | None = Field(default=None, min_length=2, max_length=255)
    email: Annotated[EmailStr | None, BeforeValidator(_clean), AfterValidator(lambda v: v and v.lower())] = None
    designation: str | None = Field(default=None, max_length=120)


class ManagerStoresRequest(BaseModel):
    store_ids: list[int]


class ManagerStatusRequest(BaseModel):
    is_active: bool


class ManagerPasswordRequest(BaseModel):
    password: str = Field(min_length=8, max_length=128)


class SensorCreateRequest(BaseModel):
    name: str
    store_id: int
    # Required: it is the device's HTTP Basic username, so no ':' or whitespace.
    serial_number: str = Field(min_length=1, max_length=100, pattern=r"^[^:\s]+$")
    model: str = "VS125"
    firmware_version: str | None = None
    ip_address: str | None = None

class SensorStatusRequest(BaseModel):
    is_enabled: bool

class SensorMoveRequest(BaseModel):
    store_id: int
    move_history: bool = False  # required once the sensor has readings: they follow it to the new store


class SensorUpdateRequest(BaseModel):
    # serial_number is not editable: it is the device's ingest username.
    name: str | None = Field(default=None, min_length=1, max_length=255)
    model: str | None = Field(default=None, max_length=50)
    firmware_version: str | None = Field(default=None, max_length=100)
    ip_address: str | None = Field(default=None, max_length=45)
