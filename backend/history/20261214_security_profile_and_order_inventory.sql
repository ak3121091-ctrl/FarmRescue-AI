-- =============================================================================
-- FarmRescue AI - Additive Security, Profile Schema, & Order Inventory Migration
-- =============================================================================
-- Safe, idempotent, additive migration for live Supabase PostgreSQL databases.
-- Does NOT drop tables or delete existing user/listing/order records.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. PROFILE SCHEMA COMPATIBILITY (additive columns matching frontend & backend)
-- -----------------------------------------------------------------------------
ALTER TABLE public.profiles
    ADD COLUMN IF NOT EXISTS state TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS district TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS city_village TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS farm_location TEXT,
    ADD COLUMN IF NOT EXISTS main_crops TEXT[] NOT NULL DEFAULT '{}',
    ADD COLUMN IF NOT EXISTS typical_available_quantity NUMERIC(12, 2),
    ADD COLUMN IF NOT EXISTS role_locked BOOLEAN NOT NULL DEFAULT FALSE;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'profiles_typical_available_quantity_check'
          AND conrelid = 'public.profiles'::regclass
    ) THEN
        ALTER TABLE public.profiles
            ADD CONSTRAINT profiles_typical_available_quantity_check
            CHECK (typical_available_quantity IS NULL OR typical_available_quantity > 0);
    END IF;
END
$$;

CREATE INDEX IF NOT EXISTS idx_profiles_state ON public.profiles(LOWER(state));
CREATE INDEX IF NOT EXISTS idx_profiles_district ON public.profiles(LOWER(district));

-- Backfill role_locked = TRUE for all pre-existing established profiles without
-- touching blank Google OAuth fallback rows waiting for initial role selection.
UPDATE public.profiles
SET role_locked = TRUE
WHERE role_locked = FALSE
  AND (
      role IN ('buyer', 'admin')
      OR NULLIF(trim(COALESCE(location, '')), '') IS NOT NULL
      OR NULLIF(trim(COALESCE(state, '')), '') IS NOT NULL
      OR NULLIF(trim(COALESCE(district, '')), '') IS NOT NULL
      OR NULLIF(trim(COALESCE(city_village, '')), '') IS NOT NULL
      OR NULLIF(trim(COALESCE(phone, '')), '') IS NOT NULL
      OR NULLIF(trim(COALESCE(organization_name, '')), '') IS NOT NULL
      OR NULLIF(trim(COALESCE(farm_location, '')), '') IS NOT NULL
      OR COALESCE(array_length(main_crops, 1), 0) > 0
      OR typical_available_quantity IS NOT NULL
  );

-- -----------------------------------------------------------------------------
-- 2. PROFILE ROLE ESCALATION SECURITY (Postgres triggers + RLS enforcement)
-- -----------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.is_trusted_server_role();

-- Never accept 'admin' from public signup user_metadata; only allow 'farmer' or 'buyer'
-- (defaulting to 'farmer' until explicit onboarding completes).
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

-- Enforce profile role immutability and block client-side admin escalation.
-- Uses SECURITY INVOKER and verified Supabase JWT claims (`auth.role() = 'service_role'`),
-- never `current_user`.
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
        -- Never permit non-service_role requests to escalate to admin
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

        -- Established roles cannot be changed by authenticated users
        IF COALESCE(OLD.role_locked, FALSE) = TRUE THEN
            IF NEW.role IS DISTINCT FROM OLD.role THEN
                RAISE EXCEPTION 'Existing account role cannot be changed.'
                    USING ERRCODE = '42501';
            END IF;
            NEW.role_locked := TRUE;
            RETURN NEW;
        END IF;

        -- First-time onboarding (OLD.role_locked = FALSE): permit choosing farmer or buyer once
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

DROP TRIGGER IF EXISTS trg_guard_profile_role_change ON public.profiles;
DROP TRIGGER IF EXISTS trg_profiles_role_security ON public.profiles;
CREATE TRIGGER trg_profiles_role_security
    BEFORE INSERT OR UPDATE ON public.profiles
    FOR EACH ROW
    EXECUTE FUNCTION public.enforce_profile_role_security();

-- Restrict profile reads to the owner (backend service_role bypasses RLS safely)
DROP POLICY IF EXISTS "Profiles are viewable by authenticated users" ON public.profiles;
DROP POLICY IF EXISTS "Users can view own profile" ON public.profiles;
CREATE POLICY "Users can view own profile"
    ON public.profiles FOR SELECT
    TO authenticated
    USING (auth.uid() = id);

-- Harden profiles RLS policies against direct role escalation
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

