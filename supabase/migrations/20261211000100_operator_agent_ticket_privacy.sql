-- BUSNEX: distinguish OPERATOR and AGENT ticket visibility without changing their shared role.
-- OPERATOR counter IDs may read all sold tickets in their assigned schedule regions.
-- AGENT counter IDs may read only tickets sold by their assigned counter.
-- Company managers, super admins and region sub-managers keep their existing scope.

-- Older sold tickets may have a NULL counter_id even though sold_by points to
-- a profile assigned to a counter. Restore that known ownership before applying
-- Agent-only visibility, so historical own-counter sales remain visible.
UPDATE public.tickets t
SET counter_id = p.counter_id
FROM public.profiles p
WHERE t.sold_by = p.id
  AND t.counter_id IS NULL
  AND p.counter_id IS NOT NULL
  AND t.status = 'sold';

DROP POLICY IF EXISTS tickets_select_by_role ON public.tickets;

CREATE POLICY tickets_select_by_role
ON public.tickets
FOR SELECT
TO authenticated
USING (
  public.busnex_user_role() = 'super_admin'
  OR (
    public.busnex_user_role() = 'company_manager'
    AND EXISTS (
      SELECT 1
      FROM public.trips tr
      WHERE tr.id = tickets.trip_id
        AND tr.company_id = public.busnex_company_id()
        AND public.busnex_can_access_trip_region(tr.id)
    )
  )
  OR (
    public.busnex_user_role() = 'counter_operator'
    AND EXISTS (
      SELECT 1
      FROM public.trips tr
      WHERE tr.id = tickets.trip_id
        AND tr.company_id = public.busnex_company_id()
        AND public.busnex_can_access_trip_region(tr.id)
    )
    AND (
      EXISTS (
        SELECT 1
        FROM public.profiles me
        WHERE me.id = auth.uid()
          AND upper(coalesce(me.id_type, '')) = 'OPERATOR'
      )
      OR tickets.counter_id = public.busnex_counter_id()
    )
  )
  OR (
    public.busnex_user_role() IN ('nb_sub_manager', 'dhaka_sub_manager')
    AND EXISTS (
      SELECT 1
      FROM public.trips tr
      WHERE tr.id = tickets.trip_id
        AND tr.company_id = public.busnex_company_id()
        AND public.busnex_can_access_trip_region(tr.id)
    )
  )
);

