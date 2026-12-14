-- =============================================================================
-- FarmRescue AI - Supabase PostgreSQL Schema
-- =============================================================================
-- Run this script in the Supabase SQL Editor to create the tables,
-- constraints, indexes, triggers, and baseline Row Level Security (RLS) policies.
-- =============================================================================

-- Enable pgcrypto/uuid helpers if not already active
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- -----------------------------------------------------------------------------
-- Shared trigger function to automatically maintain updated_at timestamps
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$;

-- -----------------------------------------------------------------------------
-- 1. PROFILES TABLE
-- Links to Supabase Auth users (auth.users) and stores farmer/buyer metadata.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.profiles (
    id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    email TEXT UNIQUE,
    full_name TEXT NOT NULL CHECK (char_length(trim(full_name)) >= 2),
    organization_name TEXT,
    role TEXT NOT NULL DEFAULT 'farmer'
        CHECK (role IN ('farmer', 'buyer', 'admin')),
    buyer_type TEXT
        CHECK (buyer_type IS NULL OR buyer_type IN ('restaurant', 'retailer', 'wholesaler', 'food_processor', 'other')),
    phone TEXT,
    location TEXT NOT NULL DEFAULT '' ,
    latitude DOUBLE PRECISION CHECK (latitude IS NULL OR (latitude >= -90 AND latitude <= 90)),
    longitude DOUBLE PRECISION CHECK (longitude IS NULL OR (longitude >= -180 AND longitude <= 180)),
    preferred_crops TEXT[] NOT NULL DEFAULT '{}',
    typical_order_quantity NUMERIC(12, 2) CHECK (typical_order_quantity IS NULL OR typical_order_quantity > 0),
    preferred_unit TEXT,
    max_price_per_unit NUMERIC(12, 2) CHECK (max_price_per_unit IS NULL OR max_price_per_unit >= 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT buyer_type_only_for_buyers CHECK (
        role = 'buyer' OR buyer_type IS NULL
    )
);

CREATE INDEX IF NOT EXISTS idx_profiles_role ON public.profiles(role);
CREATE INDEX IF NOT EXISTS idx_profiles_buyer_type ON public.profiles(buyer_type);
CREATE INDEX IF NOT EXISTS idx_profiles_location ON public.profiles(location);

DROP TRIGGER IF EXISTS trg_profiles_updated_at ON public.profiles;
CREATE TRIGGER trg_profiles_updated_at
    BEFORE UPDATE ON public.profiles
    FOR EACH ROW
    EXECUTE FUNCTION public.set_updated_at();

-- Automatically create a profile row when a new user signs up via Supabase Auth
CREATE OR REPLACE FUNCTION public.handle_new_auth_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    INSERT INTO public.profiles (id, email, full_name, role, location)
    VALUES (
        NEW.id,
        NEW.email,
        COALESCE(NULLIF(trim(NEW.raw_user_meta_data->>'full_name'), ''), split_part(COALESCE(NEW.email, 'User'), '@', 1)),
        CASE
            WHEN NEW.raw_user_meta_data->>'role' IN ('farmer', 'buyer', 'admin')
            THEN NEW.raw_user_meta_data->>'role'
            ELSE 'farmer'
        END,
        COALESCE(NEW.raw_user_meta_data->>'location', '')
    )
    ON CONFLICT (id) DO NOTHING;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
    AFTER INSERT ON auth.users
    FOR EACH ROW
    EXECUTE FUNCTION public.handle_new_auth_user();

-- -----------------------------------------------------------------------------
-- 2. LISTINGS TABLE
-- Stores surplus crop listings created by farmers.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.listings (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    farmer_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    crop_name TEXT NOT NULL CHECK (char_length(trim(crop_name)) >= 1),
    quantity NUMERIC(12, 2) NOT NULL CHECK (quantity > 0),
    unit TEXT NOT NULL CHECK (char_length(trim(unit)) >= 1),
    price_per_unit NUMERIC(12, 2) NOT NULL CHECK (price_per_unit >= 0),
    location TEXT NOT NULL CHECK (char_length(trim(location)) >= 1),
    latitude DOUBLE PRECISION CHECK (latitude IS NULL OR (latitude >= -90 AND latitude <= 90)),
    longitude DOUBLE PRECISION CHECK (longitude IS NULL OR (longitude >= -180 AND longitude <= 180)),
    harvest_date DATE NOT NULL,
    expiry_date DATE NOT NULL,
    freshness_window_days INTEGER GENERATED ALWAYS AS (expiry_date - harvest_date) STORED,
    description TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'available'
        CHECK (status IN ('available', 'reserved', 'sold', 'expired', 'draft')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT listings_valid_dates CHECK (expiry_date >= harvest_date)
);

CREATE INDEX IF NOT EXISTS idx_listings_farmer_id ON public.listings(farmer_id);
CREATE INDEX IF NOT EXISTS idx_listings_status ON public.listings(status);
CREATE INDEX IF NOT EXISTS idx_listings_crop_name ON public.listings(LOWER(crop_name));
CREATE INDEX IF NOT EXISTS idx_listings_location ON public.listings(LOWER(location));
CREATE INDEX IF NOT EXISTS idx_listings_expiry_date ON public.listings(expiry_date);
CREATE INDEX IF NOT EXISTS idx_listings_created_at ON public.listings(created_at DESC);

DROP TRIGGER IF EXISTS trg_listings_updated_at ON public.listings;
CREATE TRIGGER trg_listings_updated_at
    BEFORE UPDATE ON public.listings
    FOR EACH ROW
    EXECUTE FUNCTION public.set_updated_at();

-- -----------------------------------------------------------------------------
-- 3. ORDERS TABLE
-- Stores buyer purchase/rescue requests linked to crop listings.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.orders (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    listing_id UUID NOT NULL REFERENCES public.listings(id) ON DELETE CASCADE,
    buyer_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    farmer_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    quantity NUMERIC(12, 2) NOT NULL CHECK (quantity > 0),
    unit_price NUMERIC(12, 2) NOT NULL CHECK (unit_price >= 0),
    total_price NUMERIC(14, 2) NOT NULL CHECK (total_price >= 0),
    status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'confirmed', 'rejected', 'ready_for_pickup', 'completed', 'cancelled')),
    pickup_date DATE,
    notes TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT orders_buyer_not_farmer CHECK (buyer_id <> farmer_id)
);

