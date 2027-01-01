-- ROCKY PARIBAHAN: one explicitly designated supervisor login is read-only.
-- Scope is intentionally pinned to this exact profile + company + login_id.
-- Existing SELECT policies and the user's NB/DHAKA schedule visibility remain unchanged.

CREATE OR REPLACE FUNCTION public.busnex_block_rocky_supervisor_writes()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
BEGIN
  IF auth.uid() IS NOT NULL
     AND EXISTS (
       SELECT 1
       FROM public.profiles p
       WHERE p.id = auth.uid()
         AND p.login_id = '01736334166'
         AND p.company_id = '39b12c26-1d6b-41b3-bd95-4b29de995be5'::uuid
         AND p.role = 'counter_operator'
         AND p.is_active IS DISTINCT FROM false
     )
  THEN
    RAISE EXCEPTION 'এই Supervisor ID শুধুমাত্র তথ্য দেখতে পারবে; কোনো Seat বা Ticket পরিবর্তন করতে পারবে না.'
      USING ERRCODE = '42501';
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS rocky_supervisor_read_only_tickets ON public.tickets;
CREATE TRIGGER rocky_supervisor_read_only_tickets
BEFORE INSERT OR UPDATE OR DELETE ON public.tickets
FOR EACH ROW EXECUTE FUNCTION public.busnex_block_rocky_supervisor_writes();

DROP TRIGGER IF EXISTS rocky_supervisor_read_only_trip_seats ON public.trip_seats;
CREATE TRIGGER rocky_supervisor_read_only_trip_seats
BEFORE INSERT OR UPDATE OR DELETE ON public.trip_seats
FOR EACH ROW EXECUTE FUNCTION public.busnex_block_rocky_supervisor_writes();

DROP TRIGGER IF EXISTS rocky_supervisor_read_only_reservations ON public.ticket_reservations;
CREATE TRIGGER rocky_supervisor_read_only_reservations
BEFORE INSERT OR UPDATE OR DELETE ON public.ticket_reservations
FOR EACH ROW EXECUTE FUNCTION public.busnex_block_rocky_supervisor_writes();

DROP TRIGGER IF EXISTS rocky_supervisor_read_only_cancellation_audit ON public.ticket_cancellation_audit;
CREATE TRIGGER rocky_supervisor_read_only_cancellation_audit
BEFORE INSERT OR UPDATE OR DELETE ON public.ticket_cancellation_audit
FOR EACH ROW EXECUTE FUNCTION public.busnex_block_rocky_supervisor_writes();

DROP TRIGGER IF EXISTS rocky_supervisor_read_only_reservation_seats ON public.ticket_reservation_seats;
CREATE TRIGGER rocky_supervisor_read_only_reservation_seats
BEFORE INSERT OR UPDATE OR DELETE ON public.ticket_reservation_seats
FOR EACH ROW EXECUTE FUNCTION public.busnex_block_rocky_supervisor_writes();

REVOKE ALL ON FUNCTION public.busnex_block_rocky_supervisor_writes() FROM PUBLIC;
