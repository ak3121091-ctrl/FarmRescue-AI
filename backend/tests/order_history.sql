-- Run only on an isolated test database after migrations 001-005.
BEGIN;
SET LOCAL request.jwt.claim.role = 'service_role';
DO $$
DECLARE
    farmer uuid := gen_random_uuid();
    buyer uuid := gen_random_uuid();
    lot uuid := gen_random_uuid();
    purchase public.orders%ROWTYPE;
    today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
BEGIN
    INSERT INTO auth.users (id,email,raw_user_meta_data) VALUES
        (farmer, farmer || '@example.test', '{"role":"farmer","full_name":"Test Farmer"}'),
        (buyer, buyer || '@example.test', '{"role":"buyer","full_name":"Test Buyer"}');
    INSERT INTO public.listings
        (id,farmer_id,crop_name,quantity,unit,price_per_unit,location,harvest_date,expiry_date)
    VALUES (lot,farmer,'Tomatoes',100,'kg',20,'Chennai',today,today+3);
    BEGIN
        PERFORM public.create_order_with_inventory(lot,buyer,30,today+4);
        RAISE EXCEPTION 'Invalid pickup accepted';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM NOT LIKE 'INVALID_PICKUP:%' THEN RAISE; END IF;
    END;
    SELECT * INTO STRICT purchase FROM public.create_order_with_inventory(lot,buyer,30,today);
    ASSERT (SELECT quantity = 70 FROM public.listings WHERE id=lot);
    ASSERT purchase.listing_snapshot->>'unit' = 'kg';
    BEGIN
        UPDATE public.listings SET unit='g' WHERE id=lot;
        RAISE EXCEPTION 'Unit change accepted';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM NOT LIKE 'ACTIVE_ORDER:%' THEN RAISE; END IF;
    END;
    PERFORM public.transition_order_with_inventory(purchase.id,buyer,'buyer','cancelled');
    ASSERT (SELECT quantity = 100 FROM public.listings WHERE id=lot);
    UPDATE public.listings SET unit='g' WHERE id=lot;
    ASSERT (SELECT listing_snapshot->>'unit' = 'kg' FROM public.orders WHERE id=purchase.id);
    BEGIN
        DELETE FROM public.listings WHERE id=lot;
        RAISE EXCEPTION 'Removed order history';
    EXCEPTION WHEN restrict_violation OR foreign_key_violation THEN NULL;
    END;
END $$;
ROLLBACK;