-- Harden orders RLS update policy with WITH CHECK
DROP POLICY IF EXISTS "Participants can update their orders" ON public.orders;
CREATE POLICY "Participants can update their orders"
    ON public.orders FOR UPDATE
    TO authenticated
    USING (auth.uid() = buyer_id OR auth.uid() = farmer_id)
    WITH CHECK (auth.uid() = buyer_id OR auth.uid() = farmer_id);

-- -----------------------------------------------------------------------------
-- 3. LISTINGS QUANTITY CONSTRAINT & ATOMIC ORDER INVENTORY RPCS
-- -----------------------------------------------------------------------------
-- Allow reserved/sold listings to hold quantity = 0 when fully claimed by orders
ALTER TABLE public.listings DROP CONSTRAINT IF EXISTS listings_quantity_check;
ALTER TABLE public.listings
    ADD CONSTRAINT listings_quantity_check CHECK (quantity >= 0);

-- Atomically validate available inventory, deduct quantity, sync listing status, and create order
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
    v_listing public.listings%ROWTYPE;
    v_remaining NUMERIC(12, 2);
    v_next_status TEXT;
    v_unit_price NUMERIC(12, 2);
    v_total_price NUMERIC(14, 2);
    v_created public.orders%ROWTYPE;
BEGIN
    IF p_quantity IS NULL OR p_quantity <= 0 THEN
        RAISE EXCEPTION 'INVALID_QUANTITY: Requested quantity must be greater than 0.'
            USING ERRCODE = 'P0001';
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

    IF v_listing.farmer_id = p_buyer_id THEN
        RAISE EXCEPTION 'SELF_ORDER_FORBIDDEN: Farmers cannot place purchase orders on their own listings.'
            USING ERRCODE = 'P0001';
    END IF;

    IF p_quantity > v_listing.quantity THEN
        RAISE EXCEPTION 'INSUFFICIENT_INVENTORY: Requested quantity (%) exceeds available listing quantity (% %).' ,
            p_quantity, v_listing.quantity, v_listing.unit
            USING ERRCODE = 'P0001';
    END IF;

    v_remaining := ROUND((v_listing.quantity - p_quantity)::numeric, 2);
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
    v_total_price := ROUND((p_quantity * v_unit_price)::numeric, 2);

    INSERT INTO public.orders (
        listing_id,
        buyer_id,
        farmer_id,
        quantity,
        unit_price,
        total_price,
        status,
        pickup_date,
        notes
    )
    VALUES (
        p_listing_id,
        p_buyer_id,
        v_listing.farmer_id,
        ROUND(p_quantity::numeric, 2),
        v_unit_price,
        v_total_price,
        'pending',
        p_pickup_date,
        p_notes
    )
    RETURNING * INTO v_created;

    RETURN NEXT v_created;
END;
$$;

-- Atomically transition order status and restore/finalize parent listing inventory & status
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
    v_is_buyer BOOLEAN;
    v_is_farmer BOOLEAN;
    v_is_admin BOOLEAN;
    v_allowed BOOLEAN := FALSE;
    v_restored NUMERIC(12, 2);
    v_has_other_active BOOLEAN := FALSE;
BEGIN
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
    v_is_admin := (p_actor_role = 'admin');

    IF NOT (v_is_buyer OR v_is_farmer OR v_is_admin) THEN
        RAISE EXCEPTION 'FORBIDDEN_PARTICIPANT: You do not have permission to update this order.'
            USING ERRCODE = '42501';
    END IF;

    IF v_is_buyer AND NOT v_is_admin AND p_new_status <> 'cancelled' THEN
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

    UPDATE public.orders
    SET status = p_new_status,
        notes = CASE WHEN p_update_notes THEN p_notes ELSE notes END
    WHERE id = p_order_id
    RETURNING * INTO v_updated;

    IF FOUND AND v_listing.id IS NOT NULL AND v_order.status <> p_new_status THEN
        IF p_new_status IN ('rejected', 'cancelled')
           AND v_order.status IN ('pending', 'confirmed', 'ready_for_pickup') THEN
            v_restored := ROUND((v_listing.quantity + v_order.quantity)::numeric, 2);
            UPDATE public.listings
            SET quantity = v_restored,
                status = CASE
                    WHEN status IN ('reserved', 'sold') THEN 'available'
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

REVOKE ALL ON FUNCTION public.create_order_with_inventory(UUID, UUID, NUMERIC, DATE, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_order_with_inventory(UUID, UUID, NUMERIC, DATE, TEXT) TO service_role;

REVOKE ALL ON FUNCTION public.transition_order_with_inventory(UUID, UUID, TEXT, TEXT, TEXT, BOOLEAN) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.transition_order_with_inventory(UUID, UUID, TEXT, TEXT, TEXT, BOOLEAN) TO service_role;
