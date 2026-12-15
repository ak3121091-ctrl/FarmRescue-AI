"""Crop listing Pydantic schemas and validation."""

from datetime import date, datetime, timedelta
from enum import Enum
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator


class ListingStatus(str, Enum):
    """Lifecycle status of a surplus crop listing."""

    AVAILABLE = "available"
    RESERVED = "reserved"
    SOLD = "sold"
    EXPIRED = "expired"
    DRAFT = "draft"


class ListingBase(BaseModel):
    """Common attributes for crop listings."""

    crop_name: str = Field(..., min_length=1, max_length=120, examples=["Heirloom Tomatoes"])
    quantity: float = Field(..., gt=0, examples=[250.0])
    unit: str = Field(..., min_length=1, max_length=30, examples=["kg"])
    price_per_unit: float = Field(..., ge=0, examples=[1.75])
    location: str = Field(..., min_length=1, max_length=200, examples=["Fresno, CA"])
    latitude: float | None = Field(default=None, ge=-90, le=90)
    longitude: float | None = Field(default=None, ge=-180, le=180)
    harvest_date: date
    expiry_date: date | None = None
    freshness_window_days: int | None = Field(default=None, ge=0, le=365)
    description: str = Field(default="", max_length=4000)
    status: ListingStatus = ListingStatus.AVAILABLE

    @field_validator("crop_name", "unit", "location")
    @classmethod
    def strip_non_empty(cls, value: str) -> str:
        """Trim surrounding whitespace and reject blank strings."""
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Field must not be blank.")
        return cleaned

    @field_validator("unit")
    @classmethod
    def normalize_unit(cls, value: str) -> str:
        """Normalize measurement unit casing."""
        return value.strip().lower()

    @field_validator("description")
    @classmethod
    def strip_description(cls, value: str) -> str:
        """Trim whitespace around description."""
        return value.strip()

    @model_validator(mode="after")
    def validate_coordinates_pair(self) -> "ListingBase":
        """Ensure latitude and longitude are either both provided or both omitted."""
        if (self.latitude is None) != (self.longitude is None):
            raise ValueError("Both latitude and longitude must be provided together.")
        return self


class ListingCreate(ListingBase):
    """Payload to create a new surplus crop listing."""

    farmer_id: UUID

    @model_validator(mode="after")
    def resolve_and_validate_freshness(self) -> "ListingCreate":
        """Derive expiry_date or freshness_window_days and verify consistency."""
        if self.expiry_date is None and self.freshness_window_days is None:
            raise ValueError(
                "Provide either 'expiry_date' or 'freshness_window_days' for the crop listing."
            )

        if self.expiry_date is None and self.freshness_window_days is not None:
            self.expiry_date = self.harvest_date + timedelta(days=self.freshness_window_days)
        elif self.expiry_date is not None and self.freshness_window_days is None:
            delta = (self.expiry_date - self.harvest_date).days
            if delta < 0:
                raise ValueError("expiry_date cannot be earlier than harvest_date.")
            self.freshness_window_days = delta
        elif self.expiry_date is not None and self.freshness_window_days is not None:
            delta = (self.expiry_date - self.harvest_date).days
            if delta < 0:
                raise ValueError("expiry_date cannot be earlier than harvest_date.")
            if delta != self.freshness_window_days:
                raise ValueError(
                    "expiry_date and freshness_window_days do not match harvest_date."
                )

        return self

    def to_db_payload(self) -> dict[str, object]:
        """Serialize fields for Supabase insertion (excluding generated column)."""
        payload: dict[str, object] = {
            "farmer_id": str(self.farmer_id),
            "crop_name": self.crop_name,
            "quantity": self.quantity,
            "unit": self.unit,
            "price_per_unit": self.price_per_unit,
            "location": self.location,
            "latitude": self.latitude,
            "longitude": self.longitude,
            "harvest_date": self.harvest_date.isoformat(),
            "expiry_date": self.expiry_date.isoformat() if self.expiry_date else None,
            "description": self.description,
            "status": self.status.value,
        }
        return payload


class ListingUpdate(BaseModel):
    """Payload to update an existing crop listing."""

    crop_name: str | None = Field(default=None, min_length=1, max_length=120)
    expected_updated_at: datetime | None = None
    quantity: float | None = Field(default=None, gt=0)
    unit: str | None = Field(default=None, min_length=1, max_length=30)
    price_per_unit: float | None = Field(default=None, ge=0)
    location: str | None = Field(default=None, min_length=1, max_length=200)
    latitude: float | None = Field(default=None, ge=-90, le=90)
    longitude: float | None = Field(default=None, ge=-180, le=180)
    harvest_date: date | None = None
    expiry_date: date | None = None
    freshness_window_days: int | None = Field(default=None, ge=0, le=365)
    description: str | None = Field(default=None, max_length=4000)
    status: ListingStatus | None = None

    @field_validator("crop_name", "unit", "location")
    @classmethod
    def strip_optional_non_empty(cls, value: str | None) -> str | None:
        """Trim non-null strings and reject blank strings."""
        if value is None:
            return None
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Field must not be blank.")
        return cleaned

    @field_validator("unit")
    @classmethod
    def normalize_optional_unit(cls, value: str | None) -> str | None:
        """Normalize measurement unit casing when provided."""
        return value.strip().lower() if value is not None else None

    @field_validator("description")
    @classmethod
    def strip_optional_description(cls, value: str | None) -> str | None:
        """Trim whitespace around optional description."""
        return value.strip() if value is not None else None

    @model_validator(mode="after")
    def validate_coordinates_pair(self) -> "ListingUpdate":
        required = {"description", "crop_name", "quantity", "unit", "price_per_unit", "location",
                    "harvest_date", "expiry_date", "status", "freshness_window_days"}
        for field in required & self.model_fields_set:
            if getattr(self, field) is None:
                raise ValueError(f"{field} cannot be null")
        if ("latitude" in self.model_fields_set) != ("longitude" in self.model_fields_set):
            raise ValueError("Update both coordinates together")
        if (self.latitude is None) != (self.longitude is None):
            raise ValueError("Both latitude and longitude must be provided together.")
        return self


class ListingResponse(BaseModel):
    """Crop listing record returned by the API."""

    model_config = ConfigDict(from_attributes=True)

    id: UUID
    farmer_id: UUID
    crop_name: str
    quantity: float
    unit: str
    price_per_unit: float
    location: str
    latitude: float | None = None
    longitude: float | None = None
    harvest_date: date
    expiry_date: date
    freshness_window_days: int
    description: str = ""
    status: ListingStatus
    created_at: datetime | None = None
    updated_at: datetime | None = None


class ListingListResponse(BaseModel):
    """Paginated/list wrapper for crop listings."""

    items: list[ListingResponse]
    count: int


class DeleteListingResponse(BaseModel):
    """Confirmation payload returned when a listing is deleted."""

    deleted: bool = True
    id: UUID
    message: str = "Listing deleted successfully."
