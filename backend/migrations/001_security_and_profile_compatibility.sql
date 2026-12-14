-- FarmRescue AI: security hardening + profile schema compatibility
-- Apply once in Supabase SQL Editor. This is additive and preserves existing rows.

BEGIN;

-- Keep the committed baseline schema compatible with the current onboarding UI.
ALTER TABLE public.profiles
    ADD COLUMN IF NOT EXISTS state TEXT,
    ADD COLUMN IF NOT EXISTS district TEXT,
    ADD COLUMN IF NOT EXISTS city_village TEXT,
    ADD COLUMN IF NOT EXISTS farm_location TEXT,
    ADD COLUMN IF NOT EXISTS main_crops TEXT[] NOT NULL DEFAULT '{}',
    ADD COLUMN IF NOT EXISTS typical_available_quantity NUMERIC(12, 2);

-- Validate farmer quantity when supplied.
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'profiles_typical_available_quantity_positive'
          AND conrelid = 'public.profiles'::regclass
    ) THEN
        ALTER TABLE public.profiles
            ADD CONSTRAINT profiles_typical_available_quantity_positive
            CHECK (
                typical_available_quantity IS NULL
                OR typical_available_quantity > 0
            );
    END IF;
END;
$$;

-- Signup metadata is user-controlled. It may select farmer/buyer, never admin.
CREATE OR REPLACE FUNCTION public.handle_new_auth_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    requested_role TEXT;
BEGIN
    requested_role := NEW.raw_user_meta_data->>'role';

    INSERT INTO public.profiles (id, email, full_name, role, location)
    VALUES (
        NEW.id,
        NEW.email,
        COALESCE(
            NULLIF(trim(NEW.raw_user_meta_data->>'full_name'), ''),
            NULLIF(split_part(COALESCE(NEW.email, 'User'), '@', 1), ''),
            'User'
        ),
        CASE
            WHEN requested_role IN ('farmer', 'buyer') THEN requested_role
            ELSE 'farmer'
        END,
        COALESCE(NEW.raw_user_meta_data->>'location', '')
    )
    ON CONFLICT (id) DO NOTHING;

    RETURN NEW;
END;
$$;

-- A normal authenticated user cannot promote themselves or change an established role.
-- Initial onboarding may change the trigger-created default farmer role to buyer
-- only while the profile is still incomplete. Trusted service-role operations can
-- assign roles administratively.
CREATE OR REPLACE FUNCTION public.guard_profile_role_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
    IF NEW.role IS DISTINCT FROM OLD.role
       AND COALESCE(auth.role(), '') <> 'service_role' THEN

        IF auth.uid() IS DISTINCT FROM OLD.id
           OR OLD.role <> 'farmer'
           OR NEW.role NOT IN ('farmer', 'buyer')
           OR NULLIF(trim(COALESCE(OLD.phone, '')), '') IS NOT NULL
           OR NULLIF(trim(COALESCE(OLD.state, '')), '') IS NOT NULL
           OR NULLIF(trim(COALESCE(OLD.district, '')), '') IS NOT NULL
           OR NULLIF(trim(COALESCE(OLD.city_village, '')), '') IS NOT NULL
           OR NULLIF(trim(COALESCE(OLD.organization_name, '')), '') IS NOT NULL
           OR NULLIF(trim(COALESCE(OLD.farm_location, '')), '') IS NOT NULL
           OR cardinality(COALESCE(OLD.main_crops, ARRAY[]::TEXT[])) > 0
        THEN
            RAISE EXCEPTION 'Profile role cannot be changed by this user'
                USING ERRCODE = '42501';
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_profile_role_change ON public.profiles;
CREATE TRIGGER trg_guard_profile_role_change
    BEFORE UPDATE OF role ON public.profiles
    FOR EACH ROW
    EXECUTE FUNCTION public.guard_profile_role_change();

-- Restrict profile reads to the signed-in user's own row.
-- Backend requests using the service-role key continue to bypass RLS.
DROP POLICY IF EXISTS "Profiles are viewable by authenticated users" ON public.profiles;
DROP POLICY IF EXISTS "Users can view own profile" ON public.profiles;
CREATE POLICY "Users can view own profile"
    ON public.profiles
    FOR SELECT
    TO authenticated
    USING (auth.uid() = id);

-- Explicitly constrain profile updates to the owner. The trigger above protects role.
DROP POLICY IF EXISTS "Users can update own profile" ON public.profiles;
CREATE POLICY "Users can update own profile"
    ON public.profiles
    FOR UPDATE
    TO authenticated
    USING (auth.uid() = id)
    WITH CHECK (auth.uid() = id);

COMMIT;
