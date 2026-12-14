"""User and profile Pydantic schemas."""

from datetime import datetime
from enum import Enum
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, model_validator


class UserRole(str, Enum):
    """Supported account roles in FarmRescue AI."""

    FARMER = "farmer"
    BUYER = "buyer"
    ADMIN = "admin"


class BuyerType(str, Enum):
    """Categories of surplus produce buyers."""

    RESTAURANT = "restaurant"
    RETAILER = "retailer"
    WHOLESALER = "wholesaler"
    FOOD_PROCESSOR = "food_processor"
    OTHER = "other"


class ProfileBase(BaseModel):
    """Shared profile attributes."""

    full_name: str = Field(..., min_length=2, max_length=120)
    organization_name: str | None = Field(default=None, max_length=160)
    role: UserRole = UserRole.FARMER
    role_locked: bool = False
    buyer_type: BuyerType | None = None
    phone: str | None = Field(default=None, max_length=40)
    state: str = Field(default="", max_length=120)
    district: str = Field(default="", max_length=120)
    city_village: str = Field(default="", max_length=120)
    location: str = Field(default="", max_length=200)
    latitude: float | None = Field(default=None, ge=-90, le=90)
    longitude: float | None = Field(default=None, ge=-180, le=180)
    farm_location: str | None = Field(default=None, max_length=200)
    main_crops: list[str] = Field(default_factory=list)
    typical_available_quantity: float | None = Field(default=None, gt=0)
    preferred_crops: list[str] = Field(default_factory=list)
    typical_order_quantity: float | None = Field(default=None, gt=0)
    preferred_unit: str | None = Field(default=None, max_length=30)
    max_price_per_unit: float | None = Field(default=None, ge=0)

    @model_validator(mode="after")
    def validate_coordinates_pair(self) -> "ProfileBase":
        """Ensure latitude and longitude are either both provided or both omitted."""
        if (self.latitude is None) != (self.longitude is None):
            raise ValueError("Both latitude and longitude must be provided together.")
        return self


class ProfileResponse(ProfileBase):
    """Profile record returned from Supabase."""

    model_config = ConfigDict(from_attributes=True)

    id: UUID
    email: str | None = None
    created_at: datetime | None = None
    updated_at: datetime | None = None


class BuyerPreferences(BaseModel):
    """Buyer criteria used by the rule-based matching engine."""

    buyer_id: UUID | None = None
    buyer_name: str | None = Field(default=None, max_length=160)
    buyer_type: BuyerType | None = None
    location: str | None = Field(default=None, max_length=200)
    latitude: float | None = Field(default=None, ge=-90, le=90)
    longitude: float | None = Field(default=None, ge=-180, le=180)
    preferred_crops: list[str] = Field(default_factory=list)
    desired_quantity: float | None = Field(default=None, gt=0)
    desired_unit: str | None = Field(default=None, max_length=30)
    max_price_per_unit: float | None = Field(default=None, ge=0)
    min_freshness_days: int | None = Field(default=None, ge=0)

    @model_validator(mode="after")
    def validate_coordinates_pair(self) -> "BuyerPreferences":
        """Ensure latitude and longitude are either both provided or both omitted."""
        if (self.latitude is None) != (self.longitude is None):
            raise ValueError("Both latitude and longitude must be provided together.")
        return self
