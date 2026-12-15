"""id01: personal settings look up the signed-in person by users.auth_user_id.

_authUserId() returns the login id; for a few owners that differs from users.id,
so their settings never loaded or saved.
"""
import sys, os
sys.path.insert(0, os.path.dirname(__file__))
from _apply_edits import load, save

OLD = ".eq('id', uid)"
NEW = ".eq('auth_user_id', uid)"

content = load()
n = content.count(OLD)
if n != 6:
    sys.exit(f"expected 6 settings lookups, found {n}")
content = content.replace(OLD, NEW)
save(content)
print("id01: 6 settings lookups now use auth_user_id")