CREATE INDEX IF NOT EXISTS idx_orders_listing_id ON public.orders(listing_id);
CREATE INDEX IF NOT EXISTS idx_orders_buyer_id ON public.orders(buyer_id);
CREATE INDEX IF NOT EXISTS idx_orders_farmer_id ON public.orders(farmer_id);
CREATE INDEX IF NOT EXISTS idx_orders_status ON public.orders(status);
CREATE INDEX IF NOT EXISTS idx_orders_created_at ON public.orders(created_at DESC);

DROP TRIGGER IF EXISTS trg_orders_updated_at ON public.orders;
CREATE TRIGGER trg_orders_updated_at
    BEFORE UPDATE ON public.orders
    FOR EACH ROW
    EXECUTE FUNCTION public.set_updated_at();

-- -----------------------------------------------------------------------------
-- 4. ROW LEVEL SECURITY (RLS)
-- Note: The FastAPI backend using SUPABASE_SERVICE_ROLE_KEY bypasses RLS
-- safely on the server side. These policies protect direct client access.
-- -----------------------------------------------------------------------------
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.listings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;

-- Profiles: authenticated users can read public profiles and update their own
DROP POLICY IF EXISTS "Profiles are viewable by authenticated users" ON public.profiles;
CREATE POLICY "Profiles are viewable by authenticated users"
    ON public.profiles FOR SELECT
    TO authenticated
    USING (true);

DROP POLICY IF EXISTS "Users can insert own profile" ON public.profiles;
CREATE POLICY "Users can insert own profile"
    ON public.profiles FOR INSERT
    TO authenticated
    WITH CHECK (auth.uid() = id);

DROP POLICY IF EXISTS "Users can update own profile" ON public.profiles;
CREATE POLICY "Users can update own profile"
    ON public.profiles FOR UPDATE
    TO authenticated
    USING (auth.uid() = id)
    WITH CHECK (auth.uid() = id);

-- Listings: anyone can view available listings; farmers manage their own
DROP POLICY IF EXISTS "Available listings are publicly readable" ON public.listings;
CREATE POLICY "Available listings are publicly readable"
    ON public.listings FOR SELECT
    USING (status = 'available' OR auth.uid() = farmer_id);

DROP POLICY IF EXISTS "Farmers can create own listings" ON public.listings;
CREATE POLICY "Farmers can create own listings"
    ON public.listings FOR INSERT
    TO authenticated
    WITH CHECK (auth.uid() = farmer_id);

DROP POLICY IF EXISTS "Farmers can update own listings" ON public.listings;
CREATE POLICY "Farmers can update own listings"
    ON public.listings FOR UPDATE
    TO authenticated
    USING (auth.uid() = farmer_id)
    WITH CHECK (auth.uid() = farmer_id);

DROP POLICY IF EXISTS "Farmers can delete own listings" ON public.listings;
CREATE POLICY "Farmers can delete own listings"
    ON public.listings FOR DELETE
    TO authenticated
    USING (auth.uid() = farmer_id);

-- Orders: visible to the buyer or farmer involved; buyers create orders
DROP POLICY IF EXISTS "Participants can view their orders" ON public.orders;
CREATE POLICY "Participants can view their orders"
    ON public.orders FOR SELECT
    TO authenticated
    USING (auth.uid() = buyer_id OR auth.uid() = farmer_id);

DROP POLICY IF EXISTS "Buyers can create orders" ON public.orders;
CREATE POLICY "Buyers can create orders"
    ON public.orders FOR INSERT
    TO authenticated
    WITH CHECK (auth.uid() = buyer_id);

DROP POLICY IF EXISTS "Participants can update their orders" ON public.orders;
CREATE POLICY "Participants can update their orders"
    ON public.orders FOR UPDATE
    TO authenticated
    USING (auth.uid() = buyer_id OR auth.uid() = farmer_id);
