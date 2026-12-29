-- ============================================================================
-- 0013 K1 Security: rider PIN, TID uniqueness, QR table token (27 Dec 2026)
--
-- SIRF FILE HAI. Live database par chalana Zahid ki saaf haan ke baghair nahi.
-- Backward compatible: koi table ya column delete nahi, purana data nahi urta.
--
-- Server code is migration se pehle bhi chalta hai:
-- - Rider PIN hash Firestore riderSecrets collection mein hai (client rules
--   default-deny, sirf server Admin SDK parhta hai). Neeche wali table sirf
--   tab kaam aayegi jab rider auth Supabase par shift ho.
-- - TID registry Firestore paymentTidRegistry mein atomic create se hai,
--   purane order query se pakre jate hain. Neeche wala unique index Supabase
--   orders par doosri hifazat hai.
-- - QR signed token server secret (QR_TABLE_TOKEN_SECRET ya
--   RIDER_SESSION_SECRET) se banta hai, database mein kuch nahi chahiye.
--
-- LIVE PAR LAGANE SE PEHLE (purane rider band na hon):
-- 1. Admin har approved rider ka PIN Staff > Riders > Set PIN se lagaye aur
--    rider ko PIN bataye. PIN hash mein save hota hai, asal PIN kahin nahi.
-- 2. Env mein RIDER_PIN_GRACE_UNTIL woh tareekh rakhein jis tak PIN ke
--    baghair purana rider login kar sakay (masalan deploy ke 14 din baad).
--    Us tareekh ke baad PIN ke baghair approved login band ho jayega.
-- 3. Settings > QR Codes se naye signed QR card print karke har table par
--    lagayein, phir env QR_SIGNED_TOKEN_REQUIRED_FROM woh tareekh rakhein
--    jis ke baad purana bina-token card phone ke baghair order nahi dega.
-- 4. OTP wala raasta kharcha mangta hai, woh faisla Zahid ka hai. PIN muft
--    hai, is round mein kuch khareeda nahi gaya.
-- ============================================================================

BEGIN;

-- Rider PIN secret (sirf server service role, client band)
CREATE TABLE IF NOT EXISTS public.rider_pin_secrets (
  rider_id text PRIMARY KEY,
  pin_hash text NOT NULL DEFAULT '',
  pin_version integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text
);

ALTER TABLE public.rider_pin_secrets ENABLE ROW LEVEL SECURITY;
-- Koi policy nahi: anon/authenticated client seedha na parhe na likhe.

-- TID registry (aik transaction ID sirf aik order)
CREATE TABLE IF NOT EXISTS public.payment_tid_registry (
  normalized_transaction_id text PRIMARY KEY,
  order_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.payment_tid_registry ENABLE ROW LEVEL SECURITY;
-- Koi policy nahi: sirf server service role.

-- Supabase orders metadata par TID unique index. Pehle purane duplicate TID
-- Admin se saaf karwana lazmi hai, warna index bante waqt fail hoga aur
-- transaction rollback ho jayega (data nahi urega, sirf index nahi banega).
-- Is liye ye index alag se, duplicate saaf honay ke baad chalana hai:
--
-- CREATE UNIQUE INDEX IF NOT EXISTS orders_tid_normalized_unique
--   ON public.orders ((metadata->>'transactionIdNormalized'))
--   WHERE metadata->>'transactionIdNormalized' IS NOT NULL
--     AND metadata->>'transactionIdNormalized' <> '';

COMMIT;
