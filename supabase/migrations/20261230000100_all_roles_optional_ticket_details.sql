-- Ticket sales: all passenger fields are optional for every authorized role.
-- Keep trip/seat, role permissions, discount, fare, hold and billing logic unchanged.
DO $migration$
DECLARE
  v_def text;
  v_old text;
  v_new text;
  v_gender_old text;
BEGIN
  v_def := pg_get_functiondef('public.busnex_sell_ticket(uuid,text,text,text,uuid,uuid,text,boolean)'::regprocedure);
  v_def := replace(v_def, chr(13) || chr(10), chr(10));

  v_old := $old$
    IF p_trip_id IS NULL
       OR p_seat_number IS NULL
       OR btrim(p_seat_number) = ''
       OR (v_role <> 'company_manager' AND (
           p_passenger_name IS NULL OR btrim(p_passenger_name) = ''
           OR p_passenger_phone IS NULL OR btrim(p_passenger_phone) = ''
       )) THEN
        RAISE EXCEPTION 'যাত্রীর প্রয়োজনীয় তথ্য পূরণ করুন';
    END IF;
$old$;
  v_new := $new$
    IF p_trip_id IS NULL
       OR p_seat_number IS NULL
       OR btrim(p_seat_number) = '' THEN
        RAISE EXCEPTION 'Trip ও Seat-এর তথ্য প্রয়োজন';
    END IF;
$new$;
  IF position(v_old in v_def) > 0 THEN
    v_def := replace(v_def, v_old, v_new);
  ELSIF position(v_new in v_def) = 0 THEN
    RAISE EXCEPTION 'Expected ticket identity validation block not found; aborting safely';
  END IF;

  v_gender_old := $gender$
    IF p_passenger_gender IS NULL
       OR p_passenger_gender NOT IN ('Male', 'Female') THEN
        RAISE EXCEPTION 'Gender Male অথবা Female হতে হবে';
    END IF;
$gender$;
  IF position(v_gender_old in v_def) > 0 THEN
    v_def := replace(v_def, v_gender_old, '');
  END IF;

  IF position($needle$        NULLIF(btrim(p_passenger_gender), ''),$needle$ in v_def) = 0 THEN
    IF position('        p_passenger_gender,' in v_def) = 0 THEN
      RAISE EXCEPTION 'Gender insert expression not found; aborting safely';
    END IF;
    v_def := replace(v_def, '        p_passenger_gender,', $replacement$        NULLIF(btrim(p_passenger_gender), ''),$replacement$);
  END IF;
  EXECUTE v_def;
END
$migration$;
