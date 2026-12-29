-- Manager-only optional passenger name and phone for ticket sales.
ALTER TABLE public.tickets
  ALTER COLUMN passenger_name DROP NOT NULL,
  ALTER COLUMN passenger_phone DROP NOT NULL;

DO $migration$
DECLARE
  v_def text;
  v_old text;
  v_new text;
BEGIN
  v_def := pg_get_functiondef('public.busnex_sell_ticket(uuid,text,text,text,uuid,uuid,text,boolean)'::regprocedure);
  v_def := replace(v_def, chr(13) || chr(10), chr(10));

  v_old := $old$
    IF p_trip_id IS NULL
       OR p_seat_number IS NULL
       OR btrim(p_seat_number) = ''
       OR p_passenger_name IS NULL
       OR btrim(p_passenger_name) = ''
       OR p_passenger_phone IS NULL
       OR btrim(p_passenger_phone) = '' THEN
        RAISE EXCEPTION 'যাত্রীর প্রয়োজনীয় তথ্য পূরণ করুন';
    END IF;
$old$;
  v_new := $new$
    IF p_trip_id IS NULL
       OR p_seat_number IS NULL
       OR btrim(p_seat_number) = ''
       OR (v_role <> 'company_manager' AND (
           p_passenger_name IS NULL OR btrim(p_passenger_name) = ''
           OR p_passenger_phone IS NULL OR btrim(p_passenger_phone) = ''
       )) THEN
        RAISE EXCEPTION 'যাত্রীর প্রয়োজনীয় তথ্য পূরণ করুন';
    END IF;
$new$;
  IF position(v_old in v_def) > 0 THEN
    v_def := replace(v_def, v_old, v_new);
    v_def := replace(v_def, 'btrim(p_passenger_name),', 'NULLIF(btrim(p_passenger_name), ''''),');
    v_def := replace(v_def, 'btrim(p_passenger_phone),', 'NULLIF(btrim(p_passenger_phone), ''''),');
    EXECUTE v_def;
  ELSIF position(v_new in v_def) = 0 THEN
    RAISE EXCEPTION 'Expected ticket-sale validation block not found; aborting safely';
  END IF;
END
$migration$;
