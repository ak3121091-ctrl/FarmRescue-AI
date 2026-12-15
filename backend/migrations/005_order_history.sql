-- Requires 003 and 004. Existing order details are best-effort snapshots.
BEGIN;
ALTER TABLE public.orders
    DROP CONSTRAINT IF EXISTS orders_listing_id_fkey,
    ADD CONSTRAINT orders_listing_id_fkey FOREIGN KEY (listing_id)
        REFERENCES public.listings(id) ON DELETE RESTRICT,
    ADD COLUMN IF NOT EXISTS listing_snapshot jsonb;

UPDATE public.orders o SET listing_snapshot = jsonb_build_object(
    'crop_name', l.crop_name, 'unit', l.unit, 'location', l.location)
FROM public.listings l WHERE o.listing_id = l.id AND o.listing_snapshot IS NULL;
ALTER TABLE public.orders ALTER COLUMN listing_snapshot SET NOT NULL;

-- CURRENT_DATE in the reservation function must use the marketplace calendar.
ALTER FUNCTION public.create_order_with_inventory(uuid, uuid, numeric, date, text)
    SET timezone = 'Asia/Kolkata';

CREATE OR REPLACE FUNCTION public.capture_order_listing()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
    lot public.listings%ROWTYPE;
BEGIN
    IF TG_OP = 'UPDATE' THEN
        IF NEW.listing_snapshot IS DISTINCT FROM OLD.listing_snapshot THEN
            RAISE EXCEPTION 'Order listing details are immutable';
        END IF;
        RETURN NEW;
    END IF;
    SELECT * INTO STRICT lot FROM public.listings WHERE id = NEW.listing_id FOR UPDATE;
    IF NEW.pickup_date IS NOT NULL AND
       NEW.pickup_date NOT BETWEEN greatest((now() AT TIME ZONE 'Asia/Kolkata')::date,
                                            lot.harvest_date) AND lot.expiry_date THEN
        RAISE EXCEPTION 'INVALID_PICKUP: Choose a pickup between today or harvest (whichever is later) and expiry.';
    END IF;
    NEW.listing_snapshot := jsonb_build_object(
        'crop_name', lot.crop_name, 'unit', lot.unit, 'location', lot.location);
    RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_capture_order_listing ON public.orders;
CREATE TRIGGER trg_capture_order_listing BEFORE INSERT OR UPDATE OF listing_snapshot
ON public.orders FOR EACH ROW EXECUTE FUNCTION public.capture_order_listing();

CREATE OR REPLACE FUNCTION public.guard_active_lot()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
    IF (OLD.unit, OLD.crop_name) IS DISTINCT FROM (NEW.unit, NEW.crop_name)
       AND EXISTS (SELECT FROM public.orders WHERE listing_id = OLD.id
                   AND status IN ('pending','confirmed','ready_for_pickup')) THEN
        RAISE EXCEPTION 'ACTIVE_ORDER: Cannot change crop or unit during fulfillment.';
    END IF;
    RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_guard_active_lot ON public.listings;
CREATE TRIGGER trg_guard_active_lot BEFORE UPDATE OF unit, crop_name ON public.listings
FOR EACH ROW EXECUTE FUNCTION public.guard_active_lot();
COMMIT;