CREATE OR REPLACE FUNCTION public.busnex_get_ticket_seller(p_ticket_id uuid)
RETURNS TABLE(
  seller_name text,
  seller_role text,
  counter_name text,
  counter_mobile_number text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_role text;
  v_company_id uuid;
  v_counter_id uuid;
  v_id_type text;
  v_trip_id uuid;
  v_trip_company_id uuid;
  v_ticket_counter_id uuid;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING errcode = '42501';
  END IF;

  v_role := public.busnex_user_role();
  v_company_id := public.busnex_company_id();
  v_counter_id := public.busnex_counter_id();

  SELECT upper(coalesce(p.id_type, ''))
    INTO v_id_type
  FROM public.profiles p
  WHERE p.id = auth.uid();

  IF v_role IS NULL OR v_role NOT IN (
    'super_admin', 'company_manager', 'counter_operator',
    'nb_sub_manager', 'dhaka_sub_manager'
  ) THEN
    RAISE EXCEPTION 'Not permitted to view seller details' USING errcode = '42501';
  END IF;

  SELECT t.trip_id, tr.company_id, t.counter_id
    INTO v_trip_id, v_trip_company_id, v_ticket_counter_id
  FROM public.tickets t
  JOIN public.trips tr ON tr.id = t.trip_id
  WHERE t.id = p_ticket_id
    AND t.status = 'sold';

  IF v_trip_id IS NULL THEN
    RAISE EXCEPTION 'Sold ticket not found' USING errcode = 'P0002';
  END IF;

  IF v_role <> 'super_admin' THEN
    IF v_company_id IS NULL
       OR v_trip_company_id <> v_company_id
       OR NOT public.busnex_can_access_trip_region(v_trip_id) THEN
      RAISE EXCEPTION 'Not permitted to view this trip' USING errcode = '42501';
    END IF;
  END IF;

  IF v_role = 'counter_operator'
     AND v_id_type <> 'OPERATOR'
     AND v_ticket_counter_id IS DISTINCT FROM v_counter_id THEN
    RAISE EXCEPTION 'Agent may view only own counter tickets' USING errcode = '42501';
  END IF;

  RETURN QUERY
  SELECT
    coalesce(nullif(btrim(p.full_name), ''), nullif(btrim(p.login_id), ''), 'তথ্য পাওয়া যায়নি')::text,
    coalesce(p.role, '')::text,
    coalesce(c.name, '')::text,
    nullif(btrim(p.mobile_number), '')::text
  FROM public.tickets t
  LEFT JOIN public.profiles p ON p.id = t.sold_by
  LEFT JOIN public.counters c ON c.id = t.counter_id
  WHERE t.id = p_ticket_id
    AND t.status = 'sold';
END;
$function$;

REVOKE ALL ON FUNCTION public.busnex_get_ticket_seller(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.busnex_get_ticket_seller(uuid) FROM anon;
GRANT EXECUTE ON FUNCTION public.busnex_get_ticket_seller(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.busnex_get_ticket_details(
  p_trip_id uuid,
  p_seat_number text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_role text;
  v_company_id uuid;
  v_counter_id uuid;
  v_id_type text;
  v_result jsonb;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Login required';
  END IF;

  v_role := public.busnex_user_role();
  v_company_id := public.busnex_company_id();
  v_counter_id := public.busnex_counter_id();

  SELECT upper(coalesce(p.id_type, ''))
    INTO v_id_type
  FROM public.profiles p
  WHERE p.id = auth.uid();

  IF v_role IS NULL OR v_role NOT IN (
    'super_admin', 'company_manager', 'counter_operator',
    'nb_sub_manager', 'dhaka_sub_manager'
  ) THEN
    RAISE EXCEPTION 'Permission denied';
  END IF;

  IF v_role <> 'super_admin'
     AND (
       v_company_id IS NULL
       OR NOT public.busnex_can_access_trip_region(p_trip_id)
     ) THEN
    RAISE EXCEPTION 'Permission denied';
  END IF;

  SELECT jsonb_build_object(
    'ticket', jsonb_build_object(
      'id', tk.id,
      'seat_number', tk.seat_number,
      'passenger_name', tk.passenger_name,
      'passenger_phone', tk.passenger_phone,
      'passenger_gender', tk.passenger_gender,
      'ticket_price', tk.ticket_price,
      'discount_amount', tk.discount_amount,
      'paid_price', tk.paid_price,
      'status', tk.status,
      'created_at', tk.created_at,
      'sold_by', tk.sold_by,
      'counter_id', tk.counter_id,
      'boarding_stop_id', tk.boarding_stop_id,
      'dropping_stop_id', tk.dropping_stop_id
    ),
    'trip', jsonb_build_object(
      'departure_time', tr.departure_time,
      'coach_number', tr.coach_number,
      'bus_name', b.bus_name,
      'starting_point', r.starting_point,
      'ending_point', r.ending_point
    ),
    'boarding_stop_name', bs.stop_name,
    'dropping_stop_name', ds.stop_name,
    'seller', jsonb_build_object(
      'seller_name', coalesce(p.full_name, 'নাম পাওয়া যায়নি'),
      'seller_role', coalesce(p.role, 'তথ্য নেই'),
      'counter_name', coalesce(c.name, 'Counter নেই'),
      'counter_mobile_number', p.mobile_number
    )
  )
  INTO v_result
  FROM public.tickets tk
  JOIN public.trips tr ON tr.id = tk.trip_id
  LEFT JOIN public.buses b ON b.id = tr.bus_id
  LEFT JOIN public.routes r ON r.id = tr.route_id
  LEFT JOIN public.trip_stops bs ON bs.id = tk.boarding_stop_id
  LEFT JOIN public.trip_stops ds ON ds.id = tk.dropping_stop_id
  LEFT JOIN public.profiles p ON p.id = tk.sold_by
  LEFT JOIN public.counters c ON c.id = coalesce(tk.counter_id, p.counter_id)
  WHERE tk.trip_id = p_trip_id
    AND tk.seat_number = btrim(p_seat_number)
    AND tk.status = 'sold'
    AND (
      v_role <> 'counter_operator'
      OR v_id_type = 'OPERATOR'
      OR tk.counter_id = v_counter_id
    );

  IF v_result IS NULL THEN
    RAISE EXCEPTION 'Ticket not found or access denied';
  END IF;

  RETURN v_result;
END;
$function$;

REVOKE ALL ON FUNCTION public.busnex_get_ticket_details(uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.busnex_get_ticket_details(uuid, text) FROM anon;
GRANT EXECUTE ON FUNCTION public.busnex_get_ticket_details(uuid, text) TO authenticated;
