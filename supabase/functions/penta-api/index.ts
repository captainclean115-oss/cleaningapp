// penta-api: Grokbot (and other tools the owner trusts) talk to Penta directly.
//
//   POST https://<project>.supabase.co/functions/v1/penta-api
//   Authorization: Bearer pk_...            (a key made in Admin -> API keys)
//   Content-Type: application/json
//
//   One action:   { "action": "move_job", "job_id": "...", "time": "10:30" }
//   Several:      { "calls": [ { "action": "get_day", "date": "2027-01-12" }, ... ] }   (up to 25, in order)
//   What's there: { "action": "help" }
//
// All the rules (scopes, which company, no key/alarm codes, 120 calls a
// minute, the log) live in the database function penta_api_call
// (migration 152). This function only checks the shape and passes it on.
// Deployed with verify_jwt = false: the caller has a Penta key, not a login.
import { createClient } from "npm:@supabase/supabase-js@2.39.3";
import { handle } from "./handler.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });

Deno.serve((req) => handle(req, (key, c) =>
  admin.rpc("penta_api_call", { p_key: key, p_action: c.action, p_args: c.args }) as unknown as
    Promise<{ data: unknown; error: { message: string } | null }>));
