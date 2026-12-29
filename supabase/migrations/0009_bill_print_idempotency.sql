-- ============================================================================
-- 0009 Bill Print Idempotency (PRINT BILL backend claim/confirm/fail)
-- Date: 27 Dec 2026
--
-- SIRF FILE HAI. Live database par chalana Zahid ki saaf haan ke baghair nahi.
-- Backward compatible: koi table ya column delete nahi, koi purana data
-- nahi urta. Server code is migration se pehle bhi chalta hai (asal record
-- print_jobs.payload jsonb mein hai), migration ke baad naye column bhi
-- bharte hain aur database level par duplicate bill print rukta hai.
--
-- Maqsad:
-- - Har bill version (items + paisa hash) ka aik hi print transaction ID.
-- - Aik order + aik bill hash par aik hi waqt mein aik claim ya aik printed
--   record (reprint alag pehchan ke saath, wajah lazmi server par).
-- - Order par persistent BILL PRINTED haalat.
-- - Admin print history maujooda print_jobs se hi aati hai, naya table nahi.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. print_jobs par bill print column (sab naye, purane column waisay ke waisay)
-- ----------------------------------------------------------------------------
ALTER TABLE public.print_jobs
  ADD COLUMN IF NOT EXISTS bill_hash text,
  ADD COLUMN IF NOT EXISTS print_transaction_id text,
  ADD COLUMN IF NOT EXISTS claim_token_hash text,
  ADD COLUMN IF NOT EXISTS claimed_by_uid text,
  ADD COLUMN IF NOT EXISTS claimed_by_role text,
  ADD COLUMN IF NOT EXISTS device_id text,
  ADD COLUMN IF NOT EXISTS claim_expires_at timestamptz,
  ADD COLUMN IF NOT EXISTS attempts integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS is_reprint boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS reprint_reason text,
  ADD COLUMN IF NOT EXISTS previous_print_transaction_id text,
  ADD COLUMN IF NOT EXISTS failed_at timestamptz,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

-- Legacy column jo live database par pehle se hain, fresh database par bhi
-- pakke kar do taake server ka aik hi raasta har jagah chale.
ALTER TABLE public.print_jobs
  ADD COLUMN IF NOT EXISTS payload_text text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS paper_width text NOT NULL DEFAULT '80mm',
  ADD COLUMN IF NOT EXISTS printer_target text NOT NULL DEFAULT 'counter';

-- Status check pakka karo: queued/printing/printed/failed.
-- Purani ajeeb value ho to NOT VALID, purana data nahi urta.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.table_constraints
    WHERE table_schema = 'public' AND table_name = 'print_jobs'
      AND constraint_name = 'print_jobs_status_check'
  ) THEN
    ALTER TABLE public.print_jobs DROP CONSTRAINT print_jobs_status_check;
  END IF;
  BEGIN
    ALTER TABLE public.print_jobs
      ADD CONSTRAINT print_jobs_status_check
      CHECK (status IN ('queued', 'printing', 'printed', 'failed'));
  EXCEPTION WHEN check_violation THEN
    ALTER TABLE public.print_jobs
      ADD CONSTRAINT print_jobs_status_check
      CHECK (status IN ('queued', 'printing', 'printed', 'failed')) NOT VALID;
  END;
END $$;

-- ----------------------------------------------------------------------------
-- 2. orders par persistent bill print haalat
-- ----------------------------------------------------------------------------
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS bill_print_status text,
  ADD COLUMN IF NOT EXISTS bill_print_transaction_id text,
  ADD COLUMN IF NOT EXISTS bill_print_hash text,
  ADD COLUMN IF NOT EXISTS bill_printed_at timestamptz,
  ADD COLUMN IF NOT EXISTS bill_printed_by text,
  ADD COLUMN IF NOT EXISTS bill_print_attempts integer NOT NULL DEFAULT 0;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.table_constraints
    WHERE table_schema = 'public' AND table_name = 'orders'
      AND constraint_name = 'orders_bill_print_status_check'
  ) THEN
    ALTER TABLE public.orders DROP CONSTRAINT orders_bill_print_status_check;
  END IF;
  BEGIN
    ALTER TABLE public.orders
      ADD CONSTRAINT orders_bill_print_status_check
      CHECK (
        bill_print_status IS NULL
        OR bill_print_status IN ('not_printed', 'printing', 'printed', 'failed', 'revised_pending')
      );
  EXCEPTION WHEN check_violation THEN
    ALTER TABLE public.orders
      ADD CONSTRAINT orders_bill_print_status_check
      CHECK (
        bill_print_status IS NULL
        OR bill_print_status IN ('not_printed', 'printing', 'printed', 'failed', 'revised_pending')
      ) NOT VALID;
  END;
END $$;

