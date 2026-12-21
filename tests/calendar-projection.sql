-- Empty, disposable PostgreSQL database only. Run psql -X -f tests/calendar-projection.sql
\set ON_ERROR_STOP on
CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE TABLE clients(id uuid, business_id uuid, external_id text, first_name text, last_name text, status text, frequency text, anchor_date date, next_service_date date, preferred_team_id uuid, current_price numeric, estimated_minutes integer);
CREATE TABLE jobs(business_id uuid, client_id text, date date, team text, price numeric, duration_minutes integer, status text, auto_generated boolean, projection_source text);
CREATE TABLE teams(id uuid,business_id uuid,name text);
CREATE TABLE employees(business_id uuid,team_id uuid,status text);
CREATE FUNCTION recurring_interval_days(text) RETURNS int LANGUAGE sql AS 'SELECT 28';
INSERT INTO clients (business_id,external_id,status,frequency,anchor_date)
SELECT '00000000-0000-0000-0000-000000000001'::uuid, x, 'active', CASE WHEN x='four' THEN 'RMS-EFW' ELSE 'RMS-MON' END, '2026-09-01'
FROM unnest(ARRAY['legacy','four','monthly','shifted']) x;
\ir ../migrations/152_calendar_monthly.sql
UPDATE clients SET calendar_monthly=true WHERE external_id IN ('monthly','shifted');
UPDATE clients SET next_service_date='2026-10-07' WHERE external_id='shifted';
DO $$
DECLARE
  bid uuid := '00000000-0000-0000-0000-000000000001';
  r jsonb;
BEGIN
  r := project_recurring_jobs_for_business(bid,'2026-09-01',3);
  ASSERT r->>'errors'='[]', r::text;
  ASSERT (SELECT array_agg(date ORDER BY date) FROM jobs WHERE client_id='monthly') = ARRAY['2026-09-01','2026-10-06','2026-11-03','2026-12-01']::date[];
  ASSERT (SELECT count(*) FROM jobs WHERE client_id IN ('legacy','four') AND date='2026-09-29')=2;
  ASSERT (SELECT count(*) FROM jobs WHERE client_id='shifted' AND date='2026-10-07')=1;
  ASSERT calendar_service_date('2028-01-27','2028-02-01')='2028-02-24';
  UPDATE jobs SET status='cancelled' WHERE client_id='monthly' AND date='2026-10-06';
  r := project_recurring_jobs_for_business(bid,'2026-09-01',3);
  ASSERT r->>'jobs_created'='0' AND r->>'errors'='[]', r::text;
  UPDATE jobs SET status='completed' WHERE client_id='monthly';
  ASSERT NOT EXISTS (SELECT FROM flag_recurring_projection_issues() WHERE external_id='monthly');
END $$;
