-- =============================================================================
-- FarmRescue AI - 003 Production Hardening, Order Security & Notifications
-- =============================================================================
-- Safe, forward-only, idempotent migration. Preserves all live data in
-- `public.profiles`, `public.listings`, and `public.orders`.
-- Safe to run after 001 / 002 (or standalone on existing live tables).
--
-- Rollback guidance:
--   - DROP TABLE IF EXISTS public.notifications;
--   - DROP FUNCTION IF EXISTS public.create_order_with_inventory(UUID, UUID, NUMERIC, DATE, TEXT);
--   - DROP FUNCTION IF EXISTS public.transition_order_with_inventory(UUID, UUID, TEXT, TEXT, TEXT, BOOLEAN);
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 1. PERFORMANCE INDEXES FOR MARKETPLACE SCALE (1000+ CONCURRENT USERS)
-- -----------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_listings_status_expiry_created
    ON public.listings(status, expiry_date, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_listings_farmer_created
    ON public.listings(farmer_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_orders_buyer_status_created
    ON public.orders(buyer_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_orders_farmer_status_created
    ON public.orders(farmer_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_orders_listing_status
    ON public.orders(listing_id, status);

-- -----------------------------------------------------------------------------
-- 2. LISTINGS QUANTITY CONSTRAINT & ANTI-TAMPERING INTEGRITY
-- -----------------------------------------------------------------------------
-- Ensure the canonical listings_quantity_check constraint permits quantity = 0
-- when an entire lot is reserved or sold (without touching unrelated constraints).
ALTER TABLE public.listings DROP CONSTRAINT IF EXISTS listings_quantity_check;
ALTER TABLE public.listings
    ADD CONSTRAINT listings_quantity_check CHECK (quantity >= 0);

-- Prevent accidental reopening of closed/depleted listings and lock farmer_id
CREATE OR REPLACE FUNCTION public.enforce_listing_integrity()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
    v_jwt_role TEXT;
BEGIN
    v_jwt_role := COALESCE(
        NULLIF(auth.role(), ''),
        NULLIF(current_setting('request.jwt.claim.role', true), ''),
        ''
    );

    IF NEW.farmer_id IS DISTINCT FROM OLD.farmer_id THEN
        RAISE EXCEPTION 'Listing owner (farmer_id) cannot be changed.'
            USING ERRCODE = '42501';
    END IF;

    IF NEW.quantity < 0 OR NEW.price_per_unit < 0 THEN
        RAISE EXCEPTION 'Listing quantity and price must be non-negative.'
            USING ERRCODE = 'P0001';
    END IF;

    IF NEW.status = 'available' AND NEW.quantity <= 0 THEN
        RAISE EXCEPTION 'An available listing must have quantity greater than 0.'
            USING ERRCODE = 'P0001';
    END IF;

    IF OLD.status IN ('sold', 'expired')
       AND NEW.status = 'available'
       AND NEW.quantity <= OLD.quantity
       AND v_jwt_role <> 'service_role' THEN
        RAISE EXCEPTION 'Closed listings cannot be reopened without adding fresh inventory.'
            USING ERRCODE = 'P0001';
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_listings_integrity ON public.listings;
CREATE TRIGGER trg_listings_integrity
    BEFORE UPDATE ON public.listings
    FOR EACH ROW
    EXECUTE FUNCTION public.enforce_listing_integrity();

-- -----------------------------------------------------------------------------
-- 3. STRICT DATABASE-LEVEL ORDER INTEGRITY, IDEMPOTENT RESTORATION & RLS
-- -----------------------------------------------------------------------------
-- Preserve all existing orders; add flag preventing double inventory restoration.
-- Intentionally keep DEFAULT FALSE without blindly marking historical rows as TRUE.
ALTER TABLE public.orders
    ADD COLUMN IF NOT EXISTS inventory_restored BOOLEAN NOT NULL DEFAULT FALSE;

-- Remove any direct browser client INSERT/UPDATE/DELETE policies and privileges on orders;
-- reads stay participant-scoped via RLS, while writes execute strictly through FastAPI / service_role RPCs.
DROP POLICY IF EXISTS "Buyers can create orders" ON public.orders;
DROP POLICY IF EXISTS "Participants can update their orders" ON public.orders;
DROP POLICY IF EXISTS "Participants can view their orders" ON public.orders;

ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Participants can view their orders"
    ON public.orders FOR SELECT
    TO authenticated
    USING (auth.uid() = buyer_id OR auth.uid() = farmer_id);

REVOKE INSERT, UPDATE, DELETE ON TABLE public.orders FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.orders TO authenticated;
GRANT ALL ON TABLE public.orders TO service_role;

-- Enforce immutable order fields and allowed transitions at database level
CREATE OR REPLACE FUNCTION public.enforce_order_integrity()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
    v_allowed BOOLEAN := FALSE;
BEGIN
    IF NEW.buyer_id IS DISTINCT FROM OLD.buyer_id
       OR NEW.farmer_id IS DISTINCT FROM OLD.farmer_id
       OR NEW.listing_id IS DISTINCT FROM OLD.listing_id
       OR NEW.quantity IS DISTINCT FROM OLD.quantity
       OR NEW.unit_price IS DISTINCT FROM OLD.unit_price
       OR NEW.total_price IS DISTINCT FROM OLD.total_price THEN
        RAISE EXCEPTION 'Immutable order fields cannot be modified.'
            USING ERRCODE = '42501';
    END IF;

    IF COALESCE(OLD.inventory_restored, FALSE) = TRUE
       AND COALESCE(NEW.inventory_restored, FALSE) = FALSE THEN
        RAISE EXCEPTION 'inventory_restored flag cannot be reverted once set.'
            USING ERRCODE = '42501';
    END IF;

    v_allowed := CASE OLD.status
        WHEN 'pending' THEN NEW.status IN ('pending', 'confirmed', 'rejected', 'cancelled')
        WHEN 'confirmed' THEN NEW.status IN ('confirmed', 'ready_for_pickup', 'completed', 'cancelled')
        WHEN 'ready_for_pickup' THEN NEW.status IN ('ready_for_pickup', 'completed', 'cancelled')
        WHEN 'rejected' THEN NEW.status = 'rejected'
        WHEN 'completed' THEN NEW.status = 'completed'
        WHEN 'cancelled' THEN NEW.status = 'cancelled'
        ELSE FALSE
    END;

    IF NOT v_allowed THEN
        RAISE EXCEPTION 'Invalid order status transition from % to %.', OLD.status, NEW.status
            USING ERRCODE = 'P0001';
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_orders_integrity ON public.orders;
CREATE TRIGGER trg_orders_integrity
    BEFORE UPDATE ON public.orders
    FOR EACH ROW
    EXECUTE FUNCTION public.enforce_order_integrity();

-- -----------------------------------------------------------------------------
-- 4. NOTIFICATIONS TABLE, INDEXES, DEDUPLICATION, GRANTS & STRICT OWNER RLS
-- -----------------------------------------------------------------------------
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

-- Prevent authenticated users from altering notification payload/recipient during mark-read
CREATE OR REPLACE FUNCTION public.enforce_notification_update_integrity()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
    v_jwt_role TEXT;
BEGIN
    v_jwt_role := COALESCE(
        NULLIF(auth.role(), ''),
        NULLIF(current_setting('request.jwt.claim.role', true), ''),
        ''
    );

    IF v_jwt_role = 'service_role' THEN
        RETURN NEW;
    END IF;

    IF NEW.id IS DISTINCT FROM OLD.id
       OR NEW.recipient_id IS DISTINCT FROM OLD.recipient_id
       OR NEW.title IS DISTINCT FROM OLD.title
       OR NEW.message IS DISTINCT FROM OLD.message
       OR NEW.type IS DISTINCT FROM OLD.type
       OR NEW.related_entity_type IS DISTINCT FROM OLD.related_entity_type
       OR NEW.related_entity_id IS DISTINCT FROM OLD.related_entity_id
       OR NEW.action_url IS DISTINCT FROM OLD.action_url
       OR NEW.dedupe_key IS DISTINCT FROM OLD.dedupe_key
       OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
        RAISE EXCEPTION 'Only notification read status may be modified.'
            USING ERRCODE = '42501';
    END IF;

    IF NEW.is_read = TRUE AND NEW.read_at IS NULL THEN
        NEW.read_at := NOW();
    ELSIF NEW.is_read = FALSE THEN
        NEW.read_at := NULL;
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_notifications_update_integrity ON public.notifications;
CREATE TRIGGER trg_notifications_update_integrity
    BEFORE UPDATE ON public.notifications
    FOR EACH ROW
    EXECUTE FUNCTION public.enforce_notification_update_integrity();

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

-- Enable Supabase Realtime safely for live unread updates (no-op if publication missing)
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
        IF NOT EXISTS (
            SELECT 1
            FROM pg_publication_tables
            WHERE pubname = 'supabase_realtime'
              AND schemaname = 'public'
              AND tablename = 'notifications'
        ) THEN
            ALTER PUBLICATION supabase_realtime ADD TABLE public.notifications;
        END IF;
    END IF;
EXCEPTION
    WHEN OTHERS THEN
        NULL;
END
$$;

-- -----------------------------------------------------------------------------
-- 5. ATOMIC ORDER + INVENTORY + IN-TRANSACTION NOTIFICATIONS RPCS
-- -----------------------------------------------------------------------------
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

    -- Verify buyer exists in profiles and holds a role permitted to place orders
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

    -- Emit transactional notifications without ever breaking order persistence
    BEGIN
        INSERT INTO public.notifications (
            recipient_id, title, message, type, related_entity_type, related_entity_id, action_url, dedupe_key
        )
        VALUES
        (
            v_listing.farmer_id,
            'New order received',
            format('A buyer requested %s %s of %s.', v_qty_rounded, v_listing.unit, v_listing.crop_name),
            'order_received',
            'order',
            v_created.id,
            '/dashboard/farmer?tab=orders',
            format('order:%s:created:farmer:%s', v_created.id, v_listing.farmer_id)
        ),
        (
            p_buyer_id,
            'Order placed successfully',
            format('Your rescue request for %s %s of %s is awaiting farmer confirmation.', v_qty_rounded, v_listing.unit, v_listing.crop_name),
            'order_placed',
            'order',
            v_created.id,
            '/dashboard/buyer?tab=orders',
            format('order:%s:created:buyer:%s', v_created.id, p_buyer_id)
        )
        ON CONFLICT (dedupe_key) DO NOTHING;

        IF v_remaining <= 0 THEN
            INSERT INTO public.notifications (
                recipient_id, title, message, type, related_entity_type, related_entity_id, action_url, dedupe_key
            )
            VALUES (
                v_listing.farmer_id,
                'Listing fully reserved',
                format('All remaining stock for %s is now reserved by pending/active orders.', v_listing.crop_name),
                'listing_reserved',
                'listing',
                v_listing.id,
                '/dashboard/farmer?tab=listings',
                format('listing:%s:reserved:%s', v_listing.id, v_created.id)
            )
            ON CONFLICT (dedupe_key) DO NOTHING;
        ELSIF v_remaining <= GREATEST(5, v_listing.quantity * 0.2) THEN
            INSERT INTO public.notifications (
                recipient_id, title, message, type, related_entity_type, related_entity_id, action_url, dedupe_key
            )
            VALUES (
                v_listing.farmer_id,
                'Listing quantity running low',
                format('Only %s %s remaining on your %s listing.', v_remaining, v_listing.unit, v_listing.crop_name),
                'listing_low_stock',
                'listing',
                v_listing.id,
                '/dashboard/farmer?tab=listings',
                format('listing:%s:low_stock:%s', v_listing.id, v_created.id)
            )
            ON CONFLICT (dedupe_key) DO NOTHING;
        END IF;
    EXCEPTION
        WHEN OTHERS THEN
            NULL;
    END;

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
    v_crop_label TEXT;
BEGIN
    IF p_new_status NOT IN ('pending', 'confirmed', 'rejected', 'ready_for_pickup', 'completed', 'cancelled') THEN
        RAISE EXCEPTION 'INVALID_TRANSITION: Unsupported target order status %.', COALESCE(p_new_status, '<null>')
            USING ERRCODE = 'P0001';
    END IF;

    -- Cross-check actor role against public.profiles instead of trusting parameter alone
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

        -- Emit transactional notifications for status transition
        BEGIN
            v_crop_label := COALESCE(v_listing.crop_name, 'your produce order');

            IF p_new_status = 'confirmed' THEN
                INSERT INTO public.notifications (recipient_id, title, message, type, related_entity_type, related_entity_id, action_url, dedupe_key)
                VALUES
                (v_order.buyer_id, 'Order confirmed', format('Your order for %s has been confirmed by the farmer.', v_crop_label), 'order_confirmed', 'order', v_order.id, '/dashboard/buyer?tab=orders', format('order:%s:confirmed:buyer', v_order.id)),
                (v_order.farmer_id, 'Order confirmed', format('You confirmed the order for %s.', v_crop_label), 'order_confirmed', 'order', v_order.id, '/dashboard/farmer?tab=orders', format('order:%s:confirmed:farmer', v_order.id))
                ON CONFLICT (dedupe_key) DO NOTHING;
            ELSIF p_new_status = 'rejected' THEN
                INSERT INTO public.notifications (recipient_id, title, message, type, related_entity_type, related_entity_id, action_url, dedupe_key)
                VALUES
                (v_order.buyer_id, 'Order declined', format('The farmer could not fulfill your order for %s. Inventory has been released.', v_crop_label), 'order_rejected', 'order', v_order.id, '/dashboard/buyer?tab=orders', format('order:%s:rejected:buyer', v_order.id))
                ON CONFLICT (dedupe_key) DO NOTHING;
            ELSIF p_new_status = 'ready_for_pickup' THEN
                INSERT INTO public.notifications (recipient_id, title, message, type, related_entity_type, related_entity_id, action_url, dedupe_key)
                VALUES
                (v_order.buyer_id, 'Order ready for pickup', format('Your %s order is packed and ready for farm pickup.', v_crop_label), 'order_ready_for_pickup', 'order', v_order.id, '/dashboard/buyer?tab=orders', format('order:%s:ready:buyer', v_order.id))
                ON CONFLICT (dedupe_key) DO NOTHING;
            ELSIF p_new_status = 'completed' THEN
                INSERT INTO public.notifications (recipient_id, title, message, type, related_entity_type, related_entity_id, action_url, dedupe_key)
                VALUES
                (v_order.buyer_id, 'Order completed', format('Your rescue order for %s has been marked completed.', v_crop_label), 'order_completed', 'order', v_order.id, '/dashboard/buyer?tab=orders', format('order:%s:completed:buyer', v_order.id)),
                (v_order.farmer_id, 'Order completed', format('Fulfillment for %s is marked completed.', v_crop_label), 'order_completed', 'order', v_order.id, '/dashboard/farmer?tab=orders', format('order:%s:completed:farmer', v_order.id))
                ON CONFLICT (dedupe_key) DO NOTHING;
            ELSIF p_new_status = 'cancelled' THEN
                INSERT INTO public.notifications (recipient_id, title, message, type, related_entity_type, related_entity_id, action_url, dedupe_key)
                VALUES
                (v_order.buyer_id, 'Order cancelled', format('Order for %s has been cancelled.', v_crop_label), 'order_cancelled', 'order', v_order.id, '/dashboard/buyer?tab=orders', format('order:%s:cancelled:buyer', v_order.id)),
                (v_order.farmer_id, 'Order cancelled', format('An order for %s was cancelled and %s %s restored to stock.', v_crop_label, v_order.quantity, COALESCE(v_listing.unit, 'units')), 'order_cancelled', 'order', v_order.id, '/dashboard/farmer?tab=orders', format('order:%s:cancelled:farmer', v_order.id))
                ON CONFLICT (dedupe_key) DO NOTHING;
            END IF;
        EXCEPTION
            WHEN OTHERS THEN
                NULL;
        END;
    END IF;

    RETURN NEXT v_updated;
END;
$$;

REVOKE ALL ON FUNCTION public.create_order_with_inventory(UUID, UUID, NUMERIC, DATE, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_order_with_inventory(UUID, UUID, NUMERIC, DATE, TEXT) TO service_role;

REVOKE ALL ON FUNCTION public.transition_order_with_inventory(UUID, UUID, TEXT, TEXT, TEXT, BOOLEAN) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.transition_order_with_inventory(UUID, UUID, TEXT, TEXT, TEXT, BOOLEAN) TO service_role;

COMMIT;
