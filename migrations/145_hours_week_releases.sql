-- 145: Staff only see a week's hours after the owner taps "Publish to staff".
--
-- published_employee_hours keeps being refreshed by the app (so the office
-- side stays current), but an employee can read a row only when its week has
-- a row in hours_week_releases. Office roles always see everything.

CREATE TABLE IF NOT EXISTS public.hours_week_releases (
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  week_start  date NOT NULL,
  released_at timestamptz NOT NULL DEFAULT now(),
  released_by uuid,
  PRIMARY KEY (business_id, week_start)
);

ALTER TABLE public.hours_week_releases ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS hours_week_releases_select ON public.hours_week_releases;
CREATE POLICY hours_week_releases_select ON public.hours_week_releases
  FOR SELECT USING (auth_belongs_to_business(business_id));

DROP POLICY IF EXISTS hours_week_releases_write ON public.hours_week_releases;
CREATE POLICY hours_week_releases_write ON public.hours_week_releases
  FOR ALL
  USING (auth_belongs_to_business(business_id)
         AND _sec_caller_role_in(business_id) IN ('owner','admin','manager','dispatcher'))
  WITH CHECK (auth_belongs_to_business(business_id)
         AND _sec_caller_role_in(business_id) IN ('owner','admin','manager','dispatcher'));

GRANT SELECT, INSERT, UPDATE, DELETE ON public.hours_week_releases TO authenticated;

-- Employees: own rows, and only in a released week.
DROP POLICY IF EXISTS published_employee_hours_select ON public.published_employee_hours;
CREATE POLICY published_employee_hours_select ON public.published_employee_hours
  FOR SELECT USING (
    auth_belongs_to_business(business_id)
    AND (
      (
        EXISTS (SELECT 1 FROM public.employees e
                WHERE e.id = published_employee_hours.employee_id
                  AND e.auth_user_id = auth.uid())
        AND EXISTS (SELECT 1 FROM public.hours_week_releases r
                    WHERE r.business_id = published_employee_hours.business_id
                      AND published_employee_hours.work_date >= r.week_start
                      AND published_employee_hours.work_date <  r.week_start + 7)
      )
      OR EXISTS (SELECT 1 FROM public.users u
                 WHERE u.auth_user_id = auth.uid()
                   AND u.deleted_at IS NULL
                   AND u.role = ANY (ARRAY['owner','admin','manager','dispatcher']::user_role[]))
    )
  );

-- Hour corrections: office only (were readable by every staff member,
-- everyone's hours).
DROP POLICY IF EXISTS manual_hour_overrides_select ON public.manual_hour_overrides;
CREATE POLICY manual_hour_overrides_select ON public.manual_hour_overrides
  FOR SELECT USING (
    auth_belongs_to_business(business_id)
    AND _sec_caller_role_in(business_id) IN ('owner','admin','manager','dispatcher')
  );

-- Weeks that already ended stay visible (staff have already seen them).
-- The current week and later are hidden until published.
INSERT INTO public.hours_week_releases (business_id, week_start, released_at)
SELECT DISTINCT p.business_id,
       p.work_date - ((extract(dow FROM p.work_date)::int
                       - CASE WHEN b.pay_week_start_day = 'sunday' THEN 0 ELSE 1 END + 7) % 7),
       now()
FROM public.published_employee_hours p
JOIN public.businesses b ON b.id = p.business_id
WHERE p.work_date < (current_date - ((extract(dow FROM current_date)::int
                       - CASE WHEN b.pay_week_start_day = 'sunday' THEN 0 ELSE 1 END + 7) % 7))
ON CONFLICT DO NOTHING;
