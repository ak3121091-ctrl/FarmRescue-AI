-- =============================================================================
-- FarmRescue AI - Read-Only Production Database Verification Queries
-- =============================================================================
-- Safe read-only checks to run in Supabase SQL Editor AFTER applying
-- migrations 001 -> 002 -> 003 -> 004. Performs zero mutations.
-- =============================================================================

-- 1. Confirm expected tables exist and RLS is enabled
SELECT
    n.nspname AS schema_name,
    c.relname AS table_name,
    c.relrowsecurity AS rls_enabled,
    c.relforcerowsecurity AS force_rls
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relname IN ('profiles', 'listings', 'orders', 'notifications')
ORDER BY c.relname;

-- 2. Confirm exact RLS policies (no public USING (true) on profiles; no client INSERT/UPDATE on orders)
SELECT
    schemaname,
    tablename,
    policyname,
    roles,
    cmd,
    qual,
    with_check
FROM pg_policies
WHERE schemaname = 'public'
  AND tablename IN ('profiles', 'listings', 'orders', 'notifications')
ORDER BY tablename, cmd, policyname;

-- 3. Confirm table-level grants (anon blocked from orders/notifications; authenticated restricted on orders)
SELECT
    table_name,
    grantee,
    string_agg(privilege_type, ', ' ORDER BY privilege_type) AS privileges
FROM information_schema.role_table_grants
WHERE table_schema = 'public'
  AND table_name IN ('profiles', 'listings', 'orders', 'notifications')
  AND grantee IN ('PUBLIC', 'anon', 'authenticated', 'service_role')
GROUP BY table_name, grantee
ORDER BY table_name, grantee;

-- 4. Confirm atomic RPCs exist, use SECURITY DEFINER with search_path = public, and restrict EXECUTE
SELECT
    p.proname AS function_name,
    pg_get_function_identity_arguments(p.oid) AS arguments,
    p.prosecdef AS security_definer,
    p.proconfig AS function_config,
    COALESCE(array_to_string(p.proacl, ', '), '<DEFAULT PUBLIC>') AS acl
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN (
      'set_updated_at',
      'handle_new_auth_user',
      'enforce_profile_role_security',
      'enforce_listing_integrity',
      'enforce_order_integrity',
      'enforce_notification_update_integrity',
      'create_order_with_inventory',
      'transition_order_with_inventory'
  )
ORDER BY p.proname;

-- 5. Confirm listings_quantity_check permits zero (reserved/sold) and orders.inventory_restored exists
SELECT
    conname,
    pg_get_constraintdef(oid) AS constraint_def
FROM pg_constraint
WHERE conrelid = 'public.listings'::regclass
  AND contype = 'c'
ORDER BY conname;

SELECT column_name, data_type, is_nullable, column_default
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name = 'orders'
  AND column_name = 'inventory_restored';

-- 6. Confirm Supabase Realtime publication includes public.notifications
SELECT pubname, schemaname, tablename
FROM pg_publication_tables
WHERE pubname = 'supabase_realtime'
  AND schemaname = 'public'
  AND tablename = 'notifications';

-- 7. Inspect historical cancelled/rejected orders (should be 0 rows or reviewed before backfill)
SELECT status, inventory_restored, COUNT(*) AS order_count
FROM public.orders
GROUP BY status, inventory_restored
ORDER BY status;
