-- =============================================================================
-- FarmRescue AI - Supabase PostgreSQL Schema
-- =============================================================================
-- Run this script in the Supabase SQL Editor to create the tables,
-- constraints, indexes, triggers, atomic order RPCs, and Row Level Security (RLS).
-- =============================================================================

-- Enable pgcrypto/uuid helpers if not already active
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- -----------------------------------------------------------------------------
-- Shared trigger function to automatically maintain updated_at timestamps
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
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
    role_locked BOOLEAN NOT NULL DEFAULT FALSE,
    buyer_type TEXT
        CHECK (buyer_type IS NULL OR buyer_type IN ('restaurant', 'retailer', 'wholesaler', 'food_processor', 'other')),
    phone TEXT,
    state TEXT NOT NULL DEFAULT '',
    district TEXT NOT NULL DEFAULT '',
    city_village TEXT NOT NULL DEFAULT '',
    location TEXT NOT NULL DEFAULT '',
    latitude DOUBLE PRECISION CHECK (latitude IS NULL OR (latitude >= -90 AND latitude <= 90)),
    longitude DOUBLE PRECISION CHECK (longitude IS NULL OR (longitude >= -180 AND longitude <= 180)),
    farm_location TEXT,
    main_crops TEXT[] NOT NULL DEFAULT '{}',
    typical_available_quantity NUMERIC(12, 2) CHECK (typical_available_quantity IS NULL OR typical_available_quantity > 0),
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
CREATE INDEX IF NOT EXISTS idx_profiles_state ON public.profiles(LOWER(state));
CREATE INDEX IF NOT EXISTS idx_profiles_district ON public.profiles(LOWER(district));

DROP TRIGGER IF EXISTS trg_profiles_updated_at ON public.profiles;
CREATE TRIGGER trg_profiles_updated_at
    BEFORE UPDATE ON public.profiles
    FOR EACH ROW
    EXECUTE FUNCTION public.set_updated_at();

-- Automatically create a profile row when a new user signs up via Supabase Auth.
-- Never accept 'admin' from public signup metadata.
CREATE OR REPLACE FUNCTION public.handle_new_auth_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_meta_role TEXT;
    v_assigned_role TEXT;
    v_role_locked BOOLEAN;
    v_buyer_type TEXT;
    v_main_crops TEXT[];
    v_preferred_crops TEXT[];
