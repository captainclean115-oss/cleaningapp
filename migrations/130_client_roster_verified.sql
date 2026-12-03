-- Scheduling Intelligence Engine, Phase 1 -- roster_verified flag.
-- Tom's authoritative xlsx client list has 312 active clients; the live
-- database has 948 client rows. This flag marks whether a client
-- appears in that authoritative external roster -- set by the one-off
-- xlsx-audit script (tools/, not yet built/run), reviewed by Tom before
-- anything downstream treats it as ground truth. Nothing is ever
-- deleted by that process; this is purely an additive flag for the
-- scheduling engine to filter on.
--
-- Deliberately independent of the existing clients.status enum
-- (active/paused/inactive, migration 008) -- that tracks OPERATIONAL
-- cleaning status; roster_verified tracks ROSTER membership. A client
-- can be roster_verified=true and status=paused (a real, current
-- client who's temporarily paused), or roster_verified=false and
-- status=active (not yet reconciled against the latest xlsx import).
-- Naming kept deliberately distinct (not "active_status") specifically
-- to avoid this collision, per Tom's own explicit instruction.
--
-- roster_verified_at/roster_verified_source are included (not just the
-- boolean) because the first time two xlsx imports disagree about a
-- client, "when was this last verified and from which import" is
-- exactly the question that will need answering, and the marginal cost
-- of two nullable columns now is near zero versus retrofitting it later.
--
-- Backfill cost note: same as migration 129 -- NOT NULL DEFAULT false
-- is metadata-only, no real cost on 948 rows. The two nullable columns
-- default to NULL for free.
--
-- Run twice safely: ADD COLUMN IF NOT EXISTS throughout. No RLS policy
-- changes needed (same reasoning as migration 129).

ALTER TABLE public.clients
  ADD COLUMN IF NOT EXISTS roster_verified         boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS roster_verified_at      timestamptz,
  ADD COLUMN IF NOT EXISTS roster_verified_source  text;

COMMENT ON COLUMN public.clients.roster_verified IS 'Whether this client appears in the operator''s authoritative external xlsx client roster. Entirely independent of clients.status (active/paused/inactive operational cleaning status) -- never conflate the two. Only clients with roster_verified=true are considered "active" for Scheduling Intelligence Engine audit/restructure purposes.';
COMMENT ON COLUMN public.clients.roster_verified_at IS 'When roster_verified was last set true, e.g. the moment a given xlsx import matched this client. Null if never verified.';
COMMENT ON COLUMN public.clients.roster_verified_source IS 'Free-text provenance of the last verification, e.g. ''xlsx_import_2026-12-03''. Null if never verified.';

-- ═══════════════════════════════════════════════════════════════════════
-- ROLLBACK (not applied -- run this block to undo everything above)
-- ═══════════════════════════════════════════════════════════════════════
-- ALTER TABLE public.clients DROP COLUMN IF EXISTS roster_verified;
-- ALTER TABLE public.clients DROP COLUMN IF EXISTS roster_verified_at;
-- ALTER TABLE public.clients DROP COLUMN IF EXISTS roster_verified_source;

-- ═══════════════════════════════════════════════════════════════════════
-- VERIFICATION (read-only -- run after applying; see also tools/verify_130.sql)
-- ═══════════════════════════════════════════════════════════════════════
-- SELECT column_name, data_type, is_nullable, column_default FROM information_schema.columns
-- WHERE table_schema='public' AND table_name='clients'
--   AND column_name IN ('roster_verified','roster_verified_at','roster_verified_source');
