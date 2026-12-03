#!/usr/bin/env python3
"""Scheduling Intelligence Engine, Phase 1, Step 2 -- wire
employees.is_trainee (migration 133) into the PentaEmployees facade's
_TOROW_KNOWN_FIELDS whitelist, _toRow (write), and _fromRow (read)."""
import sys
sys.path.insert(0, "tools")
from _apply_edits import apply_edits

edits = [
    (
        "whitelist: add is_trainee to _TOROW_KNOWN_FIELDS",
        "    // Admin/Office designation (migration 113).\n"
        "    work_type: 1\n"
        "  };",
        "    // Admin/Office designation (migration 113).\n"
        "    work_type: 1,\n"
        "    // Scheduling Intelligence Engine Phase 1 (migration 133).\n"
        "    is_trainee: 1\n"
        "  };",
    ),
    (
        "write: add is_trainee to _toRow",
        "    if (emp.work_type !== undefined) {\n"
        "      row.work_type = (emp.work_type === 'admin') ? 'admin' : 'field';\n"
        "    }\n",
        "    if (emp.work_type !== undefined) {\n"
        "      row.work_type = (emp.work_type === 'admin') ? 'admin' : 'field';\n"
        "    }\n"
        "    // Scheduling Intelligence Engine Phase 1 -- crew-size hard rule\n"
        "    // needs to distinguish a trainee-augmented crew from a normal one.\n"
        "    if (emp.is_trainee != null) row.is_trainee = !!emp.is_trainee;\n",
    ),
    (
        "read: add is_trainee to _fromRow",
        "    emp.work_type = (row.work_type === 'admin') ? 'admin' : 'field';\n",
        "    emp.work_type = (row.work_type === 'admin') ? 'admin' : 'field';\n"
        "    emp.is_trainee = !!row.is_trainee;\n",
    ),
]

apply_edits(edits)
