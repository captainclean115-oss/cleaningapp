"""Tenant isolation: update comments describing the removed RingCentral env fallback."""
import re
NOTE = "// No shared RingCentral login: each business uses only its own stored\n// credentials (env fallback removed 2026-12-22, migration 154).\n"
def sub(t, pat, rep, f, label):
    t2, n = re.subn(pat, rep, t, flags=re.S)
    assert n == 1, (f, label, n)
    return t2
f = "supabase/functions/send-sms/index.ts"; t = open(f).read()
t = sub(t, r"// Migration-safe fallback: when an integration row's credentials JSONB\n.*?// is always treated as OAuth \(no env-side JWT path\)\.\n", NOTE, f, "header")
t = sub(t, r"// Required secrets \(only while at least one tenant uses env-source\):\n//   RC_CLIENT_ID, RC_CLIENT_SECRET, RC_REFRESH_TOKEN\n// RC_FROM_NUMBER env was previously authoritative; now the from-number\n// comes from the integration row's phone_number_e164 column\. Env var\n// becomes a last-ditch fallback only\.\n",
        "// The from-number comes from the integration row's phone_number_e164.\n", f, "secrets")
t = sub(t, r"// Legacy env-source fallbacks\. Used only when integrations row's\n// credentials JSONB is \{\"source\":\"env\"\}\.\n", "", f, "consts")
t = t.replace("  // Step 4: resolve credentials. Env-source means \"use the platform\n  // env vars\" (Manna Maids' transitional state, always OAuth). Otherwise\n  // branch on", "  // Step 4: resolve credentials. Branch on")
open(f, "w").write(t)
for f in ["supabase/functions/rc-inbox/index.ts", "supabase/functions/rc-mark-read/index.ts"]:
    t = open(f).read()
    t = sub(t, r"// Required secrets \(only while at least one tenant uses env-source —\n// same set as [^\n]*\n//   RC_CLIENT_ID, RC_CLIENT_SECRET, RC_REFRESH_TOKEN\n", NOTE, f, "secrets")
    t = sub(t, r"// Legacy env-source fallbacks\. Used only when the integration row's\n// credentials JSONB is \{\"source\":\"env\"\}\.\n", "", f, "consts")
    t = re.sub(r"  // Step 4: resolve credentials\. Env-source[^\n]*\n(  //[^\n]*\n)*?(  // [^\n]*(send-sms|rc-inbox)[^\n]*\n)",
               "  // Step 4: resolve credentials by credentials.auth_method: 'jwt' uses\n  // JWT bearer-grant, anything else the OAuth refresh-token path.\n", t, count=1)
    open(f, "w").write(t)
print("ok")
