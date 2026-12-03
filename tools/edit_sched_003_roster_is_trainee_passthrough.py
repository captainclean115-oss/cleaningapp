#!/usr/bin/env python3
"""Scheduling Intelligence Engine, Phase 1, Step 2 -- pass is_trainee
through getUnifiedRoster()'s own row, same curated-passthrough pattern
already used for work_type/pay_type/pay_rate, so Component 1's crew-size
rule can read it straight off a roster row without a second facade
lookup."""
import sys
sys.path.insert(0, "tools")
from _apply_edits import apply_edits

edits = [
    (
        "getUnifiedRoster: pass is_trainee through",
        "          status: fe.status || 'active',\n"
        "          terminated_at: fe.terminated_at || null\n"
        "        });\n"
        "      }\n"
        "    });\n"
        "  } catch(e) { console.warn('[6.5b] getUnifiedRoster failed:', e); }\n"
        "  return rows;\n"
        "}\n",
        "          status: fe.status || 'active',\n"
        "          terminated_at: fe.terminated_at || null,\n"
        "          // Scheduling Intelligence Engine Phase 1 -- same passthrough\n"
        "          // pattern as work_type/pay_type/pay_rate above.\n"
        "          is_trainee: !!fe.is_trainee\n"
        "        });\n"
        "      }\n"
        "    });\n"
        "  } catch(e) { console.warn('[6.5b] getUnifiedRoster failed:', e); }\n"
        "  return rows;\n"
        "}\n",
    ),
]

apply_edits(edits)
