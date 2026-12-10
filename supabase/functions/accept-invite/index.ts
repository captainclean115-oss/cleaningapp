// Edge Function: accept-invite
// Public endpoint (no JWT verification — token IS the credential).
// Deploy with: supabase functions deploy accept-invite --project-ref wymoezilyjmyibmuqqmr --no-verify-jwt
//
// Called by /accept-invite.html with { token, password }.
// Validates the invite token, creates the auth.users row, links to employees,
// upserts the public.users row, marks the invite accepted.
//
// v9.6.1: handle the case where v9.6's manager-hire flow pre-inserted a
// public.users row with role='manager'. Without this, the upsert below
// hardcoded role='employee' AND the pre-existing row's auto-generated id
// didn't match the new authUserId — so the upsert tried to INSERT and
// collided on email/business unique. Now we look up the pre-existing row
// first, preserve role + manager_permissions, and delete the orphan so
// the auth-keyed row can land cleanly.

import { serve } from "https://deno.land/std@0.208.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.3";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
};

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json(405, { error: "Method not allowed" });

  let payload: { token?: string; password?: string };
  try {
    payload = await req.json();
  } catch {
    return json(400, { error: "Invalid JSON body" });
  }

  const { token, password } = payload;
  if (!token || typeof token !== "string") return json(400, { error: "Missing token" });
  if (!password || typeof password !== "string" || password.length < 8) {
    return json(400, { error: "Password must be at least 8 characters" });
  }

  const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const { data: invite, error: inviteErr } = await admin
    .from("employee_invites")
    .select("id, business_id, employee_id, expires_at, accepted_at, revoked_at")
    .eq("token", token)
    .maybeSingle();

  if (inviteErr) {
    console.error('[accept-invite] invite lookup failed:', JSON.stringify(inviteErr));
    return json(500, { error: "DB error looking up invite" });
  }
  if (!invite) return json(404, { error: "Invite not found" });
  if (invite.revoked_at) return json(410, { error: "Invite revoked" });
  if (invite.accepted_at) return json(409, { error: "Invite already used" });
  if (new Date(invite.expires_at).getTime() < Date.now()) {
    return json(410, { error: "Invite expired" });
  }

  const { data: employee, error: empErr } = await admin
    .from("employees")
    .select("id, business_id, email, phone, first_name, last_name, auth_user_id")
    .eq("id", invite.employee_id)
    .maybeSingle();

  if (empErr || !employee) return json(500, { error: "Employee record missing" });
  if (employee.business_id !== invite.business_id) {
    console.error("[accept-invite] invite/employee business mismatch", invite.id);
    return json(500, { error: "Employee record missing" });
  }

  // Security: claim the invite atomically BEFORE touching any account, so two
  // concurrent requests with the same token can't both redeem it (the old
  // read-then-update-at-the-end pattern let both through). The conditional
  // UPDATE only matches an unaccepted, unrevoked, unexpired invite. If a later
  // step fails we release the claim (accepted_at back to NULL, matched on the
  // exact timestamp we wrote) so the invitee can simply retry the link.
  const claimedAt = new Date().toISOString();
  const { data: claimed, error: claimErr } = await admin
    .from("employee_invites")
    .update({ accepted_at: claimedAt })
    .eq("id", invite.id)
    .is("accepted_at", null)
    .is("revoked_at", null)
    .gt("expires_at", claimedAt)
    .select("id")
    .maybeSingle();
  if (claimErr) {
    console.error("[accept-invite] invite claim failed:", JSON.stringify(claimErr));
    return json(500, { error: "Failed to redeem invite" });
  }
  if (!claimed) return json(409, { error: "Invite already used" });

  const res = await redeem(admin, employee, password);
  if (res.status !== 200) {
    const { error: relErr } = await admin
      .from("employee_invites")
      .update({ accepted_at: null })
      .eq("id", invite.id)
      .eq("accepted_at", claimedAt);
    if (relErr) console.error("[accept-invite] invite claim release failed:", JSON.stringify(relErr));
  }
  return res;
});

// Roles an invite may land on / carry over. Never owner/admin (or
// franchisor_admin): an invite token is a bearer credential handed out by a
// manager, so it must never mint or take over an owner/admin account.
const CARRYABLE_ROLES = new Set(["manager", "dispatcher"]);
const PROTECTED_ROLES = new Set(["owner", "admin", "franchisor_admin"]);

