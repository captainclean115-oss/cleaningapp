-- Scheduling Intelligence Engine, Phase 1, Step 7 -- client preference
-- profile from the operator's client-preferences roster.
--
-- has_key_alarm_note: true when the roster says a key or alarm note is on
--   file for this client. ONLY the flag. Key and alarm codes are never
--   stored in Penta -- they stay in MaidsCore's physical records (locked
--   architecture decision 8). Do not add a codes column next to this.
--
-- pref_profile: the roster's free-text detail for this client, kept so
--   people and agents can read it without re-parsing the PDF:
--   { source, imported_at, maidscore_id, office, match, frequency_text,
--     day_text, time_text, arrival_window_text, arrival_rule, team_text,
--     rooms, dos_donts, access_notes }
--   Text is scrubbed of anything that looks like an access code or key
--   location before it is written.
--
-- Additive only, nullable / default false, safe to run twice.

ALTER TABLE public.clients
  ADD COLUMN IF NOT EXISTS has_key_alarm_note boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS pref_profile       jsonb;

COMMENT ON COLUMN public.clients.has_key_alarm_note IS 'True when a key or alarm note is on file for this client. Flag only: key/alarm codes are never stored in Penta; they stay in MaidsCore physical records.';
COMMENT ON COLUMN public.clients.pref_profile IS 'Client-preferences roster detail (frequency/day/time/arrival rule text, rooms, do''s and don''ts, access notes without codes). Written by the roster import; read by people and agents.';

-- preferred_time_window may now also hold an exact arrival window
-- "HH:MM-HH:MM" (24h, end may be 24:00), e.g. '09:30-11:30', alongside
-- the named buckets. The app (prefTimeExactRange) and the engine read both.
ALTER TABLE public.clients DROP CONSTRAINT IF EXISTS clients_preferred_time_window_check;
ALTER TABLE public.clients ADD CONSTRAINT clients_preferred_time_window_check CHECK (
  preferred_time_window IS NULL
  OR preferred_time_window = ANY (ARRAY['anytime','morning','afternoon','evening','before_10','before_12',
                                        'after_12','after_2','9_to_12','10_to_1','12_to_3','1_to_4'])
  OR preferred_time_window ~ '^([01][0-9]|2[0-3]):[0-5][0-9]-(([01][0-9]|2[0-3]):[0-5][0-9]|24:00)$'
);

-- ROLLBACK (not applied):
-- ALTER TABLE public.clients DROP COLUMN IF EXISTS has_key_alarm_note;
-- ALTER TABLE public.clients DROP COLUMN IF EXISTS pref_profile;
-- (restore the named-bucket-only clients_preferred_time_window_check after
--  clearing any exact windows)
