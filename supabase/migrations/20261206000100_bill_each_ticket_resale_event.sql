-- BUSNEX: charge each distinct transition into SOLD as a separate sale event.
-- A cancelled ticket may be sold again; each re-sale earns a new ledger row.
-- Repeated updates that leave status='sold' do not create duplicate fees.
-- Existing ledger history and invoices are preserved.

BEGIN;

-- A ticket can now have multiple earned billing events across cancel/re-sell cycles.
ALTER TABLE public.company_billing_ledger
  DROP CONSTRAINT IF EXISTS company_billing_ledger_ticket_id_key;

CREATE INDEX IF NOT EXISTS company_billing_ledger_ticket_id_idx
  ON public.company_billing_ledger(ticket_id);

CREATE OR REPLACE FUNCTION public.busnex_record_sold_ticket_fee()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_company_id uuid;
  v_rate numeric(12,2);
  v_sold_at timestamptz;
  v_trial_start timestamptz;
  v_trial_end timestamptz;
  v_trial_enabled boolean;
BEGIN
  IF NEW.status IS DISTINCT FROM 'sold' THEN
    RETURN NEW;
  END IF;

  -- Only a genuine transition into SOLD is a new sale.
  -- This prevents unrelated/repeated SOLD updates from double charging.
  IF TG_OP = 'UPDATE' AND OLD.status IS NOT DISTINCT FROM NEW.status THEN
    RETURN NEW;
  END IF;

  SELECT t.company_id INTO v_company_id
  FROM public.trips t
  WHERE t.id = NEW.trip_id;

  IF v_company_id IS NULL THEN
    RAISE EXCEPTION 'Sold Ticket-এর Company পাওয়া যায়নি; Billing Fee সংরক্ষণ করা যায়নি';
  END IF;

  -- For re-sales, use the current event time, not the ticket's original created_at.
  v_sold_at := CASE
    WHEN TG_OP = 'UPDATE' THEN now()
    ELSE COALESCE(NEW.created_at, now())
  END;

  SELECT c.trial_enabled, c.trial_started_at, c.trial_ends_at
    INTO v_trial_enabled, v_trial_start, v_trial_end
  FROM public.companies c
  WHERE c.id = v_company_id;

  IF v_trial_enabled = true
     AND v_trial_start IS NOT NULL
     AND v_trial_end IS NOT NULL
     AND v_sold_at >= v_trial_start
     AND v_sold_at < v_trial_end THEN
    INSERT INTO public.company_trial_ticket_sales(
      ticket_id, company_id, trip_id, seat_number, sold_at,
      trial_started_at, trial_ends_at
    )
    VALUES (
      NEW.id, v_company_id, NEW.trip_id, NEW.seat_number, v_sold_at,
      v_trial_start, v_trial_end
    )
    ON CONFLICT (ticket_id) DO NOTHING;

    RETURN NEW;
  END IF;

  SELECT COALESCE(
    (SELECT r.rate_per_seat
     FROM public.company_billing_rates r
     WHERE r.company_id = v_company_id),
    0.50
  )
  INTO v_rate;

  -- Ledger id is the unique sale-event identity; ticket_id is intentionally non-unique.
  INSERT INTO public.company_billing_ledger(
    ticket_id, trip_id, company_id, seat_number, rate, fee_amount, sold_at
  )
  VALUES (
    NEW.id, NEW.trip_id, v_company_id, NEW.seat_number,
    v_rate, v_rate, v_sold_at
  );

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS busnex_record_sold_ticket_fee ON public.tickets;

CREATE TRIGGER busnex_record_sold_ticket_fee
AFTER INSERT OR UPDATE OF status ON public.tickets
FOR EACH ROW
WHEN (NEW.status = 'sold')
EXECUTE FUNCTION public.busnex_record_sold_ticket_fee();

COMMIT;