// deno-lint-ignore no-explicit-any
async function redeem(admin: any, employee: any, password: string): Promise<Response> {
  let authUserId = employee.auth_user_id;

  // Phone + password login feature: a brand-new account gets a phone-
  // derived email (<10digits>@phone.penta.internal) instead of the old
  // name-based slug, so two employees who happen to share a name can
  // never collide -- two different 10-digit numbers can't either. Falls
  // back to whatever's already in employees.email if no usable 10-digit
  // US phone is on file.
  function phoneDerivedEmail(raw: unknown): string | null {
    const digits = String(raw || "").replace(/\D/g, "");
    const ten = digits.length === 11 && digits[0] === "1" ? digits.slice(1) : digits;
    if (ten.length !== 10) return null;
    return `${ten}@phone.penta.internal`;
  }
  const newAccountEmail = !authUserId ? (phoneDerivedEmail(employee.phone) || employee.email) : employee.email;

  if (!authUserId) {
    const { data: created, error: createErr } = await admin.auth.admin.createUser({
      email: newAccountEmail,
      password,
      email_confirm: true,
      user_metadata: {
        first_name: employee.first_name,
        last_name: employee.last_name,
        business_id: employee.business_id,
        is_employee: true,
      },
    });
    if (createErr || !created.user) {
      const errCode = (createErr as { code?: string; status?: number } | undefined)?.code;
      const errStatus = (createErr as { code?: string; status?: number } | undefined)?.status;
      const isEmailExists = errCode === "email_exists" || errStatus === 422 || /already been registered/i.test(createErr?.message || "");
      if (isEmailExists) {
        console.error("[accept-invite] createUser failed (email_exists) for employee", employee.id, "-- code:", errCode || errStatus);
        return json(409, { error: "This phone number is already registered to another account. Ask the office to check the phone number on your profile." });
      }
      console.error("[accept-invite] createUser failed for employee", employee.id, "-- error:", createErr?.message);
      return json(500, { error: "Failed to create auth user" });
    }
    authUserId = created.user.id;

    // Persist the SAME email the auth account actually got -- phone-login
    // reads employees.email to resolve who to sign in, so these two must
    // never drift apart. email_is_internal=true matches this app's
    // existing convention for a synthetic (non-deliverable) address.
    const { error: linkErr } = await admin
      .from("employees")
      .update({ auth_user_id: authUserId, status: "active", email: newAccountEmail, email_is_internal: true })
      .eq("id", employee.id);
    if (linkErr) {
      console.error("[accept-invite] link failed:", linkErr.message);
      return json(500, { error: "Failed to link employee" });
    }
  } else {
    // Security: employees.auth_user_id is manager-writable, so before
    // resetting this auth account's password make sure every public.users
    // row for it is in the invite's business and is not an owner/admin.
    // Otherwise an invite for a doctored employee row would take over the
    // owner's (or another tenant's) account.
    const { data: targetRows, error: targetErr } = await admin
      .from("users")
      .select("id, business_id, role")
      .or(`id.eq.${authUserId},auth_user_id.eq.${authUserId}`);
    if (targetErr) {
      console.error("[accept-invite] target users lookup failed:", JSON.stringify(targetErr));
      return json(500, { error: "Failed to verify account" });
    }
    for (const t of targetRows || []) {
      if (t.business_id !== employee.business_id || PROTECTED_ROLES.has(t.role as string)) {
        console.error("[accept-invite] refused password set for protected/cross-tenant account", authUserId);
        return json(403, { error: "This invite can't be used for this account. Ask the office to send a new invite." });
      }
    }
    const { error: updErr } = await admin.auth.admin.updateUserById(authUserId, { password });
    if (updErr) {
      console.error("[accept-invite] updateUserById failed:", updErr.message);
      return json(500, { error: "Failed to update password" });
    }
  }

  // v9.6.1: look for a pre-existing public.users row created by the
  // manager-hire flow (saveStaffEmployee inserts one at hire-time with
  // role='manager' + an auto-generated id, before the invitee has an
  // auth user). Preserve role + manager_permissions; delete the orphan
  // so the auth-keyed upsert below can land without collisions.
  //
  // Security hardening: exact email match (was ILIKE, where `%`/`_` in a
  // manager-controlled email matched arbitrary rows), only rows with NO
  // auth_user_id are treated as orphans (a row that belongs to some other
  // login is never deleted), and only manager/dispatcher roles carry over --
  // never owner/admin. A row already keyed by this auth user keeps its
  // (non-protected) role so re-inviting an existing manager doesn't demote.
  let preserveRole: string = "employee";
  let preservePerms: Record<string, unknown> = {};
  try {
    const { data: own } = await admin
      .from("users")
      .select("id, role, manager_permissions")
      .eq("id", authUserId)
      .eq("business_id", employee.business_id)
      .maybeSingle();
    if (own && CARRYABLE_ROLES.has(own.role as string)) {
      preserveRole = own.role as string;
      preservePerms = (own.manager_permissions as Record<string, unknown>) || {};
    }

    const { data: pres } = employee.email
      ? await admin
          .from("users")
          .select("id, role, manager_permissions, auth_user_id")
          .eq("business_id", employee.business_id)
          .eq("email", employee.email)
          .is("auth_user_id", null)
          .neq("id", authUserId)
          .limit(2)
      : { data: [] };
    if (pres && pres.length === 1) {
      const pre = pres[0];
      if (CARRYABLE_ROLES.has(pre.role as string) && preserveRole === "employee") {
        preserveRole = pre.role as string;
        preservePerms = (pre.manager_permissions as Record<string, unknown>) || {};
      }
      if (!PROTECTED_ROLES.has(pre.role as string)) {
        // Orphan row from v9.6 pre-insert (no login attached). Delete it;
        // the upsert below recreates the row keyed by authUserId.
        const { error: delErr } = await admin
          .from("users")
          .delete()
          .eq("id", pre.id)
          .is("auth_user_id", null);
        if (delErr) {
          console.error("[accept-invite] pre-row delete failed:", JSON.stringify(delErr));
          // Non-fatal — try the upsert anyway. Worst case, the upsert
          // collides and we surface that error to the caller.
        }
      }
    } else if (pres && pres.length > 1) {
      console.error("[accept-invite] multiple orphan users rows share this email; not carrying any over", employee.id);
    }
  } catch (e) {
    console.error("[accept-invite] pre-row lookup threw:", e);
    // Continue to upsert — preserveRole defaults to 'employee'.
  }

  const { error: pubUserErr } = await admin
    .from("users")
    .upsert(
      {
        id: authUserId,
        auth_user_id: authUserId,
        business_id: employee.business_id,
        role: preserveRole,
        email: newAccountEmail,
        first_name: employee.first_name,
        last_name: employee.last_name,
        ...(preserveRole !== "employee" ? { manager_permissions: preservePerms } : {}),
      },
      { onConflict: "id" }
    );
  if (pubUserErr) {
    console.error("public.users upsert FAILED:", pubUserErr);
    return json(500, { error: "Failed to create users record" });
  }

  return json(200, { success: true, email: newAccountEmail });
}
