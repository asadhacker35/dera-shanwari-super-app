-- ============================================================================
-- 0012 Counter Device Pairing (Admin code, Counter QR/code connect, approve)
-- Date: 27 Dec 2026
--
-- SIRF FILE HAI. Live database par chalana Zahid ki saaf haan ke baghair nahi.
-- Backward compatible: koi table ya column delete nahi, purana data nahi urta.
-- Server code is migration se pehle bhi chalta hai: Firestore credential ho
-- to pairedDevices collection istemal hoti hai, warna pairing endpoint 503
-- saaf error deta hai aur ordering/offline cache chalta rehta hai.
--
-- Maqsad:
-- - Admin ka pairing code sirf hash aur expiry ke saath, asal code save nahi.
-- - Paired Counter device: naam, pehchan, pending/approved/revoked haalat.
--   Device token sirf hash mein, payload ke andar.
-- - Galat code ki koshish ginna, 5 par 15 minute lock.
-- - Teenon table sirf server (service role) ke liye, client seedha na parhe
--   na likhe. RLS on hai aur koi policy nahi, yani anon/authenticated band.
-- ============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.pairing_codes (
  id text PRIMARY KEY,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.paired_devices (
  id text PRIMARY KEY,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.pairing_attempts (
  id text PRIMARY KEY,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.pairing_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.paired_devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pairing_attempts ENABLE ROW LEVEL SECURITY;

-- Koi policy nahi banayi gayi: client (anon/authenticated) ko koi raasta
-- nahi, sirf server ka service role parhega aur likhega.

COMMIT;
