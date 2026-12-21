-- 149: one app, three plans.
--   lite     : the basics, to sell now (schedule, clients, crew app, texting)
--   standard : Penta for any service business (everything except Maids parts)
--   maids    : Penta for Maids (adds Maids Sync, Maids import, MaidsCore)
-- The app reads businesses.plan and hides what the plan doesn't include.
-- Only the server (SQL / service role) can change a plan: a signed-in user
-- can't upgrade their own business from the app.
ALTER TABLE public.businesses
  ADD COLUMN IF NOT EXISTS plan text NOT NULL DEFAULT 'standard';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'businesses_plan_check') THEN
    ALTER TABLE public.businesses
      ADD CONSTRAINT businesses_plan_check CHECK (plan IN ('lite', 'standard', 'maids'));
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.businesses_guard_plan()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF coalesce(auth.role(), '') IN ('authenticated', 'anon') THEN
    IF TG_OP = 'INSERT' THEN
      NEW.plan := 'standard';
    ELSIF NEW.plan IS DISTINCT FROM OLD.plan THEN
      RAISE EXCEPTION 'The plan can only be changed by Penta support.'
        USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS businesses_guard_plan ON public.businesses;
CREATE TRIGGER businesses_guard_plan
  BEFORE INSERT OR UPDATE OF plan ON public.businesses
  FOR EACH ROW EXECUTE FUNCTION public.businesses_guard_plan();

-- Manna Maids is the Maids plan.
UPDATE public.businesses SET plan = 'maids'
 WHERE id = '48532f06-0625-415b-9091-2638bed6506d';