-- ----------------------------------------------------------------------------
-- 3. Payload se backfill (sirf jahan column khali hai, purana data mehfooz)
-- ----------------------------------------------------------------------------
UPDATE public.print_jobs
SET
  bill_hash = COALESCE(bill_hash, payload ->> 'billHash'),
  print_transaction_id = COALESCE(print_transaction_id, payload ->> 'printTransactionId'),
  claim_token_hash = COALESCE(claim_token_hash, payload ->> 'claimTokenHash'),
  claimed_by_uid = COALESCE(claimed_by_uid, payload ->> 'claimedByUid'),
  claimed_by_role = COALESCE(claimed_by_role, payload ->> 'claimedByRole'),
  device_id = COALESCE(device_id, payload ->> 'deviceId'),
  attempts = CASE
    WHEN attempts = 0 AND (payload ->> 'attempts') ~ '^[0-9]+$'
      THEN (payload ->> 'attempts')::integer
    ELSE attempts
  END,
  is_reprint = COALESCE((payload ->> 'isReprint')::boolean, is_reprint),
  reprint_reason = COALESCE(reprint_reason, payload ->> 'reprintReason'),
  previous_print_transaction_id = COALESCE(
    previous_print_transaction_id,
    payload ->> 'previousPrintTransactionId'
  )
WHERE payload ? 'billHash' OR payload ? 'printTransactionId';

UPDATE public.orders
SET
  bill_print_status = COALESCE(bill_print_status, metadata ->> 'billPrintStatus'),
  bill_print_transaction_id = COALESCE(
    bill_print_transaction_id,
    metadata ->> 'billPrintTransactionId'
  ),
  bill_print_hash = COALESCE(bill_print_hash, metadata ->> 'billPrintHash')
WHERE metadata ? 'billPrintStatus' OR metadata ? 'billPrintTransactionId';

-- ----------------------------------------------------------------------------
-- 4. Unique rok: print transaction ID dobara nahi ban sakta
-- ----------------------------------------------------------------------------
CREATE UNIQUE INDEX IF NOT EXISTS idx_print_jobs_print_transaction_uidx
  ON public.print_jobs (print_transaction_id)
  WHERE print_transaction_id IS NOT NULL;

-- Aik order + aik bill hash par aik hi active claim ya printed record.
-- Reprint is se bahir hai kyunke woh alag transaction ID aur wajah ke saath
-- jaan boojh kar hota hai. Failed record rok nahi hai, retry khula rehta hai.
-- Purane duplicate record hon to index nahi banega aur notice aayega,
-- migration phir bhi mukammal hogi. Pehle duplicate saaf karke dobara chalao:
--   SELECT order_id, bill_hash, count(*) FROM public.print_jobs
--   WHERE job_type IN ('customer_bill','customer_receipt','table_bill')
--     AND status IN ('printing','printed') AND is_reprint = false
--     AND bill_hash IS NOT NULL AND order_id IS NOT NULL
--   GROUP BY order_id, bill_hash HAVING count(*) > 1;
DO $$
BEGIN
  BEGIN
    CREATE UNIQUE INDEX IF NOT EXISTS idx_print_jobs_one_bill_print_uidx
      ON public.print_jobs (order_id, bill_hash)
      WHERE job_type IN ('customer_bill', 'customer_receipt', 'table_bill')
        AND status IN ('printing', 'printed')
        AND is_reprint = false
        AND bill_hash IS NOT NULL
        AND order_id IS NOT NULL;
  EXCEPTION WHEN unique_violation THEN
    RAISE NOTICE 'idx_print_jobs_one_bill_print_uidx nahi bana: purane duplicate bill print record hain. Upar wali query se saaf karke migration dobara chalao. Server claim phir bhi idempotency_key se rukta hai.';
  END;
END $$;

-- ----------------------------------------------------------------------------
-- 5. History aur lease ke index
-- ----------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_print_jobs_bill_hash
  ON public.print_jobs (bill_hash)
  WHERE bill_hash IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_print_jobs_status_claim_expires
  ON public.print_jobs (status, claim_expires_at)
  WHERE status = 'printing';

CREATE INDEX IF NOT EXISTS idx_orders_bill_print_status
  ON public.orders (bill_print_status)
  WHERE bill_print_status IS NOT NULL;

-- RLS note: print_jobs par staff policy 0002 se pehle hi hai, yahan nayi
-- policy nahi jodi gayi taake KOT raasta na toote. Bill print record sirf
-- backend service role claim/confirm/fail se badalta hai, aur aam
-- PUT /api/sql/print-jobs billprint_ record ko server par rokta hai.
-- Aage ja kar direct client write band karna ho to pehle KOT queue ka
-- backend claim bana kar phir policy sakht karo, achanak band na karo.

COMMIT;
