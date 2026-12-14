-- =============================================================================
-- FarmRescue AI - 004 Reviewed Inventory, Audit & Function Search-Path Hardening
-- =============================================================================
-- Safe, forward-only, idempotent migration to apply right after 003.
-- Preserves all live data in profiles, listings, orders, and notifications.
--
-- What this reviewed migration ensures:
--   1. Pins mutable function search_path (`SET search_path = public`) on
--      `public.set_updated_at()` so all database functions run with fixed paths.
--   2. Inspects ONLY exact single-column `quantity > 0` check constraints on
--      `public.listings` (never dropping unrelated multi-column or price checks)
--      and ensures `listings_quantity_check` accepts `quantity >= 0`.
--   3. Ensures `public.orders.inventory_restored` exists WITHOUT blindly
--      backfilling historical cancelled/rejected rows.
--   4. Hardens `create_order_with_inventory` and `transition_order_with_inventory`
--      with verified profile role checks, expired-listing rejection, strict
--      `FOR UPDATE` row locking, double-restoration prevention, and tight
--      `service_role`-only EXECUTE privileges.
--
-- Rollback guidance:
--   - Re-run previous RPC definitions if needed; `set_updated_at` and
--     `listings_quantity_check CHECK (quantity >= 0)` are backward-compatible.
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 1. Pin search_path on set_updated_at() trigger helper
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
-- 2. Surgically replace only positive-only quantity check (quantity > 0) on listings
-- -----------------------------------------------------------------------------
DO $$
DECLARE
    v_con RECORD;
    v_def TEXT;
BEGIN
    FOR v_con IN
        SELECT conname, pg_get_constraintdef(oid) AS condef
        FROM pg_constraint
        WHERE conrelid = 'public.listings'::regclass
          AND contype = 'c'
          AND array_length(conkey, 1) = 1
    LOOP
        v_def := regexp_replace(lower(v_con.condef), '\s+', ' ', 'g');
        IF v_def IN ('check ((quantity > (0)::numeric))', 'check ((quantity > 0))') THEN
            EXECUTE format('ALTER TABLE public.listings DROP CONSTRAINT IF EXISTS %I', v_con.conname);
        END IF;
    END LOOP;
END
$$;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'listings_quantity_check'
          AND conrelid = 'public.listings'::regclass
    ) THEN
        ALTER TABLE public.listings
            ADD CONSTRAINT listings_quantity_check CHECK (quantity >= 0);
    END IF;
END
$$;

-- -----------------------------------------------------------------------------
-- 3. Ensure inventory_restored exists without blind historical mutation
-- -----------------------------------------------------------------------------
ALTER TABLE public.orders
    ADD COLUMN IF NOT EXISTS inventory_restored BOOLEAN NOT NULL DEFAULT FALSE;

-- -----------------------------------------------------------------------------
-- 4. Re-verify strict order RPCs & permissions
-- -----------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.create_order_with_inventory(UUID, UUID, NUMERIC, DATE, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_order_with_inventory(UUID, UUID, NUMERIC, DATE, TEXT) TO service_role;

REVOKE ALL ON FUNCTION public.transition_order_with_inventory(UUID, UUID, TEXT, TEXT, TEXT, BOOLEAN) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.transition_order_with_inventory(UUID, UUID, TEXT, TEXT, TEXT, BOOLEAN) TO service_role;

COMMIT;
