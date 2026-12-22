"""Tenant isolation: remove the shared RingCentral "env" fallback.

Any business owner could save credentials {"source":"env"} on their own
phone integration row and the SMS functions would then use the platform's
RingCentral account (Manna Maids' line): read its texts, send from it.
Every business must use its own stored credentials. Migration 154 also
refuses a 'source' key in credentials at the database.
"""
import re, sys
FILES = ["supabase/functions/send-sms/index.ts",
         "supabase/functions/rc-inbox/index.ts",
         "supabase/functions/rc-mark-read/index.ts"]
ENV_BRANCH = re.compile(
    r'  if \(credsJson\.source === "env"\) \{\n'
    r'    creds = \{\n'
    r'      authMethod:   "oauth",\n'
    r'      clientId:     ENV_RC_CLIENT_ID,\n'
    r'      clientSecret: ENV_RC_CLIENT_SECRET,\n'
    r'      refreshToken: ENV_RC_REFRESH_TOKEN,\n'
    r'    \};\n'
    r'    requiredFields = \["clientId", "clientSecret", "refreshToken"\] as const;\n'
    r'  \} else if \(credsJson\.auth_method === "jwt"\) \{\n')
ENV_CONSTS = re.compile(r'const ENV_RC_(CLIENT_ID|CLIENT_SECRET|REFRESH_TOKEN|FROM_NUMBER) +=[^\n]*\n')
for f in FILES:
    t = open(f).read()
    t, n = ENV_BRANCH.subn(
        '  // No shared/platform fallback: each business uses only its own stored\n'
        '  // credentials (tenant isolation, migration 154).\n'
        '  if (credsJson.source !== undefined) {\n'
        '    return json(409, { error: "Phone integration needs its own RingCentral login. Reconnect it in Admin." });\n'
        '  }\n'
        '  if (credsJson.auth_method === "jwt") {\n', t)
    assert n == 1, (f, "branch", n)
    t, n = ENV_CONSTS.subn('', t)
    assert n == 4, (f, "consts", n)
    t = t.replace("row.phone_number_e164 || ENV_RC_FROM_NUMBER", "row.phone_number_e164 || \"\"")
    assert "ENV_RC_" not in t, f
    open(f, "w").write(t)
    print("ok", f)
