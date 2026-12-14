-- =============================================================================
-- FarmRescue AI - 002 Critical Profile Role Security Fix
-- =============================================================================
-- Additive, idempotent migration reconciling 001_security_and_profile_compatibility.sql
-- and 20261214_security_profile_and_order_inventory.sql.
--
-- Security decisions:
-- 1. Eliminates `is_trusted_server_role()` / `current_user` checks inside
--    SECURITY DEFINER functions (where `current_user` becomes the function owner
--    `postgres`, allowing authenticated callers to bypass role protection).
-- 2. Uses `SECURITY INVOKER` on `public.enforce_profile_role_security()` and
--    authorizes elevated admin/role changes strictly via Supabase JWT claims
--    (`auth.role() = 'service_role'` / `request.jwt.claim.role = 'service_role'`).
-- 3. Blocks public signup metadata from assigning `admin` (`farmer`/`buyer` only).
-- 4. Preserves legitimate one-time Google OAuth role onboarding (`role_locked = FALSE`
--    on trigger default) and prevents authenticated users from unlocking or changing
--    established roles across INSERT, UPDATE, and UPSERT.
-- 5. Does NOT execute destructive changes or delete existing user data.
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 1. Reconcile additive profile columns & role_locked without deleting data
-- -----------------------------------------------------------------------------
ALTER TABLE public.profiles
    ADD COLUMN IF NOT EXISTS state TEXT,
    ADD COLUMN IF NOT EXISTS district TEXT,
    ADD COLUMN IF NOT EXISTS city_village TEXT,
    ADD COLUMN IF NOT EXISTS farm_location TEXT,
    ADD COLUMN IF NOT EXISTS main_crops TEXT[] NOT NULL DEFAULT '{}',
    ADD COLUMN IF NOT EXISTS typical_available_quantity NUMERIC(12, 2),
    ADD COLUMN IF NOT EXISTS role_locked BOOLEAN NOT NULL DEFAULT FALSE;

CREATE INDEX IF NOT EXISTS idx_profiles_state ON public.profiles(LOWER(state));
CREATE INDEX IF NOT EXISTS idx_profiles_district ON public.profiles(LOWER(district));

-- Mark already-established profiles as role_locked = TRUE while leaving blank
-- Google OAuth default fallback rows (role='farmer' with no profile details)
-- unlocked for one-time Farmer/Buyer selection.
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
      OR cardinality(COALESCE(main_crops, ARRAY[]::TEXT[])) > 0
      OR typical_available_quantity IS NOT NULL
  );

-- -----------------------------------------------------------------------------
-- 2. Harden auth signup trigger (no admin from raw_user_meta_data)
-- -----------------------------------------------------------------------------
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
    -- Public/signup metadata may ONLY choose 'farmer' or 'buyer'; never 'admin'.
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
            NULLIF(split_part(COALESCE(NEW.email, 'User'), '@', 1), ''),
            'User'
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

-- -----------------------------------------------------------------------------
-- 3. Replace vulnerable triggers/helpers with SECURITY INVOKER + JWT claim check
-- -----------------------------------------------------------------------------
DROP TRIGGER IF EXISTS trg_guard_profile_role_change ON public.profiles;
DROP TRIGGER IF EXISTS trg_profiles_role_security ON public.profiles;
DROP FUNCTION IF EXISTS public.guard_profile_role_change();
DROP FUNCTION IF EXISTS public.is_trusted_server_role();

-- Executed as SECURITY INVOKER so caller privileges and JWT claims are never
-- masked by SECURITY DEFINER ownership (`postgres`).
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
        -- Non-service callers (including handle_new_auth_user or direct authenticated inserts)
        -- may only insert 'farmer' or 'buyer'.
        IF NEW.role NOT IN ('farmer', 'buyer') THEN
            RAISE EXCEPTION 'Only a verified service_role request can assign the admin role.'
                USING ERRCODE = '42501';
        END IF;

        -- Direct authenticated client INSERT/UPSERT calls cannot create an unlocked row.
        -- Internal auth.users signup trigger (`handle_new_auth_user`) runs without an
        -- authenticated PostgREST JWT and controls `role_locked` explicitly.
        IF v_jwt_role = 'authenticated' THEN
            IF NEW.role_locked IS DISTINCT FROM TRUE AND COALESCE(NEW.role_locked, FALSE) = FALSE THEN
                -- When client omits role_locked (default FALSE) or attempts FALSE, lock it.
                NEW.role_locked := TRUE;
            END IF;
        END IF;

        RETURN NEW;
    END IF;

    IF TG_OP = 'UPDATE' THEN
        -- Never permit non-service_role requests to assign or escalate to 'admin'.
        IF NEW.role = 'admin' AND OLD.role IS DISTINCT FROM 'admin' THEN
            RAISE EXCEPTION 'Only a verified service_role request can assign the admin role.'
                USING ERRCODE = '42501';
        END IF;

        IF NEW.role NOT IN ('farmer', 'buyer', 'admin') THEN
            RAISE EXCEPTION 'Invalid profile role.'
                USING ERRCODE = '42501';
        END IF;

        -- Explicitly block authenticated users from unlocking role_locked.
        IF COALESCE(OLD.role_locked, FALSE) = TRUE
           AND COALESCE(NEW.role_locked, FALSE) = FALSE THEN
            RAISE EXCEPTION 'Authenticated users cannot modify role_locked.'
                USING ERRCODE = '42501';
        END IF;

        -- Once established, role cannot be modified by authenticated users.
        IF COALESCE(OLD.role_locked, FALSE) = TRUE THEN
            IF NEW.role IS DISTINCT FROM OLD.role THEN
                RAISE EXCEPTION 'Established account role cannot be changed.'
                    USING ERRCODE = '42501';
            END IF;
            NEW.role_locked := TRUE;
            RETURN NEW;
        END IF;

        -- Legitimate first-time onboarding (OLD.role_locked = FALSE):
        -- Permit one selection of 'farmer' or 'buyer' only.
        IF NEW.role NOT IN ('farmer', 'buyer') THEN
            RAISE EXCEPTION 'Onboarding role must be farmer or buyer.'
                USING ERRCODE = '42501';
        END IF;

        -- Lock role permanently once role is selected or profile details are saved.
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

CREATE TRIGGER trg_profiles_role_security
    BEFORE INSERT OR UPDATE ON public.profiles
    FOR EACH ROW
    EXECUTE FUNCTION public.enforce_profile_role_security();

-- -----------------------------------------------------------------------------
-- 4. Reconcile public.profiles RLS policies (no conflicting permissive rules)
-- -----------------------------------------------------------------------------
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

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

COMMIT;
