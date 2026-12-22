#!/usr/bin/env python3
"""Client import: keep office key tag numbers (swap in the updated
PentaClientImport module and Admin text)."""
import subprocess, os
from _apply_edits import load, save, replace_once
os.chdir(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
old = subprocess.check_output(["git", "show", "main:tools/ci01_client_import_module.js"], text=True).rstrip()
new = open("tools/ci01_client_import_module.js", encoding="utf-8").read().rstrip()
c = load()
c = replace_once(c, old, new, "module")
c = replace_once(c, "Claire matches them up and you check everything before it is saved. Codes are never saved.</div>",
    "Claire matches them up and you check everything before it is saved. Key tag numbers are kept; alarm, gate and door codes are never saved.</div>", "admin-text")
save(c)
print("ok")