BEGIN
    v_meta_role := NEW.raw_user_meta_data->>'role';
    IF v_meta_role IN ('farmer', 'buyer') THEN
        v_assigned_role := v_meta_role;
        v_role_locked := TRUE;
    ELSE
        v_assigned_role := 'farmer';
        v_role_locked := FALSE;
    END IF;

    IF v_assigned_role = 'buyer'
       AND (NEW.raw_user_meta_data->>'buyer_type') IN ('restaurant', 'retailer', 'wholesaler', 'food_processor', 'other') THEN
        v_buyer_type := NEW.raw_user_meta_data->>'buyer_type';
    ELSE
        v_buyer_type := NULL;
    END IF;

    IF v_assigned_role = 'farmer'
       AND jsonb_typeof(NEW.raw_user_meta_data->'main_crops') = 'array' THEN
        SELECT COALESCE(array_agg(elem), '{}')
        INTO v_main_crops
        FROM jsonb_array_elements_text(NEW.raw_user_meta_data->'main_crops') AS elem;
    ELSE
        v_main_crops := '{}';
    END IF;

    IF v_assigned_role = 'buyer'
       AND jsonb_typeof(NEW.raw_user_meta_data->'preferred_crops') = 'array' THEN
        SELECT COALESCE(array_agg(elem), '{}')
        INTO v_preferred_crops
        FROM jsonb_array_elements_text(NEW.raw_user_meta_data->'preferred_crops') AS elem;
    ELSE
        v_preferred_crops := '{}';
    END IF;

    INSERT INTO public.profiles (
        id,
        email,
        full_name,
        role,
        role_locked,
        phone,
        state,
        district,
        city_village,
        location,
        organization_name,
        buyer_type,
        farm_location,
        main_crops,
        preferred_crops
    )
    VALUES (
        NEW.id,
        NEW.email,
        COALESCE(
            NULLIF(trim(NEW.raw_user_meta_data->>'full_name'), ''),
            NULLIF(trim(NEW.raw_user_meta_data->>'name'), ''),
            split_part(COALESCE(NEW.email, 'User'), '@', 1)
        ),
        v_assigned_role,
        v_role_locked,
        NULLIF(trim(COALESCE(NEW.raw_user_meta_data->>'phone', '')), ''),
        COALESCE(trim(NEW.raw_user_meta_data->>'state'), ''),
        COALESCE(trim(NEW.raw_user_meta_data->>'district'), ''),
        COALESCE(trim(NEW.raw_user_meta_data->>'city_village'), ''),
        COALESCE(trim(NEW.raw_user_meta_data->>'location'), ''),
        NULLIF(trim(COALESCE(NEW.raw_user_meta_data->>'organization_name', '')), ''),
        v_buyer_type,
        CASE
            WHEN v_assigned_role = 'farmer'
            THEN NULLIF(trim(COALESCE(NEW.raw_user_meta_data->>'farm_location', '')), '')
            ELSE NULL
        END,
        v_main_crops,
        v_preferred_crops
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

-- Enforce profile role immutability and block client-side admin escalation.
-- Uses SECURITY INVOKER and verified Supabase JWT claims (`auth.role() = 'service_role'`).
CREATE OR REPLACE FUNCTION public.enforce_profile_role_security()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
    v_jwt_role TEXT;
    v_is_service_role BOOLEAN;
BEGIN
    v_jwt_role := COALESCE(
        NULLIF(auth.role(), ''),
        NULLIF(current_setting('request.jwt.claim.role', true), ''),
        ''
    );
    v_is_service_role := (v_jwt_role = 'service_role');

    IF v_is_service_role THEN
        RETURN NEW;
    END IF;

    IF TG_OP = 'INSERT' THEN
        IF NEW.role NOT IN ('farmer', 'buyer') THEN
            RAISE EXCEPTION 'Only a verified service_role request can assign the admin role.'
                USING ERRCODE = '42501';
        END IF;
        IF v_jwt_role = 'authenticated' THEN
            NEW.role_locked := TRUE;
        END IF;
        RETURN NEW;
    END IF;

    IF TG_OP = 'UPDATE' THEN
        IF NEW.role = 'admin' AND OLD.role IS DISTINCT FROM 'admin' THEN
            RAISE EXCEPTION 'Only a verified service_role request can assign the admin role.'
                USING ERRCODE = '42501';
        END IF;

        IF NEW.role NOT IN ('farmer', 'buyer', 'admin') THEN
            RAISE EXCEPTION 'Invalid profile role.'
                USING ERRCODE = '42501';
        END IF;

        IF COALESCE(OLD.role_locked, FALSE) = TRUE
           AND COALESCE(NEW.role_locked, FALSE) = FALSE THEN
            RAISE EXCEPTION 'Authenticated users cannot modify role_locked.'
                USING ERRCODE = '42501';
        END IF;

        IF COALESCE(OLD.role_locked, FALSE) = TRUE THEN
            IF NEW.role IS DISTINCT FROM OLD.role THEN
                RAISE EXCEPTION 'Existing account role cannot be changed.'
                    USING ERRCODE = '42501';
            END IF;
            NEW.role_locked := TRUE;
            RETURN NEW;
        END IF;

        IF NEW.role NOT IN ('farmer', 'buyer') THEN
            RAISE EXCEPTION 'Onboarding role must be farmer or buyer.'
                USING ERRCODE = '42501';
        END IF;

        IF NEW.role IS DISTINCT FROM OLD.role
           OR COALESCE(NEW.role_locked, FALSE) = TRUE
           OR NULLIF(trim(COALESCE(NEW.phone, '')), '') IS NOT NULL
           OR NULLIF(trim(COALESCE(NEW.state, '')), '') IS NOT NULL
           OR NULLIF(trim(COALESCE(NEW.district, '')), '') IS NOT NULL
           OR NULLIF(trim(COALESCE(NEW.city_village, '')), '') IS NOT NULL
           OR NULLIF(trim(COALESCE(NEW.location, '')), '') IS NOT NULL
           OR NULLIF(trim(COALESCE(NEW.organization_name, '')), '') IS NOT NULL
           OR NULLIF(trim(COALESCE(NEW.farm_location, '')), '') IS NOT NULL
           OR cardinality(COALESCE(NEW.main_crops, ARRAY[]::TEXT[])) > 0
           OR NEW.typical_available_quantity IS NOT NULL THEN
            NEW.role_locked := TRUE;
        END IF;

        RETURN NEW;
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_profiles_role_security ON public.profiles;
CREATE TRIGGER trg_profiles_role_security
    BEFORE INSERT OR UPDATE ON public.profiles
    FOR EACH ROW
    EXECUTE FUNCTION public.enforce_profile_role_security();

-- -----------------------------------------------------------------------------
-- 2. LISTINGS TABLE
-- Stores surplus crop listings created by farmers.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.listings (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    farmer_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    crop_name TEXT NOT NULL CHECK (char_length(trim(crop_name)) >= 1),
    quantity NUMERIC(12, 2) NOT NULL CHECK (quantity >= 0),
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
    inventory_restored BOOLEAN NOT NULL DEFAULT FALSE,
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

-- Atomic inventory reservation and listing sync functions
CREATE OR REPLACE FUNCTION public.create_order_with_inventory(
    p_listing_id UUID,
    p_buyer_id UUID,
    p_quantity NUMERIC,
    p_pickup_date DATE DEFAULT NULL,
    p_notes TEXT DEFAULT NULL
)
RETURNS SETOF public.orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_buyer_role TEXT;
    v_listing public.listings%ROWTYPE;
    v_qty_rounded NUMERIC(12, 2);
    v_remaining NUMERIC(12, 2);
    v_next_status TEXT;
    v_unit_price NUMERIC(12, 2);
    v_total_price NUMERIC(14, 2);
    v_created public.orders%ROWTYPE;
BEGIN
    v_qty_rounded := ROUND(COALESCE(p_quantity, 0)::numeric, 2);
    IF p_quantity IS NULL OR p_quantity <= 0 OR v_qty_rounded <= 0 THEN
        RAISE EXCEPTION 'INVALID_QUANTITY: Requested quantity must be greater than 0.'
            USING ERRCODE = 'P0001';
    END IF;

    SELECT role
    INTO v_buyer_role
    FROM public.profiles
    WHERE id = p_buyer_id;

    IF NOT FOUND OR v_buyer_role NOT IN ('buyer', 'admin') THEN
        RAISE EXCEPTION 'FORBIDDEN_PARTICIPANT: Only registered buyer accounts can place orders.'
            USING ERRCODE = '42501';
    END IF;

    SELECT *
    INTO v_listing
    FROM public.listings
    WHERE id = p_listing_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'LISTING_NOT_FOUND: Listing % not found.', p_listing_id
            USING ERRCODE = 'P0002';
    END IF;

    IF v_listing.status <> 'available' THEN
        RAISE EXCEPTION 'LISTING_UNAVAILABLE: Listing is currently % and cannot accept new orders.', v_listing.status
            USING ERRCODE = 'P0001';
    END IF;

    IF v_listing.expiry_date < CURRENT_DATE THEN
        RAISE EXCEPTION 'LISTING_UNAVAILABLE: This crop listing has passed its expiry date.'
            USING ERRCODE = 'P0001';
    END IF;

    IF v_listing.farmer_id = p_buyer_id THEN
        RAISE EXCEPTION 'SELF_ORDER_FORBIDDEN: Farmers cannot place purchase orders on their own listings.'
            USING ERRCODE = 'P0001';
    END IF;

    IF v_qty_rounded > v_listing.quantity THEN
        RAISE EXCEPTION 'INSUFFICIENT_INVENTORY: Requested quantity (%) exceeds available listing quantity (% %).' ,
            v_qty_rounded, v_listing.quantity, v_listing.unit
            USING ERRCODE = 'P0001';
    END IF;

    v_remaining := ROUND((v_listing.quantity - v_qty_rounded)::numeric, 2);
    IF v_remaining <= 0 THEN
        v_remaining := 0;
        v_next_status := 'reserved';
    ELSE
        v_next_status := 'available';
    END IF;

    UPDATE public.listings
    SET quantity = v_remaining,
        status = v_next_status
    WHERE id = p_listing_id;

    v_unit_price := v_listing.price_per_unit;
    v_total_price := ROUND((v_qty_rounded * v_unit_price)::numeric, 2);

    INSERT INTO public.orders (
        listing_id,
        buyer_id,
        farmer_id,
        quantity,
        unit_price,
        total_price,
        status,
        pickup_date,
        notes,
        inventory_restored
    )
    VALUES (
        p_listing_id,
        p_buyer_id,
        v_listing.farmer_id,
        v_qty_rounded,
        v_unit_price,
        v_total_price,
        'pending',
        p_pickup_date,
        p_notes,
        FALSE
    )
    RETURNING * INTO v_created;

    RETURN NEXT v_created;
END;
$$;

CREATE OR REPLACE FUNCTION public.transition_order_with_inventory(
    p_order_id UUID,
    p_actor_id UUID,
    p_actor_role TEXT,
    p_new_status TEXT,
    p_notes TEXT DEFAULT NULL,
    p_update_notes BOOLEAN DEFAULT FALSE
)
RETURNS SETOF public.orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_order public.orders%ROWTYPE;
    v_listing public.listings%ROWTYPE;
    v_updated public.orders%ROWTYPE;
    v_actor_db_role TEXT;
    v_is_buyer BOOLEAN;
    v_is_farmer BOOLEAN;
    v_is_admin BOOLEAN;
    v_allowed BOOLEAN := FALSE;
    v_should_restore BOOLEAN := FALSE;
    v_restored NUMERIC(12, 2);
    v_has_other_active BOOLEAN := FALSE;
BEGIN
    IF p_new_status NOT IN ('pending', 'confirmed', 'rejected', 'ready_for_pickup', 'completed', 'cancelled') THEN
        RAISE EXCEPTION 'INVALID_TRANSITION: Unsupported target order status %.', COALESCE(p_new_status, '<null>')
            USING ERRCODE = 'P0001';
    END IF;

    SELECT role
    INTO v_actor_db_role
    FROM public.profiles
    WHERE id = p_actor_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'FORBIDDEN_PARTICIPANT: Actor profile not found.'
            USING ERRCODE = '42501';
    END IF;

    SELECT *
    INTO v_order
    FROM public.orders
    WHERE id = p_order_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'ORDER_NOT_FOUND: Order % not found.', p_order_id
            USING ERRCODE = 'P0002';
    END IF;

    v_is_buyer := (v_order.buyer_id = p_actor_id);
    v_is_farmer := (v_order.farmer_id = p_actor_id);
    v_is_admin := (v_actor_db_role = 'admin' AND p_actor_role = 'admin');

    IF NOT (v_is_buyer OR v_is_farmer OR v_is_admin) THEN
        RAISE EXCEPTION 'FORBIDDEN_PARTICIPANT: You do not have permission to update this order.'
            USING ERRCODE = '42501';
    END IF;

    IF v_is_buyer AND NOT v_is_admin AND NOT v_is_farmer AND p_new_status <> 'cancelled' THEN
        RAISE EXCEPTION 'BUYER_ONLY_CANCEL: Buyers can only cancel their own orders.'
            USING ERRCODE = '42501';
    END IF;

    v_allowed := CASE v_order.status
        WHEN 'pending' THEN p_new_status IN ('pending', 'confirmed', 'rejected', 'cancelled')
        WHEN 'confirmed' THEN p_new_status IN ('confirmed', 'ready_for_pickup', 'completed', 'cancelled')
        WHEN 'ready_for_pickup' THEN p_new_status IN ('ready_for_pickup', 'completed', 'cancelled')
        WHEN 'rejected' THEN p_new_status = 'rejected'
        WHEN 'completed' THEN p_new_status = 'completed'
        WHEN 'cancelled' THEN p_new_status = 'cancelled'
        ELSE FALSE
    END;

    IF NOT v_allowed THEN
        RAISE EXCEPTION 'INVALID_TRANSITION: Cannot transition order from % to %.',
            v_order.status, p_new_status
            USING ERRCODE = 'P0001';
    END IF;

    SELECT *
    INTO v_listing
    FROM public.listings
    WHERE id = v_order.listing_id
    FOR UPDATE;

    v_should_restore := (
        v_order.status <> p_new_status
        AND p_new_status IN ('rejected', 'cancelled')
        AND v_order.status IN ('pending', 'confirmed', 'ready_for_pickup')
        AND NOT COALESCE(v_order.inventory_restored, FALSE)
    );

    UPDATE public.orders
    SET status = p_new_status,
        notes = CASE WHEN p_update_notes THEN p_notes ELSE notes END,
        inventory_restored = CASE WHEN v_should_restore THEN TRUE ELSE inventory_restored END
    WHERE id = p_order_id
    RETURNING * INTO v_updated;

    IF FOUND AND v_listing.id IS NOT NULL AND v_order.status <> p_new_status THEN
        IF v_should_restore THEN
            v_restored := ROUND((v_listing.quantity + v_order.quantity)::numeric, 2);
            UPDATE public.listings
            SET quantity = v_restored,
                status = CASE
                    WHEN status IN ('reserved', 'sold') AND v_restored > 0 THEN 'available'
                    ELSE status
                END
            WHERE id = v_listing.id;
        ELSIF p_new_status = 'completed' THEN
            SELECT EXISTS (
                SELECT 1
                FROM public.orders
                WHERE listing_id = v_listing.id
                  AND id <> v_order.id
                  AND status IN ('pending', 'confirmed', 'ready_for_pickup')
            ) INTO v_has_other_active;

            IF v_listing.quantity <= 0
               AND NOT v_has_other_active
               AND v_listing.status IN ('available', 'reserved') THEN
                UPDATE public.listings
                SET status = 'sold'
                WHERE id = v_listing.id;
            END IF;
        END IF;
    END IF;

    RETURN NEXT v_updated;
END;
$$;

REVOKE ALL ON FUNCTION public.create_order_with_inventory(UUID, UUID, NUMERIC, DATE, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_order_with_inventory(UUID, UUID, NUMERIC, DATE, TEXT) TO service_role;

REVOKE ALL ON FUNCTION public.transition_order_with_inventory(UUID, UUID, TEXT, TEXT, TEXT, BOOLEAN) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.transition_order_with_inventory(UUID, UUID, TEXT, TEXT, TEXT, BOOLEAN) TO service_role;

-- -----------------------------------------------------------------------------
-- 4. ROW LEVEL SECURITY (RLS)
-- Note: The FastAPI backend using SUPABASE_SERVICE_ROLE_KEY bypasses RLS
-- safely on the server side. These policies protect direct client access.
-- -----------------------------------------------------------------------------
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.listings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;

-- Profiles: users can read their own profile; role changes & admin assignment
-- are strictly guarded by policies + trg_profiles_role_security trigger.
DROP POLICY IF EXISTS "Profiles are viewable by authenticated users" ON public.profiles;
DROP POLICY IF EXISTS "Users can view own profile" ON public.profiles;
CREATE POLICY "Users can view own profile"
    ON public.profiles FOR SELECT
    TO authenticated
    USING (auth.uid() = id);

DROP POLICY IF EXISTS "Users can insert own profile" ON public.profiles;
CREATE POLICY "Users can insert own profile"
    ON public.profiles FOR INSERT
    TO authenticated
    WITH CHECK (auth.uid() = id AND role IN ('farmer', 'buyer'));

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

-- Orders: participants can view their own orders via RLS; all writes go through
-- atomic FastAPI / service_role RPCs (no direct client INSERT/UPDATE bypass).
DROP POLICY IF EXISTS "Participants can view their orders" ON public.orders;
CREATE POLICY "Participants can view their orders"
    ON public.orders FOR SELECT
    TO authenticated
    USING (auth.uid() = buyer_id OR auth.uid() = farmer_id);

DROP POLICY IF EXISTS "Buyers can create orders" ON public.orders;
DROP POLICY IF EXISTS "Participants can update their orders" ON public.orders;

REVOKE INSERT, UPDATE, DELETE ON TABLE public.orders FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.orders TO authenticated;
GRANT ALL ON TABLE public.orders TO service_role;

-- Notifications table (strict owner isolation)
CREATE TABLE IF NOT EXISTS public.notifications (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    recipient_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    title TEXT NOT NULL CHECK (char_length(trim(title)) >= 1 AND char_length(title) <= 180),
    message TEXT NOT NULL CHECK (char_length(trim(message)) >= 1 AND char_length(message) <= 1000),
    type TEXT NOT NULL CHECK (
        type IN (
            'order_placed',
            'order_received',
            'order_confirmed',
            'order_rejected',
            'order_ready_for_pickup',
            'order_completed',
            'order_cancelled',
            'listing_low_stock',
            'listing_reserved',
            'listing_expired',
            'listing_match_available'
        )
    ),
    related_entity_type TEXT CHECK (related_entity_type IN ('order', 'listing', 'match')),
    related_entity_id UUID,
    action_url TEXT,
    dedupe_key TEXT UNIQUE,
    is_read BOOLEAN NOT NULL DEFAULT FALSE,
    read_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_notifications_recipient_unread_created
    ON public.notifications(recipient_id, is_read, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_notifications_recipient_created
    ON public.notifications(recipient_id, created_at DESC);

ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.notifications FROM PUBLIC, anon;
GRANT SELECT, UPDATE, DELETE ON TABLE public.notifications TO authenticated;
GRANT ALL ON TABLE public.notifications TO service_role;

DROP POLICY IF EXISTS "Users can view own notifications" ON public.notifications;
CREATE POLICY "Users can view own notifications"
    ON public.notifications FOR SELECT
    TO authenticated
    USING (auth.uid() = recipient_id);

DROP POLICY IF EXISTS "Users can update own notifications" ON public.notifications;
CREATE POLICY "Users can update own notifications"
    ON public.notifications FOR UPDATE
    TO authenticated
    USING (auth.uid() = recipient_id)
    WITH CHECK (auth.uid() = recipient_id);

DROP POLICY IF EXISTS "Users can delete own notifications" ON public.notifications;
CREATE POLICY "Users can delete own notifications"
    ON public.notifications FOR DELETE
    TO authenticated
    USING (auth.uid() = recipient_id);
